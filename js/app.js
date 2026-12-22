// Partes LAV: app del capataz. Todo se guarda en el móvil y funciona sin cobertura.
// El capataz se registra con su Gmail; al pulsar Enviar, el parte va al servidor
// (servidor/Code.gs), que lo manda por correo a la oficina. Si no hay cobertura se queda
// en cola y sale solo al volver la señal. Sin servidor configurado (copias de prueba), la lista
// se carga desde un archivo y el parte se envía con Gmail.
//
// Este archivo solo arranca la app. El resto está en js/: estado.js (estado compartido, navegación
// y guardado), vista-*.js (pantallas), campos.js (piezas de formulario), eventos.js (botones y
// formularios), validaciones.js (lo que falta para cerrar un parte) y modelo.js (datos del parte).

import * as db from './db.js';
import { hayServidor, SERVIDOR_URL } from './servidor.js';
import { iniciarFallos, registrarFallo, enviarFallos, cerrarSesionesPendientes } from './fallos.js';
import { limpiarFotosAntiguas } from './espacio.js';
import { anotarArranque, compartirActivo } from './compartidas.js';
import { entrarConPase } from './vista-compartidas.js';
import { esc } from './util.js';
import { CLAVE_PLAN } from './plan.js';
import { CLAVE_INCIDENCIAS } from './incidencias.js';
import { app, estado, sincronizar, refrescarVista, ir, guardarYa, rellenando } from './estado.js';
import { onInput, onChange, onSubmit, onClick } from './eventos.js';

export const APP_VERSION = '0.36.0';

// ---------- Arranque ----------

async function iniciar() {
  iniciarFallos(APP_VERSION);
  window.addEventListener('error', (ev) => registrarFallo('js', ev.message));
  window.addEventListener('unhandledrejection', (ev) => registrarFallo('js', (ev.reason && ev.reason.message) || ev.reason));
  enviarFallos();
  cerrarSesionesPendientes();
  if ('serviceWorker' in navigator) {
    const habiaVersion = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then((reg) => {
      // Buscar versión nueva también al volver a la app (Android la deja abierta en segundo plano).
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') reg.update().catch(() => {});
      });
    }).catch(() => {});
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (e.data && e.data.tipo === 'salida') refrescarVista();
    });
    // Cuando entra una versión nueva: se recarga sola, salvo a mitad de un parte, que avisa.
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!habiaVersion) return;   // primera instalación: no hace falta recargar
      if (estado.parte && rellenando()) avisoVersionNueva();
      else location.reload();
    });
  }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  window.addEventListener('online', () => {
    cerrarSesionesPendientes();
    if (estado.perfil && estado.perfil.token && estado.vista !== 'pin') sincronizar();
  });
  // Registro sin aprobar: al volver a la app se mira si ya lo han aprobado (y entonces baja la lista).
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && estado.vista === 'inicio' && estado.perfil && estado.perfil.token &&
      estado.perfil.cuenta === 'pendiente') sincronizar();
  });
  // Al irse a otra app (p. ej. a WhatsApp a compartir fotos) se guarda ya lo escrito: si al volver la
  // app se recarga, no se pierde lo de los últimos instantes (el guardado normal espera medio segundo).
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && estado.parte && estado.parte.estado === 'borrador' &&
      rellenando()) guardarYa().catch(() => {});
  });
  app.addEventListener('click', onClick);
  app.addEventListener('input', onInput);
  app.addEventListener('change', onChange);
  app.addEventListener('submit', onSubmit);
  try {
    estado.config = await db.kvGet('config');
    estado.perfil = await db.kvGet('perfil');
    estado.otros = (await db.kvGet('otros')) || [];
    estado.plan = (await db.kvGet(CLAVE_PLAN)) || null;   // plan del portal (js/plan.js)
    estado.incidencias = (await db.kvGet(CLAVE_INCIDENCIAS)) || null;
    await db.kvSet('servidorUrl', SERVIDOR_URL);   // el service worker la lee para enviar en segundo plano
  } catch (e) {
    app.innerHTML = `<p class="error">No se puede usar el almacenamiento del móvil: ${esc(e.message)}</p>`;
    return;
  }
  // ¿Este móvil ya tiene «Compartir → Partes LAV»? (marca ?i=2 del manifest; no cambia nada a la vista)
  try {
    await anotarArranque();
    estado.compartirActivo = await compartirActivo();   // la hoja de Galería se adapta a esto
  } catch (e) { registrarFallo('compartir', e.message); }
  // Antes de abrir ningún parte: fotos de partes enviados hace más de 30 días fuera del móvil.
  try { await limpiarFotosAntiguas(); } catch (e) { registrarFallo('limpieza', e.message); }
  // Con servidor hay que estar registrado: un perfil antiguo, sin registro, vuelve a la bienvenida.
  if (estado.perfil && (estado.perfil.token || !hayServidor())) {
    // Recién compartida una foto desde «Fotos de WhatsApp» (pase de 5 minutos): directa a su sitio, sin PIN.
    try { if (await entrarConPase()) return undefined; } catch (e) { registrarFallo('compartir', e.message); }
    return ir('pin');
  }
  if (hayServidor()) return ir('bienvenida');
  if (!estado.config) return ir('setup-datos');
  return ir('setup-capataz');
}

/** Barra fija arriba para actualizar sin perder nada de lo que se está escribiendo. */
function avisoVersionNueva() {
  if (document.getElementById('version-nueva')) return;
  const d = document.createElement('div');
  d.id = 'version-nueva';
  d.className = 'version-nueva';
  d.innerHTML = '<span>Hay una versión nueva de la app.</span><button class="btn mini">Actualizar</button>';
  d.querySelector('button').addEventListener('click', async () => {
    await guardarYa();
    location.reload();
  });
  document.body.append(d);
}

iniciar();
