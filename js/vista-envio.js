// Pantalla de envío de un parte cerrado: a la oficina por el servidor (con cola si no hay
// cobertura) o, como alternativa, por Gmail; y la corrección con una revisión nueva.

import * as db from './db.js';
import { prepararEnvioQueQuepa, compartir, archivosParaServidor } from './envio.js';
import { reducirFoto } from './fotos.js';
import { generarPDF } from './pdf.js';
import { registrarFallo } from './fallos.js';
import { quitarFotosQueFaltan, colaAtascada, HORAS_EMERGENCIA, migrarParte, vistaDeParte, correccionDe } from './modelo.js';
import { carpetaIncidencia, deLista, ponerAlDia, siguienteRev } from './incidencias.js';
import { actualizarIncidencias, incidenciaPorId, listaIncidencias } from './vista-incidencias.js';
import { procesarSalida, descartarDelMovil, rechazadoPorPeso, rehacerEntradaPesada } from './salida.js';
import { esc, uuid, isoLocal, fmtFecha, fmtFechaHora, toast, FORMATO1 } from './util.js';
import { estado, ir, render, guardarSiPuede, refrescarVista, registrarSync, sesionCaducada } from './estado.js';
import { avisoSesionCaducada } from './vista-acceso.js';
import { cabeceraParte, refParte } from './campos.js';
import { ultimoEnvio, textoCuenta } from './vista-inicio.js';
import { APP_VERSION } from './app.js';

// ---------- Envío ----------

export function vEnvio() {
  if (estado.perfil && estado.perfil.token) return vEnvioServidor();
  return vEnvioGmail();
}

const esHoja = (p) => p.tipo === 'INCIDENCIA';
const cabecera = (p) => (esHoja(p) ? cabeceraParte('inc-lista', 'Incidencias', refParte(p)) : cabeceraParte('ir-inicio', 'Inicio', refParte(p)));

export function resumenEnvio(p) {
  const envios = (p.envios || []).map((x) => (typeof x === 'string' ? fmtFechaHora(x) : fmtFechaHora(x.recibido || x.fecha)));
  return `
      <p>${esHoja(p) ? 'Visita' : 'Jornada'} del ${fmtFecha(p.fecha)}${p.nocturna ? ' (nocturna)' : ''} · ${textoCuenta(p)} · ${p.personal.length} persona(s)${(p.formato1 || []).length ? ` · ${esc(FORMATO1.toLowerCase())}: ${p.formato1.length} foto(s)` : ''}</p>
      <p><small>Cerrado en el móvil: ${fmtFechaHora(p.cierre)}${envios.length ? `<br>Envíos: ${envios.join(', ')}` : ''}</small></p>
      ${p.fotosBorradas ? `<p class="nota">Las fotos se borraron de este móvil el ${fmtFechaHora(p.fotosBorradas)} para dejar sitio (la oficina las tiene). El PDF sale sin el anexo de fotos.</p>` : ''}`;
}

export function seccionCorregir(p = estado.parte) {
  return `
    <section class="tarjeta">
      <h2>¿Hay algo mal?</h2>
      <p class="nota">Puedes corregirlo: se crea una copia para editar y, al enviarla, la oficina guarda las dos versiones.</p>
      <button class="btn secundario" data-action="corregir">Corregir ${esHoja(p) ? 'la visita' : 'el parte'}</button>
    </section>`;
}

export function vEnvioServidor() {
  const p = estado.parte;
  const e = estado.envio || {};
  const enviando = estado.enviando.has(p.id);
  let tarjeta;
  if (p.estado === 'enviado') {
    tarjeta = `
    <section class="tarjeta ok">
      <h2>${p.porGmail ? 'Enviado por Gmail ✓' : 'Recibido en la oficina ✓'}</h2>
      <p><strong>${fmtFechaHora(p.recibido || ultimoEnvio(p))}</strong></p>
      ${p.porGmail ? '<p class="nota">Comprueba en Gmail (Enviados) que ha salido.</p>' : ''}
      ${resumenEnvio(p)}
    </section>`;
  } else if (p.estado === 'en-cola') {
    const caducada = sesionCaducada([p]);
    const atascado = colaAtascada(p) && !esHoja(p);   // por Gmail, el servidor no se enteraría de la visita
    tarjeta = `
    <section class="tarjeta pendiente">
      <h2>${p.errorEnvio || caducada ? 'No se ha podido enviar' : 'Enviando…'}</h2>
      ${caducada ? avisoSesionCaducada([p]) : `<p>${p.errorEnvio ? esc(p.errorEnvio) : 'Si no hay cobertura, se enviará solo en cuanto vuelva, aunque cierres la app.'}</p>`}
      ${e.error ? `<p class="error">${esc(e.error)}</p>` : ''}
      ${resumenEnvio(p)}
      ${caducada ? '' : '<button class="btn primario" data-action="reintentar-salida">Intentarlo ahora</button>'}
      ${atascado ? `<p class="error">Lleva más de ${HORAS_EMERGENCIA} horas sin llegar a la oficina.</p>
      <button class="btn primario grande" data-action="enviar-gmail" ${e.listo ? '' : 'disabled'}>Enviar por Gmail (emergencia)</button>` : ''}
    </section>`;
  } else {
    tarjeta = `
    <section class="tarjeta pendiente">
      <h2>Cerrado · falta enviarlo</h2>
      ${resumenEnvio(p)}
      ${e.error ? `<p class="error">${esc(e.error)}</p><button class="btn secundario" data-action="reintentar-envio">Reintentar</button>` : ''}
      <button class="btn primario grande" data-action="enviar" ${e.listo && !enviando ? '' : 'disabled'}>${enviando ? 'Enviando…' : e.listo ? 'Enviar a la oficina' : (e.error ? 'No se ha podido preparar' : 'Preparando…')}</button>
    </section>`;
  }
  return `
  ${cabecera(p)}
  <main class="contenido">
    ${tarjeta}
    <section class="tarjeta">
      <button class="btn secundario" data-action="ver-pdf" ${e.listo ? '' : 'disabled'}>Ver el PDF</button>
      ${p.estado !== 'enviado' && !esHoja(p) && !colaAtascada(p) ? `<button class="btn enlace" data-action="enviar-gmail" ${e.listo && !enviando ? '' : 'disabled'}>¿No funciona el envío? Mandarlo por Gmail</button>` : ''}
    </section>
    ${seccionCorregir()}
    ${p.estado !== 'enviado' ? seccionDescartar() : ''}
  </main>`;
}

/** Para partes cerrados o en cola que no deben llegar a la oficina (pruebas, repetidos). */
export function seccionDescartar() {
  return `
    <section class="tarjeta">
      <h2>¿No hay que enviarlo?</h2>
      <p class="nota">Si es una prueba o está repetido, puedes quitarlo de este móvil. No llegará a la oficina.</p>
      <button class="btn peligro-texto" data-action="descartar-parte" ${estado.enviando.has(estado.parte.id) ? 'disabled' : ''}>Descartar este parte</button>
    </section>`;
}

export async function descartarParte() {
  const p = estado.parte;
  if (!p || p.estado === 'enviado' || estado.enviando.has(p.id)) return;
  if (!confirm(`¿Descartar el parte ${p.ref}${p.rev > 1 ? ` rev. ${p.rev}` : ''} y sus fotos? No se enviará a la oficina y no se puede deshacer.`)) return;
  // Puede haber llegado mientras tanto (el service worker envía en segundo plano).
  const guardado = await db.getParte(p.id);
  if (guardado && guardado.estado === 'enviado') { estado.parte = guardado; render(); toast('Ya había llegado a la oficina: no se descarta.', 5000); return; }
  await descartarDelMovil(p.id);
  estado.parte = null;
  ir('inicio');
  toast('Parte descartado', 3000);
}

/**
 * Mete el parte en la cola y la procesa. Un parte solo puede tener una entrada: el servidor reconoce
 * los repetidos por el id de la entrada, así que dos entradas serían dos partes en la oficina.
 */
export async function enviarServidor() {
  const p = estado.parte;
  const e = estado.envio;
  if (!e || !e.listo || estado.enviando.has(p.id)) return;
  estado.enviando.add(p.id);
  render();
  let enCola = false;
  try {
    enCola = await meterEnCola(p, e);
  } catch (err) {
    console.error(err);
    registrarFallo('envio', `cola: ${(err && err.name) || 'Error'}: ${(err && err.message) || err}`);
    toast(err && err.name === 'QuotaExceededError'
      ? 'No se ha podido enviar: no hay espacio en el móvil. Libera espacio y vuelve a pulsar Enviar.'
      : 'No se ha podido preparar el envío. Vuelve a pulsar Enviar.', 7000);
  } finally {
    estado.enviando.delete(p.id);
  }
  await refrescarVista().catch(() => render());   // con lo guardado: puede haber salido ya de la pantalla del parte
  if (!enCola) return;
  registrarSync();
  await procesarYMostrar(p.id);
}

/** Devuelve si queda algo por enviar (false: ya había llegado a la oficina). */
async function meterEnCola(p, e) {
  // Puede estar ya en la cola (se cerró la app a medias) o haber llegado (lo envía el service worker).
  let entrada = (await db.listarSalida()).find((x) => x.parteId === p.id);
  if (!entrada) {
    const archivos = await archivosParaServidor(e);
    if (((await db.getParte(p.id)) || {}).estado === 'enviado') return false;
    entrada = { id: uuid(), parteId: p.id, creado: isoLocal(), datos: { ref: p.ref, asunto: e.asunto, cuerpo: e.cuerpo, archivos } };
    await db.putSalida(entrada);
  }
  // Se guarda este parte, no el que esté abierto ahora: el capataz ha podido cambiar de pantalla.
  const g = (await db.getParte(p.id)) || p;
  if (g.estado === 'enviado') return false;
  Object.assign(g, { estado: 'en-cola', enCola: entrada.creado, modificado: isoLocal() });
  delete g.errorEnvio;
  await db.putParte(g);
  return true;
}

/** Procesa la cola y avisa de cómo ha ido con el parte abierto. */
export async function procesarYMostrar(parteId) {
  await procesarSalida();
  const p = await db.getParte(parteId);
  if (p && estado.parte && estado.parte.id === parteId) {
    estado.parte = p;
    render();
    if (p.estado === 'enviado') toast('Recibido en la oficina ✓', 4000);
    else if (p.errorEnvio) toast(`No se ha podido enviar: ${p.errorEnvio}`, 6000);
    else toast('Sin cobertura: se enviará solo en cuanto vuelva.', 5000);
    if (esHoja(p) && p.estado === 'enviado') actualizarIncidencias().catch(() => {});
  } else if (estado.vista !== 'envio') {
    await refrescarVista();   // ya no está en el parte: que Inicio diga cómo ha ido
  }
}

/** Envío alternativo con Gmail. Si estaba en la cola automática, lo quita para no mandarlo dos veces. */
export async function enviarPorGmail() {
  let p = estado.parte;
  if (estado.enviando.has(p.id)) return;
  // Puede haber llegado mientras tanto (el service worker envía en segundo plano).
  const guardado = await db.getParte(p.id);
  if (guardado && guardado.estado === 'enviado') { estado.parte = guardado; render(); toast('Ya ha llegado a la oficina ✓', 4000); return; }
  const cola = (await db.listarSalida()).filter((x) => x.parteId === p.id);
  if (cola.length && !confirm('Se quitará de la cola de envío automático y lo mandarás tú con Gmail. ¿Seguir?')) return;
  if (!estado.parte || estado.parte.id !== p.id) return;
  p = estado.parte;   // una sincronización ha podido volver a leerlo
  if (cola.length) {
    // Primero el parte: «en cola» sin su entrada no se enviaría nunca.
    const { errorEnvio } = p;
    p.estado = 'cerrado';
    delete p.errorEnvio;
    if (!await guardarSiPuede()) { Object.assign(p, { estado: 'en-cola', ...(errorEnvio ? { errorEnvio } : {}) }); return; }
  }
  for (const x of cola) await db.borrarSalida(x.id);
  await enviar();
}

export function vEnvioGmail() {
  const p = estado.parte;
  const e = estado.envio || {};
  const dest = (estado.config && estado.config.destinatario) || '';
  const enviado = p.estado === 'enviado';
  return `
  ${cabeceraParte('ir-inicio', 'Inicio', refParte(p))}
  <main class="contenido">
    <section class="tarjeta ${enviado ? 'ok' : 'pendiente'}">
      <h2>${enviado ? 'Enviado ✓' : 'Cerrado · falta enviarlo'}</h2>
      ${resumenEnvio(p)}
    </section>

    ${p.fotosBorradas ? `<section class="tarjeta">
      <button class="btn secundario" data-action="ver-pdf" ${e.listo ? '' : 'disabled'}>Ver el PDF</button>
    </section>` : `<section class="tarjeta">
      <h2>${enviado ? 'Volver a enviarlo' : 'Cómo enviarlo'}</h2>
      <ol class="pasos">
        <li>Pulsa <strong>Enviar por correo</strong>.</li>
        <li>Elige <strong>Gmail</strong>.</li>
        <li>En «Para» escribe ${dest ? `<strong>${esc(dest)}</strong> (ya está copiada: mantén pulsado y pega)` : 'la dirección de correo de la oficina (en pruebas, tu propio correo de Rover)'}.</li>
        <li>Pulsa enviar ➤. Si no hay cobertura, Gmail lo mandará solo cuando vuelva.</li>
      </ol>
      ${e.error ? `<p class="error">${esc(e.error)}</p><button class="btn secundario" data-action="reintentar-envio">Reintentar</button>` : ''}
      <button class="btn primario grande" data-action="enviar" ${e.listo ? '' : 'disabled'}>${e.listo ? 'Enviar por correo' : (e.error ? 'No se ha podido preparar' : 'Preparando…')}</button>
      <button class="btn secundario" data-action="ver-pdf" ${e.listo ? '' : 'disabled'}>Ver el PDF</button>
    </section>`}
    ${seccionCorregir()}
    ${enviado ? '' : seccionDescartar()}
  </main>`;
}

export async function prepararEnvioActual() {
  let p = estado.parte;
  // Se compara por id: al acabar de enviar otro parte, refrescarVista vuelve a leer este y es otro objeto.
  const sigue = () => Boolean(estado.parte && estado.parte.id === p.id);
  estado.envio = { listo: false };
  render();
  try {
    // Sin fotos en el móvil ya no se puede volver a mandar: solo se puede ver el PDF, sin anexo.
    // Si no cabe en el correo, las fotos se reducen solas (prepararEnvioQueQuepa).
    const r = p.fotosBorradas ? { pdf: await generarPDF(p, estado.config, APP_VERSION) } : await prepararEnvioQueQuepa(p, estado.config, async (id) => {
      const f = await db.getFoto(id);
      return f && f.blob;
    }, APP_VERSION, reducirFoto);
    if (!sigue()) return;
    p = estado.parte;
    estado.envio = { listo: true, ...r };
    if (await rehacerColaPesada(p, estado.envio)) return;
    // Una hoja de incidencia sale sola: «Enviar» ya se ha pulsado en ella. Sin pintar antes el botón, no hay dos envíos.
    if (estado.enviarSolo === p.id && p.estado === 'cerrado') { estado.enviarSolo = null; await enviarServidor(); return; }
  } catch (e) {
    console.error(e);
    if (!sigue()) return;
    estado.enviarSolo = null;
    estado.envio = { listo: false, error: e.message };
  }
  if (estado.vista === 'envio') render();
}

/**
 * Partes que ya estaban en la cola y el servidor rechazó por peso (hasta la 0.33.0 no se reducían
 * las fotos): se cambia lo que lleva su entrada de la cola por el envío recién preparado, que ya
 * cabe, y se vuelve a intentar. Mismo envioId: si el primero hubiera llegado, el servidor no lo repite.
 * Devuelve true si lo ha hecho.
 */
async function rehacerColaPesada(p, e) {
  if (!rechazadoPorPeso(p) || !e || !e.listo || !e.archivos) return false;
  const archivos = await archivosParaServidor(e);
  if (!await rehacerEntradaPesada(p.id, { ref: p.ref, asunto: e.asunto, cuerpo: e.cuerpo, archivos })) return false;
  delete p.errorEnvio;
  render();
  toast('Fotos reducidas para que quepa en el correo. Enviando…', 4000);
  registrarSync();
  await procesarYMostrar(p.id);
  return true;
}

export async function enviar() {
  let p = estado.parte;
  const e = estado.envio;
  if (!e || !e.listo) return;
  const dest = estado.config && estado.config.destinatario;
  if (dest && navigator.clipboard) { try { await navigator.clipboard.writeText(dest); } catch { /* sin portapapeles */ } }
  try {
    const modo = await compartir({ ...e, cuerpo: e.cuerpoGmail || e.cuerpo });
    if (modo === 'compartido') {
      if (estado.parte && estado.parte.id === p.id) p = estado.parte;   // con Gmail abierto se ha podido sincronizar
      p.envios = (p.envios || []).concat([isoLocal()]);
      p.estado = 'enviado';
      p.porGmail = true;
      const guardado = await guardarSiPuede();
      render();
      if (!guardado) return;   // el aviso ya ha salido
      // Por Gmail solo van los 3 adjuntos de siempre (Android falla al compartir muchos de golpe).
      toast((e.drp || []).length ? 'Listo. Los registros DRP no van por Gmail: mándalos aparte a la oficina.'
        : 'Listo. Comprueba que Gmail lo ha enviado.', (e.drp || []).length ? 7000 : 4000);
    } else {
      toast('Este dispositivo no puede compartir: se han descargado los archivos.', 4000);
    }
  } catch (err) {
    if (err && err.name === 'AbortError') toast('Envío cancelado');
    else toast(`No se ha podido compartir: ${err.message}`, 5000);
  }
}

let corrigiendo = false;

export async function corregir() {
  if (corrigiendo) return;   // un segundo toque no hace otra copia
  corrigiendo = true;
  try { await hacerCorreccion(); } finally { corrigiendo = false; }
}

async function hacerCorreccion() {
  const abierto = estado.parte;
  const sigue = () => Boolean(estado.parte && estado.parte.id === abierto.id);
  let p = abierto;   // del que se copia
  let rev = p.rev + 1;
  if (esHoja(p)) {
    if (!confirm('Se creará una copia para corregir. El parte ya cerrado no se borra. ¿Seguir?')) return;
  } else {
    const c = correccionDe(await db.listarPartes(), p);
    if (!sigue()) return;
    if (c.empezada) { await seguirCorreccion(c.empezada, c.rev); return; }
    if (!confirm(c.ultima.id === p.id ? 'Se creará una copia para corregir. El parte ya cerrado no se borra. ¿Seguir?'
      : `Este parte ya tiene una corrección (rev. ${c.ultima.rev}). La copia para corregir se hará desde esa, que es la última. ¿Seguir?`)) return;
    p = c.ultima;
    rev = c.rev;
  }
  const partes = esHoja(p) ? await db.listarPartes() : [];
  // Una sola corrección a la vez de cada visita: si hay una empezada, se sigue con ella.
  const empezada = partes.find((x) => esHoja(x) && x.estado === 'borrador' && x.visita.id === p.visita.id);
  if (empezada) { estado.parte = empezada; await ir('incidencia'); return; }
  const nuevo = structuredClone(p);
  Object.assign(nuevo, {
    id: uuid(), rev, rectificaA: { id: p.id, rev: p.rev, cierre: p.cierre },
    estado: 'borrador', cierre: null, envios: [], creado: isoLocal(),
  });
  delete nuevo.recibido;
  delete nuevo.errorEnvio;
  delete nuevo.enCola;
  delete nuevo.porGmail;
  if (esHoja(nuevo)) {
    // Misma visita y misma carpeta; los datos fijos, los de ahora (otro ha podido corregirlos).
    const inc = incidenciaPorId(p.incidencia.id);
    nuevo.rev = Math.max(nuevo.rev, siguienteRev(listaIncidencias(), partes, p.visita.id));
    // Si la primera no llegó a la oficina, todavía se puede cambiar todo (también el número).
    const nueva = Boolean(p.incidencia.nueva && p.estado !== 'enviado' && !inc);
    nuevo.incidencia = { ...p.incidencia, ...(inc ? deLista(inc) : {}), nueva, editaFijos: false, fijosAntes: '', carpeta: nueva ? '' : carpetaIncidencia(p) };
    ponerAlDia(nuevo);
  }
  // La revisión es un borrador: si el original es de una versión antigua, se pone al día.
  migrarParte(nuevo);
  // Las fotos que sigan en el móvil se copian; las borradas por antiguas se quitan del parte nuevo
  // y la app pedirá fotos nuevas al cerrarlo.
  const existe = new Set();
  const deshacer = async () => { for (const id of existe) await db.borrarFoto(id).catch(() => {}); };
  try {
    for (const f of [...nuevo.trabajos.flatMap((t) => t.fotos), ...(nuevo.formato1 || []), ...(nuevo.drp || [])]) {
      const reg = await db.getFoto(f.id);
      if (!reg) continue;
      const id = uuid();
      await db.putFoto({ id, parteId: nuevo.id, blob: reg.blob });
      f.id = id;
      existe.add(id);
    }
  } catch (e) {
    console.error(e);
    registrarFallo('corregir', `fotos: ${(e && e.name) || 'Error'}: ${(e && e.message) || e}`);
    await deshacer();
    toast(e && e.name === 'QuotaExceededError'
      ? 'No se ha creado la corrección: no hay espacio en el móvil para copiar las fotos. Libera espacio y vuelve a pulsar Corregir.'
      : 'No se ha podido crear la corrección. Vuelve a pulsar Corregir.', 7000);
    return;
  }
  if (!sigue()) { await deshacer(); return; }   // ha salido del parte mientras se copiaban
  const drpAntes = (nuevo.drp || []).length;
  const quitadas = quitarFotosQueFaltan(nuevo, existe);
  const drpQuitados = drpAntes - (nuevo.drp || []).length;
  delete nuevo.fotosBorradas;
  estado.parte = nuevo;
  if (!await guardarSiPuede()) {   // no se ha creado: se sigue en el original
    estado.parte = abierto;
    estado.sinGuardar = false;
    await deshacer();
    return;
  }
  ir(vistaDeParte(nuevo));
  const avisos = [
    ...(quitadas > drpQuitados ? [`Las fotos de este parte ya no estaban en el móvil (${quitadas - drpQuitados}). Haz o elige fotos nuevas.`] : []),
    ...(drpQuitados ? [`Los registros DRP ya no estaban en el móvil (${drpQuitados}). Vuelve a añadirlos si hacen falta.`] : []),
  ];
  if (avisos.length) toast(avisos.join(' '), 6000);
}

/** Ya había una corrección empezada: se sigue con ella, sin crear otra. */
async function seguirCorreccion(empezada, rev) {
  if (empezada.rev !== rev) {   // de versiones anteriores: su número ya lo tiene otra revisión
    empezada.rev = rev;
    try { await db.putParte(empezada); } catch (e) { console.error(e); }   // se vuelve a guardar al salir del parte
  }
  estado.parte = empezada;
  await ir(vistaDeParte(empezada));
  toast(`Ya tenías empezada la corrección (rev. ${rev}). Sigue con ella.`, 5000);
}
