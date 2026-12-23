// Núcleo de la app: el estado compartido por todas las pantallas, la navegación (ir/render),
// el guardado del parte abierto, la sincronización con el servidor y la lista de la oficina.
// Las vistas y este módulo se importan entre sí: aquí nada las usa al cargar, solo dentro de funciones.

import * as db from './db.js';
import { api, alCaducarSesion, SESION_NO_VALIDA } from './servidor.js';
import { procesarSalida } from './salida.js';
import { enviarFallos, registrarFallo } from './fallos.js';
import { descargarPlan, idsUsadosEnOtros, CLAVE_PLAN } from './plan.js';
import { esc, isoLocal, normaliza, debounce, toast } from './util.js';
import { MAQUINAS_VIA_PROVISIONALES, MEDIDAS_PROVISIONALES, persona, claveContador, CLAVE_DONDE, volverA } from './modelo.js';
import {
  vBienvenida, vRegEmail, vRegCodigo, vRegNombre, vRegPin, vLogin, vRecEmail, vRecPin, vSetupDatos,
  vSetupCapataz, vSetupPin, vPin, vReentrar,
} from './vista-acceso.js';
import { vInicio } from './vista-inicio.js';
import { vParte, pintarResultados } from './vista-parte.js';
import { vTrabajo, cargarMiniaturas, liberarFotos } from './vista-trabajo.js';
import { pintarCasos } from './vista-herbicida.js';
import { vEnvio, prepararEnvioActual } from './vista-envio.js';
import { vIncidencias, vIncidenciaVer, actualizarIncidencias } from './vista-incidencias.js';
import { vIncidencia } from './vista-incidencia.js';
import { leerCompartidas } from './compartidas.js';
import { abrirCompartidas, cerrarCompartidas, avisarDescartadas } from './vista-compartidas.js';

export const app = document.getElementById('app');

export const estado = {
  vista: 'cargando',
  config: null,          // lista de la oficina
  perfil: null,          // { capataz, pin: { salt, hash, iter } } + con registro: { email, token, cuenta }
  reg: {},               // datos del registro en curso: { email, codigo, texto (lo escrito), nombre (el de la lista) }
  tokenCaducado: '',     // última sesión que el servidor ha dado por no válida (ver sesionCaducada)
  otros: [],             // personas añadidas a mano, para no reescribirlas
  lista: [],             // partes (pantalla de inicio)
  parte: null,           // parte abierto
  trabajoIdx: null,
  busqueda: '',
  otroAbierto: false,
  errores: [],
  sinGuardar: false,     // el último guardado del parte ha fallado (móvil lleno…): se avisa hasta que vaya bien
  menu: false,
  fotoVista: null,
  fotoPendiente: null,
  procesando: '',
  envio: null,
  setupCapataz: '',
  cambiandoPin: false,
  preguntaOtro: false,   // «¿Has hecho otro trabajo?» al terminar el último trabajo
  preguntaExtras: false, // «¿Ha habido horas extra?» al cerrar el parte
  repetir: null,         // «¿Empezar igual que el último parte?» al crear un INFRA, SUPER o HERBICIDA
  avisoCopia: '',        // aviso en el parte recién copiado del anterior
  nCompartidas: 0,       // fotos compartidas desde WhatsApp esperando a que se coloquen (aviso en Inicio)
  compartidas: null,     // hoja abierta para colocarlas: { destinos, elegido, miniaturas }
  compartirActivo: false, // este móvil ya tiene «Compartir → Partes LAV» (se lee al arrancar, ver app.js)
  origenFoto: null,      // hoja «¿De dónde es la foto?» al tocar Galería: { modo, paso, pendiente }
  verCasos: false,       // HERBICIDA: la pantalla del parte enseña la lista de casos SIOS
  buscaSios: '',         // lo escrito en el buscador de esa lista
  plan: null,            // plan del portal guardado en el móvil (kv «planDia», js/plan.js)
  planUsados: new Set(), // ids del plan ya puestos en otros partes del mismo día (se calcula al abrir el parte)
  planUsadosDe: '',      // parte, fecha y plan para los que se calculó planUsados
  hojaPlan: false,       // hoja «Añadir trabajo» con lo planificado que queda
  incidencias: null,     // lista guardada de incidencias (kv «incidencias», js/incidencias.js)
  incidenciasAlDia: false, // la lista se ha bajado en este rato (no es solo la guardada)
  incSel: null,          // incidencia abierta en su ficha
  incCapa: null,         // hoja encima de las pantallas de incidencias: { c: 'tipo' | 'anteriores' | 'repetida', id }
  incIntento: false,     // ya se ha pulsado Enviar: se enseña la lista de lo que falta
  enviando: new Set(),   // ids de los partes que se están metiendo en la cola: un segundo toque no los mete otra vez
  enviarSolo: null,      // id de la hoja que se manda sola en cuanto esté preparada
  avisoPlan: [],         // avisos al rellenar un trabajo desde el plan (salen arriba de su ficha)
};
export const urls = new Map();   // id de foto → URL para las miniaturas

/**
 * Tras desbloquear con el PIN: inicio y, si hay registro, sincroniza con el servidor. Si han llegado
 * fotos compartidas desde WhatsApp, se abre directamente la hoja para colocarlas.
 */
export async function entrarApp() {
  // Si el móvil recargó la app con un borrador abierto, se vuelve a él (sin fotos compartidas esperando).
  let volver = null;
  try {
    estado.nCompartidas = (await leerCompartidas()).length;
    const donde = await db.kvGet(CLAVE_DONDE);
    if (donde && !estado.nCompartidas) {
      const p = await db.getParte(donde.parteId);
      volver = volverA(donde, p);
      if (volver) { estado.parte = p; estado.trabajoIdx = volver.trabajoIdx; }
    }
  } catch { volver = null; }
  if (volver) await ir(volver.vista);
  else await ir('inicio');
  if (estado.perfil && estado.perfil.token) sincronizar();
  await avisarDescartadas().catch(() => {});
  if (estado.nCompartidas) await abrirCompartidas();
}

/**
 * Actualiza la lista de la oficina y el estado de la cuenta, y envía lo que esté en cola.
 * Devuelve true si se ha descargado la lista.
 */
export async function sincronizar({ avisar = false, lista = true } = {}) {
  if (!estado.perfil || !estado.perfil.token) return false;
  let listaOk = false;
  if (lista) {
    try {
      await cargarConfigServidor();
      listaOk = true;
    } catch (e) {
      if (avisar || !e.red) toast(e.message, 5000);
      if (e.sesion) await refrescarVista();   // sale «Volver a entrar»; la cola espera (subirla ahora sería en balde)
      if (e.red || e.sesion) return false;
    }
  }
  const r = await procesarSalida();
  enviarFallos();
  // El plan del portal, después de la cola (que un portal lento no retrase un parte) y sin esperarlo:
  // corta a los 15 s, un solo intento, y si falla no se avisa (el parte se hace a mano).
  // No se vuelve a pintar la pantalla al llegar (cortaría lo que esté escribiendo): se ve al siguiente pintado.
  // Con lista: false (justo tras el primer «Entrar», que ya acaba de bajar la lista) también se pide.
  if (listaOk || !lista) {
    descargarPlan(estado.config, estado.perfil)
      .then(async () => { estado.plan = (await db.kvGet(CLAVE_PLAN)) || null; })
      .catch(() => {});
  }
  actualizarIncidencias().catch(() => {});   // tras la cola: la lista ya trae lo que acaba de salir
  if (r.enviados) toast(r.enviados === 1 ? 'Parte recibido en la oficina ✓' : `${r.enviados} partes recibidos en la oficina ✓`, 4000);
  refrescarVista();
  return listaOk;
}

alCaducarSesion((token) => {
  if (!token || token === estado.tokenCaducado) return;
  estado.tokenCaducado = token;
  if (estado.vista === 'inicio' && sesionCaducada()) render();
});

/**
 * ¿Hay que volver a escribir el PIN para enviar? Lo dice el servidor a cualquier petición o, si fue sw.js con
 * la app cerrada, el error que dejó en los partes en cola (`partes`).
 */
export function sesionCaducada(partes = []) {
  const token = estado.perfil && estado.perfil.token;
  return Boolean(token) && (token === estado.tokenCaducado ||
    partes.some((p) => p.estado === 'en-cola' && p.errorEnvio === SESION_NO_VALIDA));
}

/** Descarga la lista de la oficina; la respuesta trae también el estado de la cuenta. */
export async function cargarConfigServidor() {
  const r = await api('config', { token: estado.perfil.token });
  estado.config = r.config;
  await db.kvSet('config', r.config);
  // Tras reinstalar, el contador del móvil vuelve a 0: se sigue por el último número ya enviado.
  for (const [prefijo, n] of Object.entries(r.ultimos || {})) {
    const clave = claveContador(prefijo);
    if (Number(n) > ((await db.kvGet(clave)) || 0)) await db.kvSet(clave, Number(n));
  }
  const perfil = estado.perfil;
  if (r.estado && r.estado !== perfil.cuenta) {
    const aprobado = perfil.cuenta === 'pendiente' && r.estado === 'activo';
    perfil.cuenta = r.estado;
    await db.kvSet('perfil', perfil);
    if (aprobado) toast('La oficina ha aprobado tu registro ✓', 4000);
  }
}

/** Vuelve a pintar inicio o envío con los datos guardados (p. ej. tras un envío en segundo plano). */
export async function refrescarVista() {
  if (['inicio', 'incidencias', 'incidencia-ver'].includes(estado.vista)) {
    estado.lista = await db.listarPartes();
    render();
  } else if (estado.vista === 'envio' && estado.parte) {
    const p = await db.getParte(estado.parte.id);
    // Mientras se leía ha podido salir de aquí o abrir otro.
    if (p && estado.vista === 'envio' && estado.parte && estado.parte.id === p.id) { estado.parte = p; render(); }
  }
}

export function registrarSync() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.ready
    .then((reg) => (reg.sync ? reg.sync.register('partes-salida') : null))
    .catch(() => {});
}

/** Pantallas en las que se rellena un borrador: al salir se guarda y no se recarga la app encima. */
export const rellenando = (vista = estado.vista) => ['parte', 'trabajo', 'incidencia'].includes(vista);

/** Cambia de pantalla. Devuelve false si no se ha podido guardar el parte y el capataz prefiere quedarse. */
export async function ir(vista) {
  if (estado.parte && rellenando() && !await guardarSiPuede() && !rellenando(vista)) {
    // Entre las pantallas del mismo parte no se pierde nada; al salir de él, sí.
    if (!confirm('No se han podido guardar los últimos cambios. ¿Salir y perderlos?')) return false;
    estado.sinGuardar = false;
  }
  if (vista === 'inicio' || vista === 'incidencias' || vista === 'incidencia-ver') {
    estado.parte = null;
    estado.sinGuardar = false;   // era de ese parte
    estado.envio = null;
    estado.avisoCopia = '';
    liberarFotos();
    estado.lista = await db.listarPartes();
    try { estado.nCompartidas = (await leerCompartidas()).length; } catch { estado.nCompartidas = 0; }
  }
  // Plan del portal: qué ids ya están en otros partes del mismo día (solo si hay plan para ese día). Los
  // otros partes no cambian mientras se está dentro de este: se calcula al entrar en él (o si cambia la fecha).
  if ((vista === 'parte' || vista === 'trabajo') && estado.parte) {
    const p = estado.parte;
    const clave = `${p.id}|${p.fecha}|${estado.plan ? estado.plan.descargado : ''}`;
    if (estado.planUsadosDe !== clave) {
      const dia = estado.plan && estado.plan.dias && estado.plan.dias[p.fecha];
      estado.planUsados = Array.isArray(dia) && dia.length && (p.tipo === 'INFRA' || p.tipo === 'SUPER')
        ? idsUsadosEnOtros(await db.listarPartes(), p) : new Set();
      estado.planUsadosDe = clave;
    }
  } else {
    estado.planUsadosDe = '';
  }
  if (vista === 'incidencia') estado.trabajoIdx = 0;   // sus fotos van en trabajos[0]
  estado.incCapa = null;
  estado.incIntento = false;
  if (vista !== 'trabajo') estado.avisoPlan = [];
  estado.hojaPlan = false;
  if (estado.compartidas) cerrarCompartidas(false);
  if (vista !== 'parte') {
    estado.busqueda = '';
    estado.otroAbierto = false;
  }
  // HERBICIDA: la ficha de un caso vuelve («‹ Casos») a la lista de casos; al salir del parte se cierra.
  if (vista === 'trabajo' && estado.parte && estado.parte.tipo === 'HERBICIDA') estado.verCasos = true;
  if (vista !== 'parte' && vista !== 'trabajo') { estado.verCasos = false; estado.buscaSios = ''; }
  estado.vista = vista;
  estado.errores = [];
  estado.menu = false;
  estado.fotoVista = null;
  estado.preguntaOtro = false;
  estado.preguntaExtras = false;
  estado.eligeMaquina = false;
  estado.repetir = null;
  estado.origenFoto = null;
  render();
  window.scrollTo(0, 0);
  if (vista === 'envio') prepararEnvioActual();
  if (vista === 'incidencias') actualizarIncidencias().catch(() => {});
  apuntarDonde(vista);
  return true;
}

/** Apunta el borrador abierto para volver a él tras el PIN (ver volverA en modelo.js). El PIN no lo borra. */
function apuntarDonde(vista) {
  if (vista === 'pin') return;
  const p = estado.parte;
  const donde = p && p.estado === 'borrador' && rellenando(vista)
    ? { parteId: p.id, vista, trabajoIdx: vista === 'trabajo' ? estado.trabajoIdx : null, hora: Date.now() } : null;
  db.kvSet(CLAVE_DONDE, donde).catch(() => {});
}

export function render() {
  const vistas = {
    bienvenida: vBienvenida, 'reg-email': vRegEmail, 'reg-codigo': vRegCodigo, 'reg-nombre': vRegNombre,
    'reg-pin': vRegPin, login: vLogin, 'rec-email': vRecEmail, 'rec-pin': vRecPin,
    'setup-datos': vSetupDatos, 'setup-capataz': vSetupCapataz, 'setup-pin': vSetupPin, pin: vPin, reentrar: vReentrar,
    inicio: vInicio, parte: vParte, trabajo: vTrabajo, envio: vEnvio,
    incidencias: vIncidencias, 'incidencia-ver': vIncidenciaVer, incidencia: vIncidencia,
  };
  const y = window.scrollY;
  app.innerHTML = (vistas[estado.vista] || (() => '<p class="cargando">Cargando…</p>'))() +
    (estado.procesando ? `<div class="capa centro"><div class="hoja pequena"><div class="girando"></div><p>${esc(estado.procesando)}</p></div></div>` : '');
  window.scrollTo(0, y);
  document.body.classList.toggle('sin-scroll',
    Boolean(estado.menu || estado.incCapa || estado.eligeMaquina || estado.repetir || estado.compartidas || estado.origenFoto || estado.fotoVista || estado.preguntaOtro || estado.preguntaExtras || estado.hojaPlan || estado.errores.length || estado.procesando));
  pintarResultados();
  pintarCasos();
  cargarMiniaturas();
  const auto = app.querySelector('[data-autofocus]');
  if (auto) auto.focus();
}

/**
 * Guarda el parte abierto. Si no se puede (móvil lleno, base de datos cortada) avisa y lanza el error,
 * para que quien la llama no siga como si estuviera guardado. Con `repetido`, solo avisa la primera vez.
 */
export async function guardarYa({ repetido = false } = {}) {
  if (!estado.parte) return;
  estado.parte.modificado = isoLocal();
  try {
    await db.putParte(estado.parte);
  } catch (e) {
    if (!repetido || !estado.sinGuardar) {
      toast(e && e.name === 'QuotaExceededError'
        ? 'No se ha guardado: no hay espacio en el móvil. Libera espacio sin cerrar la app.'
        : 'No se ha podido guardar. No cierres la app: se volverá a intentar con el próximo cambio.', 7000);
    }
    estado.sinGuardar = true;
    pintarGuardado(textoGuardado());
    registrarFallo('guardar', `${(e && e.name) || 'Error'}: ${(e && e.message) || e}`);
    throw e;
  }
  estado.sinGuardar = false;
  pintarGuardado('Guardado ✓');
}
const pintarGuardado = (t) => { const g = document.getElementById('guardado'); if (g) g.textContent = t; };
/** Rótulo de la cabecera al pintarla: vacío, salvo que haya cambios sin guardar. */
export const textoGuardado = () => (estado.sinGuardar ? '⚠ Sin guardar' : '');

/** Como guardarYa, pero sin lanzar error (el aviso ya ha salido): devuelve si se ha guardado. */
export const guardarSiPuede = (op) => guardarYa(op).then(() => true, () => false);
export const guardarPronto = debounce(() => guardarSiPuede({ repetido: true }), 500);

export const maquinasDeVia = () => maquinasViaCfg().filter((c) => (c.parte || 'via') === 'via');

export function maquinasViaCfg() {
  const l = (estado.config && estado.config.maquinasVia) || [];
  return l.length ? l : MAQUINAS_VIA_PROVISIONALES;
}

/** Personal para los desplegables: el de maquinaria de la hoja o, mientras no haya, la lista general. */
export function personalMaqCfg() {
  const c = estado.config || {};
  return (c.personalMaquinaria && c.personalMaquinaria.length ? c.personalMaquinaria : c.trabajadores) || [];
}

export function catalogo() {
  const base = ((estado.config && estado.config.trabajadores) || []).map((x) => ({ ...x, otro: false }));
  const vistos = new Set(base.map((x) => normaliza(x.nombre)));
  return base.concat(estado.otros.filter((x) => !vistos.has(normaliza(x.nombre))).map((x) => ({ ...x, otro: true })));
}

export function capatazComoPersona() {
  const n = normaliza(estado.perfil.capataz);
  const t = ((estado.config && estado.config.trabajadores) || []).find((x) => normaliza(x.nombre) === n);
  return persona(t || { nombre: estado.perfil.capataz, categoria: 'Capataz' });
}

export function equiposCfg(lista) {
  const c = estado.config || {};
  // Lista de un servidor anterior a v0.6.0: lo que traía como «vehiculos» eran las máquinas.
  if (!c.maquinas) return lista === 'maquinas' ? (c.vehiculos || []) : [];
  return c[lista] || [];
}

/** Posición en la lista de la oficina del equipo elegido (-1 si es «otro» o no está). */
export function indiceEquipo(lista, x) {
  if (x.otro || !x.descripcion) return -1;
  return equiposCfg(lista).findIndex((c) => c.descripcion === x.descripcion && (c.matricula || '') === (x.matricula || ''));
}

export function medidasCfg() {
  const m = estado.config && estado.config.antiincendios;
  return m && m.length ? m : MEDIDAS_PROVISIONALES;
}

export function motivosCfg(tipo) {
  const m = (estado.config && estado.config.motivos) || {};
  return m[tipo === 'INFRA' ? 'infra' : 'super'] || [];
}
