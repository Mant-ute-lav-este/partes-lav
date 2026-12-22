// Prepara el correo del parte: 3 adjuntos (PDF, datos y fotos) que se envían con
// el menú «Compartir» del móvil (Gmail). Power Automate los recoge en la oficina.
//
// Se mandan siempre 3 archivos, porque Android puede fallar al compartir muchos de
// golpe. Las fotos van dentro de un .txt en JSON (base64) y Power Automate las vuelve
// a separar en .jpg. Se usa .txt y no .json porque Android no deja compartir .json.

import { generarPDF, textoReferencia, textoPlan, sinFechaOriginal } from './pdf.js';
import { blobABase64, fmtFecha, fmtNum, isoLocal, slug, FORMATO1 } from './util.js';
import { prepararIncidencia } from './envio-incidencia.js';
import { calculosHerbicida, codigoSios, nuevaAveria } from './modelo.js';

export function nombreBase(p) {
  return `${p.fecha}_${p.tipo}_${p.ref}${p.rev > 1 ? `_v${p.rev}` : ''}_${slug(p.capataz)}`;
}

/** Carpeta dentro de "General/Partes" donde lo guarda Power Automate. */
const CARPETA_TIPO = { INFRA: 'Infra', SUPER: 'Super', MAQUINARIA: 'Maquinaria', HERBICIDA: 'Herbicida' };

/** En HERBICIDA, el nº SIOS va en el nombre de la foto (T1_385208_antes_1.jpg). Solo cifras, de 1 a 9, como admite el servidor (v28). */
function prefijoSios(p, t) {
  if (p.tipo !== 'HERBICIDA') return '';
  const n = codigoSios(t);
  return /^\d{1,9}$/.test(n) ? `${n}_` : '';
}

export function carpetaDestino(p) {
  return `${p.fecha}/${CARPETA_TIPO[p.tipo] || p.tipo}/${p.ref}_${slug(p.capataz)}`;
}

/** Línea del correo de un parte HERBICIDA: encargado, casos SIOS con sus m², caldo y productos. */
function textoHerbicida(p) {
  const k = calculosHerbicida(p);
  const casos = p.trabajos.map((t) => `${(t.referencia && t.referencia.codigo) || '?'}${t.parcial ? ' (solo una parte)' : ''}`);
  return `Encargado (aplicador cualificado): ${p.capataz}. Casos SIOS (${casos.length}, ${fmtNum(k.m2)} m²): ${casos.join(', ')}. ` +
    `Caldo: ${fmtNum(k.caldo)} L (${fmtNum(k.caldoHa)} L/ha).` +
    `${k.productos.length ? ` Producto: ${k.productos.map((x) => `${x.nombre} ${fmtNum(x.dosis)} ml/L`).join('; ')}.` : ''}`;
}

export async function prepararEnvio(parte, config, leerFoto, versionApp) {
  if (parte.tipo === 'INCIDENCIA') return prepararIncidencia(parte, config, leerFoto, versionApp);
  const base = nombreBase(parte);
  const sufijo = parte.rev > 1 ? `_v${parte.rev}` : '';
  const pdf = await generarPDF(parte, config, versionApp, leerFoto);

  const datos = structuredClone(parte);
  // Jornada sin trabajos: no viajan trabajos, tajos ni fotos que se hubieran apuntado antes de marcarla.
  if (datos.sinTrabajos) for (const k of ['trabajos', 'formato1', 'tajos', 'realizados', 'vagones', 'drp']) if (Array.isArray(datos[k])) datos[k] = [];
  // «Máquina averiada» desmarcada: no viaja lo que se hubiera escrito (fecha, hora, lugar, motivo).
  if (datos.averia && !datos.averia.si) datos.averia = nuevaAveria();
  const averia = parte.averia && parte.averia.si ? parte.averia : null;
  // Las filas del desplegable de desvíos son de la pantalla: lo que vale es el texto `desvio`.
  for (const t of datos.tajos || []) delete t.filasDesvio;
  const fotos = [];
  for (const [i, t] of datos.trabajos.entries()) {
    const cuenta = {};
    const sios = prefijoSios(datos, t);
    for (const f of t.fotos) {
      cuenta[f.fase] = (cuenta[f.fase] || 0) + 1;
      f.archivo = `T${i + 1}_${sios}${f.fase}_${cuenta[f.fase]}${sufijo}.jpg`;
      const blob = await leerFoto(f.id);
      if (!blob) throw new Error(`Falta una foto del trabajo ${i + 1}. Ábrelo y revisa sus fotos.`);
      fotos.push({ archivo: f.archivo, trabajo: i + 1, fase: f.fase, base64: await blobABase64(blob) });
    }
  }
  // Formato 1 (solo SUPER): sus fotos van con las demás, en la misma carpeta, como Formato1_n.jpg
  for (const [k, f] of (datos.formato1 || []).entries()) {
    f.archivo = `Formato1_${k + 1}${sufijo}.jpg`;
    const blob = await leerFoto(f.id);
    if (!blob) throw new Error(`Falta una foto del ${FORMATO1.toLowerCase()}. Ábrelo y revisa sus fotos.`);
    fotos.push({ archivo: f.archivo, trabajo: 0, fase: 'formato', base64: await blobABase64(blob) });
  }
  // Registros DRP (solo bateadora): cada uno es un adjunto más, tal cual sale de la máquina.
  // Van aparte de los 3 de siempre: el Gmail de emergencia sigue compartiendo solo esos 3.
  const drp = [];
  const usados = new Set();
  for (const d of datos.drp || []) {
    const blob = await leerFoto(d.id);
    if (!blob) throw new Error(`Falta el registro DRP «${d.nombre}». Quítalo del parte y vuelve a añadirlo.`);
    // Se limpia con la misma regla que el servidor (mandarParte_), para que el nombre de Datos_ sea el que llega a Teams.
    const raiz = `${String(d.nombre).replace(/\.drp$/i, '')}${sufijo}`.replace(/[^\w.\-]/g, '_');
    let nombre = raiz;
    for (let k = 2; usados.has(nombre.toLowerCase()); k++) nombre = `${raiz}_${k}`;
    usados.add(nombre.toLowerCase());
    d.archivo = `${nombre}.drp`;
    drp.push(new File([blob], d.archivo, { type: 'application/octet-stream' }));
  }
  datos.carpeta = carpetaDestino(parte);
  datos.archivos = {
    pdf: `Parte_${base}.pdf`,
    datos: `datos${sufijo}.json`,
    fotos: fotos.map((f) => f.archivo),
    ...(drp.length ? { drp: drp.map((f) => f.name) } : {}),
  };
  datos.preparado = isoLocal();
  delete datos.envios;
  delete datos.esquema;   // solo del móvil (migrarParte): no es parte del contrato del Datos_

  const archivos = [
    new File([pdf], datos.archivos.pdf, { type: 'application/pdf' }),
    new File([JSON.stringify(datos, null, 1)], `Datos_${base}.txt`, { type: 'text/plain' }),
    new File([JSON.stringify({ formato: 'fotos-parte-lav', version: 1, parteId: parte.id, carpeta: datos.carpeta, fotos })],
      `Fotos_${base}.txt`, { type: 'text/plain' }),
  ];
  const asunto = `PARTE LAV · ${parte.tipo} · ${fmtFecha(parte.fecha)} · ${parte.ref}` +
    `${parte.rev > 1 ? ` rev. ${parte.rev}` : ''} · ${parte.capataz}${parte.sinTrabajos ? ' · SIN TRABAJOS' : ''}${averia ? ' · AVERIADA' : ''}`;
  // Aviso para la oficina (no para el operario): fotos de galería sin fecha original.
  const sinFecha = [
    ...parte.trabajos.map((t, i) => ({ nombre: `trabajo ${i + 1}`, n: t.fotos.filter(sinFechaOriginal).length, de: t.fotos.length })),
    { nombre: FORMATO1.toLowerCase(), n: (parte.formato1 || []).filter(sinFechaOriginal).length, de: (parte.formato1 || []).length },
  ].filter((x) => x.n);
  // Aviso para la oficina: trabajos hechos sin fotos (el capataz ha dicho por qué).
  const sinFotos = (parte.trabajos || []).map((t, i) => ({ t, i })).filter(({ t }) => t.sinFotos && !t.noRealizado);
  const lineas = [
    `Parte ${parte.tipo} de la jornada ${fmtFecha(parte.fecha)}${parte.nocturna ? ' (nocturna)' : ''}.`,
    ...(averia ? [`MÁQUINA AVERIADA el ${fmtFecha(averia.fecha)}${averia.hora ? ` a las ${averia.hora}` : ''}` +
      `${String(averia.lugar || '').trim() ? ` en ${String(averia.lugar).trim()}` : ''}: ${String(averia.motivo || '').trim().replace(/\.$/, '')}.`] : []),
    parte.sinTrabajos
      ? `${parte.tipo === 'MAQUINARIA' ? 'Lo rellena' : 'Capataz'}: ${parte.capataz}. JORNADA SIN TRABAJOS: ${parte.motivoSinTrabajos || ''}.` +
        `${parte.tipo === 'MAQUINARIA' ? ` Máquina: ${(parte.maquinasVia || []).map((m) => m.descripcion).filter(Boolean).join('; ') || (parte.maquina && parte.maquina.descripcion) || ''}.` : ''}`
      : parte.tipo === 'MAQUINARIA' && parte.subtipo && parte.subtipo !== 'via'
      ? `Lo rellena: ${parte.capataz}. ${parte.subtipo === 'locomotora' ? 'Locomotora' : 'Dresina'}: ${parte.maquina.descripcion}` +
        `${parte.maquina.uic ? ` (UIC ${parte.maquina.uic})` : ''}. Nº acta: ${parte.acta}. ` +
        `Trabajos: ${(parte.realizados || []).map((r) => `vía ${r.via} PK ${r.pkInicio}-${r.pkFin} ${r.trabajo}`).join('; ')}.`
      : parte.tipo === 'MAQUINARIA'
      ? `Lo rellena: ${parte.capataz}. Máquinas: ${(parte.maquinasVia || []).filter((m) => m.descripcion).map((m) => `${m.descripcion} (${m.horas} h)`).join('; ')}. ` +
        `Tajos: ${(parte.tajos || []).map((t) => `vía ${t.via} PK ${t.pkInicio}-${t.pkFin}`).join('; ')}.`
      : parte.tipo === 'HERBICIDA'
      ? textoHerbicida(parte)
      : `Capataz: ${parte.capataz}. Trabajos: ${parte.trabajos.map((t) => textoReferencia(t) + (t.tipoCoste ? ` [${t.tipoCoste}]` : '') +
        (textoPlan(t) ? ` [${textoPlan(t).toLowerCase()}]` : '') +
        (t.noRealizado ? ` [NO REALIZADO: ${t.motivoNoRealizado || ''}]` : '')).join('; ')}.`,
    ...(sinFotos.length ? [parte.tipo === 'HERBICIDA'
      ? `AVISO: casos sin fotos: ${sinFotos.map(({ t, i }) => `caso ${i + 1}, SIOS ${(t.referencia && t.referencia.codigo) || '?'} (${t.motivoSinFotos || ''})`).join(', ')}.`
      : `AVISO: trabajos sin fotos: ${sinFotos.map(({ t, i }) => `trabajo ${i + 1} (${t.motivoSinFotos || ''})`).join(', ')}.`] : []),
    ...(sinFecha.length ? [`AVISO: fotos de galería sin fecha original (se ha usado la fecha del archivo): ${
      sinFecha.map((x) => `${x.nombre} (${x.n} de ${x.de})`).join(', ')}.`] : []),
    ...((parte.formato1 || []).length ? [`${FORMATO1} adjunto: ${parte.formato1.length} foto(s).`] : []),
  ];
  const fin = 'Enviado desde la app Partes LAV. No cambies los adjuntos.';
  const nombresDrp = drp.map((f) => f.name).join(', ');
  const cuerpo = [...lineas, ...(drp.length ? [`Registros DRP adjuntos: ${drp.length} (${nombresDrp}).`] : []), fin].join('\n');
  // Por Gmail de emergencia solo se comparten los 3 de siempre: el correo no debe decir que van los DRP.
  const cuerpoGmail = [...lineas, ...(drp.length ? [`AVISO: ${drp.length} registro(s) DRP NO van en este correo (${nombresDrp}): se mandan aparte.`] : []), fin].join('\n');
  return { pdf, archivos, drp, asunto, cuerpo, cuerpoGmail };
}

/**
 * Peso del parte tal como lo mide el servidor (mandarParte_): bytes de PDF, Datos_, Fotos_ (las fotos
 * en base64 dentro) y DRP. El servidor rechaza a partir de 24 MB (MAX_ADJUNTOS_BYTES); aquí se apunta
 * a 22 para dejar margen.
 */
export const MAX_PARTE_BYTES = 22 * 1048576;
export const pesoParte = ({ archivos, drp = [] }) => [...archivos, ...drp].reduce((a, f) => a + f.size, 0);

/**
 * Factor del lado de las fotos para que el parte quepa. `peso` es lo que pesa ahora con fotos a
 * escala `actual`, `fotos` lo que pesan ellas (el resto no se reduce). El peso de una foto va con
 * su área: lado × √(proporción). Nunca por debajo de MIN_FACTOR_FOTO (el sello dejaría de leerse).
 */
export const MIN_FACTOR_FOTO = 0.4;
export function factorParaCaber(peso, fotos, actual = 1, max = MAX_PARTE_BYTES) {
  if (peso <= max) return actual;
  const resto = peso - fotos;
  const proporcion = Math.max(0.01, (max * 0.95 - resto) / Math.max(1, fotos));
  return Math.max(MIN_FACTOR_FOTO, Math.min(actual * 0.95, actual * Math.sqrt(proporcion)));
}

/**
 * Como prepararEnvio, pero si el parte no cabe en el correo vuelve a hacerlo con las fotos más
 * pequeñas (`reducir(blob, factor)`), siempre desde las originales. Devuelve además `reducidas`
 * (factor usado, o 0 si no hizo falta). Si ni al mínimo cabe, error: hay que quitar fotos.
 */
export async function prepararEnvioQueQuepa(parte, config, leerFoto, versionApp, reducir) {
  let r = await prepararEnvio(parte, config, leerFoto, versionApp);
  let factor = 1;
  for (let intento = 0; intento < 3 && pesoParte(r) > MAX_PARTE_BYTES && factor > MIN_FACTOR_FOTO; intento++) {
    const fotos = r.archivos[2].size;
    factor = factorParaCaber(pesoParte(r), fotos, factor);
    const memo = new Map();
    const leerReducida = async (id) => {
      if (!memo.has(id)) {
        const b = await leerFoto(id);
        // Los DRP no son fotos: van tal cual.
        const esDrp = (parte.drp || []).some((d) => d.id === id);
        memo.set(id, b && !esDrp ? await reducir(b, factor) : b);
      }
      return memo.get(id);
    };
    r = await prepararEnvio(parte, config, leerReducida, versionApp);
  }
  if (pesoParte(r) > MAX_PARTE_BYTES) {
    throw new Error(`El parte pesa demasiado (${Math.round(pesoParte(r) / 1048576)} MB) aunque se reduzcan las fotos. ` +
      'Pulsa «Corregir el parte», quita algunas fotos y envía la corrección; luego descarta este.');
  }
  if (factor >= 1) return { ...r, reducidas: 0 };
  // Aviso para la oficina, antes de la última línea («Enviado desde la app…»).
  const nota = `AVISO: fotos reducidas (lado al ${Math.round(factor * 100)} %) para que el parte quepa en el correo.`;
  const conNota = (t) => { const l = t.split('\n'); l.splice(l.length - 1, 0, nota); return l.join('\n'); };
  return { ...r, cuerpo: conNota(r.cuerpo), cuerpoGmail: conNota(r.cuerpoGmail), reducidas: factor };
}

/** Lo que se manda al servidor: PDF y DRP en base64 (sin tocar sus bytes); Datos y Fotos como texto. */
export async function archivosParaServidor({ archivos, drp = [] }) {
  const lista = [];
  for (const f of [...archivos, ...drp]) {
    if (f.type === 'text/plain') lista.push({ nombre: f.name, tipo: 'text/plain', texto: await f.text() });
    else lista.push({ nombre: f.name, tipo: f.type, base64: await blobABase64(f) });
  }
  return lista;
}

/** Abre el menú Compartir del móvil. Si no se puede (p. ej. en el PC), descarga los archivos. */
export async function compartir({ archivos, asunto, cuerpo }) {
  if (navigator.canShare && navigator.canShare({ files: archivos })) {
    await navigator.share({ files: archivos, title: asunto, text: cuerpo });
    return 'compartido';
  }
  for (const f of archivos) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(f);
    a.download = f.name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }
  return 'descargado';
}
