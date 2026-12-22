// Prepara el envío de una visita de incidencia: los mismos 3 adjuntos que un parte (PDF, Datos_ y Fotos_),
// para que servidor, cola y Power Automate la traten igual. Lo llama prepararEnvio (envio.js).

import { blobABase64, fmtFecha, isoLocal, slug } from './util.js';
import { esImpreso, FASES_IMPRESO } from './modelo.js';
import { generarPDF, sinFechaOriginal } from './pdf.js';
import { asuntoIncidencia, carpetaIncidencia, datosIncidencia } from './incidencias.js';

export async function prepararIncidencia(parte, config, leerFoto, versionApp) {
  const { incidencia, visita } = datosIncidencia(parte);
  const sufijo = parte.rev > 1 ? `_v${parte.rev}` : '';
  const base = `${parte.fecha}_INCIDENCIA_${incidencia.numero}_V${visita.n}${sufijo}_${slug(parte.capataz)}`;
  const carpeta = carpetaIncidencia(parte);
  const pdf = await generarPDF(parte, config, versionApp, leerFoto);
  const cuenta = {};
  const fotos = [];
  const metas = [];
  for (const f of parte.trabajos[0].fotos) {
    const fase = esImpreso(f.fase) ? 'impreso' : f.fase;
    cuenta[fase] = (cuenta[fase] || 0) + 1;
    const archivo = `T1_${fase}_${cuenta[fase]}${sufijo}.jpg`;
    const blob = await leerFoto(f.id);
    if (!blob) throw new Error('Falta una foto de la hoja. Pulsa «Corregir» y revisa sus fotos.');
    fotos.push({ archivo, trabajo: 1, fase, base64: await blobABase64(blob) });
    metas.push({ ...f, fase, archivo, ...(fase === 'impreso' ? { impreso: FASES_IMPRESO.find(([k]) => k === f.fase)[1] } : {}) });
  }
  const archivosDatos = { pdf: `Parte_${base}.pdf`, datos: `datos${sufijo}.json`, fotos: fotos.map((f) => f.archivo) };
  const datos = {
    formato: 'incidencia-lav', version: 1, tipo: 'INCIDENCIA', id: parte.id, ref: parte.ref, rev: parte.rev, rectificaA: parte.rectificaA,
    fecha: parte.fecha, capataz: parte.capataz, personal: parte.personal, incidencia, visita,
    // «trabajos» solo para las fotos y su nombre en la copia por correo (servidor: refTrabajo_).
    trabajos: [{ id: parte.trabajos[0].id, referencia: { tipo: 'INCIDENCIA', codigo: incidencia.numero, motivo: '' }, fotos: metas }],
    creado: parte.creado, cierre: parte.cierre, app: parte.app, carpeta, archivos: archivosDatos, preparado: isoLocal(),
  };
  const archivos = [
    new File([pdf], archivosDatos.pdf, { type: 'application/pdf' }),
    new File([JSON.stringify(datos, null, 1)], `Datos_${base}.txt`, { type: 'text/plain' }),
    new File([JSON.stringify({ formato: 'fotos-parte-lav', version: 1, parteId: parte.id, carpeta, fotos })], `Fotos_${base}.txt`, { type: 'text/plain' }),
  ];
  const sinFecha = metas.filter(sinFechaOriginal).length;
  const cuerpo = [
    `Incidencia ${incidencia.numero}/${incidencia.anio} (${incidencia.tipo}) · visita ${visita.n}${parte.rev > 1 ? `, corregida (revisión ${parte.rev})` : ''} del ${fmtFecha(parte.fecha)}.`,
    `Lugar: ${incidencia.lugar}. Capataz: ${parte.capataz}.`,
    `Medidas adoptadas: ${visita.medidas}`,
    visita.estado === 'abierta' ? `SIGUE ABIERTA${visita.banda ? ' (pasa a la banda de mantenimiento)' : ''}. Queda pendiente: ${visita.pendiente}` : 'INCIDENCIA CERRADA.',
    ...(incidencia.corregida ? ['AVISO: el capataz ha corregido los datos fijos de la incidencia.'] : []),
    ...(sinFecha ? [`AVISO: fotos de galería sin fecha original (se ha usado la fecha del archivo): ${sinFecha} de ${metas.length}.`] : []),
    'Enviado desde la app Partes LAV. No cambies los adjuntos.',
  ].join('\n');
  return { pdf, archivos, drp: [], asunto: asuntoIncidencia(parte), cuerpo, cuerpoGmail: cuerpo };
}
