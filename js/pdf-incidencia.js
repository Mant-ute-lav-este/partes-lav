// PDF de una visita de incidencia: hoja A4 vertical como la de papel, con las dos firmas vacías (se firma a
// mano, impresa), y detrás las fotos. Los textos largos y los puntos siguen en otra hoja, con su cabecera.
// Aspecto aprobado: DISEÑO/Maqueta incidencias.html.

import { fmtFecha, fmtFechaHora } from './util.js';
import { FASES, FASES_IMPRESO } from './modelo.js';
import { CLASES_INFRA, TIPOS_SUPER, CAUSAS, ELEMENTOS, MATERIALES, VEHICULOS, datosIncidencia, marcadas, minutos } from './incidencias.js';
// pdf.js también importa este archivo: lo de aquí solo se puede usar dentro de las funciones.
import { M, PT, PAD, GRIS, fondo, limpia, lineas, fila, altoFila, nuevaPagina, tabla, reducir, caja, sinFechaOriginal } from './pdf.js';

const AZUL = [18, 48, 122];          // lo que escribe el capataz
const ROJO = [170, 0, 0];
const ALTO_FIRMAS = 25;
const TIT = 5.8;                     // alto de un título de apartado
const S = 8.5;                       // tamaño de los textos largos
const LINEA = S * 0.3528 * 1.18;     // alto de una de sus líneas, en mm

const gris = (t, w, mas) => ({ t, w, fill: GRIS, b: true, s: 7.5, a: 'center', ...mas });
const dato = (t, w, mas) => ({ t: t || '', w, b: true, s: 8.5, color: AZUL, ...mas });
const texto = (t, w, mas) => ({ t, w, s: 8, ...mas });

/** Título gris de un apartado. `reserva`: lo que tiene que caber debajo para no dejarlo solo al final. */
function titulo(c, t, reserva = 12) {
  if (c.y + TIT + reserva > fondo(c)) nuevaPagina(c);
  fila(c, [gris(t, c.an, { s: 8 })], { minH: TIT });
}

/** Casillas con su texto, en columnas, dentro de la zona que empieza en (x, y). */
function casillas(doc, x, y, w, lista, columnas = 1) {
  lista.forEach(([si, t], k) => {
    const cx = x + PAD + (k % columnas) * (w / columnas);
    const cy = y + 1.2 + Math.floor(k / columnas) * 4.8;
    doc.rect(cx, cy, 3, 3, 'S');
    if (si) {
      doc.setLineWidth(0.45);
      doc.line(cx + 0.6, cy + 0.6, cx + 2.4, cy + 2.4);
      doc.line(cx + 2.4, cy + 0.6, cx + 0.6, cy + 2.4);
      doc.setLineWidth(0.2);
    }
    doc.setFont('helvetica', si ? 'bold' : 'normal');
    doc.setFontSize(8);
    doc.text(limpia(t), cx + 4.2, cy + 0.15, { baseline: 'top' });
  });
}
const deLista = (nombres, valor) => Object.entries(nombres).map(([k, t]) => [Boolean(valor && valor[k]), t]);

/** Parte en líneas unos párrafos [{ t, b }], cada una con su letra. */
const enLineas = (doc, parrafos, w) => parrafos.filter((p) => p.t).flatMap((p) => lineas(doc, p.t, w, S, p.b).map((t) => ({ t, b: p.b })));

/** Recuadro de texto que, si no cabe, sigue en la hoja siguiente sin perder nada. */
function recuadro(c, nombre, ls, minH) {
  const { doc } = c;
  let resto = ls;
  do {
    const caben = Math.max(1, Math.floor((fondo(c) - c.y - 2 * PAD) / LINEA));
    const ahora = resto.slice(0, caben);
    resto = resto.slice(caben);
    const h = Math.max(ahora.length * LINEA + 2 * PAD, resto.length ? 0 : Math.min(minH, fondo(c) - c.y));
    doc.rect(M, c.y, c.an, h, 'S');
    doc.setFontSize(S);
    doc.setTextColor(...AZUL);
    ahora.forEach((l, k) => {
      doc.setFont('helvetica', l.b ? 'bold' : 'normal');
      doc.text(l.t, M + PAD, c.y + PAD + k * LINEA, { baseline: 'top' });
    });
    doc.setTextColor(0, 0, 0);
    c.y += h;
    if (resto.length) { nuevaPagina(c); titulo(c, `${nombre} (continuación)`); }
  } while (resto.length);
}

/** Cabecera de todas las hojas: si se separan al imprimir, cada una dice de qué visita es. */
function cabecera(c, i, v) {
  const { doc } = c;
  const y = c.y;
  const [w1, w3, w4] = [32, 27, 47];
  const w2 = c.an - w1 - w3 - w4;
  const marca = (t, x, w, s, color, dy = 7) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(s);
    doc.setTextColor(...color);
    doc.text(t, x + w / 2, y + dy, { baseline: 'middle', align: 'center' });
    doc.setTextColor(0, 0, 0);
  };
  caja(doc, M, y, w1, 14, '');
  marca('adif', M, w1, 17, [0, 95, 70]);
  caja(doc, M + w1, y, w2, 14, '');
  marca(`PARTE DE INCIDENCIAS DE ${i.tipo}`, M + w1, w2, 11, [0, 0, 0], 5.2);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.text(limpia(`Incidencia ${i.numero}/${i.anio} · visita ${v.n}${v.rev > 1 ? ` · revisión ${v.rev}` : ''}`), M + w1 + w2 / 2, y + 10.3, { baseline: 'middle', align: 'center' });
  caja(doc, M + w1 + w2, y, w3, 14, '');
  marca('ineco', M + w1 + w2, w3, 13, [40, 70, 120]);
  const x4 = M + w1 + w2 + w3;
  caja(doc, x4, y, w4, 14, '');
  marca('coalvi', x4 + 4, w4 / 2 - 4, 11, [0, 120, 70], 5.2);
  marca('rover', x4 + w4 / 2, w4 / 2 - 4, 11, [30, 90, 170], 5.2);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6);
  doc.text('MANTENIMIENTO LAV ESTE UTE', x4 + w4 / 2, y + 10.3, { baseline: 'middle', align: 'center' });
  c.y = y + 16;
}

const diaSiguiente = (iso) => new Date(Date.parse(`${iso}T12:00:00Z`) + 864e5).toISOString().slice(0, 10);

/** Horas a la izquierda y personas a la derecha (en SUPER, además temperatura, clima y «sin avería»). */
function horasYPersonas(c, i, v, sup) {
  const { doc } = c;
  const f = i.fijos;
  const pasaDia = v.fin < v.llegada;
  const horas = sup
    ? [['Fecha inicio avería', fmtFecha(f.fecha)], ['Hora avería', f.hora], ['Hora comunicación avería', v.comunicacion], ['Hora llegada lugar avería', v.llegada],
      ['H. inicio reparación avería', v.inicio], ['Hora finalización avería', v.fin], ['Fecha final avería', fmtFecha(pasaDia ? diaSiguiente(v.fecha) : v.fecha)]]
    : [['Fecha inicio', fmtFecha(f.fecha)], ['Hora incidencia', f.hora], ['H. comunicación incidencia', v.comunicacion], ['Hora llegada', v.llegada],
      ['Hora finalización', `${v.fin}${pasaDia ? ' (día siguiente)' : ''}`]];
  const wi = 94;
  const wd = c.an - wi;
  const clima = sup ? lineas(doc, `Condiciones climatológicas: ${v.clima}`, wd, 8) : [];
  const temp = `Temp. carril: ${v.temp ? `${v.temp}°` : ''}`;
  const altoTemp = sup ? altoFila(doc, [{ t: temp, w: wd / 2, s: 8 }]) : 0;
  const altoClima = sup ? altoTemp + altoFila(doc, [{ t: clima.join('\n'), w: wd, s: 8 }]) : 0;
  const nombres = [...v.personal, v.externos && `${v.externos} (externa)`].filter(Boolean);
  // Con mucha gente, en dos columnas: así la hoja sigue cabiendo en una página.
  const cols = nombres.length > 8 ? 2 : 1;
  const wn = wd / cols;
  const filas = Math.ceil(nombres.length / cols);
  const grupos = Array.from({ length: cols }, (_, k) => nombres.slice(k * filas, (k + 1) * filas)
    .flatMap((n, j) => lineas(doc, `${k * filas + j + 1}. ${n}`, wn, 8, true)));
  const lh = 8 * PT * 1.18;
  const altoGente = 6 + Math.max(...grupos.map((g) => g.length)) * lh + PAD;
  const h = Math.max(horas.length * 5.6, altoGente + altoClima);
  if (c.y + h > fondo(c)) nuevaPagina(c);
  const y = c.y;
  const hf = h / horas.length;
  horas.forEach(([t, d], k) => {
    caja(doc, M, y + k * hf, 54, hf, t, { s: 8 });
    doc.setTextColor(...AZUL);
    caja(doc, M + 54, y + k * hf, wi - 54, hf, d, { s: 8.5, b: true, a: 'left' });
    doc.setTextColor(0, 0, 0);
  });
  const xd = M + wi;
  doc.rect(xd, y, wd, h, 'S');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.text('Personas que intervienen:', xd + PAD, y + 1.5, { baseline: 'top' });
  doc.setTextColor(...AZUL);
  grupos.forEach((g, k) => { if (g.length) doc.text(g, xd + k * wn + PAD, y + 6, { baseline: 'top', lineHeightFactor: 1.18 }); });
  doc.setTextColor(0, 0, 0);
  if (sup) {
    const yc = y + h - altoClima;
    caja(doc, xd, yc, wd / 2, altoTemp, temp, { a: 'left' });
    doc.rect(xd + wd / 2, yc, wd / 2, altoTemp, 'S');
    casillas(doc, xd + wd / 2 + 8, yc + 0.3, wd / 2, [[v.sinAveria, 'SIN AVERÍA']]);
    caja(doc, xd, yc + altoTemp, wd, altoClima - altoTemp, clima.join('\n'), { a: 'left' });
  }
  c.y = y + h;
}

function tipoInfra(c, i, v) {
  const { doc } = c;
  const f = i.fijos;
  const wt = 50;
  const wr = c.an - wt;
  const wm = wr / 7;
  const cant = [texto('', wt), ...Object.keys(MATERIALES).map((k) => dato(v.material[k], wm, { s: 8, a: 'center' }))];
  const altoCant = altoFila(doc, cant);
  if (c.y + 15 + altoCant > fondo(c)) nuevaPagina(c);
  fila(c, [gris('Tipo de incidencia', wt), gris('Causa', wr)], { minH: 5 });
  const y = c.y;
  const cab = (t, n) => ({ t, w: wm * n, b: true, s: 6.5, a: 'center' });
  fila(c, [texto('', wt), cab('MALLA', 2), cab('ALAMBRE', 3), cab('POSTE', 1), cab('PUERTA', 1)], { minH: 4.5 });
  fila(c, [texto('', wt), ...['Colocada', 'Cosida', 'Espino', 'Galvanizado', 'Tensor', 'Repuesto', 'Candado'].map((t) => cab(t, 1))], { minH: 4.5 });
  fila(c, cant);
  // La casilla de cerramiento ocupa las tres filas.
  doc.setFillColor(255, 255, 255);
  doc.rect(M, y, wt, c.y - y, 'FD');
  casillas(doc, M, y + (c.y - y - 5.4) / 2, wt, [[f.clases.cerramiento, CLASES_INFRA.cerramiento]]);
  for (const [k, t] of Object.entries(CLASES_INFRA).slice(1)) {
    const h = fila(c, [texto('', wt), dato(f.clases[k] ? f.claseTxt : '', wr, { s: 8 })], { minH: 5.4 });
    casillas(doc, M, c.y - h + (h - 5.4) / 2, wt, [[f.clases[k], t]]);
  }
}

function tipoSuper(c, i, v) {
  const { doc } = c;
  const [w1, w3] = [50, 34];
  const w2 = c.an - w1 - w3;
  if (c.y + 21 > fondo(c)) nuevaPagina(c);
  fila(c, [gris('Tipo de avería', w1), gris('Causa', w2), gris('No comprueba', w3)], { minH: 5 });
  doc.rect(M, c.y, w1, 15.5, 'S');
  casillas(doc, M, c.y + 2.6, w1, deLista(TIPOS_SUPER, i.fijos.clases));
  doc.rect(M + w1, c.y, w2, 15.5, 'S');
  casillas(doc, M + w1, c.y + 0.3, w2, deLista(CAUSAS, v.causa), 3);
  doc.rect(M + w1 + w2, c.y, w3, 15.5, 'S');
  casillas(doc, M + w1 + w2 + 5, c.y + 5, w3 - 6, [[v.noComprueba.menos, '-'], [v.noComprueba.mas, '+']], 2);
  c.y += 15.5;

  titulo(c, 'Descripción', 27);
  const wa = (c.an - 46) / 14;
  fila(c, [texto('Número de accionamiento', 46), ...Array.from({ length: 14 }, (_, k) => {
    const si = v.accionamientos[k + 1];
    return { t: String(k + 1), w: wa, s: 8, a: 'center', ...(si ? { b: true, fill: AZUL, color: [255, 255, 255] } : {}) };
  })], { minH: 5.5 });
  const alto = Math.ceil(Object.keys(ELEMENTOS).length / 3) * 4.8 + 1;
  doc.rect(M, c.y, c.an, alto, 'S');
  casillas(doc, M, c.y + 0.3, c.an, deLista(ELEMENTOS, v.elemento), 3);
  c.y += alto;
  fila(c, [texto('Otras causas', 46), dato(v.otras, c.an - 46, { s: 8 })], { minH: 5.5 });
}

/** Tabla de puntos. Un punto con un texto larguísimo se reparte en varias filas para que pueda saltar de hoja. */
function tablaPuntos(c, puntos) {
  const w = c.an - 40;
  tabla(c, [{ t: 'PK', w: 26, a: 'center' }, { t: 'VÍA', w: 14, a: 'center' }, { t: 'QUÉ SE HIZO', w }], puntos.flatMap((x) => {
    const ls = lineas(c.doc, x.txt, w, 8);
    const filas = [];
    for (let k = 0; k === 0 || k < ls.length; k += 25) filas.push([k ? '' : x.pk, k ? '' : x.via, ls.slice(k, k + 25).join('\n')].map((t) => ({ t, color: AZUL })));
    return filas;
  }), { s: 8 });
}

function firmas(c, sup) {
  if (c.y + ALTO_FIRMAS > fondo(c)) nuevaPagina(c);
  const { doc } = c;
  const w = c.an / 2;
  [[`Encargado de ${sup ? 'Desvíos' : 'Infraestructura'}`, true], ['Jefe de Obra', false]].forEach(([t, fecha], k) => {
    const x = M + k * w;
    doc.rect(x, c.y, w, ALTO_FIRMAS, 'S');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    if (fecha) doc.text('Fecha:', x + PAD, c.y + 1.5, { baseline: 'top' });
    doc.text('Fdo:', x + (fecha ? 42 : PAD), c.y + 1.5, { baseline: 'top' });
    doc.text(t, x + w / 2, c.y + ALTO_FIRMAS - 4, { baseline: 'top', align: 'center' });
  });
  c.y += ALTO_FIRMAS;
}

// ---------- Fotos ----------

function pieFoto(c, x, y, w, nombre, f, hay) {
  const { doc } = c;
  const mal = !hay || sinFechaOriginal(f);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  if (mal) doc.setTextColor(...ROJO);
  const t = `${nombre} · ${f.origen === 'galeria' ? 'Galería' : 'Cámara'} · ${fmtFechaHora(f.fechaFoto)}${hay ? '' : ' · LA FOTO NO ESTÁ EN EL MÓVIL'}${sinFechaOriginal(f) ? ' · SIN FECHA ORIGINAL (fecha del archivo)' : ''}`;
  doc.text(lineas(doc, t, w, 8), x + w / 2, y, { baseline: 'top', align: 'center' });
  doc.setTextColor(0, 0, 0);
}

function ponFoto(c, img, x, y, w, altoMax) {
  const e = Math.min(w / img.w, altoMax / img.h);
  const [iw, ih] = [img.w * e, img.h * e];
  c.doc.addImage(img.datos, 'JPEG', x + (w - iw) / 2, y, iw, ih);
  return ih;
}

/** Las del trabajo, dos por fila (las apaisadas caben a tres filas por hoja); cada impreso, una hoja entera para que se lea. */
async function paginasDeFotos(c, fotos, leerFoto) {
  const cargar = async (f, ...tam) => { const b = await leerFoto(f.id); return b ? reducir(b, ...tam) : null; };
  const lista = FASES.flatMap(([fase, nombre]) => fotos.filter((f) => f.fase === fase).map((f, k) => ({ f, nombre: `${nombre} ${k + 1}` })));
  const hueco = 6;
  const w = (c.an - hueco) / 2;
  const altoMax = 112;
  const PIE = 9;
  for (let k = 0; k < lista.length; k += 2) {
    const par = lista.slice(k, k + 2);
    const imgs = [];
    for (const { f } of par) imgs.push(await cargar(f));
    const alto = Math.max(20, ...imgs.map((m) => (m ? Math.min(altoMax, (m.h * w) / m.w) : 0)));
    if (k === 0 || c.y + alto + PIE > fondo(c)) { nuevaPagina(c); titulo(c, 'Fotos'); c.y += 3; }
    par.forEach(({ f, nombre }, j) => {
      const x = M + j * (w + hueco);
      if (imgs[j]) ponFoto(c, imgs[j], x, c.y, w, altoMax);
      pieFoto(c, x, c.y + (imgs[j] ? Math.min(altoMax, (imgs[j].h * w) / imgs[j].w) : 0) + 1.5, w, nombre, f, imgs[j]);
    });
    c.y += alto + PIE;
  }
  for (const [fase, nombre] of FASES_IMPRESO) {
    for (const f of fotos.filter((x) => x.fase === fase)) {
      nuevaPagina(c);
      titulo(c, `Impreso: ${nombre}`);
      const img = await cargar(f, 1600, 0.78);
      const y = c.y + 3;
      pieFoto(c, M, y + (img ? ponFoto(c, img, M, y, c.an, fondo(c) - y - PIE) : 0) + 1.5, c.an, nombre, f, img);
    }
  }
}

function pie(c, parte, i, v, versionApp) {
  const { doc } = c;
  const n = doc.getNumberOfPages();
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.5);
  doc.setTextColor(90, 90, 90);
  for (let k = 1; k <= n; k++) {
    doc.setPage(k);
    doc.text(limpia(`Hoja de ${parte.capataz} · terminada el ${fmtFechaHora(parte.cierre) || '-'} · Partes LAV ${versionApp} · id ${parte.id.slice(0, 8)}`), M, 290);
    doc.text(limpia(`Incidencia ${i.numero}/${i.anio} · visita ${v.n} · página ${k} de ${n}`), M + c.an, 290, { align: 'right' });
  }
  doc.setTextColor(0, 0, 0);
}

// ---------- La hoja ----------

export async function cuerpoIncidencia(c, parte, versionApp, leerFoto) {
  const { doc } = c;
  const { incidencia: i, visita: v } = datosIncidencia(parte);
  const f = i.fijos;
  const sup = i.tipo === 'SUPER';
  const W = c.an;
  const abierta = v.estado === 'abierta';
  c.cabecera = () => cabecera(c, i, v);
  c.cabecera();

  fila(c, [
    { w: W - 70, s: 9, b: true, t: `Visita ${v.n} (Actuación ${v.n} del Mantenedor) · ${fmtFecha(v.fecha)}${v.rev > 1 ? `\nRevisión ${v.rev}: sustituye a la anterior` : ''}` },
    { w: 70, s: 9, b: true, a: 'center', fill: abierta ? [255, 241, 201] : [223, 243, 229],
      t: abierta ? `SIGUE ABIERTA${v.banda ? ' · PASA A BANDA' : ''}` : 'INCIDENCIA CERRADA' },
  ], { minH: 8 });
  fila(c, [gris('Nº Pídame', 34), dato(`${i.numero} / ${i.anio}`, 54), gris('Nº RU (Autorización de entrada)', 56), dato(v.ru, W - 144)], { minH: 6 });
  titulo(c, 'Localización');
  fila(c, sup
    ? [texto('Estación:', 22), dato(f.estacion, 78), texto('Aparato:', 22), dato(f.aparato, W - 122)]
    : [gris('Tramo', 16), dato(f.tramo, 58), gris('Vía', 12), dato(f.via, 14, { a: 'center' }), gris('PK Inicio', 20), dato(f.pkInicio, 27), gris('PK Final', 20), dato(f.pkFin, W - 167)], { minH: 6 });
  titulo(c, 'Comunicación de la incidencia');
  const h = fila(c, [texto('', 54), texto('', 30), dato(f.avisaOtro, W - 84)], { minH: 6 });
  casillas(doc, M, c.y - h + (h - 5.4) / 2, 54, [[f.avisa === 'crc', 'CRC']]);
  casillas(doc, M + 54, c.y - h + (h - 5.4) / 2, 30, [[f.avisa === 'otro', 'Otro (Indicar)']]);
  horasYPersonas(c, i, v, sup);
  if (sup) tipoSuper(c, i, v); else tipoInfra(c, i, v);

  const medidas = enLineas(doc, [{ t: v.medidas }], W);
  const obs = enLineas(doc, [{ t: v.obs }, { t: v.pendiente && `Queda pendiente: ${v.pendiente}`, b: true }], W);
  const alto = (ls, min) => Math.max(min, ls.length * LINEA + 2 * PAD);
  const min = (a, b) => `${minutos(a, b) ?? '-'}`;
  const cuatro = [50, 60, 44, W - 154];
  const pidame = [v.queda, v.solucion, marcadas(v.vehiculo, VEHICULOS).join(', '), `${min(v.comunicacion, v.llegada)} / ${min(v.llegada, v.fin)} min`]
    .map((t, k) => dato(t, cuatro[k], { s: 8, a: 'center' }));
  const altoPidame = TIT + 6 + altoFila(doc, pidame);
  const puntos = v.puntos || [];

  // Lo que sobra de la hoja se lo queda el recuadro de medidas (con puntos, el de observaciones, que va
  // detrás de la tabla): así las firmas caen siempre abajo, como en el papel.
  const altoObs = alto(obs, 14);
  const sobra = fondo(c) - 0.1 - (c.y + TIT + alto(medidas, 14) + altoPidame + TIT + altoObs + ALTO_FIRMAS);
  titulo(c, 'Medidas adoptadas');
  recuadro(c, 'Medidas adoptadas', medidas, puntos.length ? 14 : alto(medidas, 14) + sobra);
  if (puntos.length) tablaPuntos(c, puntos);
  titulo(c, 'Datos para PIDAME', altoPidame - TIT);
  fila(c, ['Condiciones de entrega', 'Solución adoptada', 'Vehículo', 'Espera / trabajo'].map((t, k) => ({ t, w: cuatro[k], s: 7, a: 'center' })), { minH: 6 });
  fila(c, pidame);
  titulo(c, 'Observaciones', altoObs < 80 ? altoObs + ALTO_FIRMAS : 12);   // si son cortas, en la misma hoja que las firmas
  const libre = fondo(c) - 0.1 - c.y - ALTO_FIRMAS;   // la décima, por los redondeos: sin ella las firmas saltan de hoja
  recuadro(c, 'Observaciones', obs, altoObs <= libre ? libre : 14);
  firmas(c, sup);

  if (leerFoto) await paginasDeFotos(c, parte.trabajos[0].fotos, leerFoto);
  pie(c, parte, i, v, versionApp);
}
