// Incidencias: datos, reglas y lista guardada en el móvil. Sin pantalla ni estado.
//
// Una incidencia son varias visitas. Cada visita es una «hoja» que se guarda en la tabla `partes` con
// tipo INCIDENCIA, para usar la misma cola, las mismas fotos y la misma copia que un parte:
//   p.fecha, p.personal            fecha de la visita y personas
//   p.trabajos[0].fotos            sus fotos y las de los impresos en papel
//   p.incidencia                   { id, numero, anio, tipo, fijos, nueva, distinta, editaFijos, fijosAntes, carpeta }
//   p.visita                       lo que se rellena en esta visita
// Lo que se manda al servidor sale de datosIncidencia (contrato en docs/API-servidor.md).

import * as db from './db.js';
import { api } from './servidor.js';
import { uuid, isoLocal, fechaLocal, fmtFecha } from './util.js';
import { FASES, FASES_IMPRESO, nuevosFijos, nuevaVisita, nuevoPunto } from './modelo.js';
import { horaValida, pkValido } from './validaciones.js';

export const CLASES_INFRA = { cerramiento: 'Actuaciones cerramiento', sonicas: 'Pantallas sónicas', antivandalicas: 'Pantallas antivandálicas', animales: 'Presencia de animales', otros: 'Otros' };
export const TIPOS_SUPER = { ocupacion: 'Ocupación CV', comprobacion: 'Falta de comprobación' };
export const CAUSAS = { mecanica: 'Mecánica', electrica: 'Eléctrica', calefactor: 'Calefactor', pruebas: 'Pruebas', obstaculo: 'Obstáculo físico', talonamiento: 'Talonamiento', desconocida: 'Desconocida' };
export const ELEMENTOS = { junta: 'Junta aislante', forros: 'Forros cerrojo y guardapolvos', cajas: 'Cajas cerrojo', cerrojo: 'Cerrojo', lineal: 'Comprobador lineal', barra: 'Barra impulsora', mando: 'Tirante de mando', apendice: 'Apéndice aguja', biela: 'Biela', corto: 'Tirante comprobación corto', largo: 'Tirante comprobación largo' };
export const MATERIALES = { colocada: 'Malla colocada', cosida: 'Malla cosida', espino: 'Alambre de espino', galvanizado: 'Alambre galvanizado', tensor: 'Tensor', poste: 'Poste', candado: 'Candado de puerta' };
export const SOLUCIONES = ['Se sustituye componente', 'Se reajusta componente', 'Se regulan elementos', 'Inspección visual'];
export const VEHICULOS = { coche: 'Coche', auxiliar: 'Mat. rod. auxiliar' };

const vacio = (s) => !String(s == null ? '' : s).trim();
const limpio = (s) => String(s == null ? '' : s).trim();
/** Textos de las casillas marcadas, en el orden de la lista. */
export const marcadas = (obj, nombres) => Object.keys(nombres).filter((k) => obj && obj[k]).map((k) => nombres[k]);
const soloMarcadas = (obj, nombres) => Object.fromEntries(Object.keys(nombres).filter((k) => obj && obj[k]).map((k) => [k, true]));

// ---------- Hoja nueva ----------

/**
 * Hoja en blanco. Con `inc` (de la lista del servidor) es una visita más de esa incidencia: trae sus
 * datos fijos. Sin ella, es una incidencia nueva.
 */
export function nuevaHoja({ tipo, inc = null, n = 1, capataz, personal, version, esquema }) {
  const iso = isoLocal();
  const hoy = fechaLocal();
  return ponerAlDia({
    formato: 'incidencia-lav', version: 1, esquema, id: uuid(), ref: '', rev: 1, rectificaA: null,
    tipo: 'INCIDENCIA', fecha: hoy, capataz, personal,
    incidencia: inc ? deLista(inc)
      : { id: uuid(), numero: '', anio: hoy.slice(0, 4), tipo, fijos: nuevosFijos(hoy), nueva: true, distinta: false, editaFijos: false, fijosAntes: '', carpeta: '' },
    visita: { ...nuevaVisita(), n },
    trabajos: [{ id: uuid(), referencia: { tipo: 'VISITA', codigo: '' }, fotos: [] }],
    formato1: [], estado: 'borrador', creado: iso, modificado: iso, cierre: null, envios: [], app: { version },
  });
}

/** El bloque `incidencia` de una hoja que continúa o corrige una de la lista. */
export function deLista(inc) {
  return {
    id: inc.id, numero: String(inc.numero), anio: String(inc.anio), tipo: inc.tipo,
    fijos: { ...nuevosFijos(), ...structuredClone(inc.fijos || {}) },
    nueva: false, distinta: false, editaFijos: false, fijosAntes: '', carpeta: '',
  };
}

/** Pone al día lo que depende del número y de la visita (referencia y sello de las fotos). */
export function ponerAlDia(p) {
  const numero = limpio(p.incidencia.numero);
  p.ref = numero ? `INC-${numero}-V${p.visita.n}` : '';
  p.trabajos[0].referencia = { tipo: 'VISITA', codigo: numero };
  return p;
}

/** Hoja para corregir una visita que ya no está en este móvil: sale de la lista, sin fotos. */
export function hojaDeVisita(inc, v, { capataz, personal, version, esquema }) {
  const p = nuevaHoja({ tipo: inc.tipo, inc, n: v.n, capataz, personal, version, esquema });
  const base = nuevaVisita();
  for (const k of Object.keys(base)) if (k in v) base[k] = structuredClone(v[k]);
  base.material = Object.fromEntries(Object.entries(v.material || {}).map(([k, cant]) => [k, { si: true, cant: String(cant) }]));
  base.puntos = (v.puntos || []).map((x) => ({ ...nuevoPunto(), ...x }));
  Object.assign(p, { fecha: v.fecha, rev: v.rev + 1, rectificaA: { rev: v.rev }, visita: base });
  p.incidencia.carpeta = v.carpeta || '';
  return ponerAlDia(p);
}

// ---------- Textos ----------

export function lugar(tipo, f) {
  const partes = tipo === 'SUPER' ? [f.estacion, f.aparato]
    : [f.tramo, f.via && `vía ${f.via}`, f.pkInicio && `PK ${f.pkInicio}${f.pkFin && f.pkFin !== f.pkInicio ? ` a ${f.pkFin}` : ''}`];
  return partes.map(limpio).filter(Boolean).join(' · ');
}
export const clase = (tipo, f) => marcadas(f.clases, tipo === 'SUPER' ? TIPOS_SUPER : CLASES_INFRA).join(', ');

/** Minutos entre dos horas (pasa de medianoche si la segunda es menor); null si falta alguna. */
export function minutos(a, b) {
  if (!horaValida(a) || !horaValida(b)) return null;
  const n = (h) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3));
  return (n(b) - n(a) + 1440) % 1440;
}

export function duracion(v) {
  const espera = minutos(v.comunicacion, v.llegada);
  const obra = minutos(v.llegada, v.fin);
  return [
    espera != null && `Hasta llegar: ${espera} min`,
    obra != null && `Trabajando: ${obra} min${v.fin < v.llegada ? ' (acaba al día siguiente)' : ''}`,
  ].filter(Boolean).join(' · ') || 'Los minutos se calculan solos.';
}

/** «hoy», «abierta desde ayer» o «abierta hace 6 días», según la fecha de la incidencia. */
export function diasAbierta(inc, hoy = fechaLocal()) {
  const desde = (inc.fijos && inc.fijos.fecha) || String(inc.creada || '').slice(0, 10);
  const n = Math.round((Date.parse(`${hoy}T12:00:00Z`) - Date.parse(`${desde}T12:00:00Z`)) / 86400000);
  if (!(n > 0)) return 'abierta hoy';
  return n === 1 ? 'abierta desde ayer' : `abierta hace ${n} días`;
}

// ---------- Qué falta para enviar ----------

export const cuentaFotos = (p, fase) => ((p.trabajos[0] || {}).fotos || []).filter((f) => f.fase === fase).length;

export function faltasIncidencia(p) {
  const { tipo, fijos: f, numero, anio } = p.incidencia;
  const v = p.visita;
  const r = [];
  const si = (mal, t) => { if (mal) r.push(t); };
  si(vacio(numero), 'Nº de incidencia');
  si(!vacio(numero) && !/^[0-9A-Za-z-]{1,15}$/.test(limpio(numero)), 'Nº de incidencia: solo cifras, letras y guiones');
  si(!/^\d{4}$/.test(limpio(anio)), 'Año (4 cifras)');
  si(!f.avisa || (f.avisa === 'otro' && vacio(f.avisaOtro)), 'Quién avisa');
  si(!f.fecha, 'Fecha de la incidencia');
  si(!horaValida(f.hora), 'Hora de la incidencia');
  if (tipo === 'INFRA') {
    si(vacio(f.tramo), 'Tramo');
    si(!f.via, 'Vía');
    si(!pkValido(f.pkInicio) || !pkValido(f.pkFin), 'PK inicio y final');
    si(!clase(tipo, f), 'Tipo de incidencia');
    v.puntos.forEach((x, i) => si((x.pk || x.via || !vacio(x.txt)) && !pkValido(x.pk), `PK del punto ${i + 1}`));
  } else {
    si(vacio(f.estacion), 'Estación');
    si(vacio(f.aparato), 'Aparato o PK');
    si(!v.sinAveria && !clase(tipo, f) && !marcadas(v.causa, CAUSAS).length && vacio(v.otras), 'Tipo de avería o causa');
    si(!horaValida(v.inicio), 'Hora de inicio de la reparación');
  }
  si(!p.fecha, 'Fecha de llegada');
  si(!horaValida(v.comunicacion), 'Hora de comunicación');
  si(!horaValida(v.llegada), 'Hora de llegada');
  si(!horaValida(v.fin), 'Hora de fin');
  si(!p.personal.length, 'Personas que intervienen');
  si(vacio(v.medidas), 'Medidas adoptadas');
  si(!v.queda, 'Cómo queda la vía');
  si(!v.solucion, 'Solución adoptada');
  si(!marcadas(v.vehiculo, VEHICULOS).length, 'Vehículo');
  si(!cuentaFotos(p, 'antes'), 'Foto de antes');
  si(!cuentaFotos(p, 'despues'), 'Foto de después');
  si(!v.estado, 'Cerrada o sigue abierta');
  si(v.estado === 'abierta' && vacio(v.pendiente), 'Qué queda pendiente');
  return r;
}

// ---------- Número repetido y nº de visita ----------

/** Las incidencias de la lista con ese número y año, menos la propia. */
export function mismoNumero(lista, { numero, anio, id }) {
  const n = limpio(numero).toLowerCase();
  return n ? lista.filter((i) => i.id !== id && String(i.numero).toLowerCase() === n && String(i.anio) === limpio(anio)) : [];
}

/** Nº de la visita siguiente: cuenta las de la lista y las que ya han salido (o van a salir) de este móvil. */
export function siguienteVisita(lista, partes, incId) {
  const inc = lista.find((i) => i.id === incId);
  const ns = [
    ...((inc && inc.visitas) || []).map((v) => Number(v.n) || 0),
    ...partes.filter((p) => p.tipo === 'INCIDENCIA' && p.estado !== 'borrador' && p.incidencia.id === incId).map((p) => p.visita.n),
  ];
  return Math.max(0, ...ns) + 1;
}

/** Revisión siguiente de una visita: el servidor no hace caso de una igual o más vieja que la que tiene. */
export function siguienteRev(lista, partes, visitaId) {
  const revs = [
    ...lista.flatMap((i) => i.visitas || []).filter((v) => v.id === visitaId).map((v) => Number(v.rev) || 1),
    ...partes.filter((p) => p.tipo === 'INCIDENCIA' && p.visita.id === visitaId).map((p) => p.rev),
  ];
  return Math.max(0, ...revs) + 1;
}

// ---------- Lo que se manda ----------

/** Una corrección va siempre a la carpeta de su visita, aunque cambien la fecha o la hora. */
export function carpetaIncidencia(p) {
  const { id, numero, anio, carpeta } = p.incidencia;
  const v = p.visita;
  return carpeta || `Incidencias/${limpio(anio)}/${limpio(numero)}_${id.slice(0, 4)}/V${v.n}_${p.fecha}_${v.llegada.replace(':', '')}_${v.id.slice(0, 4)}`;
}

/** Empieza por «PARTE LAV»: es lo que mira Power Automate para recogerlo. */
export function asuntoIncidencia(p) {
  const v = p.visita;
  return `PARTE LAV · INCIDENCIA ${limpio(p.incidencia.numero)}/${limpio(p.incidencia.anio)} · visita ${v.n}${p.rev > 1 ? ` rev. ${p.rev}` : ''} · ${v.estado === 'abierta' ? 'ABIERTA' : 'CERRADA'}`;
}

/** Bloques `incidencia` y `visita` del Datos_, sin lo que se escribió en una casilla que luego se desmarcó. */
export function datosIncidencia(p) {
  const { id, numero, anio, tipo, fijos, nueva, distinta, editaFijos, fijosAntes } = p.incidencia;
  const v = p.visita;
  const sup = tipo === 'SUPER';
  const f = { ...fijos, avisaOtro: fijos.avisa === 'otro' ? limpio(fijos.avisaOtro) : '', clases: soloMarcadas(fijos.clases, sup ? TIPOS_SUPER : CLASES_INFRA) };
  for (const k of sup ? ['tramo', 'via', 'pkInicio', 'pkFin', 'claseTxt'] : ['estacion', 'aparato']) delete f[k];
  if (!sup && !Object.keys(f.clases).some((k) => k !== 'cerramiento')) f.claseTxt = '';   // el detalle es de las otras clases
  const abierta = v.estado === 'abierta';
  const visita = {
    id: v.id, n: v.n, rev: p.rev, fecha: p.fecha, ru: limpio(v.ru),
    comunicacion: v.comunicacion, llegada: v.llegada, fin: v.fin,
    personal: p.personal.map((x) => x.nombre), externos: limpio(v.externos),
    medidas: limpio(v.medidas), obs: limpio(v.obs), queda: v.queda, solucion: v.solucion, vehiculo: soloMarcadas(v.vehiculo, VEHICULOS),
    fotos: Object.fromEntries(FASES.map(([k]) => [k, cuentaFotos(p, k)])),
    impresos: FASES_IMPRESO.filter(([k]) => cuentaFotos(p, k)).map(([, t]) => t),
    estado: v.estado, pendiente: abierta ? limpio(v.pendiente) : '', banda: abierta && Boolean(v.banda),
    ...(sup ? {
      inicio: v.inicio, temp: limpio(v.temp), clima: limpio(v.clima), sinAveria: Boolean(v.sinAveria),
      causa: soloMarcadas(v.causa, CAUSAS), noComprueba: soloMarcadas(v.noComprueba, { menos: 1, mas: 1 }),
      accionamientos: Object.fromEntries(Object.entries(v.accionamientos).filter(([, x]) => x)),
      elemento: soloMarcadas(v.elemento, ELEMENTOS), otras: limpio(v.otras),
    } : {
      material: fijos.clases.cerramiento
        ? Object.fromEntries(Object.keys(MATERIALES).filter((k) => v.material[k] && v.material[k].si).map((k) => [k, limpio(v.material[k].cant) || 'X'])) : {},
      puntos: v.puntos.filter((x) => x.pk),
    }),
  };
  return {
    incidencia: {
      id, numero: limpio(numero), anio: limpio(anio), tipo, lugar: lugar(tipo, fijos), fijos: f,
      // También la corrección de una que iba en cola: puede haber llegado mientras tanto.
      ...((editaFijos && JSON.stringify(fijos) !== fijosAntes) || (nueva && p.rectificaA) ? { corregida: true } : {}),
      ...(distinta ? { distinta: true } : {}),
    },
    visita,
  };
}

// ---------- Lista guardada en el móvil ----------

/** kv: { descargada, oficina, incidencias } o null. Para verla sin cobertura. */
export const CLAVE_INCIDENCIAS = 'incidencias';

/**
 * Baja la lista y la guarda. Nunca lanza error. Devuelve { lista, alDia }: `lista` es lo guardado
 * (null si la cuenta no ve las incidencias) y `alDia`, si se acaba de bajar.
 * `vigente()` dice si la sesión que la pidió sigue abierta: si no, no se guarda nada.
 */
export async function descargarIncidencias(config, perfil, { pedir = api, vigente = () => true } = {}) {
  if (!perfil || !perfil.token || !(config && config.incidencias && config.incidencias.visible)) {
    if (await db.kvGet(CLAVE_INCIDENCIAS)) await db.kvSet(CLAVE_INCIDENCIAS, null);
    return { lista: null, alDia: false };
  }
  try {
    const r = await pedir('incidencias', { token: perfil.token }, { timeout: 30000, intentos: 2 });
    if (!vigente()) return { lista: null, alDia: false };
    const lista = { descargada: isoLocal(), oficina: Boolean(r.oficina), incidencias: Array.isArray(r.incidencias) ? r.incidencias : [] };
    await db.kvSet(CLAVE_INCIDENCIAS, lista);
    return { lista, alDia: true };
  } catch {
    return { lista: (await db.kvGet(CLAVE_INCIDENCIAS)) || null, alDia: false };
  }
}

/** «a las 07:40» o, si no es de hoy, «el 21/12/2026 a las 07:40». */
export function cuandoLista(iso, hoy = fechaLocal()) {
  const hora = String(iso || '').slice(11, 16);
  return String(iso || '').slice(0, 10) === hoy ? `a las ${hora}` : `el ${fmtFecha(iso)} a las ${hora}`;
}
