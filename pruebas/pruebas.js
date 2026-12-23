// Pruebas automáticas de la app y del servidor. Se ejecutan en Edge sin ventana con
// privado/herramientas/pruebas.ps1 (y antes de cada publicación, desde publicar.ps1).
// También se pueden abrir a mano: http://localhost:8765/pruebas/pruebas.html

import * as util from '../js/util.js';
import * as db from '../js/db.js';
import { textoReferencia, textoPlan, generarPDF } from '../js/pdf.js';
import { carpetaDestino, nombreBase, prepararEnvio, archivosParaServidor, prepararEnvioQueQuepa, pesoParte, factorParaCaber, MAX_PARTE_BYTES, MIN_FACTOR_FOTO } from '../js/envio.js';
import { esHeic, procesarFoto, reducirFoto, detalleFalloFoto, navegadorCorto } from '../js/fotos.js';
import { procesarSalida, descartarDelMovil, rechazadoPorPeso, rehacerEntradaPesada } from '../js/salida.js';
import { limpiarFotosAntiguas, textoEspacio } from '../js/espacio.js';
import { iniciarFallos, registrarFallo, apuntarSesionCerrada, cerrarSesionesPendientes } from '../js/fallos.js';
import { leerAspecto, guardarAspecto, aplicarAspecto } from '../js/aspecto.js';
import { SERVIDOR_URL } from '../js/servidor.js';
import * as val from '../js/validaciones.js';
import * as modelo from '../js/modelo.js';
import * as drp from '../js/drp.js';
import * as plan from '../js/plan.js';
import * as ej from './ejemplos.js';
import * as fosiles from './fosiles.js';
import { cargarServidor } from './google-simulado.js';

const resultados = [];
const pruebas = [];
const prueba = (nombre, fn) => pruebas.push({ nombre, fn });

function igual(real, esperado, que = '') {
  const a = JSON.stringify(real);
  const b = JSON.stringify(esperado);
  if (a !== b) throw new Error(`${que ? que + ': ' : ''}esperaba ${b} y salió ${a}`);
}
function cierto(v, que) { if (!v) throw new Error(que || 'no se cumple'); }
async function falla(fn, que) {
  try { await fn(); } catch { return; }
  throw new Error(`${que}: debería haber dado error`);
}

/** Foto JPEG de verdad, hecha con un canvas. */
async function jpeg(ancho = 64, alto = 48) {
  const cv = document.createElement('canvas');
  cv.width = ancho;
  cv.height = alto;
  const cx = cv.getContext('2d');
  cx.fillStyle = '#3a7';
  cx.fillRect(0, 0, ancho, alto);
  return new Promise((res) => cv.toBlob(res, 'image/jpeg', 0.8));
}

// ---------- util ----------

prueba('util: fechas', () => {
  const d = new Date(2026, 0, 5, 7, 8, 9);
  igual(util.fechaLocal(d), '2026-01-05');
  cierto(/^2026-01-05T07:08:09[+-]\d\d:\d\d$/.test(util.isoLocal(d)), 'isoLocal con zona: ' + util.isoLocal(d));
  igual(util.fmtFecha('2026-10-02T07:12:33+02:00'), '02/10/2026');
  igual(util.fmtFechaHora('2026-10-02T07:12:33+02:00'), '02/10/2026 07:12');
  igual(util.fmtFecha(''), '');
});

prueba('util: textos', () => {
  igual(util.normaliza('  Ángel NÚÑEZ '), 'angel nunez');
  igual(util.slug('José Mª Pérez'), 'Jose_M_Perez');
  igual(util.slug(''), 'SinNombre');
  igual(util.esc('<a href="x">&\''), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;');
});

prueba('util: rutas', () => {
  const o = {};
  util.setPath(o, 'trabajos.0.referencia.tipo', 'SIOS');
  igual(o, { trabajos: [{ referencia: { tipo: 'SIOS' } }] });
  igual(util.getPath(o, 'trabajos.0.referencia.tipo'), 'SIOS');
  igual(util.getPath(o, 'nada.de.nada'), undefined);
});

// ---------- validaciones (lo que falta para cerrar un parte) ----------
// Se comprueban los textos exactos: son los que lee el capataz.

const msgs = (errores) => errores.map((e) => e.msg);
const cortos = (faltas) => faltas.map((f) => f.corto);
/** Ejemplo con las horas extra como las guarda la app (número, no texto). */
const conExtras = (p) => { p.extras = [{ nombre: 'Luis Ejemplo', horas: 1.5, tipo: 'normales', motivo: '' }]; return p; };
const infra = () => conExtras(ej.parteInfra());
const maqVia = () => conExtras(ej.parteMaqVia());
const loco = (subtipo = 'locomotora') => conExtras(ej.parteLoco(subtipo));

prueba('validaciones: horas, PK, números y semana', () => {
  cierto(val.horaValida('08:30') && val.horaValida('23:59') && val.horaValida('00:00'), 'horas buenas');
  cierto(!val.horaValida('24:00') && !val.horaValida('8:30') && !val.horaValida('') && !val.horaValida(null), 'horas malas');
  cierto(val.pkValido('481+045') && val.pkValido('481.045') && val.pkValido(' 481 + 45 '), 'PK buenos');
  cierto(!val.pkValido('481') && !val.pkValido('') && !val.pkValido('+045') && !val.pkValido(null), 'PK malos');
  cierto(val.numeroValido('30') && val.numeroValido('1,5') && val.numeroValido('2.25') && val.numeroValido(0), 'números buenos');
  cierto(!val.numeroValido('') && !val.numeroValido('a') && !val.numeroValido('-1') && !val.numeroValido('1,'), 'números malos');
  cierto(val.numeroOk('1,5') && !val.numeroOk('0') && !val.numeroOk('') && !val.numeroOk(null), 'números mayores que 0');
  igual(val.aNumero('1,5'), 1.5);
  igual([val.textoBool(true), val.textoBool(false), val.textoBool(null)], ['si', 'no', '']);
  igual(val.semanaIso('2026-10-14'), '42');
  igual(val.semanaIso('2026-01-01'), '1');
  igual(val.semanaIso('2025-12-29'), '1', 'lunes de la semana 1 del año siguiente');
  igual(val.semanaIso('2027-01-01'), '53');
  igual(val.semanaIso(''), '');
});

prueba('varias vías: lista, validaciones, PDF y correo', async () => {
  igual(val.listaVias('1, 2'), ['1', '2']);
  igual(val.listaVias('2'), ['2']);
  igual([val.listaVias(''), val.listaVias(null), val.listaVias(undefined)], [[], [], []]);
  igual(val.unirVias(['2', '1']), '1, 2', 'se ordenan');
  igual(val.unirVias(['3', '1', '3', '10', '2']), '1, 2, 3, 10', 'sin repetir y en orden numérico');
  igual(val.unirVias([]), '', 'ninguna marcada');
  // Una o varias vías valen igual para validar; sin vías sigue faltando.
  const s = ej.parteSuper();
  s.trabajos[0].via = '1, 2';
  igual(val.faltasTrabajo(s.trabajos[0]), [], 'trabajo con 2 vías');
  s.trabajos[0].via = '';
  igual(cortos(val.faltasTrabajo(s.trabajos[0])), ['vía'], 'sin vía falta');
  // Foto del telefonema (solo SUPER): obligatoria al entrar en vía; no si no se ocupa la vía.
  const st = ej.parteSuper().trabajos[0];
  st.fotos = st.fotos.filter((f) => f.fase !== 'telsalida');
  igual(cortos(val.faltasTrabajo(st, 'SUPER')), ['foto telefonema de salida'], 'SUPER sin foto del telefonema de salida');
  igual(val.faltasTrabajo(st, 'INFRA'), [], 'INFRA no pide foto de telefonema');
  igual(val.faltasTrabajo({ ...st, sinVia: true, horaInicio: '10:00', horaFin: '11:00' }, 'SUPER'), [], 'SUPER sin ocupar vía no la pide');
  const t = ej.parteMaqVia().tajos[0]; t.via = '1, 2';
  igual(val.faltasTajo(t), [], 'tajo con 2 vías');
  t.via = '';
  igual(cortos(val.faltasTajo(t)), ['vía']);
  const r = ej.parteLoco().realizados[0]; r.via = '1, 2';
  igual(val.faltasRealizado(r), [], 'trabajo realizado con 2 vías');
  // PDF y correo con varias vías (SUPER, tajo de vía y locomotora)
  const leerFoto = async () => jpeg();
  const sup = ej.parteSuper(); sup.trabajos[0].via = '1, 3, 5';
  const maq = ej.parteMaqVia(); maq.tajos[0].via = '1, 2, 3, 4, 5';
  const loc = ej.parteLoco(); loc.realizados[0].via = '1, 2';
  for (const [p, vias] of [[sup, '1, 3, 5'], [maq, '1, 2, 3, 4, 5'], [loc, '1, 2']]) {
    const pdf = await generarPDF(p, ej.config, 'prueba', leerFoto);
    igual(await pdf.slice(0, 5).text(), '%PDF-', `PDF de ${p.ref}`);
    const e = await prepararEnvio(p, ej.config, leerFoto, 'prueba');
    cierto((await e.archivos[1].text()).includes(`"via": "${vias}"`), `datos de ${p.ref} con las vías «${vias}»`);
    if (p !== sup) cierto(e.cuerpo.includes(`vía ${vias} PK`), `correo de ${p.ref} con las vías`);
  }
  // Los partes de antes (una sola vía) siguen igual.
  igual(val.listaVias(ej.parteInfra().trabajos[0].via), ['1']);
});

prueba('peso del correo: aviso y cuántas fotos quitar', () => {
  const MB = 1048576;
  igual(val.pesoCorreoMB([]), 0);
  igual(Math.round(val.pesoCorreoMB([MB, MB, 3 * MB]) * 10) / 10, 12, 'x2,4 sobre 5 MB');
  igual(val.fotosAQuitar(Array(8).fill(MB)), 0, '8 fotos de 1 MB = 19,2 MB: cabe');
  igual(val.fotosAQuitar(Array(10).fill(MB)), 2, '10 fotos de 1 MB = 24 MB: sobran 4 MB = 2 fotos');
  igual(val.fotosAQuitar(Array(35).fill(MB)), 27, '35 fotos de 1 MB = 84 MB');
  igual(val.fotosAQuitar([]), 0);
  // HERBICIDA no lleva anexo en el PDF: factor menor. Los demás tipos, como siempre.
  const her = ej.parteHerbicida();
  igual([val.factorCorreo(ej.parteInfra()), val.factorCorreo(ej.parteSuper()), val.factorCorreo(ej.parteMaqVia()), val.factorCorreo(her)], [2.4, 2.4, 2.4, 1.78]);
  igual([modelo.llevaAnexoFotos(ej.parteInfra()), modelo.llevaAnexoFotos(her)], [true, false], 'el PDF y el aviso miran lo mismo');
  const fotos70 = Array(70).fill(161 * 1024);   // 35 casos con fotos a 1024 px y calidad 0,75 (medido)
  igual(val.fotosAQuitar(fotos70, val.factorCorreo(her)), 0, '35 casos de herbicida caben sin aviso');
  cierto(val.fotosAQuitar(fotos70) > 0, 'con el factor de los partes con anexo, avisaría sin motivo');
  igual(val.fotosAQuitar(Array(70).fill(313 * 1024), val.factorCorreo(her)), 34, 'a 1280 px y 0,82 (313 KB) sí avisaría: 38 MB, sobran 34 fotos');
});

// Aparatos de prueba (inventados), con PK en los dos sentidos como en la lista real.
const APARATOS = [
  { nombre: 'S2 PRU 2', pkInicio: '100+250', pkFin: '100+430' },
  { nombre: 'S1 PRU 1', pkInicio: '100+820', pkFin: '100+640' },
  { nombre: 'AD V2 200+050', pkInicio: '200+010', pkFin: '200+090' },
  { nombre: 'Sobre el Barranco de Prueba E1 · 210+050', pkInicio: '210+010', pkFin: '210+090' },
];

prueba('varios aparatos: lista, PK, PDF y datos', async () => {
  igual(val.listaAparatos('S2 PRU 2, S1 PRU 1'), ['S2 PRU 2', 'S1 PRU 1']);
  igual(val.listaAparatos('S2 PRU 2'), ['S2 PRU 2'], 'los partes de antes, con uno');
  igual([val.listaAparatos(''), val.listaAparatos(null)], [[], []]);
  igual(val.unirAparatos([' S2 PRU 2 ', '', 'aguja 3']), 'S2 PRU 2, aguja 3', 'sin huecos');
  // Uno: sus PK tal cual (aunque vayan al revés). Varios: del más bajo al más alto.
  igual(val.pkDeAparatos(['S1 PRU 1'], APARATOS), { pkInicio: '100+820', pkFin: '100+640' });
  igual(val.pkDeAparatos(['S2 PRU 2', 'S1 PRU 1'], APARATOS), { pkInicio: '100+250', pkFin: '100+820' });
  igual(val.pkDeAparatos(['S1 PRU 1', 'AD V2 200+050'], APARATOS), { pkInicio: '100+640', pkFin: '200+090' });
  igual(val.pkDeAparatos(['aguja 3', 'S2 PRU 2'], APARATOS), { pkInicio: '100+250', pkFin: '100+430' }, 'los escritos a mano no cuentan');
  igual(val.pkDeAparatos(['aguja 3'], APARATOS), null);
  // PDF y Datos_ con dos aparatos.
  const p = ej.parteInfra();
  p.trabajos[0].aparato = 'S2 PRU 2, S1 PRU 1';
  const pdf = await generarPDF(p, ej.config, 'prueba', async () => jpeg());
  igual(await pdf.slice(0, 5).text(), '%PDF-');
  const e = await prepararEnvio(p, ej.config, async () => jpeg(), 'prueba');
  cierto((await e.archivos[1].text()).includes('"aparato": "S2 PRU 2, S1 PRU 1"'), 'datos con los dos aparatos');
});

prueba('validaciones: puestos, subtipos y horas extra', () => {
  igual(val.subtipoDe({}), 'via', 'parte de maquinaria antiguo, sin subtipo');
  igual(val.subtipoDe({ subtipo: 'dresina' }), 'dresina');
  igual(val.puestosDe({ subtipo: 'dresina' }).map((x) => x[0]), ['maquinista', 'amparo', 'piloto', 'omi', 'operario']);
  igual(val.puestosDe({}).map((x) => x[0]), ['encargado', 'maquinista', 'piloto', 'omi', 'operario']);
  const via = {}, loco = { subtipo: 'locomotora' }, dre = { subtipo: 'dresina' };
  igual([val.nombrePuesto(via, 'omi'), val.nombrePuesto(dre, 'amparo'), val.nombrePuesto(loco, 'responsable'), val.nombrePuesto(via, 'nada')],
    ['OMI', 'ET / al amparo de', 'Responsable de trabajos', 'Personal']);
  igual([val.nombrePuesto(via, 'maquinista'), val.nombrePuesto(loco, 'maquinista'), val.nombrePuesto(dre, 'maquinista')],
    ['Maquinista tipo A', 'Maquinista', 'Maquinista'], '«tipo A» solo en vía');
  // Puestos obligatorios según la EVB (entrega de vía bloqueada).
  igual([val.llevaEvb(via), val.llevaEvb(dre), val.llevaEvb(loco)], [true, true, false]);
  igual(val.puestosObligatorios({ evb: true }), ['encargado', 'omi']);
  igual(val.puestosObligatorios({ evb: false }), ['maquinista']);
  igual(val.puestosObligatorios({}), [], 'sin contestar la EVB');
  igual(val.puestosObligatorios({ subtipo: 'dresina', evb: true }), ['amparo', 'omi']);
  igual(val.puestosObligatorios({ subtipo: 'dresina', evb: false }), ['maquinista']);
  igual(val.puestosObligatorios({ subtipo: 'locomotora', evb: true }), ['maquinista'], 'la locomotora no cambia');
  igual(val.SUBTIPOS_MAQ.locomotora.prefijo, 'LOC');
  // Solo cuentan las personas que siguen en el parte y tienen horas.
  const p = { personal: [{ nombre: 'A' }, { nombre: 'B' }, { nombre: 'C' }],
    extras: [{ nombre: 'C', horas: 2 }, { nombre: 'B', horas: null }, { nombre: 'Z', horas: 3 }, { nombre: 'A', horas: 1 }] };
  igual(val.extrasDelParte(p).map((e) => e.nombre), ['A', 'C']);
  igual(val.extrasDelParte({}), []);
});

prueba('validaciones: trabajo de INFRA/SUPER', () => {
  const t = () => ej.parteInfra().trabajos[0];
  const con = (cambios) => Object.assign(t(), cambios);
  igual(val.faltasTrabajo(t()), [], 'trabajo completo');
  igual(val.faltasTrabajo(ej.parteInfra().trabajos[1]), [], 'sin vía y sin terminar, completo');
  igual(cortos(val.faltasTrabajo(con({ referencia: { tipo: '', codigo: '', motivo: '' } }))), ['referencia']);
  igual(val.faltasTrabajo(con({ referencia: { tipo: 'SIOS', codigo: ' ', motivo: '' } })),
    [{ corto: 'nº de SIOS', largo: 'falta el número de SIOS.' }]);
  igual(val.faltasTrabajo(con({ referencia: { tipo: 'INCIDENCIA', codigo: '', motivo: '' } })),
    [{ corto: 'nº de incidencia', largo: 'falta el número de incidencia.' }]);
  igual(val.faltasTrabajo(con({ referencia: { tipo: 'SIN_REF', codigo: '', motivo: '' } })),
    [{ corto: 'referencia escrita', largo: 'escribe la referencia (has elegido «Sin referencia»).' }]);
  igual(cortos(val.faltasTrabajo(con({ entradaVia: '8:3', salidaVia: '', via: '', pkInicio: '481', pkFin: '' }))),
    ['entrada en vía', 'salida de vía', 'vía', 'PK inicio', 'PK fin']);
  igual(val.faltasTrabajo(con({ sinVia: true, via: '', pkInicio: '', horaInicio: '', horaFin: '10:00' })),
    [{ corto: 'hora de inicio', largo: 'falta la hora de inicio.' }], 'sin ocupar la vía solo pide las horas');
  igual(cortos(val.faltasTrabajo(con({ linea: '', finalizado: null }))), ['línea', '¿finalizado?']);
  igual(val.faltasTrabajo(con({ motivoOtro: true, motivoActuacion: '' })),
    [{ corto: 'motivo', largo: 'has elegido «Otro» motivo de actuación: escríbelo.' }]);
  igual(val.faltasTrabajo(con({ motivoActuacion: ' ' })), [{ corto: 'motivo', largo: 'elige el motivo de actuación.' }]);
  igual(val.faltasTrabajo(con({ fotos: [] })), [
    { corto: 'foto de antes', largo: 'falta al menos una foto de ANTES.' },
    { corto: 'foto de después', largo: 'falta al menos una foto de DESPUÉS.' }]);
  const soloAntes = t().fotos.filter((f) => f.fase === 'antes');
  igual(val.faltasTrabajo(con({ finalizado: false, fotos: soloAntes })),
    [{ corto: 'foto de durante o después', largo: 'falta al menos una foto de DURANTE o de DESPUÉS.' }]);
});

prueba('validaciones: trabajo no realizado y sin fotos', () => {
  const t = () => ej.parteInfra().trabajos[0];
  const con = (cambios) => Object.assign(t(), cambios);
  const noReal = { finalizado: false, noRealizado: true, motivoNoRealizado: 'Lluvia / meteorología' };
  // No realizado: sin horas, vía, PK ni fotos, pero con motivo.
  igual(val.faltasTrabajo(con({ ...noReal, entradaVia: '', salidaVia: '', via: '', pkInicio: '', pkFin: '', fotos: [] })), [],
    'no realizado completo sin horas, PK ni fotos');
  igual(val.faltasTrabajo(con({ ...noReal, motivoNoRealizado: ' ' })),
    [{ corto: 'por qué no se ha realizado', largo: 'indica por qué no se ha realizado.' }]);
  igual(val.faltasTrabajo(con({ ...noReal, motivoNoRealizado: '', noRealizadoOtro: true })),
    [{ corto: 'por qué no se ha realizado', largo: 'has elegido «Otro» motivo de no realizado: escríbelo.' }]);
  igual(cortos(val.faltasTrabajo(con({ ...noReal, referencia: { tipo: '', codigo: '', motivo: '' }, linea: '', motivoActuacion: '' }))),
    ['referencia', 'línea', 'motivo'], 'sigue pidiendo referencia, línea y motivo de actuación');
  // Sin fotos: hace falta el motivo; el resto se sigue pidiendo.
  igual(val.faltasTrabajo(con({ fotos: [], sinFotos: true, motivoSinFotos: 'Sin luz suficiente' })), [], 'sin fotos con motivo');
  igual(val.faltasTrabajo(con({ fotos: [], sinFotos: true, motivoSinFotos: '' })),
    [{ corto: 'por qué no hay fotos', largo: 'indica por qué no se han podido hacer fotos.' }]);
  igual(val.faltasTrabajo(con({ fotos: [], sinFotos: true, motivoSinFotos: '', sinFotosOtro: true })),
    [{ corto: 'por qué no hay fotos', largo: 'has elegido «Otro» motivo para no hacer fotos: escríbelo.' }]);
  igual(cortos(val.faltasTrabajo(con({ fotos: [], sinFotos: true, motivoSinFotos: 'Sin luz suficiente', entradaVia: '' }))),
    ['entrada en vía'], 'sin fotos sigue pidiendo las horas');
  // Partes de antes de la 0.13.0 (sin los campos nuevos): igual que siempre.
  igual(cortos(val.faltasTrabajo(con({ fotos: [] }))), ['foto de antes', 'foto de después']);
  const p = infra();
  p.trabajos[0] = con({ ...noReal, fotos: [] });
  p.trabajos[1].sinFotos = true;
  p.trabajos[1].fotos = [];
  igual(msgs(val.validar(p)), ['Trabajo 2: indica por qué no se han podido hacer fotos.']);
});

prueba('validaciones: parte INFRA', () => {
  igual(val.validar(infra()), [], 'parte completo');
  const solo = (cambiar, esperado) => { const p = infra(); cambiar(p); igual(msgs(val.validar(p)), esperado); };
  solo((p) => { p.fecha = ''; }, ['Falta la fecha de la jornada.']);
  solo((p) => { p.personal = []; p.usaExtras = false; }, ['Añade al menos una persona en «Personal».']);
  solo((p) => { p.trabajos = []; }, ['Añade al menos un trabajo.']);
  solo((p) => { p.usaExtras = true; p.extras = []; }, ['Has marcado horas extra: pon las horas de quien las haya hecho (o marca «No»).']);
  solo((p) => { p.extras = [{ nombre: 'Pepe Nadie', horas: 2, tipo: 'normales' }]; },
    ['Has marcado horas extra: pon las horas de quien las haya hecho (o marca «No»).']);
  solo((p) => { p.extras[0].tipo = ''; }, ['Horas extra de Luis Ejemplo: elige si son normales, nocturnas o festivas.']);
  solo((p) => { p.usaExtras = false; p.extras = []; }, []);
  solo((p) => { p.usaMaquinaria = null; }, ['Indica si se ha usado maquinaria (Sí o No).']);
  solo((p) => { p.usaMaquinaria = true; p.maquinas = [{ descripcion: ' ', otro: true }]; },
    ['Has marcado que se ha usado maquinaria: elige cuál (o marca «No»).']);
  solo((p) => { p.usaVehiculos = null; }, ['Indica si se han usado vehículos (Sí o No).']);
  solo((p) => { p.vehiculos = []; }, ['Has marcado que se han usado vehículos: elige cuál (o marca «No»).']);
  solo((p) => { p.medidasOtrasSi = true; p.medidasOtras = ''; }, ['Has marcado «Otras» medidas antiincendios: escribe cuáles.']);
  solo((p) => { p.medidas = []; p.antiincendios = ''; }, ['Marca al menos una medida antiincendios.']);
  // Cada falta de un trabajo sale con su número y el enlace «Ir» a ese trabajo.
  const p = infra();
  p.trabajos[1].finalizado = null;
  p.trabajos[1].fotos = p.trabajos[1].fotos.filter((f) => f.fase === 'antes');
  igual(val.validar(p), [
    { msg: 'Trabajo 2: indica si está finalizado (Sí o No).', trabajo: 1 },
    { msg: 'Trabajo 2: falta al menos una foto de DESPUÉS.', trabajo: 1 }]);
});

prueba('validaciones: parte SUPER', () => {
  const sup = () => conExtras(ej.parteSuper());
  igual(val.validar(sup()), [], 'parte completo (con maquinaria y formato 1)');
  const p = sup();
  p.trabajos[0].referencia.codigo = '';
  p.maquinas = [];
  igual(msgs(val.validar(p)), ['Trabajo 1: falta el número de incidencia.',
    'Has marcado que se ha usado maquinaria: elige cuál (o marca «No»).']);
});

prueba('validaciones: tajo de maquinaria de vía', () => {
  const t = () => ej.parteMaqVia().tajos[0];
  const con = (cambiar) => { const x = t(); cambiar(x); return val.faltasTajo(x); };
  igual(val.faltasTajo(t()), [], 'tajo completo');
  igual(cortos(con((x) => { x.llegada = ''; x.inicio = '7'; x.fin = ''; x.salida = '24:00'; })),
    ['llegada a tajo', 'inicio de trabajo', 'fin de trabajo', 'salida de tajo']);
  igual(con((x) => { x.via = ''; }), [{ corto: 'vía', largo: 'elige al menos una vía.' }]);
  igual(con((x) => { x.pkFin = ''; }), [{ corto: 'PK final', largo: 'falta el PK final (km y metros).' }]);
  igual(con((x) => { x.nivelado.si = null; }), [{ corto: 'nivelado', largo: 'Nivelado: contesta Sí o No.' }]);
  igual(con((x) => { x.nivelado.modo = ''; }),
    [{ corto: 'método de nivelado', largo: 'Nivelado: elige Calculado, Manual o Visor.' }]);
  igual(con((x) => { x.nivelado.max = ''; x.nivelado.pk = ''; }), [
    { corto: 'Lev. máx.', largo: 'Nivelado calculado: falta el Lev. máx. (mm).' },
    { corto: 'PK del Lev. máx.', largo: 'Nivelado calculado: falta el PK del Lev. máx.' }]);
  igual(con((x) => { x.nivelado = { si: true, modo: 'manual', max: '', pk: '' }; }), [], 'manual no pide máximo');
  igual(cortos(con((x) => { x.alineado = { si: true, modo: 'calculado', max: '0', pk: '' }; })), ['Rip. máx.', 'PK del Rip. máx.']);
  igual(con((x) => { x.alineado = { si: true, modo: '', max: '', pk: '' }; }),
    [{ corto: 'método de alineado', largo: 'Alineado: elige Calculado, Auto o Visor.' }]);
  igual(con((x) => { x.estabilizado.programada = null; }),
    [{ corto: '¿programada?', largo: 'Estabilizado: indica si es programada (Sí o No).' }]);
  igual(con((x) => { x.registro.cuando = ''; }),
    [{ corto: 'registro antes/después', largo: 'Registro: elige Antes, Después o Ambos.' }]);
  igual(con((x) => { x.perfilado = { si: true, cepillado: null }; }),
    [{ corto: 'cepillado', largo: 'Perfilado: indica si hay cepillado (Sí o No).' }]);
  igual(cortos(con((x) => { x.estabilizado.si = null; x.registro.si = null; x.perfilado.si = null; x.alineado.si = null; })),
    ['alineado', 'estabilizado', 'registro', 'perfilado']);
});

prueba('validaciones: parte de maquinaria de vía', () => {
  igual(val.validarMaq(maqVia()), [], 'parte completo');
  const solo = (cambiar, esperado) => { const p = maqVia(); cambiar(p); igual(msgs(val.validarMaq(p)), esperado); };
  solo((p) => { p.fecha = ''; }, ['Falta la fecha de la jornada.']);
  solo((p) => { p.horaFin = ''; }, ['Falta el horario de la jornada (inicio y fin).']);
  solo((p) => { p.maquinasVia = [{ descripcion: '', uic: '', trabajo: '', horas: '', otro: false }]; }, ['Elige al menos una máquina.']);
  solo((p) => { p.maquinasVia = [{ descripcion: '', uic: '', trabajo: '', horas: '', otro: true }]; },
    ['Elige al menos una máquina.', 'Máquina 1: escribe cuál es.']);
  solo((p) => { p.maquinasVia[0].horas = '0'; }, ['Pon las horas de Bateadora prueba.']);
  solo((p) => { p.viaje.horaSalida = ''; }, ['Viaje: falta la hora de salida.']);
  solo((p) => { p.viaje.lugarSalida = ' '; }, ['Viaje: falta el lugar de salida.']);
  solo((p) => { p.viaje.horaLlegada = '6'; }, ['Viaje: falta la hora de llegada.']);
  solo((p) => { p.viaje.lugarLlegada = ''; }, ['Viaje: falta el lugar de llegada.']);
  solo((p) => { p.tajos = []; }, ['Añade al menos un tajo.']);
  solo((p) => { p.tajos[0].via = ''; p.tajos[0].nivelado.si = null; }, ['Tajo 1: elige al menos una vía.', 'Tajo 1: Nivelado: contesta Sí o No.']);
  solo((p) => { p.personal.push({ nombre: '', puesto: 'piloto', otro: true }); }, ['Piloto: escribe el nombre o quítalo.']);
  solo((p) => { p.personal.push({ nombre: '', puesto: 'maquinista', otro: true }); }, ['Maquinista tipo A: escribe el nombre o quítalo.']);
  // EVB: sin contestar (borradores antiguos), sin EVB hace falta el maquinista tipo A; con EVB, encargado y OMI.
  solo((p) => { delete p.evb; }, ['Indica si va en entrega de vía bloqueada (EVB).']);
  solo((p) => { p.evb = null; p.personal[1].puesto = 'piloto'; }, ['Indica si va en entrega de vía bloqueada (EVB).']);
  solo((p) => { p.personal[1].puesto = 'piloto'; },
    ['Sin EVB hace falta el maquinista tipo A (en «Personal»).']);
  solo((p) => { p.evb = true; }, ['Con EVB hace falta el OMI (en «Personal»).']);
  solo((p) => { p.evb = true; p.personal = [{ nombre: 'Luis Ejemplo', puesto: 'omi' }]; },
    ['Con EVB hace falta el encargado de trabajo (en «Personal»).']);
  solo((p) => { p.evb = true; p.personal = [{ nombre: 'Ana Prueba', puesto: 'encargado' }, { nombre: 'Luis Ejemplo', puesto: 'omi' }]; },
    [], 'con EVB el maquinista y el piloto son opcionales');
  solo((p) => { p.personal.push({ nombre: 'Eva Prueba', puesto: 'piloto' }); }, [], 'el piloto es opcional');
  solo((p) => { p.extras = []; }, ['Has marcado horas extra: pon las horas de quien las haya hecho (o marca «No»).']);
  solo((p) => { p.extras[0].tipo = ''; }, ['Horas extra de Luis Ejemplo: elige si son normales, nocturnas o festivas.']);
});

prueba('validaciones: trabajo realizado (locomotora y dresina)', () => {
  const r = () => ej.parteLoco().realizados[0];
  igual(val.faltasRealizado(r()), [], 'trabajo completo');
  igual(cortos(val.faltasRealizado({ via: '', pkInicio: '', pkFin: '', horaInicio: '', horaFin: '', trabajo: ' ', m3: '' })),
    ['vía', 'PK inicio', 'PK fin', 'hora inicio', 'hora fin', 'trabajo']);
  igual(val.faltasRealizado({ ...r(), pkFin: '300' }), [{ corto: 'PK fin', largo: 'falta el PK de fin (km y metros).' }]);
  igual(val.faltasRealizado({ ...r(), m3: '' }), [], 'los m³ son opcionales');
});

prueba('validaciones: parte de locomotora', () => {
  igual(val.validarLD(loco()), [], 'parte completo');
  const solo = (cambiar, esperado) => { const p = loco(); cambiar(p); igual(msgs(val.validarLD(p)), esperado); };
  solo((p) => { p.fecha = ''; }, ['Falta la fecha.']);
  solo((p) => { p.maquina.descripcion = ''; }, ['Escribe qué locomotora es.']);
  solo((p) => { p.acta = ' '; }, ['Falta el nº de acta.']);
  solo((p) => { p.personal[0].puesto = 'responsable'; }, ['Elige al maquinista (en «Personal»).']);
  solo((p) => { p.evb = true; p.personal[0].puesto = 'responsable'; }, ['Elige al maquinista (en «Personal»).'],
    'la locomotora no pregunta la EVB: el maquinista siempre es obligatorio');
  solo((p) => { p.personal.push({ nombre: '', puesto: 'maquinista', otro: true }); }, ['Maquinista: escribe el nombre o quítalo.']);
  solo((p) => { p.salida.hora = ''; }, ['Falta la hora de salida.']);
  solo((p) => { p.salida.lugar = ''; }, ['Falta el lugar de salida.']);
  solo((p) => { p.apartado.hora = '5'; }, ['Falta la hora de apartado.']);
  solo((p) => { p.apartado.lugar = ''; }, ['Falta el lugar de apartado.']);
  solo((p) => { p.vagones = [{ tipo: '', uic: '12', m3: '' }]; },
    ['Vagón 1: elige tolva o plataforma.', 'Vagón 1: pon los 4 últimos dígitos del UIC.']);
  solo((p) => { p.vagones[0].m3 = ''; }, ['Vagón 1: pon los m³ descargados.']);
  solo((p) => { p.vagones = [{ tipo: 'plataforma', uic: '0042', m3: '' }]; }, []);
  solo((p) => { p.vagones = [{ tipo: 'tolva', uic: '1234', m3: '50' }]; }, [], 'más de 35 m³ solo avisa en pantalla');
  solo((p) => { p.realizados = []; }, ['Añade al menos un trabajo realizado.']);
  solo((p) => { p.realizados[0].horaFin = '25:00'; p.realizados[0].trabajo = ''; },
    ['Trabajo 1: falta la hora de fin.', 'Trabajo 1: escribe el trabajo realizado.']);
  solo((p) => { p.combustible.llegada = ''; }, ['Falta el combustible de salida y de llegada.']);
  solo((p) => { p.km.salida = 'mil'; }, ['Faltan los kilómetros de salida y de llegada.']);
  solo((p) => { p.personal.push({ nombre: '', puesto: 'operario', otro: true }); }, ['Operario/s: escribe el nombre o quítalo.']);
  solo((p) => { p.extras[0].tipo = ''; }, ['Horas extra de Luis Ejemplo: elige si son normales, nocturnas o festivas.']);
});

prueba('validaciones: parte de dresina', () => {
  igual(val.validarLD(loco('dresina')), [], 'parte completo (sin vagones)');
  const solo = (cambiar, esperado) => { const p = loco('dresina'); cambiar(p); igual(msgs(val.validarLD(p)), esperado); };
  solo((p) => { p.personal[0].puesto = 'operario'; }, ['Sin EVB hace falta el maquinista (en «Personal»).']);
  solo((p) => { p.personal.push({ nombre: '', puesto: 'amparo', otro: true }); }, ['ET / al amparo de: escribe el nombre o quítalo.']);
  solo((p) => { p.personal.push({ nombre: '', puesto: 'maquinista', otro: true }); }, ['Maquinista: escribe el nombre o quítalo.'],
    'en la dresina es «Maquinista», sin «tipo A»');
  solo((p) => { p.personal.push({ nombre: '', puesto: 'omi', otro: true }); }, ['OMI: escribe el nombre o quítalo.']);
  // EVB: con EVB hacen falta «ET / al amparo de» (el encargado) y el OMI; el maquinista y el piloto, opcionales.
  solo((p) => { delete p.evb; }, ['Indica si va en entrega de vía bloqueada (EVB).']);
  solo((p) => { p.evb = true; },
    ['Con EVB hace falta el ET / al amparo de (en «Personal»).', 'Con EVB hace falta el OMI (en «Personal»).']);
  solo((p) => { p.evb = true; p.personal = [{ nombre: 'Ana Prueba', puesto: 'amparo' }, { nombre: 'Luis Ejemplo', puesto: 'omi' }]; }, []);
  solo((p) => { p.personal.push({ nombre: 'Eva Prueba', puesto: 'piloto' }); }, [], 'el piloto es opcional');
  solo((p) => { p.realizados[0].via = ''; }, ['Trabajo 1: elige al menos una vía.']);
  solo((p) => { p.acta = ''; p.combustible.salida = ''; }, ['Falta el nº de acta.', 'Falta el combustible de salida y de llegada.']);
  solo((p) => { p.maquina.descripcion = ''; }, ['Escribe qué dresina es.']);
});

// ---------- modelo (partes nuevos y borradores antiguos) ----------

prueba('modelo: apartados nuevos', () => {
  const t = modelo.nuevoTajo();
  cierto(t.id && t.id !== modelo.nuevoTajo().id, 'cada tajo con su id');
  igual(cortos(val.faltasTajo(t)).length, 12, 'un tajo nuevo está todo por rellenar');
  igual({ ...modelo.nuevoRealizado(), id: '' }, { id: '', via: '', pkInicio: '', pkFin: '', horaInicio: '', horaFin: '', trabajo: '', m3: '' });
  igual(modelo.nuevaMaquinaVia(), { descripcion: '', uic: '', trabajo: '', horas: '', otro: false });
  igual(modelo.persona({ nombre: ' Ana ', categoria: 'Oficial ', otro: 1 }),
    { nombre: 'Ana', empresa: '', habilitacion: '', categoria: 'Oficial', otro: true });
  igual(modelo.textoEquipo({ descripcion: 'Furgoneta', matricula: '0000-XXX' }), 'Furgoneta · 0000-XXX');
  igual(modelo.textoMedidas({ medidas: ['Batefuegos'], medidasOtrasSi: true, medidasOtras: ' Cuba ' }), 'Batefuegos; Otras: Cuba');
  igual(modelo.textoMedidas({ medidas: [], medidasOtrasSi: false, medidasOtras: 'Cuba' }), '');
});

prueba('modelo: borradores de versiones antiguas', () => {
  const viejo = { estado: 'borrador', usaMaquinaria: true, vehiculos: [{ descripcion: 'Furgoneta' }], antiincendios: 'Extintor' };
  modelo.normalizarParte(viejo);
  igual(viejo, {
    estado: 'borrador', usaMaquinaria: null, vehiculos: [{ descripcion: 'Furgoneta' }], antiincendios: 'Extintor',
    maquinas: [], usaVehiculos: true, medidas: [], medidasOtras: 'Extintor', medidasOtrasSi: true,
    extras: [], usaExtras: null, formato1: [], trabajos: [], esquema: modelo.ESQUEMA,
  });
  const cerrado = { estado: 'cerrado', usaMaquinaria: true };
  modelo.normalizarParte(cerrado);
  igual(cerrado, { estado: 'cerrado', usaMaquinaria: true }, 'un parte cerrado no se toca');
  const actual = { ...ej.parteInfra(), estado: 'borrador', esquema: modelo.ESQUEMA };
  const antes = JSON.stringify(actual);
  igual(JSON.stringify(modelo.normalizarParte(actual)), antes, 'un borrador actual no cambia');
});

prueba('modelo: último parte del mismo tipo', () => {
  const a = { ...ej.parteSuper(), ref: 'SUP-1', fecha: '2026-10-13' };
  const b = { ...ej.parteSuper(), ref: 'SUP-2', fecha: '2026-10-14', modificado: '2026-10-14T09:00:00+02:00' };
  const c = { ...ej.parteSuper(), ref: 'SUP-3', fecha: '2026-10-14', modificado: '2026-10-14T11:00:00+02:00' };
  const otro = { ...ej.parteInfra(), fecha: '2026-10-20' };
  igual(modelo.ultimoParteDe([a, c, otro, b], 'SUPER').ref, 'SUP-3', 'el de fecha más reciente y el último tocado');
  igual(modelo.ultimoParteDe([a, b], 'INFRA'), null, 'sin partes de ese tipo');
});

prueba('modelo: contador del móvil de cada prefijo', () => {
  igual(['INF', 'SUP', 'MAQ', 'LOC', 'DRE'].map(modelo.claveContador),
    ['contador-INFRA', 'contador-SUPER', 'contador-MAQUINARIA', 'contador-LOC', 'contador-DRE']);
});

prueba('modelo: qué se puede copiar del parte anterior', () => {
  const lista = modelo.MEDIDAS_PROVISIONALES;
  const previo = ej.parteSuper();
  previo.personal.push({ nombre: 'Eva Inventada' }, { nombre: 'Pau Ficticio' }, { nombre: 'Rosa Supuesta' });
  previo.medidasOtrasSi = true;
  previo.medidasOtras = 'Cuba';
  igual(modelo.apartadosCopiables(previo, 'Ana Prueba', lista), [
    { clave: 'personal', titulo: 'Personal', detalle: '4 persona(s): Luis Ejemplo, Eva Inventada, Pau Ficticio y 1 más' },
    { clave: 'maquinas', titulo: 'Maquinaria', detalle: 'Sí · Bateadora pequeña' },
    { clave: 'vehiculos', titulo: 'Vehículos', detalle: 'Sí · Furgoneta prueba · 0000-XXX' },
    { clave: 'medidas', titulo: 'Medidas antiincendios', detalle: '1 medida(s) · Otras: Cuba' },
  ]);
  // Solo el capataz, maquinaria sin contestar, vehículos «No» y medidas que ya no están en la lista.
  const flojo = { ...ej.parteInfra(), personal: [{ nombre: 'ANA PRUEBA' }], usaMaquinaria: null, usaVehiculos: false, medidas: ['Medida antigua'] };
  igual(modelo.apartadosCopiables(flojo, 'Ana Prueba', lista), [{ clave: 'vehiculos', titulo: 'Vehículos', detalle: 'No' }]);
  // Un parte de antes de v0.6.0 (sin maquinas) ni de v0.7.0 (sin medidas): nada de equipos ni medidas.
  igual(modelo.apartadosCopiables({ tipo: 'INFRA', personal: [], usaMaquinaria: true, vehiculos: [] }, 'Ana Prueba', lista), []);
});

prueba('modelo: repetir el parte anterior', () => {
  const lista = modelo.MEDIDAS_PROVISIONALES;
  const previo = ej.parteSuper();
  previo.medidas = ['Batefuegos', 'Medida antigua'];
  previo.medidasOtrasSi = true;
  previo.medidasOtras = 'Cuba';
  const antes = JSON.stringify(previo);
  const nuevo = {
    ...ej.parteSuper(), ref: 'SUP-9002', estado: 'borrador', fecha: '2026-10-15', nocturna: false,
    personal: [modelo.persona({ nombre: 'Ana Prueba', categoria: 'Capataz' })], trabajos: [], formato1: [],
    usaMaquinaria: null, maquinas: [], usaVehiculos: null, vehiculos: [], usaExtras: null, extras: [],
    medidas: [], medidasOtrasSi: false, medidasOtras: '', antiincendios: '', observaciones: '',
  };
  const nuevoAntes = JSON.stringify(nuevo);
  const p = modelo.repetirParte(nuevo, previo, ['personal', 'maquinas', 'vehiculos', 'medidas'], lista);
  igual(JSON.stringify(previo), antes, 'el anterior no cambia');
  igual(JSON.stringify(nuevo), nuevoAntes, 'el nuevo de partida no cambia');
  igual(p.personal.map((x) => x.nombre), ['Ana Prueba', 'Luis Ejemplo'], 'sin repetir al capataz');
  igual([p.usaMaquinaria, p.maquinas], [true, [{ descripcion: 'Bateadora pequeña', otro: false }]]);
  igual([p.usaVehiculos, p.vehiculos], [true, [{ descripcion: 'Furgoneta prueba', matricula: '0000-XXX', otro: false }]]);
  cierto(p.maquinas[0] !== previo.maquinas[0], 'las máquinas son una copia, no las mismas');
  igual([p.medidas, p.medidasOtrasSi, p.medidasOtras, p.antiincendios], [['Batefuegos'], true, 'Cuba', 'Batefuegos; Otras: Cuba']);
  // Lo que no se copia: sigue como en el parte nuevo.
  igual([p.ref, p.fecha, p.nocturna, p.trabajos, p.formato1, p.usaExtras, p.extras, p.observaciones],
    ['SUP-9002', '2026-10-15', false, [], [], null, [], ''], 'fecha, trabajos, extras, formato 1 y observaciones');
  // Solo lo marcado.
  const q = modelo.repetirParte(nuevo, previo, ['vehiculos'], lista);
  igual([q.personal.length, q.usaMaquinaria, q.usaVehiculos, q.medidas], [1, null, true, []]);
  // «No» se copia como «No», sin lista.
  const r = modelo.repetirParte(nuevo, { ...previo, usaMaquinaria: false, maquinas: [{ descripcion: 'x' }] }, ['maquinas'], lista);
  igual([r.usaMaquinaria, r.maquinas], [false, []]);
});

// ---------- precarga del planificador: campo «plan» (esquema 4) ----------

prueba('planificador: campo «plan» en los trabajos de INFRA y SUPER (esquema 4, migrarParte y Datos_)', async () => {
  // Trabajo nuevo de INFRA/SUPER: sin plan (lista vacía) y con la línea del anterior, como siempre.
  const t = modelo.trabajoNuevo({ linea: '044' });
  igual([t.plan, t.linea, t.noRealizado, t.fotos], [[], '044', false, []], 'trabajo nuevo');
  igual(modelo.trabajoNuevo(null).linea, '', 'primer trabajo');
  cierto(modelo.trabajoNuevo(null).id !== modelo.trabajoNuevo(null).id, 'cada uno con su id');

  // Borradores del esquema 3 (sin «plan»): cada trabajo de INFRA y SUPER gana plan: [] y nada más cambia.
  for (const crear of [ej.parteInfra, ej.parteSuper]) {
    const p = { ...borrador(crear()), esquema: 3 };
    for (const x of p.trabajos) delete x.plan;
    const esperado = structuredClone({ ...p, esquema: modelo.ESQUEMA });
    for (const x of esperado.trabajos) x.plan = [];
    modelo.migrarParte(p);
    igual(JSON.stringify(p), JSON.stringify(esperado), p.tipo + ' del esquema 3');
    igual(JSON.stringify(modelo.migrarParte({ ...structuredClone(p), esquema: 3 })), JSON.stringify(p), p.tipo + ': repetirlo no cambia nada');
  }
  // Un plan que ya está no se toca.
  const conPlan = { ...borrador(ej.parteInfra()), esquema: 3 };
  conPlan.trabajos[0].plan = ['172'];
  delete conPlan.trabajos[1].plan;
  igual(modelo.migrarParte(conPlan).trabajos.map((x) => x.plan), [['172'], []], 'conserva el plan');
  // HERBICIDA (casos SIOS) y MAQUINARIA no llevan plan: solo cambia el número.
  const h = { ...borrador(ej.parteHerbicida()), esquema: 3 };
  modelo.migrarParte(h);
  cierto(h.esquema === modelo.ESQUEMA && h.trabajos.every((x) => !('plan' in x)), 'HERBICIDA sin plan');
  const m = { ...borrador(ej.parteMaqVia()), esquema: 3 };
  const mAntes = JSON.stringify({ ...m, esquema: modelo.ESQUEMA, averia: modelo.nuevaAveria() });
  igual(JSON.stringify(modelo.migrarParte(m)), mAntes, 'MAQUINARIA solo gana el número (y la casilla de avería del esquema 5)');
  // Un cerrado del esquema 3 no se toca (su Datos_ sale como cuando se cerró).
  const c = { ...ej.parteSuper(), esquema: 3 };
  for (const x of c.trabajos) delete x.plan;
  const cAntes = JSON.stringify(c);
  igual(JSON.stringify(modelo.migrarParte(c)), cAntes, 'cerrado sin cambios');

  // El plan viaja en el Datos_ dentro de cada trabajo: el portal une el trabajo a esos ids.
  const foto = await jpeg();
  const r = await prepararEnvio(ej.parteInfra(), ej.config, async () => foto, 'prueba');
  const datos = JSON.parse(await r.archivos.find((a) => a.name.startsWith('Datos_')).text());
  igual(datos.trabajos.map((x) => x.plan), [['172', '173'], []], 'plan en el Datos_');
  igual(datos.version, 1, 'añadir un campo no sube la versión del Datos_');
});

prueba('planificador: descarga del plan al sincronizar y guardado en el móvil (planDia)', async () => {
  const guardado = await db.kvGet(plan.CLAVE_PLAN);
  const ahora = new Date(2026, 10, 23, 10, 0);   // lunes 23/11/2026, 10:00
  const perfil = { token: 't', capataz: 'Ana Prueba' };
  const visible = { planificador: { activa: false, probador: true, visible: true } };
  const T = (id, fecha) => ({ id, fecha, titulo: 'Trabajo ' + id });
  let llamadas = [];
  let resp = null;
  const llamar = async (accion, datos, op) => {
    llamadas.push({ accion, datos, op });
    if (resp instanceof Error) throw resp;
    return resp;
  };
  try {
    // Ayer, hoy y mañana, también al cambiar de mes y de año.
    igual(plan.fechasPlan(ahora), ['2026-11-22', '2026-11-23', '2026-11-24']);
    igual(plan.fechasPlan(new Date(2026, 11, 31, 23, 30)), ['2026-12-30', '2026-12-31', '2027-01-01'], 'fin de año');
    igual(plan.fechasPlan(new Date(2026, 11, 1, 2, 0)), ['2026-11-30', '2026-12-01', '2026-12-02'], 'de madrugada, primero de mes');

    // Sin precarga para esta cuenta: no pregunta al servidor y borra lo que hubiera.
    await db.kvSet(plan.CLAVE_PLAN, { persona: 'Ana Prueba', dias: { '2026-11-23': [T('1', '2026-11-23')] } });
    igual(await plan.descargarPlan({ planificador: { visible: false } }, perfil, { ahora, pedir: llamar }), null);
    igual(await plan.descargarPlan({}, perfil, { ahora, pedir: llamar }), null, 'servidor viejo: sin «planificador»');
    igual([llamadas.length, await db.kvGet(plan.CLAVE_PLAN)], [0, null], 'sin llamada y borrado');
    igual(await plan.descargarPlan(visible, { capataz: 'Ana Prueba' }, { ahora, pedir: llamar }), null, 'sin sesión');
    igual(llamadas.length, 0);

    // Con precarga: una llamada, 15 s, un solo intento; cada trabajo a su día.
    resp = { ok: true, visible: true, persona: 'Ana Prueba', fechas: plan.fechasPlan(ahora),
      trabajos: [T('172', '2026-11-23'), T('173', '2026-11-23'), T('180', '2026-11-24'), T('999', '2026-12-25'), T('998')] };
    let g = await plan.descargarPlan(visible, perfil, { ahora, pedir: llamar });
    igual(llamadas, [{ accion: 'planificado', datos: { token: 't', fechas: ['2026-11-22', '2026-11-23', '2026-11-24'], persona: 'Ana Prueba' },
      op: { timeout: 15000, intentos: 1 } }], 'la llamada');
    igual(g.persona, 'Ana Prueba');
    igual(Object.fromEntries(Object.entries(g.dias).map(([f, l]) => [f, l.map((t) => t.id)])),
      { '2026-11-22': [], '2026-11-23': ['172', '173'], '2026-11-24': ['180'] }, 'por días; fuera de fecha o sin fecha, no');
    igual(g.descargado.slice(0, 16), '2026-11-23T10:00');
    igual(await db.kvGet(plan.CLAVE_PLAN), g, 'guardado en el móvil');

    // El portal falla, no conoce a la persona o no hay red: se queda lo que había, sin error.
    for (const r of [{ ok: true, visible: true, sinPlan: true, motivo: 'portal', trabajos: [] }, Object.assign(new Error('Sin conexión'), { red: true }), new Error('Fechas del plan no válidas.')]) {
      resp = r;
      igual(await plan.descargarPlan(visible, perfil, { ahora, pedir: llamar }), null);
      igual(await db.kvGet(plan.CLAVE_PLAN), g, 'se conserva');
    }

    // Al día siguiente: los días pedidos se reemplazan enteros (el 173 se quitó del plan) y el de
    // anteayer se tira.
    const manana = new Date(2026, 10, 24, 6, 30);
    resp = { ok: true, visible: true, persona: 'Ana Prueba', fechas: plan.fechasPlan(manana), trabajos: [T('172', '2026-11-23'), T('190', '2026-11-25')] };
    g = await plan.descargarPlan(visible, perfil, { ahora: manana, pedir: llamar });
    igual(Object.fromEntries(Object.entries(g.dias).map(([f, l]) => [f, l.map((t) => t.id)])),
      { '2026-11-23': ['172'], '2026-11-24': [], '2026-11-25': ['190'] }, 'día siguiente');
    // Lo guardado de otra persona no se mezcla.
    const previo = { persona: 'Otra Persona', dias: { '2026-11-25': [T('5', '2026-11-25')], '2026-11-26': [T('6', '2026-11-26')] } };
    igual(plan.unirPlan(previo, { persona: 'Ana Prueba', fechas: ['2026-11-25'], trabajos: [] }, manana).dias, { '2026-11-25': [] }, 'otra persona');
    igual(Object.keys(plan.unirPlan({ persona: 'Ana Prueba', dias: { '2026-11-26': [] } }, { persona: 'Ana Prueba', fechas: ['2026-11-25'], trabajos: [] }, manana).dias),
      ['2026-11-26', '2026-11-25'], 'la misma persona conserva los días no pedidos');
    // La cuenta deja de verlo (el servidor contesta visible: false): se borra.
    resp = { ok: true, visible: false, trabajos: [] };
    igual(await plan.descargarPlan(visible, perfil, { ahora, pedir: llamar }), null);
    igual(await db.kvGet(plan.CLAVE_PLAN), null, 'borrado');
  } finally {
    await db.kvSet(plan.CLAVE_PLAN, guardado === undefined ? null : guardado);
  }
});

// Prueba de extremo a extremo del 30/11/2026: tras el primer «Entrar» con correo y PIN, vista-acceso
// descarga la lista y llama a sincronizar({ lista: false }); el plan no se bajaba hasta volver a abrir la app.
prueba('planificador: tras el primer «Entrar» (sincronizar sin lista) también se baja el plan', async () => {
  const acceso = await (await fetch('../js/vista-acceso.js', { cache: 'no-store' })).text();
  const est = await (await fetch('../js/estado.js', { cache: 'no-store' })).text();
  cierto(acceso.includes('sincronizar({ lista: false })'), 'vista-acceso sigue sincronizando sin lista tras entrar');
  cierto(/if \(listaOk \|\| !lista\) \{\s*descargarPlan\(/.test(est), 'sincronizar() baja el plan también cuando no se pide la lista');
});

// Trabajos del portal de ejemplo (inventados), con la forma que contó Juan el 18/11/2026.
const PLAN_EJ = {
  bateo: {
    id: 132, fecha: '2026-10-14', plan: 'FSP05', titulo: 'Bateo L040 V1 tramo 1', naturaleza: 'Bateo', linea: '040',
    via: 'V1', vias: ['1'], pkInicio: '372+853', pkFin: '373+220', aparato: 'S2 CHI 2', sios: '900123', incidencia: null,
    personal: [
      { id: 'p1', nombre: 'Ana Prueba Pérez', corto: 'Ana Prueba', lista: 'Ana Prueba', empresa: 'UTE', habilitaciones: ['PSH'] },
      { id: 'p2', nombre: 'Luis Ejemplo Sánchez', corto: 'Luis Ejemplo', lista: 'LUIS EJEMPLO', empresa: 'UTE', habilitaciones: [] },
      { id: 'p3', nombre: 'Pepe Subcontrata Gil', corto: 'Pepe Subcontrata', lista: 'Pepe Subcontrata', empresa: 'COALVI', habilitaciones: ['ROC'] },
    ],
    maquinas: [{ descripcion: 'Bateadora', matricula: '99 71 3011 401-7' }, { descripcion: 'Chupona', matricula: '' }],
  },
  cuneta: {
    id: '173', fecha: '2026-10-14', plan: 'FSP06', titulo: 'Limpieza de cunetas', naturaleza: 'Naturaleza Nueva', linea: 'L038',
    via: 'V1-V2', vias: ['1', '2'], pkInicio: '', pkFin: '', aparato: '', sios: null, incidencia: '2654',
    personal: [{ id: 'p2', lista: 'Luis Ejemplo', nombre: 'Luis Ejemplo Sánchez', corto: 'Luis Ejemplo', empresa: 'UTE' }], maquinas: [],
  },
};

prueba('planificador: qué trabajos del plan quedan por añadir y cómo se rellena cada uno', () => {
  const cfg = { ...ej.config, maquinas: [{ descripcion: 'Bateadora 08-475 (99713011401-7)' }, { descripcion: 'Furgoneta' }],
    aparatos: [{ nombre: 'S2 CHI 2 ', pkInicio: '', pkFin: '' }], motivos: { infra: ['Limpieza'], super: ['Bateo', 'Revisión'] } };
  const plan0 = { persona: 'Ana Prueba', dias: { '2026-10-14': [PLAN_EJ.cuneta, PLAN_EJ.bateo] } };
  const nuevo = (tipo) => ({ ...ej[tipo === 'SUPER' ? 'parteSuper' : 'parteInfra'](), estado: 'borrador', trabajos: [],
    personal: [modelo.persona({ nombre: 'Ana Prueba', categoria: 'Capataz' })], usaMaquinaria: null, maquinas: [] });

  // Quedan: los del día del parte, primero los de su tipo (SUPER = FSP05, INFRA = FSP06), sin los ya añadidos.
  const sup = nuevo('SUPER');
  igual(plan.pendientesDelPlan(plan0, sup).map((t) => t.id), [132, '173'], 'SUPER: el de noche primero');
  igual(plan.pendientesDelPlan(plan0, nuevo('INFRA')).map((t) => t.id), ['173', 132], 'INFRA: el de día primero');
  igual(plan.pendientesDelPlan(plan0, sup, new Set(['132'])).map((t) => t.id), ['173'], 'sin los usados en otro parte');
  igual(plan.pendientesDelPlan(plan0, { ...sup, fecha: '2026-10-15' }), [], 'otro día');
  igual(plan.pendientesDelPlan(plan0, { ...sup, capataz: 'Otro Capataz' }), [], 'otro capataz (Cambiar de capataz)');
  igual(plan.pendientesDelPlan(plan0, { ...sup, estado: 'cerrado' }), [], 'cerrado');
  igual(plan.pendientesDelPlan(plan0, { ...sup, sinTrabajos: true }), [], 'jornada sin trabajos');
  igual(plan.pendientesDelPlan(plan0, { ...ej.parteHerbicida(), estado: 'borrador' }), [], 'HERBICIDA no');
  igual([plan.pendientesDelPlan(null, sup), plan.pendientesDelPlan({ persona: 'Ana Prueba' }, sup)], [[], []], 'sin plan');
  // Usados en otros partes del mismo día (no en el mismo parte ni en sus revisiones, ni en otro día).
  const otros = [
    { ...ej.parteInfra(), id: 'a', ref: 'INF-1', fecha: '2026-10-14' },
    { ...ej.parteInfra(), id: 'b', ref: 'INF-2', fecha: '2026-10-13', trabajos: [{ plan: ['500'] }] },
    { ...sup, id: 'c', ref: sup.ref, trabajos: [{ plan: ['600'] }] },
    { ...ej.parteMaqVia(), id: 'd', fecha: '2026-10-14' },
  ];
  igual([...plan.idsUsadosEnOtros(otros, { ...sup, id: 'x' })], ['172', '173'], 'usados');

  // Cargar el bateo en el SUPER: trabajo relleno, personal y máquinas sumados sin repetir.
  const avisos = plan.cargarDelPlan(sup, PLAN_EJ.bateo, cfg);
  const t = sup.trabajos[0];
  igual([t.plan, t.referencia, t.linea, t.via, t.aparato, t.pkInicio, t.pkFin, t.motivoActuacion, t.descripcion],
    [['132'], { tipo: 'SIOS', codigo: '900123', motivo: '' }, '040', '1', 'S2 CHI 2 ', '372+853', '373+220', 'Bateo', 'Bateo L040 V1 tramo 1'], 'trabajo');
  igual([t.finalizado, t.noRealizado, t.fotos, t.telefonema], [null, false, [], { numero: '', salida: '' }], 'lo demás, en blanco');
  igual(sup.personal.map((x) => [x.nombre, x.otro, x.habilitacion]),
    [['Ana Prueba', false, ''], ['Luis Ejemplo', false, ''], ['Pepe Subcontrata', true, '']], 'personal: el capataz no se repite; nombre de la lista; los de fuera, «añadido»');
  igual(sup.personal[2].empresa, 'COALVI', 'empresa de la subcontrata');
  igual([sup.usaMaquinaria, sup.maquinas], [true, [{ descripcion: 'Bateadora 08-475 (99713011401-7)', otro: false }, { descripcion: 'Chupona', otro: true }]],
    'máquinas: la de la lista por matrícula/UIC; si no está, escrita');
  igual(avisos, ['1 persona no está en la lista: va como «añadida».', '1 máquina no está en la lista: va escrita a mano.'], 'avisos');

  // Segundo trabajo (otro grupo) en el mismo parte: incidencia, vías de SUPER, motivo que no está.
  const avisos2 = plan.cargarDelPlan(sup, PLAN_EJ.cuneta, cfg);
  const t2 = sup.trabajos[1];
  igual([t2.plan, t2.referencia, t2.linea, t2.via, t2.pkInicio, t2.motivoActuacion],
    [['173'], { tipo: 'INCIDENCIA', codigo: '2654', motivo: '' }, '038', '1, 2', '', ''], 'trabajo 2');
  igual(sup.personal.length, 3, 'Luis no se repite');
  igual(avisos2, ['Elige el motivo de actuación (en el plan: «Naturaleza Nueva»).'], 'avisos 2');
  igual(plan.pendientesDelPlan(plan0, sup), [], 'ya no queda nada');

  // En INFRA la vía es una sola: con dos en el plan, se deja para que la elija.
  const inf = nuevo('INFRA');
  const avisos3 = plan.cargarDelPlan(inf, PLAN_EJ.cuneta, { ...cfg, motivos: { infra: ['naturaleza nueva'] } });
  igual([inf.trabajos[0].via, inf.trabajos[0].motivoActuacion], ['', 'naturaleza nueva'], 'INFRA: sin vía; motivo de la lista aunque cambien mayúsculas');
  igual(avisos3, ['Elige la vía (en el plan: «V1-V2»).']);
  // Sin referencia en el plan: el capataz la elige como siempre.
  const inf2 = nuevo('INFRA');
  plan.cargarDelPlan(inf2, { id: 9, fecha: '2026-10-14', titulo: 'X', vias: [] }, cfg);
  igual([inf2.trabajos[0].referencia.tipo, inf2.trabajos[0].plan, inf2.trabajos[0].via], ['', ['9'], ''], 'sin datos');
  // Datos raros del portal no rompen nada.
  const inf3 = nuevo('INFRA');
  plan.cargarDelPlan(inf3, { id: 10, linea: 'L999', pkInicio: 'km 3', personal: [{}, null], maquinas: null }, cfg);
  igual([inf3.trabajos[0].linea, inf3.trabajos[0].pkInicio, inf3.personal.length], ['', '', 1], 'datos raros');
  // Si el capataz ya dijo «No» a la maquinaria, no se le cambia: aviso.
  const noMaq = { ...nuevo('SUPER'), usaMaquinaria: false };
  const av = plan.cargarDelPlan(noMaq, PLAN_EJ.bateo, cfg);
  igual([noMaq.usaMaquinaria, noMaq.maquinas], [false, []], 'respeta el «No»');
  cierto(av.some((x) => x.includes('pone que no se ha usado')), av.join(' | '));
  // Listas que pasa la pantalla: catálogo con los «otros» del capataz y máquinas de equiposCfg.
  const conListas = nuevo('SUPER');
  plan.cargarDelPlan(conListas, PLAN_EJ.bateo, cfg, {
    trabajadores: [...cfg.trabajadores, { nombre: 'Pepe Subcontrata', empresa: 'COALVI', habilitacion: 'H9', categoria: 'Peón', otro: true }],
    maquinas: [{ descripcion: 'Chupona' }],
  });
  igual(conListas.personal.find((x) => x.nombre === 'Pepe Subcontrata').habilitacion, 'H9', 'el «otro» guardado, con sus datos');
  igual(conListas.maquinas, [{ descripcion: 'Bateadora · 99 71 3011 401-7', otro: true }, { descripcion: 'Chupona', otro: false }], 'máquinas de la lista pasada');
  // El capataz se compara sin mayúsculas ni espacios de más.
  igual(plan.pendientesDelPlan({ ...plan0, persona: ' ana  PRUEBA ' }, nuevo('SUPER')).length, 2, 'capataz escrito de otra forma');

  // Quitar un trabajo añadido por error: se va lo que trajo y no necesita otro trabajo del plan del parte.
  const q = nuevo('SUPER');
  plan.cargarDelPlan(q, PLAN_EJ.bateo, cfg);
  plan.cargarDelPlan(q, PLAN_EJ.cuneta, cfg);
  q.personal.push(modelo.persona({ nombre: 'Marta A Mano' }));
  const s = plan.sobrantesAlQuitar(q, 0, plan0, cfg);
  igual(s, { personas: ['Pepe Subcontrata'], maquinas: ['Bateadora 08-475 (99713011401-7)', 'Chupona'], sinDatos: false },
    'Luis sigue (también va en la cuneta), Ana es el capataz, Marta se puso a mano');
  plan.quitarSobrantes(q, s);
  igual([q.personal.map((x) => x.nombre), q.maquinas, q.usaMaquinaria], [['Ana Prueba', 'Luis Ejemplo', 'Marta A Mano'], [], null], 'quitados; maquinaria se vuelve a preguntar');
  igual(plan.sobrantesAlQuitar(q, 1, null, cfg), { personas: [], maquinas: [], sinDatos: true }, 'sin el plan en el móvil: no se sabe');
  igual(plan.sobrantesAlQuitar({ ...q, trabajos: [modelo.trabajoNuevo(null)] }, 0, plan0, cfg), { personas: [], maquinas: [], sinDatos: false }, 'a mano: nada');
});

prueba('planificador: el id del plan sale en el PDF y en el correo; un trabajo a mano, igual que siempre', async () => {
  igual([textoPlan({ plan: ['172'] }), textoPlan({ plan: ['172', '173'] }), textoPlan({ plan: [] }), textoPlan({})],
    ['Plan 172', 'Plan 172, 173', '', ''], 'texto del plan');
  const foto = await jpeg();
  const r = await prepararEnvio(ej.parteInfra(), ej.config, async () => foto, 'prueba');
  cierto(r.cuerpo.includes('SIOS S-1 [RREE] [plan 172, 173]; Limpieza de cuneta.'), r.cuerpo);
});

// ---------- referencia, carpeta y nombres ----------

// ---------- parte HERBICIDA (campaña de herbicida, 0.30.0) ----------

prueba('herbicida: cálculos, medios, búsqueda de casos y datos de la lista', () => {
  const p = ej.parteHerbicida();
  // 114 m² enteros con mochila + 886 de 1650 m² («solo una parte») con máquina = 1000 m² = 0,1 ha.
  const c = modelo.calculosHerbicida(p);
  igual([c.m2, c.ha, c.porMedio], [1000, 0.1, { mochila: 114, maquina: 886, ambas: 0 }], 'm², ha y m² por medio');
  igual([c.caldo, c.caldoHa], [300, 3000], 'caldo y caldo por hectárea');
  igual(c.productos.map((x) => [x.nombre, x.dosis, Number(x.total.toFixed(4)), Number(x.porHa.toFixed(4))]), [['Producto prueba A', 13, 3.9, 39]], 'producto: 300 L × 13 ml/L');
  // Mezcla de dos productos y comas decimales.
  p.productos.push({ nombre: 'Producto prueba B', dosis: '2,5', otro: false });
  p.caldo = '300,0';
  igual(modelo.calculosHerbicida(p).productos.map((x) => Number(x.total.toFixed(4))), [3.9, 0.75], 'dos productos');
  // Con un solo medio en el parte, todos los casos van con ese (aunque el caso diga otro).
  p.usaMaquina = false;
  igual(p.trabajos.map((t) => modelo.medioCaso(p, t)), ['mochila', 'mochila']);
  igual(modelo.calculosHerbicida(p).porMedio, { mochila: 1000, maquina: 0, ambas: 0 });
  p.usaMochila = false;
  igual(modelo.medioCaso(p, p.trabajos[0]), '', 'sin medio marcado');
  // Sin casos no se divide entre cero.
  igual([modelo.calculosHerbicida({ trabajos: [], productos: p.productos, caldo: '10' }).caldoHa], [0]);
  // Búsqueda: desde 3 cifras; primero los que empiezan por lo escrito.
  const lista = ej.configHer.herbicida.casos;
  igual(modelo.buscarCasos(lista, '90'), [], 'con 2 cifras no propone');
  igual(modelo.buscarCasos(lista, '900').map((x) => x.caso), ['900001', '900002', '919000'].filter((x) => x.includes('900')));
  igual(modelo.buscarCasos(lista, '190').map((x) => x.caso), ['919000'], 'también por el medio');
  igual(modelo.buscarCasos(lista, '0000').map((x) => x.caso), ['900001', '900002'], 'contiene');
  // Elegir de la lista copia sus datos (y la referencia SIOS).
  const t = modelo.aplicarCasoLista(modelo.nuevoCaso(), lista[2]);
  igual([t.referencia.tipo, t.referencia.codigo, t.linea, t.via, t.pkInicio, t.pkFin, t.superficie, t.deLista], ['SIOS', '919000', '044', 'V1', '459+050', '459+600', '1650', true]);
});

prueba('herbicida: migrarParte, repetir el parte anterior y fotos compartidas', async () => {
  // Esquema 3: un INFRA del esquema 2 solo cambia el número; un HERBICIDA incompleto se completa sin perder nada.
  const infra = { ...borrador(ej.parteInfra()), esquema: 2 };
  const antes = JSON.stringify({ ...infra, esquema: modelo.ESQUEMA });
  igual(JSON.stringify(modelo.migrarParte(infra)), antes, 'INFRA del esquema 2');
  const h = { ...borrador(ej.parteHerbicida()), esquema: 2 };
  delete h.productos;
  delete h.trabajos[0].parcial;
  h.caldo = '250';
  modelo.migrarParte(h);
  igual([h.esquema, h.productos.length, h.trabajos[0].parcial, h.caldo, h.trabajos[0].fotos.length], [modelo.ESQUEMA, 1, false, '250', 2], 'HERBICIDA completado');
  const otra = JSON.stringify(h);
  igual(JSON.stringify(modelo.migrarParte({ ...JSON.parse(otra), esquema: 2 })), otra, 'repetirlo no cambia nada');
  // Repetir: personal, medidas y productos; el caldo y los casos no.
  const previo = ej.parteHerbicida();
  const cop = modelo.apartadosCopiables(previo, 'Ana Prueba', modelo.MEDIDAS_PROVISIONALES);
  igual(cop.map((x) => x.clave), ['personal', 'medidas', 'productos']);
  cierto(cop[2].detalle.includes('Producto prueba A (13 ml/L)'), cop[2].detalle);
  const nuevo = { ...borrador(ej.parteHerbicida()), personal: [], trabajos: [], ocupaciones: [], caldo: '', ...modelo.camposHerbicida() };
  const q = modelo.repetirParte(nuevo, previo, ['personal', 'medidas', 'productos'], modelo.MEDIDAS_PROVISIONALES);
  igual([q.productos, q.caldo, q.trabajos.length, q.ocupaciones.length, q.personal.length], [[{ nombre: 'Producto prueba A', dosis: '13', otro: false }], '', 0, 0, 2]);
  // Las fotos compartidas desde WhatsApp pueden ir a los casos, solo a antes y después.
  const { destinosFotos } = await import('../js/compartidas.js');
  const d = destinosFotos([borrador(ej.parteHerbicida())]);
  igual(d.map((x) => [x.referencia, x.fases.map((f) => f[0])]), [['SIOS 900001', ['antes', 'despues']], ['SIOS 919000', ['antes', 'despues']]]);
});

prueba('validaciones: parte HERBICIDA', () => {
  const ok = borrador(ej.parteHerbicida());
  igual(val.validarHer(ok), [], 'el ejemplo está completo');
  const msgs = (p) => val.validarHer(p).map((e) => e.msg);
  const con = (cambio) => { const p = structuredClone(ok); cambio(p); return msgs(p); };
  const tiene = (lista, txt) => cierto(lista.some((m) => m.includes(txt)), `falta el aviso «${txt}» en: ${lista.join(' | ')}`);
  // El capataz es el aplicador cualificado: tiene que estar en el personal (sin mirar tildes ni mayúsculas).
  tiene(con((p) => { p.personal = p.personal.slice(1); }), 'aplicador cualificado (Ana Prueba)');
  igual(con((p) => { p.personal[0].nombre = 'ANA  PRUEBA'; }), [], 'mismo nombre con otras mayúsculas');
  // Ocupaciones: alguna o «no se ha ocupado» con horas.
  tiene(con((p) => { p.ocupaciones = []; }), 'Añade al menos una ocupación de vía');
  tiene(con((p) => { p.ocupaciones[0].telefonema = ''; p.ocupaciones[0].terminada = null; }), 'Ocupación 1: falta el nº de telefonema');
  tiene(con((p) => { p.ocupaciones[0].terminada = null; }), 'Ocupación 1: indica si se ha terminado');
  const sinOcup = con((p) => { p.ocupaciones = []; p.sinOcupacion = true; p.horaInicio = '08:00'; });
  igual(sinOcup, ['Hoy no se ha ocupado la vía: falta la hora de fin.'], 'sin ocupación pide las horas');
  // Medio y casos.
  tiene(con((p) => { p.usaMochila = false; p.usaMaquina = false; }), 'mochila, máquina o las dos');
  tiene(con((p) => { p.trabajos[0].medio = ''; }), 'Caso 1: elige si se ha regado con mochila, máquina o ambas');
  igual(con((p) => { p.usaMaquina = false; p.trabajos[0].medio = ''; }), [], 'con un solo medio no se pregunta por caso');
  tiene(con((p) => { p.trabajos = []; }), 'Añade al menos un caso SIOS');
  tiene(con((p) => { p.trabajos[1].referencia.codigo = '900001'; }), 'Caso 2: el SIOS 900001 ya está en el caso 1');
  tiene(con((p) => { p.trabajos[1].m2Hechos = '2000'; }), 'no pueden pasar de los m² del caso');
  tiene(con((p) => { p.trabajos[1].m2Hechos = ''; }), '«Solo una parte»: pon los m² hechos');
  tiene(con((p) => { p.trabajos[0].superficie = ''; }), 'Caso 1: faltan los m² del caso');
  tiene(con((p) => { p.trabajos[0].fotos = p.trabajos[0].fotos.filter((f) => f.fase === 'antes'); }), 'Caso 1: falta al menos una foto de DESPUÉS');
  tiene(con((p) => { p.trabajos[0].fotos = []; p.trabajos[0].sinFotos = true; }), 'Caso 1: indica por qué no se han podido hacer fotos');
  igual(con((p) => { p.trabajos[0].fotos = []; p.trabajos[0].sinFotos = true; p.trabajos[0].motivoSinFotos = 'Sin luz suficiente'; }), [], 'sin fotos con motivo');
  igual(val.validarHer(borrador(ej.parteHerbicida())).filter((e) => e.trabajo != null).length, 0);
  igual(val.validarHer({ ...structuredClone(ok), trabajos: [{ ...structuredClone(ok.trabajos[0]), fotos: [] }] }).find((e) => e.trabajo != null).trabajo, 0, 'el aviso lleva al caso (botón «Ir»)');
  // Producto y caldo.
  tiene(con((p) => { p.productos = [modelo.nuevoProducto()]; }), 'Pon al menos un producto con su dosis');
  tiene(con((p) => { p.productos[0].dosis = ''; }), 'Producto 1: pon la dosis');
  tiene(con((p) => { p.productos.push({ nombre: '', dosis: '', otro: true }); }), 'Producto 2: escribe cuál es');
  tiene(con((p) => { p.caldo = '0'; }), 'litros de caldo gastados');
  tiene(con((p) => { p.confirmaCantidades = false; }), 'son las cantidades reales');
  tiene(con((p) => { p.medidas = []; p.antiincendios = ''; }), 'medida antiincendios');
  // Jornada sin trabajos: solo el motivo.
  igual(con((p) => { p.sinTrabajos = true; p.motivoSinTrabajos = 'Lluvia / meteorología'; p.trabajos = []; p.ocupaciones = []; p.caldo = ''; }), []);
  igual(val.faltasCaso(modelo.nuevoCaso(), ok).map((f) => f.corto), ['nº de SIOS', 'línea', 'vía', 'PK inicio', 'PK fin', 'm² del caso', 'mochila o máquina', 'foto de antes', 'foto de después'], 'caso vacío');
});

prueba('referencia del trabajo', () => {
  igual(textoReferencia({ referencia: { tipo: 'SIOS', codigo: 'S-1' } }), 'SIOS S-1');
  igual(textoReferencia({ referencia: { tipo: 'INCIDENCIA', codigo: 'I-2' } }), 'Incidencia I-2');
  igual(textoReferencia({ referencia: { tipo: 'SIN_REF', motivo: ' Limpieza ' } }), 'Limpieza');
  igual(textoReferencia({ referencia: { tipo: 'SIN_REF', motivo: '' } }), 'Sin referencia');
  igual(textoReferencia({}), '');
});

prueba('herbicida: carpeta Herbicida, fotos con el nº SIOS y a 1024 px con calidad 0,75', async () => {
  igual(carpetaDestino(ej.parteHerbicida()), '2026-10-14/Herbicida/HER-9001_Ana_Prueba');
  const foto = await jpeg();
  const nombres = async (p) => (await prepararEnvio(p, ej.config, async () => foto, 'prueba')).archivos[2].text().then((t) => JSON.parse(t).fotos.map((f) => f.archivo));
  igual(await nombres(ej.parteHerbicida()), ['T1_900001_antes_1.jpg', 'T1_900001_despues_1.jpg', 'T2_919000_antes_1.jpg', 'T2_919000_despues_1.jpg']);
  // Rectificativo: el _v2 va al final, como siempre.
  igual((await nombres({ ...ej.parteHerbicida(), rev: 2 }))[0], 'T1_900001_antes_1_v2.jpg');
  // Un nº escrito a mano con letras o demasiado largo: el nombre de siempre (el servidor solo admite 1-9 cifras).
  const raro = ej.parteHerbicida();
  raro.trabajos[0].referencia.codigo = 'S-385.952';
  raro.trabajos[1].referencia.codigo = '1234567890';
  igual(await nombres(raro), ['T1_385952_antes_1.jpg', 'T1_385952_despues_1.jpg', 'T2_antes_1.jpg', 'T2_despues_1.jpg']);
  // Los otros tipos no cambian.
  cierto((await nombres(ej.parteInfra())).every((n) => /^T\d+_[a-z]+_\d+\.jpg$/.test(n)), 'INFRA sigue con T1_antes_1.jpg');
  // 1024 px y calidad 0,75: anadirFotos lo pide solo en HERBICIDA.
  const src = await (await fetch('../js/vista-trabajo.js', { cache: 'no-store' })).text();
  cierto(/p\.tipo === 'HERBICIDA' \? \{ ladoMax: LADO_HERBICIDA, calidad: CALIDAD_HERBICIDA \}/.test(src), 'vista-trabajo pasa tamaño y calidad en HERBICIDA');
  const u = await import('../js/util.js');
  igual([u.LADO_HERBICIDA, u.CALIDAD_HERBICIDA], [1024, 0.75]);
  // Y procesarFoto los respeta: una foto grande sale con el lado largo a 1024.
  const cv = document.createElement('canvas'); cv.width = 3000; cv.height = 2000;
  cv.getContext('2d').fillRect(0, 0, 10, 10);
  const grande = new File([await new Promise((r) => cv.toBlob(r, 'image/jpeg', 0.9))], 'IMG_1.jpg', { type: 'image/jpeg', lastModified: Date.now() });
  const { procesarFoto } = await import('../js/fotos.js');
  const r = await procesarFoto(grande, { origen: 'camara', fase: 'antes', etiqueta: 'SIOS 900001', ref: 'HER-9001', ladoMax: u.LADO_HERBICIDA, calidad: u.CALIDAD_HERBICIDA });
  igual(r.ancho, 1024, 'lado largo a 1024 px');
});

prueba('carpeta de Teams y nombre de archivos', () => {
  igual(carpetaDestino(ej.parteInfra()), '2026-10-14/Infra/INF-9001_Ana_Prueba');
  igual(carpetaDestino(ej.parteSuper()), '2026-10-14/Super/SUP-9001_Ana_Prueba');
  igual(carpetaDestino(ej.parteMaqVia()), '2026-10-14/Maquinaria/MAQ-9001_Ana_Prueba');
  igual(carpetaDestino(ej.parteLoco('dresina')), '2026-10-14/Maquinaria/DRE-9001_Ana_Prueba');
  const r = { ...ej.parteInfra(), rev: 2 };
  igual(nombreBase(r), '2026-10-14_INFRA_INF-9001_v2_Ana_Prueba');
});

// ---------- PDF y envío de los 5 tipos de parte ----------

const tipos = [
  ['INFRA', ej.parteInfra], ['SUPER', ej.parteSuper], ['MAQUINARIA de vía', ej.parteMaqVia],
  ['locomotora', () => ej.parteLoco('locomotora')], ['dresina', () => ej.parteLoco('dresina')], ['HERBICIDA', ej.parteHerbicida],
];

/** Genera el PDF apuntando cada texto que se escribe (jsPDF lo comprime: así se puede comprobar qué lleva). */
async function textosDelPdf(p, leerFoto = async () => jpeg()) {
  const J = window.jspdf.jsPDF;
  const textos = [];
  let imagenes = 0;
  let orientacion = '';
  window.jspdf.jsPDF = function (o) {
    orientacion = o.orientation;
    const d = new J(o);
    const text = d.text.bind(d);
    const addImage = d.addImage.bind(d);
    d.text = (t, ...r) => { textos.push(...[].concat(t).map(String)); return text(t, ...r); };
    d.addImage = (...r) => { imagenes++; return addImage(...r); };
    return d;
  };
  try {
    const pdf = await generarPDF(p, ej.config, 'prueba', leerFoto);
    return { pdf, texto: textos.join('\n'), imagenes, orientacion };
  } finally {
    window.jspdf.jsPDF = J;
  }
}

prueba('PDF HERBICIDA: calcado del papel (vertical), con medio y m² por medio, producto, caldo y firma, sin anexo de fotos', async () => {
  const p = ej.parteHerbicida();
  p.personal = [{ ...p.personal[0], nombre: 'Luis Ejemplo' }, ...p.personal];   // el capataz (Ana Prueba) no va el primero
  const { pdf, texto, imagenes, orientacion } = await textosDelPdf(p);
  igual(await pdf.slice(0, 5).text(), '%PDF-');
  igual(orientacion, 'portrait', 'hoja vertical, como el papel');
  igual((await textosDelPdf(ej.parteInfra())).orientacion, 'landscape', 'los demás partes siguen apaisados');
  // Los apartados y columnas del papel, y lo que el papel no tiene (medio, solo una parte, L/ha, fotos).
  for (const t of ['PARTE HERBICIDA', 'MANTENIMIENTO LAV ESTE UTE', 'ENCARGADO', 'FECHA', 'Ref. HER-9001',
    'PERSONAL', 'ET / PSH', 'CATEGORIA', 'HORAS', 'OBSERVACIONES', 'Cualificado: Ana Prueba', 'Básico: Luis Ejemplo',
    'ACTA', 'TELEF', 'ENTRADA', 'SALIDA', 'PK INICIO', 'PK FINAL', 'SI/NO', 'DESCRIPCION TRABAJOS', '45821', 'Cuba prueba 1',
    'Línea', 'Caso SIOS', 'Superficie m2', 'Superficie Total', '900001', '919000', '886 de 1.650', 'solo una parte', 'Mochila', 'Máquina',
    'Mochila: 114 m²', 'Máquina: 886 m²', '1.000 m²', '0,1 ha', '4 fotos en la carpeta del parte',
    'SE TOMAN MEDIDAS PREVENTIVAS ANTIINCENDIOS:', 'EXTINTORES', 'OTROS MEDIOS:',
    'Producto', 'Dosis / Litro', 'Caldo / Hectárea', 'Producto Total Utilizado', 'Caldo Total Utilizado', 'Firma Aplicador',
    'Producto prueba A', '3,9', '39', '300 L', '3.000 L/ha', 'El aplicador confirma que son las cantidades reales.']) {
    cierto(texto.includes(t), `el PDF no lleva «${t}»`);
  }
  // El capataz sale el primero, como «Cualificado»; el otro, «Básico».
  const iCual = texto.indexOf('Cualificado');
  cierto(iCual >= 0 && texto.indexOf('Ana Prueba', iCual) < texto.indexOf('Luis Ejemplo', iCual), 'el capataz va el primero');
  igual(imagenes, 0, 'sin anexo de fotos');
  cierto(!texto.includes('ANEXO'), 'sin anexo de fotos');
  // Sin ocupar la vía, sin confirmar las cantidades y un caso sin fotos: se ve (lo rojo, en texto).
  const q = { ...ej.parteHerbicida(), sinOcupacion: true, horaInicio: '07:30', horaFin: '14:00', confirmaCantidades: false };
  q.trabajos[1] = { ...q.trabajos[1], fotos: [], sinFotos: true, motivoSinFotos: 'Sin batería' };
  const b = (await textosDelPdf(q)).texto;
  for (const t of ['Hoy no se ha ocupado la vía', '07:30', '14:00', 'SIN CONFIRMAR', 'SIN FOTOS: caso 2 (SIOS 919000): Sin batería', '2 fotos en la carpeta']) {
    cierto(b.includes(t), `sin ocupación / sin confirmar / sin fotos: falta «${t}»`);
  }
  // Jornada sin trabajos: personal y motivo, nada de casos ni producto.
  const s = (await textosDelPdf({ ...ej.parteHerbicida(), sinTrabajos: true, motivoSinTrabajos: 'Lluvia / meteorología' })).texto;
  cierto(s.includes('No se ha podido trabajar: Lluvia') && !s.includes('Caso SIOS') && !s.includes('Caldo Total'), 'jornada sin trabajos');
  // Rectificativo.
  const r = (await textosDelPdf({ ...ej.parteHerbicida(), rev: 2, rectificaA: { rev: 1, cierre: '2026-10-14T18:00:00+02:00' } })).texto;
  cierto(r.includes('PARTE RECTIFICATIVO') && r.includes('Rev. 2'), 'rectificativo');
  // Muchos casos (35): las filas siguen saliendo en varias páginas, sin perder ninguno.
  const m = ej.parteHerbicida();
  m.trabajos = Array.from({ length: 35 }, (_, i) => ({ ...m.trabajos[0], id: `c${i}`, referencia: { tipo: 'SIOS', codigo: String(800000 + i), motivo: '' } }));
  const mt = (await textosDelPdf(m)).texto;
  cierto(['800000', '800017', '800034'].every((x) => mt.includes(x)), '35 casos en el PDF');
});

prueba('envío HERBICIDA: el correo dice los casos, los m², el caldo y los casos sin fotos', async () => {
  const p = ej.parteHerbicida();
  p.trabajos[1] = { ...p.trabajos[1], fotos: [], sinFotos: true, motivoSinFotos: 'Sin batería' };
  const r = await prepararEnvio(p, ej.config, async () => jpeg(), 'prueba');
  cierto(r.asunto.startsWith('PARTE LAV · HERBICIDA · '), r.asunto);
  for (const t of ['Encargado (aplicador cualificado): Ana Prueba', 'Casos SIOS (2, 1.000 m²): 900001, 919000 (solo una parte)',
    'Caldo: 300 L (3.000 L/ha)', 'Producto: Producto prueba A 13 ml/L', 'AVISO: casos sin fotos: caso 2, SIOS 919000 (Sin batería)']) {
    cierto(r.cuerpo.includes(t), `el correo no dice «${t}»: ${r.cuerpo}`);
  }
});

prueba('herbicida: números a la española, «1.200» dudoso, nº de producto y SIOS repetidos', () => {
  igual(['1650', '11114', 1368, '26.5', '1,5', 0.039, 3.9, '', -1234.5, 1000000, 'abc'].map(util.fmtNum),
    ['1.650', '11.114', '1.368', '26,5', '1,5', '0,04', '3,9', '0', '-1.234,5', '1.000.000', '0'], 'siempre con punto de miles');
  igual(['1.200', '12.345.678', '26.5', '1200', '1,200', '0.125', ' 3.000 '].map(val.pareceMiles), [true, true, false, false, false, false, true]);
  const msgs = (p) => val.validarHer(p).map((x) => x.msg);
  // «1.200» a mano en el caldo, en la dosis y en los m² hechos: se pide escribirlo sin dudas.
  const p = ej.parteHerbicida();
  p.caldo = '1.200';
  p.trabajos[1].m2Hechos = '1.200';
  p.productos = [{ nombre: '', dosis: '', otro: false }, { nombre: 'Producto prueba A', dosis: '', otro: false }, { nombre: 'Producto prueba B', dosis: '2.500', otro: false }];
  const m = msgs(p);
  cierto(m.includes('Caldo gastado «1.200»: escríbelo sin punto (1200) o, si lleva decimales, con coma.'), m.join(' | '));
  cierto(m.some((x) => x.startsWith('Caso 2: m² hechos: «1.200»')), m.join(' | '));
  // El número del producto es el de la pantalla aunque el primero esté vacío (y el vacío no se queja).
  cierto(m.includes('Producto 2: pon la dosis (ml por litro).') && m.some((x) => x.startsWith('Producto 3: dosis «2.500»')), m.join(' | '));
  cierto(!m.some((x) => x.startsWith('Producto 1')), 'el producto vacío no cuenta');
  // m² del caso: los de la lista no se miran («1.250» puede ser 1,25 en la lista); escritos a mano, sí.
  const q = ej.parteHerbicida();
  q.trabajos[0].superficie = '1.250';
  cierto(!msgs(q).some((x) => x.includes('m² del caso:')), 'de la lista, no');
  q.trabajos[0].deLista = false;
  cierto(msgs(q).some((x) => x.startsWith('Caso 1: m² del caso: «1.250»')), msgs(q).join(' | '));
  // Repetidos por las cifras del nº, como el nombre de las fotos.
  const r = ej.parteHerbicida();
  r.trabajos[1].referencia.codigo = 'S-900.001';
  cierto(msgs(r).includes('Caso 2: el SIOS 900001 ya está en el caso 1.'), msgs(r).join(' | '));
  igual(modelo.codigoSios(r.trabajos[1]), '900001');
  // quitarDatosLista vacía lo que vino de la lista y nada más.
  const t = modelo.quitarDatosLista({ ...ej.parteHerbicida().trabajos[0] });
  igual([t.linea, t.via, t.pkInicio, t.pkFin, t.superficie, t.ubicacion, t.desbroce, t.deLista, t.referencia.codigo, t.fotos.length, t.medio],
    ['', '', '', '', '', '', '', false, '900001', 2, 'mochila']);
});

prueba('recorrido herbicida: cambiar a mano el nº de un caso elegido de la lista vacía sus datos y sigue escribiendo', async () => {
  const { m } = await appEnMarco();
  const p = borrador({ ...ej.parteHerbicida(), id: crypto.randomUUID() });
  try {
    await pantalla((e) => { e.vista = 'trabajo'; e.parte = p; e.trabajoIdx = 0; e.config = ej.configHer; e.perfil = perfilConToken(); });
    const t = p.trabajos[0];
    const teclea = (v) => { const el = m.app.querySelector('#buscar-caso'); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
    teclea('90000');
    igual([t.referencia.codigo, t.deLista, t.linea, t.via, t.pkInicio, t.superficie], ['90000', false, '', '', '', ''], 'datos del caso anterior vaciados');
    const el = m.app.querySelector('#buscar-caso');
    igual([el.value, m.app.ownerDocument.activeElement === el, el.selectionStart], ['90000', true, 5], 'el cursor sigue al final del nº');
    cierto(!m.app.querySelector('[data-bind="trabajos.0.linea"]') || m.app.querySelector('[data-bind="trabajos.0.linea"]').value === '', 'la pantalla ya no enseña la línea vieja');
    // Lo siguiente que escriba ya no toca nada más (ni repinta).
    t.linea = '044';
    teclea('900002');
    igual([t.referencia.codigo, t.linea], ['900002', '044']);
  } finally {
    m.estado.parte = null;
    await new Promise((r) => setTimeout(r, 700));   // que el guardado diferido no caiga sobre otra prueba
    await descartarDelMovil(p.id);
  }
});

for (const [nombre, hacer] of tipos) {
  prueba(`PDF y envío: ${nombre}`, async () => {
    const p = hacer();
    const foto = await jpeg();
    const leerFoto = async () => foto;
    const pdf = await generarPDF(p, ej.config, 'prueba', leerFoto);
    cierto(pdf instanceof Blob && pdf.size > 1000, 'el PDF está vacío');
    const cabecera = await pdf.slice(0, 5).text();
    igual(cabecera, '%PDF-', 'cabecera del PDF');
    const r = await prepararEnvio(p, ej.config, leerFoto, 'prueba');
    igual(r.archivos.length, 3, 'número de adjuntos');
    cierto(r.asunto.startsWith('PARTE LAV · '), 'el asunto debe empezar por «PARTE LAV» (lo usa Power Automate)');
    const datos = JSON.parse(await r.archivos[1].text());
    igual(datos.carpeta, carpetaDestino(p), 'carpeta en Datos');
    const fotos = JSON.parse(await r.archivos[2].text());
    igual(fotos.formato, 'fotos-parte-lav');
    const esperadas = p.trabajos.reduce((n, t) => n + t.fotos.length, 0) + (p.formato1 || []).length;
    igual(fotos.fotos.length, esperadas, 'fotos en el adjunto');
    cierto(fotos.fotos.every((f) => f.base64 && /\.jpg$/.test(f.archivo)), 'fotos sin datos o sin nombre .jpg');
    if (p.formato1 && p.formato1.length) cierto(fotos.fotos.some((f) => f.archivo === 'Formato1_1.jpg'), 'falta Formato1_1.jpg');
  });
}

prueba('envío: registros DRP de la bateadora, aparte y sin tocar sus bytes', async () => {
  const bytes = new Uint8Array([0xEF, 0xBB, 0xBF, ...new TextEncoder().encode('<?xml version="1.0"?><DPRMessData/>')]);   // con BOM, como los reales
  const blob = new Blob([bytes]);
  const nombre = '495+940 al 495+840 via2 reg1.drp';
  const p = ej.parteMaqVia();
  // El tercero solo se distingue por los símbolos: limpio, se llamaría igual que los otros dos.
  p.drp = [{ id: 'd1', nombre, tam: blob.size }, { id: 'd2', nombre, tam: 9 }, { id: 'd3', nombre: '495+940_al_495+840 via2 reg1.drp', tam: 8 }];
  const leer = async () => blob;
  const r = await prepararEnvio(p, ej.config, leer, 'prueba');
  igual(r.archivos.length, 3, 'los 3 de siempre (Gmail de emergencia comparte solo estos)');
  igual(r.drp.map((f) => f.name), ['495_940_al_495_840_via2_reg1.drp', '495_940_al_495_840_via2_reg1_2.drp', '495_940_al_495_840_via2_reg1_3.drp'],
    'nombre limpio como en el servidor (el mismo que llega a Teams); si se repite, _2, _3');
  igual(r.drp.map((f) => f.name), r.drp.map((f) => f.name.replace(/[^\w.\-]/g, '_')), 'el servidor no les cambia el nombre');
  igual([...new Uint8Array(await r.drp[0].arrayBuffer())], [...bytes], 'el DRP va tal cual, con su BOM');
  const datos = JSON.parse(await r.archivos[1].text());
  igual(datos.archivos.drp, r.drp.map((f) => f.name), 'Datos_ dice qué DRP van');
  igual(datos.drp.map((d) => d.archivo), r.drp.map((f) => f.name));
  cierto(r.cuerpo.includes('Registros DRP adjuntos: 3'), 'el correo dice cuántos DRP van');
  cierto(!r.cuerpoGmail.includes('adjuntos: 3') && r.cuerpoGmail.includes('NO van en este correo'), 'por Gmail de emergencia dice que no van');
  // Lo que se manda al servidor: los 3 de siempre y los DRP en base64, sin perder ni un byte.
  const env = await archivosParaServidor(r);
  igual(env.map((a) => a.nombre), [...r.archivos.map((f) => f.name), ...r.drp.map((f) => f.name)]);
  igual([env[1].tipo, env[2].tipo, typeof env[1].texto], ['text/plain', 'text/plain', 'string'], 'Datos y Fotos van como texto, igual que antes');
  igual(env[3].tipo, 'application/octet-stream');
  igual(Array.from(atob(env[3].base64), (c) => c.charCodeAt(0)), [...bytes], 'base64 del DRP');
  // Revisión 2: _v2, como las fotos, para no pisar en Teams los de la revisión 1.
  const r2 = await prepararEnvio({ ...p, rev: 2, drp: [p.drp[0]] }, ej.config, leer, 'prueba');
  igual(r2.drp.map((f) => f.name), ['495_940_al_495_840_via2_reg1_v2.drp']);
  // Sin DRP, o jornada sin trabajos: nada cambia.
  for (const q of [ej.parteMaqVia(), { ...p, sinTrabajos: true, motivoSinTrabajos: 'Avería' }]) {
    const r3 = await prepararEnvio(q, ej.config, leer, 'prueba');
    igual(r3.drp, [], 'sin DRP');
    cierto(!('drp' in JSON.parse(await r3.archivos[1].text()).archivos), 'Datos_ sin archivos.drp');
    cierto(!r3.cuerpo.includes('DRP') && r3.cuerpoGmail === r3.cuerpo, 'el correo no habla de DRP');
  }
  await falla(() => prepararEnvio(p, ej.config, async () => null, 'prueba'), 'un DRP que ya no está en el móvil');
});

prueba('PDF y envío: trabajo no realizado y trabajo sin fotos', async () => {
  const p = ej.parteInfra();
  Object.assign(p.trabajos[0], { finalizado: false, noRealizado: true, motivoNoRealizado: 'Lluvia / meteorología', fotos: [] });
  Object.assign(p.trabajos[1], { sinFotos: true, motivoSinFotos: 'Prohibido fotografiar en la zona', fotos: [] });
  const leerFoto = async () => jpeg();
  const pdf = await generarPDF(p, ej.config, 'prueba', leerFoto);
  igual(await pdf.slice(0, 5).text(), '%PDF-', 'cabecera del PDF');
  const r = await prepararEnvio(p, ej.config, leerFoto, 'prueba');
  cierto(r.cuerpo.includes('[NO REALIZADO: Lluvia / meteorología]'), 'el correo dice que no se ha realizado');
  cierto(r.cuerpo.includes('AVISO: trabajos sin fotos: trabajo 2 (Prohibido fotografiar en la zona).'), 'aviso de sin fotos en el correo');
  const datos = JSON.parse(await r.archivos[1].text());
  igual(JSON.parse(await r.archivos[2].text()).fotos.length, 0, 'sin fotos en el adjunto');
  cierto(JSON.stringify(datos).includes('"noRealizado":true'), 'los datos llevan el campo nuevo');
});

prueba('jornada sin trabajos: solo pide el motivo y sale clara en el PDF y el correo', async () => {
  const vacia = (extra = {}) => ({ ...ej.parteInfra(), trabajos: [], formato1: [], medidas: [], antiincendios: '', usaMaquinaria: null, usaVehiculos: null, ...extra });
  // Sin marcarla, un parte sin trabajos sigue sin poder cerrarse.
  cierto(val.validar(vacia()).some((x) => x.msg === 'Añade al menos un trabajo.'), 'sin casilla pide trabajos');
  // Con la casilla, solo falta el motivo (no trabajos, maquinaria, vehículos ni medidas).
  igual(val.validar(vacia({ sinTrabajos: true })).map((x) => x.msg), ['Indica por qué no se ha podido trabajar.']);
  igual(val.validar(vacia({ sinTrabajos: true, sinTrabajosOtro: true })).map((x) => x.msg),
    ['Has elegido «Otro» motivo: escribe por qué no se ha podido trabajar.']);
  igual(val.validar(vacia({ sinTrabajos: true, motivoSinTrabajos: 'Lluvia / meteorología' })), [], 'con motivo, se puede cerrar');
  igual(val.validar(vacia({ sinTrabajos: true, motivoSinTrabajos: 'x', personal: [] })).map((x) => x.msg),
    ['Añade al menos una persona en «Personal».'], 'el personal sigue siendo obligatorio');
  igual(val.validar(vacia({ sinTrabajos: true, motivoSinTrabajos: 'x', fecha: '' })).length, 1, 'la fecha también');
  for (const tipo of ['INFRA', 'SUPER']) {
    const p = vacia({ tipo, sinTrabajos: true, motivoSinTrabajos: 'Avería de maquinaria o vehículos', observaciones: 'Bateadora averiada' });
    const leerFoto = async () => jpeg();
    igual(await (await generarPDF(p, ej.config, 'prueba', leerFoto)).slice(0, 5).text(), '%PDF-', `PDF ${tipo}`);
    const r = await prepararEnvio(p, ej.config, leerFoto, 'prueba');
    cierto(r.asunto.endsWith('· SIN TRABAJOS'), r.asunto);
    cierto(r.asunto.startsWith('PARTE LAV'), 'Power Automate lo sigue filtrando por el asunto');
    cierto(r.cuerpo.includes('JORNADA SIN TRABAJOS: Avería de maquinaria o vehículos.'), r.cuerpo);
    igual(JSON.parse(await r.archivos[2].text()).fotos.length, 0, 'sin fotos');
    cierto((await r.archivos[1].text()).includes('"sinTrabajos": true'), 'los datos llevan la marca');
  }
});

prueba('jornada sin trabajos en maquinaria (avería): vía, locomotora y dresina', async () => {
  const motivo = 'Avería de maquinaria o vehículos';
  const casos = [['vía', ej.parteMaqVia(), val.validarMaq], ['locomotora', ej.parteLoco(), val.validarLD], ['dresina', ej.parteLoco('dresina'), val.validarLD]];
  for (const [nombre, base, validarX] of casos) {
    const sin = (extra = {}) => ({ ...base, sinTrabajos: true, tajos: [], realizados: [], vagones: [], horaInicio: '', horaFin: '', acta: '', evb: null, ...extra });
    cierto(validarX({ ...sin(), sinTrabajos: false }).length > 0, `${nombre}: sin la casilla, un parte vacío no se puede cerrar`);
    igual(validarX(sin()).map((x) => x.msg), ['Indica por qué no se ha podido trabajar.'], `${nombre}: solo falta el motivo`);
    igual(validarX(sin({ motivoSinTrabajos: motivo })), [], `${nombre}: con motivo se puede cerrar`);
    igual(validarX(sin({ motivoSinTrabajos: motivo, fecha: '' })).length, 1, `${nombre}: la fecha sigue siendo obligatoria`);
    const p = sin({ motivoSinTrabajos: motivo, observaciones: 'Se rompió la bomba de gasoil' });
    const leerFoto = async () => jpeg();
    igual(await (await generarPDF(p, ej.config, 'prueba', leerFoto)).slice(0, 5).text(), '%PDF-', `${nombre}: PDF`);
    const r = await prepararEnvio(p, ej.config, leerFoto, 'prueba');
    cierto(r.asunto.endsWith('· SIN TRABAJOS') && r.asunto.startsWith('PARTE LAV'), `${nombre}: ${r.asunto}`);
    cierto(r.cuerpo.includes(`JORNADA SIN TRABAJOS: ${motivo}.`) && r.cuerpo.includes('Máquina:'), `${nombre}: ${r.cuerpo}`);
    const datos = JSON.parse(await r.archivos[1].text());
    cierto(datos.sinTrabajos === true && !(datos.tajos || []).length && !(datos.realizados || []).length, `${nombre}: los datos no llevan trabajos`);
  }
  // Un parte con trabajos apuntados antes de marcar la casilla no los manda.
  const viejo = { ...ej.parteInfra(), sinTrabajos: true, motivoSinTrabajos: 'Lluvia / meteorología' };
  const r = await prepararEnvio(viejo, ej.config, async () => jpeg(), 'prueba');
  igual(JSON.parse(await r.archivos[2].text()).fotos.length, 0, 'sin fotos de trabajos que ya no cuentan');
  igual(JSON.parse(await r.archivos[1].text()).trabajos, [], 'sin trabajos');
});

prueba('máquina averiada (vía, locomotora y dresina): fecha, hora, lugar y motivo obligatorios; sale en el PDF, el correo y el Datos_', async () => {
  const casos = [['vía', ej.parteMaqVia(), val.validarMaq], ['locomotora', ej.parteLoco(), val.validarLD], ['dresina', ej.parteLoco('dresina'), val.validarLD]];
  const foto = await jpeg();
  const leer = async () => foto;
  const pideAveria = (validarX, p) => validarX(p).map((x) => x.msg).filter((m) => m.startsWith('Máquina averiada'));
  const motivo = 'Rotura del latiguillo hidráulico';
  const ok = { si: true, fecha: '2026-11-29', hora: '03:15', lugar: 'PK 322+500, vía 2', motivo };
  for (const [nombre, base, validarX] of casos) {
    const con = (averia, extra = {}) => ({ ...base, ...extra, averia });
    // Sin marcar, no se pide nada.
    igual(pideAveria(validarX, con(modelo.nuevaAveria())), [], `${nombre}: sin marcar`);
    // Marcada, pide fecha y motivo (también en una jornada sin trabajos).
    for (const extra of [{}, { sinTrabajos: true, motivoSinTrabajos: 'Avería de maquinaria o vehículos' }]) {
      igual(pideAveria(validarX, con({ si: true, fecha: '', hora: '3:1', lugar: ' ', motivo: '  ' }, extra)),
        ['Máquina averiada: pon la fecha de la avería.', 'Máquina averiada: pon la hora de la avería.',
          'Máquina averiada: escribe dónde se ha averiado.', 'Máquina averiada: escribe el motivo.'], `${nombre}: faltan los cuatro`);
      igual(pideAveria(validarX, con(ok, extra)), [], `${nombre}: completa`);
    }
    const p = con(ok);
    const pdf = (await textosDelPdf(p)).texto;
    cierto(pdf.includes('MÁQUINA AVERIADA') && pdf.includes('29/11/2026 a las 03:15') && pdf.includes('PK 322+500, vía 2') && pdf.includes(motivo), `${nombre}: PDF`);
    const r = await prepararEnvio(p, ej.config, leer, 'prueba');
    cierto(r.asunto.startsWith('PARTE LAV · ') && r.asunto.endsWith('· AVERIADA'), `${nombre}: ${r.asunto}`);
    cierto(r.cuerpo.includes(`MÁQUINA AVERIADA el 29/11/2026 a las 03:15 en PK 322+500, vía 2: ${motivo}.`) && r.cuerpoGmail.includes('MÁQUINA AVERIADA'), `${nombre}: ${r.cuerpo}`);
    igual(JSON.parse(await r.archivos[1].text()).averia, ok, `${nombre}: Datos_`);
    const s = await prepararEnvio(con(ok, { sinTrabajos: true, motivoSinTrabajos: 'x' }), ej.config, leer, 'prueba');
    cierto(s.asunto.endsWith('· SIN TRABAJOS · AVERIADA'), `${nombre}: ${s.asunto}`);
    // Marcada y luego desmarcada: lo escrito no viaja ni se ve.
    const q = con({ ...ok, si: false });
    const rq = await prepararEnvio(q, ej.config, leer, 'prueba');
    cierto(!rq.asunto.includes('AVERIADA') && !rq.cuerpo.includes('AVERIADA'), `${nombre}: desmarcada`);
    igual(JSON.parse(await rq.archivos[1].text()).averia, modelo.nuevaAveria(), `${nombre}: Datos_ limpio`);
    cierto(!(await textosDelPdf(q)).texto.includes('AVERIADA'), `${nombre}: PDF sin franja`);
    // Parte cerrado de antes de la casilla: se envía como siempre, sin el campo.
    const viejo = structuredClone(base);
    delete viejo.averia;
    const rv = await prepararEnvio(viejo, ej.config, leer, 'prueba');
    cierto(!('averia' in JSON.parse(await rv.archivos[1].text())), `${nombre}: parte antiguo`);
    // Borrador antiguo: gana la casilla sin marcar y nada más.
    const b = { ...borrador(structuredClone(viejo)), esquema: 4 };
    const esperado = JSON.stringify({ ...b, esquema: modelo.ESQUEMA, averia: modelo.nuevaAveria() });
    igual(JSON.stringify(modelo.migrarParte(b)), esperado, `${nombre}: migración 4 → 6`);
    // Borrador de la 0.32.0 (esquema 5) con la avería ya marcada: gana hora y lugar vacíos y conserva lo escrito.
    const b5 = { ...borrador(structuredClone(base)), esquema: 5, averia: { si: true, fecha: '2026-11-29', motivo } };
    igual(modelo.migrarParte(b5).averia, { si: true, fecha: '2026-11-29', hora: '', lugar: '', motivo }, `${nombre}: migración 5 → 6`);
    igual(pideAveria(validarX, b5), ['Máquina averiada: pon la hora de la avería.', 'Máquina averiada: escribe dónde se ha averiado.'], `${nombre}: tras migrar pide hora y lugar`);
    igual(JSON.stringify(modelo.migrarParte(structuredClone({ ...b5, esquema: 5 }))), JSON.stringify(b5), `${nombre}: repetirlo no cambia nada`);
  }
  const infra = { ...borrador(ej.parteInfra()), esquema: 4 };
  cierto(!('averia' in modelo.migrarParte(infra)), 'INFRA no lleva avería');
});

prueba('envío: avisa si falta una foto', async () => {
  await falla(() => prepararEnvio(ej.parteInfra(), ej.config, async () => null, 'prueba'), 'foto que falta');
});

prueba('envío: aviso de fotos de galería sin fecha original', async () => {
  const foto = await jpeg();
  const r = await prepararEnvio(ej.parteInfra(), ej.config, async () => foto, 'prueba');
  cierto(r.cuerpo.includes('AVISO: fotos de galería sin fecha original'), 'falta el aviso en el correo');
});

// ---------- fotos ----------

prueba('fotos: detecta HEIC por tipo, nombre y firma', () => {
  cierto(esHeic({ type: 'image/heic', name: 'a' }), 'por tipo');
  cierto(esHeic({ type: '', name: '1000089762.HEIC' }), 'por nombre');
  const buf = new Uint8Array([0, 0, 0, 24, ...'ftypheic'.split('').map((c) => c.charCodeAt(0)), 0, 0, 0, 0]).buffer;
  cierto(esHeic({ type: '', name: 'x' }, buf), 'por firma');
  cierto(!esHeic({ type: 'image/jpeg', name: 'a.jpg' }, new ArrayBuffer(16)), 'un JPEG no es HEIC');
});

prueba('fotos: el convertidor HEIC se carga con su huella (SRI) y el service worker lo guarda igual', async () => {
  const fotos = await fetch('../js/fotos.js', { cache: 'no-store' }).then((r) => r.text());
  const sw = await fetch('../sw.js', { cache: 'no-store' }).then((r) => r.text());
  const sri = fotos.match(/HEIC2ANY_SRI\s*=\s*'(sha(?:384|512)-[A-Za-z0-9+/=]+)'/);
  cierto(sri, 'fotos.js no define HEIC2ANY_SRI');
  cierto(/s\.integrity\s*=\s*HEIC2ANY_SRI/.test(fotos), 'el script no lleva integrity');
  cierto(/s\.crossOrigin\s*=\s*'anonymous'/.test(fotos), 'el script no pide CORS (sin eso la huella no se comprueba)');
  cierto(/new Request\(HEIC2ANY,\s*\{[^}]*mode:\s*'cors'/.test(sw), 'sw.js debe guardar el convertidor en modo CORS, no opaco');
  const url = fotos.match(/export const HEIC2ANY\s*=\s*'([^']+)'/)[1];
  cierto(sw.includes(`'${url}'`), 'sw.js y fotos.js apuntan a archivos distintos');
});

prueba('fotos: procesa una foto de cámara (sello y tamaño)', async () => {
  const f = new File([await jpeg(800, 600)], 'prueba.jpg', { type: 'image/jpeg' });
  const r = await procesarFoto(f, { origen: 'camara', fase: 'antes', etiqueta: 'T1 · SIOS S-1', ref: 'INF-9001' });
  cierto(r.blob instanceof Blob && r.blob.size > 0, 'sin imagen');
  cierto(r.ancho > 0 && r.alto > 0, 'sin medidas');
  cierto(r.fechaFoto, 'sin fecha');
});

prueba('fotos: un archivo que no es imagen da error', async () => {
  const f = new File(['esto no es una foto'], 'nota.jpg', { type: 'image/jpeg' });
  await falla(() => procesarFoto(f, { origen: 'galeria', fase: 'antes', etiqueta: 'x', ref: 'x' }), 'archivo roto');
});

prueba('fotos: el fallo de una foto guarda la causa real para la hoja Errores', async () => {
  const f = new File(['esto no es una foto'], 'nota.jpg', { type: 'image/jpeg' });
  let error = null;
  try { await procesarFoto(f, { origen: 'galeria', fase: 'antes', etiqueta: 'x', ref: 'x' }); } catch (e) { error = e; }
  cierto(error, 'debía fallar');
  const ua = 'Mozilla/5.0 (Linux; Android 14; K; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36';
  const t = detalleFalloFoto(error, f, ua);
  cierto(t.startsWith('formato · image/jpeg 0 KB'), t);
  cierto(t.includes('ini 65 73 74 6f 20 6e 6f 20'), `sin los primeros bytes: ${t}`);
  cierto(t.endsWith('Chrome 131 · Android 14 · webview'), t);
  cierto(t.length <= 200, `más de 200 caracteres (se cortaría): ${t.length}`);
  cierto(!/\d{6,}/.test(t), 'con 6 cifras seguidas la limpieza de fallos.js lo taparía');
  igual(navegadorCorto('Mozilla/5.0 (Linux; Android 13; SM-A536B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36'),
    'SamsungBrowser 26 · Android 13');
  igual(navegadorCorto('Mozilla/5.0 (Windows NT 10.0; Win64; x64)'), 'otro navegador');
});

prueba('fotos: reducirFoto encoge la foto ya sellada', async () => {
  const b = await reducirFoto(await jpeg(1600, 1200), 0.5);
  const img = await createImageBitmap(b);
  igual([img.width, img.height], [800, 600]);
});

prueba('envío: factorParaCaber', () => {
  const MB = 1048576;
  igual(factorParaCaber(10 * MB, 8 * MB), 1, 'cabe: no se toca');
  const f = factorParaCaber(44 * MB, 40 * MB);
  cierto(f > 0.6 && f < 0.7, `44 MB con 40 de fotos: lado a ~0,65 (${f})`);
  igual(factorParaCaber(500 * MB, 499 * MB), MIN_FACTOR_FOTO, 'nunca por debajo del mínimo');
  cierto(factorParaCaber(23 * MB, 22.9 * MB) <= 0.95, 'siempre baja algo si no cabe');
});

prueba('envío: un parte que no cabe en el correo se manda con las fotos reducidas', async () => {
  // Foto con ruido (no se comprime): pesa de verdad.
  const cv = document.createElement('canvas');
  cv.width = 2000; cv.height = 1500;
  const cx = cv.getContext('2d');
  const d = cx.createImageData(2000, 1500);
  for (let i = 0; i < d.data.length; i++) d.data[i] = (i % 4 === 3) ? 255 : Math.random() * 255;
  cx.putImageData(d, 0, 0);
  const pesada = await new Promise((res) => cv.toBlob(res, 'image/jpeg', 0.92));
  const p = ej.parteInfra();
  const n = Math.ceil((28 * 1048576) / (pesada.size * 1.34));
  const base = p.trabajos[0].fotos[0];
  p.trabajos[0].fotos = Array.from({ length: n }, (_, i) => ({ ...base, id: `fp${i}` }));
  p.trabajos[1].fotos = [];
  const leer = async () => pesada;
  const sinReducir = await prepararEnvio(p, ej.config, leer, 'prueba');
  cierto(pesoParte(sinReducir) > MAX_PARTE_BYTES, `la prueba necesita un parte que no quepa (${pesoParte(sinReducir)})`);
  const r = await prepararEnvioQueQuepa(p, ej.config, leer, 'prueba', reducirFoto);
  cierto(pesoParte(r) <= MAX_PARTE_BYTES, `sigue sin caber: ${Math.round(pesoParte(r) / 1048576)} MB`);
  cierto(r.reducidas > 0 && r.reducidas < 1, 'debía decir que ha reducido');
  cierto(/AVISO: fotos reducidas/.test(r.cuerpo) && r.cuerpo.trim().endsWith('No cambies los adjuntos.'), 'aviso para la oficina antes de la última línea');
  igual(JSON.parse(await r.archivos[2].text()).fotos.length, n, 'van todas las fotos');
  // Uno que cabe no se toca.
  const pequeno = await prepararEnvioQueQuepa(ej.parteInfra(), ej.config, async () => jpeg(), 'prueba', reducirFoto);
  igual(pequeno.reducidas, 0);
  cierto(!/fotos reducidas/.test(pequeno.cuerpo));
});

// ---------- cola de salida (servidor simulado con fetch falso) ----------

async function conFetch(falso, fn) {
  const real = window.fetch;
  window.fetch = async (url, op) => (String(url).startsWith(SERVIDOR_URL) ? falso(url, op) : real(url, op));
  try { return await fn(); } finally { window.fetch = real; }
}
const respuesta = (o) => new Response(JSON.stringify(o), { headers: { 'Content-Type': 'application/json' } });

async function conPerfil(fn) {
  const perfil = await db.kvGet('perfil');
  const cola = await db.listarSalida();
  for (const it of cola) await db.borrarSalida(it.id);
  await db.kvSet('perfil', { capataz: 'Ana Prueba', email: 'ana@ejemplo.test', token: 'token-prueba', cuenta: 'activo' });
  try { return await fn(); } finally {
    for (const it of await db.listarSalida()) await db.borrarSalida(it.id);
    for (const it of cola) await db.putSalida(it);
    if (perfil) await db.kvSet('perfil', perfil); else await db.kvSet('perfil', undefined);
  }
}

prueba('DRP: solo la bateadora los pide', () => {
  cierto(drp.llevaDrp(ej.parteMaqVia()), 'bateadora de vía');
  const otra = ej.parteMaqVia();
  Object.assign(otra.maquinasVia[0], { descripcion: 'Perfiladora PDB-110', trabajo: 'Perfilado' });
  cierto(!drp.llevaDrp(otra), 'perfiladora');
  otra.maquinasVia.push({ descripcion: 'Bateadora 08-475-4S', horas: '2', otro: false });
  cierto(drp.llevaDrp(otra), 'varias máquinas, una bateadora');
  otra.maquinasVia = [{ descripcion: 'Unimat 08-4x4/4s', trabajo: 'Bateo', horas: '6', otro: false }];
  cierto(drp.llevaDrp(otra), 'sin la palabra «bateadora», pero con trabajo de bateo');
  cierto(!drp.llevaDrp(ej.parteLoco()) && !drp.llevaDrp(ej.parteInfra()) && !drp.llevaDrp(null), 'otros partes');
});

prueba('DRP: qué archivos se admiten y por qué se rechazan', () => {
  const f = (name, size = 200000) => ({ name, size });
  const a = drp.admitirDrp([], [f('495+940 al 495+840 via2 reg1.drp'), f('foto.jpg'), f('vacio.drp', 0), f('MAYUS.DRP')]);
  igual(a.ok.map((x) => x.name), ['495+940 al 495+840 via2 reg1.drp', 'MAYUS.DRP']);
  igual(a.rechazados, [{ nombre: 'foto.jpg', motivo: 'extension' }, { nombre: 'vacio.drp', motivo: 'vacio' }]);
  // Repetido: mismo nombre y tamaño, tanto contra lo que ya hay como dentro de la misma tanda.
  const r = drp.admitirDrp([{ nombre: 'a.drp', tam: 10 }], [f('a.drp', 10), f('a.drp', 11), f('b.drp', 5), f('b.drp', 5)]);
  igual(r.ok.map((x) => `${x.name}:${x.size}`), ['a.drp:11', 'b.drp:5']);
  igual(r.rechazados.map((x) => x.motivo), ['repetido', 'repetido']);
  // Cantidad: 6 como máximo.
  const siete = Array.from({ length: 7 }, (_, i) => f(`r${i}.drp`, 1000));
  const c = drp.admitirDrp([], siete);
  igual(c.ok.length, util.MAX_DRP);
  igual(c.rechazados, [{ nombre: 'r6.drp', motivo: 'cantidad' }]);
  // Peso: 10 MB en total; un archivo grande no impide que quepan los pequeños que vengan después.
  const p = drp.admitirDrp([{ nombre: 'x.drp', tam: 6 * 1048576 }], [f('grande.drp', 5 * 1048576), f('chico.drp', 100000)]);
  igual(p.ok.map((x) => x.name), ['chico.drp']);
  igual(p.rechazados, [{ nombre: 'grande.drp', motivo: 'peso' }]);
  cierto(Object.values({ e: 'extension', v: 'vacio', r: 'repetido', c: 'cantidad', p: 'peso' }).every((m) => drp.textoMotivoDrp(m).length > 5), 'texto de cada motivo');
});

prueba('DRP: el nombre dice tramo, vía y registro; tamaños en texto', () => {
  igual(drp.leerNombreDrp('495+940 al 495+840 via2 reg1.drp'), { pkInicio: '495+940', pkFin: '495+840', via: '2', registro: '1' });
  igual(drp.leerNombreDrp('497+230 al 496+875 via1 reg1.drp').via, '1');
  igual(drp.leerNombreDrp('medicion final.drp'), null);
  igual(drp.leerNombreDrp(undefined), null);
  igual([drp.tamTexto(205851), drp.tamTexto(598311), drp.tamTexto(2500000), drp.tamTexto(10), drp.tamTexto(0)], ['201 KB', '584 KB', '2,4 MB', '1 KB', '1 KB']);
});

prueba('DRP: un borrador antiguo no cambia y rectificar quita los que faltan', () => {
  const viejo = { ...ej.parteMaqVia(), estado: 'borrador' };
  delete viejo.drp;
  cierto(!('drp' in modelo.normalizarParte(viejo)), 'un borrador antiguo no cambia');
  const p = ej.parteMaqVia();
  p.drp = [{ id: 'd1', nombre: 'a.drp', tam: 5 }, { id: 'd2', nombre: 'b.drp', tam: 6 }];
  igual(modelo.quitarFotosQueFaltan(p, new Set(['d2'])), 1);
  igual(p.drp.map((x) => x.id), ['d2']);
  const sup = ej.parteSuper();
  modelo.quitarFotosQueFaltan(sup, new Set());
  cierto(!('drp' in sup), 'rectificar un parte sin DRP no le añade el campo');
});

prueba('fotos antiguas: qué partes caducan y qué se quita al rectificar', () => {
  const ahora = new Date('2026-11-30T12:00:00+01:00');
  const enviado = (fecha, extra = {}) => ({ ...ej.parteInfra(), estado: 'enviado', envios: [{ fecha, recibido: fecha }], ...extra });
  cierto(modelo.fotosCaducadas(enviado('2026-10-30T10:00:00+01:00'), ahora), 'enviado hace 31 días');
  cierto(!modelo.fotosCaducadas(enviado('2026-11-01T10:00:00+01:00'), ahora), 'enviado hace 29 días');
  cierto(modelo.fotosCaducadas({ ...enviado(''), envios: ['2026-10-01T10:00:00+02:00'] }, ahora), 'envío por Gmail (fecha en texto)');
  for (const estadoP of ['borrador', 'cerrado', 'en-cola']) {
    cierto(!modelo.fotosCaducadas(enviado('2026-01-01T10:00:00+01:00', { estado: estadoP }), ahora), `${estadoP}: nunca`);
  }
  cierto(!modelo.fotosCaducadas(enviado('2026-01-01T10:00:00+01:00', { fotosBorradas: '2026-02-01T10:00:00+01:00' }), ahora), 'ya borradas');
  cierto(!modelo.fotosCaducadas(enviado('fecha rara'), ahora), 'fecha que no se entiende: no se borra');
  cierto(!modelo.fotosCaducadas({ ...enviado(''), envios: [] }, ahora), 'sin envíos: no se borra');
  // Rectificar: se quitan las fotos que ya no están; las que siguen, se quedan.
  const p = ej.parteSuper();
  p.formato1 = [{ id: 'fm1' }, { id: 'fm2' }];
  const todas = [...p.trabajos.flatMap((t) => t.fotos), ...p.formato1].length;
  igual(modelo.quitarFotosQueFaltan(p, new Set(['fm2'])), todas - 1);
  igual(p.trabajos.flatMap((t) => t.fotos).length, 0);
  igual(p.formato1, [{ id: 'fm2' }]);
  cierto(val.validar(p).length > 0, 'el parte rectificado sin fotos pide fotos nuevas');
});

prueba('emergencia: «Enviar por Gmail» solo tras más de 12 h en la cola', () => {
  const ahora = new Date('2026-11-30T12:00:00+01:00');
  const enCola = (fecha, extra = {}) => ({ ...ej.parteInfra(), estado: 'en-cola', enCola: fecha, ...extra });
  cierto(modelo.colaAtascada(enCola('2026-11-29T23:59:00+01:00'), ahora), '12 h y 1 min');
  cierto(!modelo.colaAtascada(enCola('2026-11-30T00:01:00+01:00'), ahora), '11 h y 59 min');
  cierto(!modelo.colaAtascada(enCola('2026-11-01T10:00:00+01:00', { estado: 'enviado' }), ahora), 'ya enviado: no');
  cierto(!modelo.colaAtascada(enCola('2026-11-01T10:00:00+01:00', { estado: 'cerrado' }), ahora), 'cerrado: no');
  cierto(!modelo.colaAtascada(enCola(undefined), ahora), 'en cola desde antes de la 0.19 (sin fecha): no');
  cierto(!modelo.colaAtascada(enCola('fecha rara'), ahora), 'fecha que no se entiende: no');
});

prueba('fotos antiguas: solo se borran las de partes enviados hace más de 30 días', async () => {
  const ahora = new Date('2026-11-30T12:00:00+01:00');
  const viejo = '2026-10-01T10:00:00+02:00';
  const casos = {
    enviadoViejo: { estado: 'enviado', envios: [{ fecha: viejo, recibido: viejo }] },
    enviadoReciente: { estado: 'enviado', envios: [{ fecha: '2026-11-20T10:00:00+01:00' }] },
    borrador: { estado: 'borrador', envios: [], creado: viejo },
    cerrado: { estado: 'cerrado', envios: [], cierre: viejo },
    enCola: { estado: 'en-cola', envios: [] },
    reenvioEnCola: { estado: 'enviado', envios: [{ fecha: viejo }] },   // enviado, pero vuelve a estar en la cola
  };
  const ids = {};
  for (const [k, extra] of Object.entries(casos)) {
    const p = { ...ej.parteInfra(), ...extra };
    ids[k] = p.id;
    await db.putParte(p);
    for (let n = 0; n < 3; n++) await db.putFoto({ id: crypto.randomUUID(), parteId: p.id, blob: await jpeg() });
  }
  const cola = [ids.enCola, ids.reenvioEnCola].map((parteId) => ({ id: crypto.randomUUID(), parteId, creado: viejo, datos: {} }));
  for (const x of cola) await db.putSalida(x);
  try {
    igual(await limpiarFotosAntiguas(ahora), { partes: 1, fotos: 3 });
    for (const [k, id] of Object.entries(ids)) {
      igual((await db.fotosDeParte(id)).length, k === 'enviadoViejo' ? 0 : 3, `fotos de ${k}`);
    }
    const g = await db.getParte(ids.enviadoViejo);
    cierto(g.fotosBorradas && g.trabajos.length === 2 && g.personal.length === 2, 'el parte se queda, con sus datos, y marcado');
    igual(await limpiarFotosAntiguas(ahora), { partes: 0, fotos: 0 }, 'la segunda vez no hace nada');
    // Sin fotos, el PDF sale igual (sin anexo).
    igual(await (await generarPDF(g, ej.config, 'prueba')).slice(0, 5).text(), '%PDF-');
  } finally {
    for (const x of cola) await db.borrarSalida(x.id);
    for (const id of Object.values(ids)) {
      for (const f of await db.fotosDeParte(id)) await db.borrarFoto(f.id);
      await db.borrarParte(id);
    }
  }
});

prueba('espacio usado en el Menú', () => {
  const MB = 1048576;
  igual(textoEspacio({ usage: 85 * MB, quota: 5000 * MB }), { poco: false, texto: 'Espacio usado: 85 MB' });
  const r = textoEspacio({ usage: 900 * MB, quota: 1100 * MB });
  cierto(r.poco && r.texto.includes('Queda poco sitio (200 MB)'), r.texto);
});

prueba('salida: un parte en cola se envía y queda «enviado»', () => conPerfil(async () => {
  const p = ej.parteInfra();
  await db.putParte(p);
  await db.putSalida({ id: crypto.randomUUID(), parteId: p.id, creado: '2026-10-14T10:00:00+02:00', datos: { asunto: 'x', archivos: [] } });
  const pedidas = [];
  const r = await conFetch(async (url, op) => { pedidas.push(JSON.parse(op.body)); return respuesta({ ok: true, recibido: '2026-10-14T10:01:00+02:00' }); },
    () => procesarSalida());
  igual(r, { enviados: 1, pendientes: 0 });
  igual(pedidas[0].accion, 'enviar');
  igual(pedidas[0].token, 'token-prueba');
  const g = await db.getParte(p.id);
  igual(g.estado, 'enviado');
  igual(g.recibido, '2026-10-14T10:01:00+02:00');
  await db.borrarParte(p.id);
}));

prueba('salida: si el servidor rechaza, se queda en cola con el error', () => conPerfil(async () => {
  const p = ej.parteInfra();
  await db.putParte(p);
  await db.putSalida({ id: crypto.randomUUID(), parteId: p.id, creado: '2026-10-14T10:00:00+02:00', datos: {} });
  const r = await conFetch(async () => respuesta({ ok: false, error: 'Tu registro aún no está aprobado por la oficina.' }), () => procesarSalida());
  igual(r, { enviados: 0, pendientes: 1 });
  const g = await db.getParte(p.id);
  igual(g.errorEnvio, 'Tu registro aún no está aprobado por la oficina.');
  await db.borrarParte(p.id);
}));

prueba('salida: un parte rechazado por peso se rehace en la cola (mismo envío) y sale', () => conPerfil(async () => {
  const p = ej.parteInfra();
  p.estado = 'en-cola';
  const otro = ej.parteInfra();
  otro.estado = 'en-cola';
  otro.errorEnvio = 'Tu registro aún no está aprobado por la oficina.';
  const id = crypto.randomUUID();
  try {
    await db.putParte(p);
    await db.putParte(otro);
    await db.putSalida({ id, parteId: p.id, creado: '2026-11-14T22:00:00+01:00', datos: { ref: p.ref, archivos: ['pesado'] } });
    await conFetch(async () => respuesta({ ok: false, error: 'El parte pesa demasiado (28 MB). Quita alguna foto.' }), () => procesarSalida());
    cierto(rechazadoPorPeso(await db.getParte(p.id)), 'debía quedar rechazado por peso');
    igual(rechazadoPorPeso(await db.getParte(otro.id)), false, 'otro error no es de peso');
    igual(await rehacerEntradaPesada(otro.id, { archivos: [] }), 0, 'no toca partes con otro error');
    igual(await rehacerEntradaPesada(p.id, { ref: p.ref, archivos: ['ligero'] }), 1);
    const cola = (await db.listarSalida()).filter((x) => x.parteId === p.id);
    igual(cola.map((x) => [x.id, x.datos.archivos[0], 'error' in x]), [[id, 'ligero', false]], 'mismo envioId, datos nuevos, sin error');
    igual((await db.getParte(p.id)).errorEnvio, undefined);
    let mandado = null;
    const r = await conFetch(async (url, op) => { mandado = JSON.parse(op.body); return respuesta({ ok: true, recibido: '2026-12-10T10:00:00+01:00' }); }, () => procesarSalida());
    igual(r.enviados, 1);
    igual([mandado.envioId, mandado.archivos[0]], [id, 'ligero']);
    igual((await db.getParte(p.id)).estado, 'enviado');
    igual(await rehacerEntradaPesada(p.id, { archivos: [] }), 0, 'uno enviado no se toca');
  } finally {
    for (const x of await db.listarSalida()) if ([p.id, otro.id].includes(x.parteId)) await db.borrarSalida(x.id);
    await db.borrarParte(p.id);
    await db.borrarParte(otro.id);
  }
}));

prueba('salida: sin conexión no pierde nada', () => conPerfil(async () => {
  const p = ej.parteInfra();
  await db.putParte(p);
  await db.putSalida({ id: crypto.randomUUID(), parteId: p.id, creado: '2026-10-14T10:00:00+02:00', datos: {} });
  const r = await conFetch(async () => { throw new TypeError('Failed to fetch'); }, () => procesarSalida());
  igual(r.pendientes, 1);
  const g = await db.getParte(p.id);
  igual(g.estado, 'cerrado', 'el parte no debe cambiar de estado');
  await db.borrarParte(p.id);
}));

prueba('descartar: quita del móvil el parte en cola, sus fotos y su envío, y nada más', async () => {
  const p = ej.parteInfra();
  const otro = ej.parteInfra();
  p.estado = 'en-cola';
  otro.estado = 'en-cola';
  const ids = [crypto.randomUUID(), crypto.randomUUID()];
  try {
    for (const x of [p, otro]) {
      await db.putParte(x);
      await db.putFoto({ id: crypto.randomUUID(), parteId: x.id, blob: await jpeg() });
    }
    await db.putSalida({ id: ids[0], parteId: p.id, creado: '2026-10-27T10:00:00+01:00', datos: {} });
    await db.putSalida({ id: ids[1], parteId: otro.id, creado: '2026-10-27T10:00:00+01:00', datos: {} });
    await descartarDelMovil(p.id);
    igual(await db.getParte(p.id), undefined, 'el parte descartado');
    igual((await db.fotosDeParte(p.id)).length, 0, 'sus fotos');
    igual((await db.listarSalida()).map((x) => x.id).filter((id) => ids.includes(id)), [ids[1]], 'la cola solo guarda el otro');
    cierto(await db.getParte(otro.id), 'el otro parte sigue');
    igual((await db.fotosDeParte(otro.id)).length, 1, 'las fotos del otro siguen');
  } finally {
    await descartarDelMovil(otro.id);
  }
});

// sw.js no puede importar js/salida.js (script clásico): repite su lógica. Esta prueba carga el
// sw.js real y le hace lo mismo que a la app; si alguien cambia una cola y no la otra, falla.
prueba('cola: el service worker (sw.js) hace lo mismo que js/salida.js', () => conPerfil(async () => {
  const codigo = await fetch('../sw.js', { cache: 'no-store' }).then((r) => r.text());
  const sw = new Function('self', `${codigo}\nreturn { procesarSalida };`)({ addEventListener() {}, clients: {}, skipWaiting() {} });
  const urlAntes = await db.kvGet('servidorUrl');
  const fallosAntes = await db.kvGet('fallos');
  const setTimeoutReal = window.setTimeout;
  // Las esperas entre reintentos (2 a 5 s) pasan a 0 para no tardar; el tiempo máximo (240 s) no se toca.
  window.setTimeout = (f, ms, ...a) => setTimeoutReal(f, ms >= 2000 && ms <= 5000 ? 0 : ms, ...a);
  await db.kvSet('servidorUrl', SERVIDOR_URL);
  const caso = async (falso, procesar) => {
    const p = ej.parteInfra();
    await db.putParte(p);
    await db.putSalida({ id: crypto.randomUUID(), parteId: p.id, creado: '2026-10-14T10:00:00+02:00', datos: { asunto: 'x', archivos: [] } });
    await db.kvSet('fallos', []);
    let llamadas = 0;
    const cuenta = async (url, op) => { if (JSON.parse(op.body).accion === 'enviar') llamadas++; return falso(); };
    const r = await conFetch(cuenta, async () => {
      const salida = await procesar();
      await new Promise((ok) => setTimeoutReal(ok, 100));   // deja acabar el envío de fallos que lanza la app
      return salida;
    });
    const g = await db.getParte(p.id);
    const cola = await db.listarSalida();
    const visto = {
      r, llamadas, estado: g.estado, errorEnvio: g.errorEnvio, recibido: g.recibido,
      cola: cola.map((x) => [x.intentos, x.error]),
      fallos: (await db.kvGet('fallos')).map((f) => [f.tipo, f.mensaje]),
    };
    for (const x of cola) await db.borrarSalida(x.id);
    await db.borrarParte(p.id);
    return visto;
  };
  const casos = {
    'llega': () => respuesta({ ok: true, recibido: '2026-10-14T10:01:00+02:00' }),
    'rechazado': () => respuesta({ ok: false, error: 'Tu registro aún no está aprobado por la oficina.' }),
    'ocupado': () => respuesta({ ok: false, reintentar: true, error: 'El servidor está ocupado.' }),
    'sin conexión': () => { throw new TypeError('Failed to fetch'); },
  };
  try {
    for (const [nombre, falso] of Object.entries(casos)) {
      const app = await caso(falso, () => procesarSalida());
      const enSW = await caso(falso, () => sw.procesarSalida());
      igual(enSW, app, nombre);
    }
    igual((await caso(casos['sin conexión'], () => sw.procesarSalida())).llamadas, 5, '5 intentos');
  } finally {
    window.setTimeout = setTimeoutReal;
    await db.kvSet('servidorUrl', urlAntes);
    await db.kvSet('fallos', fallosAntes || []);
  }
}));

// sw.js abre la base de datos por su cuenta (no puede importar js/db.js). Si se sube la versión o se
// añade una tabla en db.js y no en sw.js, el envío en segundo plano falla en silencio en los móviles.
prueba('base de datos: sw.js y js/db.js abren la misma base (nombre, versión y tablas)', async () => {
  const leer = (url) => fetch(url, { cache: 'no-store' }).then((r) => r.text());
  const [sw, dbJs] = await Promise.all([leer('../sw.js'), leer('../js/db.js')]);
  const tablas = (c) => [...c.matchAll(/createObjectStore\('(\w+)'(?:,\s*\{\s*keyPath:\s*'(\w+)'\s*\})?\)(?:\.createIndex\('(\w+)',\s*'(\w+)'\))?/g)]
    .map((m) => m.slice(1).map((x) => x || '').join('|'));
  const abre = sw.match(/indexedDB\.open\('([^']+)',\s*(\d+)\)/);
  const nombre = dbJs.match(/const NOMBRE = '([^']+)'/);
  const version = dbJs.match(/const VERSION = (\d+)/);
  cierto(abre && nombre && version, 'no encuentro el nombre o la versión en sw.js o db.js (¿cambió la forma de escribirlos?)');
  igual(abre[1], nombre[1], 'nombre de la base');
  igual(Number(abre[2]), Number(version[1]), 'versión de la base');
  const enSW = tablas(sw);
  cierto(enSW.length >= 4, 'sw.js debería crear al menos 4 tablas');
  igual(enSW, tablas(dbJs), 'tablas, claves e índices');
});

// ---------- fotos compartidas desde WhatsApp (share target) ----------

// El manifest dice a Android adónde mandar las fotos y con qué nombre; sw.js las recoge ahí. Si se
// separan, «Partes LAV» sale en Compartir pero las fotos no llegan.
prueba('compartir: el manifest y sw.js usan la misma dirección, el mismo campo y los mismos límites', async () => {
  const leer = (url) => fetch(url, { cache: 'no-store' }).then((r) => r.text());
  const [man, sw, js] = await Promise.all([leer('../manifest.webmanifest').then(JSON.parse), leer('../sw.js'), leer('../js/compartidas.js')]);
  const st = man.share_target;
  cierto(st, 'el manifest no tiene share_target');
  igual([st.action, st.method, st.enctype], ['./compartir', 'POST', 'multipart/form-data'], 'share_target');
  igual(st.params.files.map((f) => f.name), ['fotos'], 'campo de las fotos');
  cierto(st.params.files[0].accept.includes('image/*'), 'debe aceptar fotos');
  cierto(sw.includes("pathname.endsWith('/compartir')"), 'sw.js no atiende ./compartir');
  cierto(sw.includes("getAll('fotos')"), 'sw.js no lee el campo «fotos»');
  for (const k of ['MAX_COMPARTIDAS', 'MAX_MB_COMPARTIDA']) {
    const v = (c) => (c.match(new RegExp(`const ${k} = (\\d+)`)) || [])[1];
    cierto(v(sw) && v(sw) === v(js), `${k} distinto en sw.js (${v(sw)}) y js/compartidas.js (${v(js)})`);
  }
  for (const f of ['./js/compartidas.js', './js/vista-compartidas.js']) cierto(sw.includes(`'${f}'`), `falta ${f} en ARCHIVOS de sw.js`);
  cierto(sw.includes(`'${js.match(/CLAVE_ACTIVO = '(\w+)'/)?.[1]}'`), 'sw.js y js/compartidas.js deben usar la misma clave para «Compartir activo»');
});

// Saber qué móviles tienen ya «Compartir → Partes LAV»: Chrome solo lo activa al renovar la app
// instalada, y con esa misma renovación llega la dirección de arranque con la marca ?i=2. El id fijo
// es el que Chrome ya daba a la app (su start_url de siempre): si cambiara, Chrome la tomaría por
// otra app. Probado en un móvil real con una copia el 2026-11-10 (privado/PLAN-TANDA2.md).
prueba('compartir: el manifest fija el id de siempre y arranca con la marca ?i=2', async () => {
  const man = await fetch('../manifest.webmanifest', { cache: 'no-store' }).then((r) => r.json());
  igual([man.id, man.start_url, man.scope], ['/partes-lav/', './?i=2', './'], 'id, start_url y scope');
});

// Con la marca, la portada tiene que salir de la caché sin cobertura igual que sin ella.
prueba('compartir: sin cobertura, sw.js abre la app también con ./?i=2', async () => {
  const codigo = await fetch('../sw.js', { cache: 'no-store' }).then((r) => r.text());
  const manejadores = {};
  const nombre = `prueba-sw-${Date.now()}`;
  const cachesPrueba = { open: () => caches.open(nombre), keys: () => caches.keys(), delete: (k) => caches.delete(k) };
  new Function('self', 'caches', 'fetch', codigo)(
    { addEventListener: (t, f) => { manejadores[t] = f; }, clients: {}, skipWaiting() {}, location: new URL('../', location.href) },
    cachesPrueba,
    () => Promise.reject(new TypeError('sin cobertura')));
  const raiz = new URL('../', location.href).href;
  try {
    await (await caches.open(nombre)).put(raiz, new Response('portada'));
    let respuesta;
    manejadores.fetch({ request: new Request(`${raiz}?i=2`), respondWith: (p) => { respuesta = p; } });
    cierto(respuesta, 'sw.js no atiende la dirección con la marca');
    igual(await (await respuesta).text(), 'portada', 'sin cobertura debe dar la portada guardada');
  } finally {
    await caches.delete(nombre);
  }
});

prueba('compartir: la app apunta «Compartir activo» al arrancar instalada con la marca', async () => {
  const { anotarArranque, compartirActivo, CLAVE_ACTIVO } = await import('../js/compartidas.js');
  const antes = await db.kvGet(CLAVE_ACTIVO);
  try {
    await db.kvSet(CLAVE_ACTIVO, null);
    await anotarArranque({ search: '?i=2', instalada: false, android: true });
    igual(await compartirActivo(), false, 'en el navegador (no instalada) no cuenta');
    await anotarArranque({ search: '', instalada: true, android: true });
    igual(await compartirActivo(), false, 'instalada sin la marca: aún no renovada');
    await anotarArranque({ search: '?i=2', instalada: true, android: false });
    igual(await compartirActivo(), false, 'iPhone u ordenador: aunque arranque con la marca, allí no hay Compartir');
    await anotarArranque({ search: '?i=2', instalada: true, android: true });
    igual(await compartirActivo(), true, 'instalada y con la marca: activado');
    const primera = await db.kvGet(CLAVE_ACTIVO);
    igual(primera.via, 'arranque');
    cierto(/^\d{4}-\d\d-\d\dT/.test(primera.fecha), 'con la fecha');
    await db.kvSet(CLAVE_ACTIVO, { ...primera, fecha: '2026-01-01T00:00:00+01:00' });
    await anotarArranque({ search: '?i=2', instalada: true, android: true });
    igual((await db.kvGet(CLAVE_ACTIVO)).fecha, '2026-01-01T00:00:00+01:00', 'se guarda la primera vez, no se pisa');
    await db.kvSet(CLAVE_ACTIVO, 'roto');
    igual(await compartirActivo(), false, 'lo guardado que no vale no cuenta');
  } finally {
    await db.kvSet(CLAVE_ACTIVO, antes ?? null);
  }
});

prueba('compartir: sw.js guarda solo las fotos, abre la app y no pasa del máximo', async () => {
  const codigo = await fetch('../sw.js', { cache: 'no-store' }).then((r) => r.text());
  const sw = new Function('self', `${codigo}\nreturn { recibirCompartidas, MAX_COMPARTIDAS };`)({ addEventListener() {}, clients: {}, skipWaiting() {} });
  const antes = await db.kvGet('compartidas');
  const fallosAntes = await db.kvGet('fallos');   // lo «raro» del final apunta un fallo: no debe quedarse
  const descartadasAntes = await db.kvGet('compartidasDescartadas');
  const activoAntes = await db.kvGet('compartirActivo');
  const descartadas = async () => Number(await db.kvGet('compartidasDescartadas')) || 0;
  const enviar = async (archivos) => {
    const fd = new FormData();
    for (const a of archivos) fd.append('fotos', a);
    return sw.recibirCompartidas(new Request(new URL('../compartir', location.href), { method: 'POST', body: fd }));
  };
  const foto = async (nombre) => new File([await jpeg()], nombre, { type: 'image/jpeg' });
  try {
    await db.kvSet('compartidas', null);
    await db.kvSet('compartidasDescartadas', null);
    await db.kvSet('compartirActivo', null);
    const r = await enviar([await foto('IMG-20261103-WA0001.jpg'), new File(['hola'], 'nota.txt', { type: 'text/plain' }),
      new File([], 'vacia.jpg', { type: 'image/jpeg' }), await foto('IMG-20261103-WA0002.jpg')]);
    const activo = await db.kvGet('compartirActivo');
    igual(activo && activo.via, 'compartir', 'si llega algo compartido, el móvil ya tiene «Compartir» activo');
    cierto(/^\d{4}-\d\d-\d\dT/.test(activo.fecha), 'con la fecha');
    const { compartirActivo } = await import('../js/compartidas.js');
    igual(await compartirActivo(), true, 'la app entiende lo que guarda sw.js');
    igual(r.status, 303, 'abre la app con una redirección');
    igual(r.headers.get('Location'), new URL('../', location.href).href, 'a la portada');
    let l = await db.kvGet('compartidas');
    igual(l.map((x) => x.archivo.name), ['IMG-20261103-WA0001.jpg', 'IMG-20261103-WA0002.jpg'], 'solo las fotos con contenido');
    cierto(l.every((x) => x.id && x.llegada && x.archivo.size > 0), 'cada una con id, hora de llegada y la foto');
    igual(await descartadas(), 2, 'la nota y la vacía cuentan como descartadas');
    await enviar([await foto('otra.jpg')]);
    igual((await db.kvGet('compartidas')).length, 3, 'se suman a las que ya esperaban');
    igual(await descartadas(), 2, 'si se guardan todas, no se suma nada');
    await enviar(await Promise.all(Array.from({ length: sw.MAX_COMPARTIDAS }, (_, k) => foto(`m${k}.jpg`))));
    l = await db.kvGet('compartidas');
    igual(l.length, sw.MAX_COMPARTIDAS, 'como mucho el máximo');
    igual(l[0].archivo.name, 'IMG-20261103-WA0001.jpg', 'se quedan las primeras que llegaron');
    igual(await descartadas(), 5, 'las que no caben también cuentan');
    const r2 = await sw.recibirCompartidas(new Request(new URL('../compartir', location.href), { method: 'POST', body: 'no es un formulario' }));
    igual(r2.status, 303, 'aunque llegue algo raro, abre la app');
    cierto(((await db.kvGet('fallos')) || []).some((f) => f.tipo === 'compartir'), 'lo raro queda apuntado como fallo');
    igual((await db.kvGet('compartidas')).length, sw.MAX_COMPARTIDAS, 'y no estropea las que esperaban');
    igual(await descartadas(), 6, 'y cuenta como una perdida');
    const { tomarDescartadas } = await import('../js/compartidas.js');
    igual([await tomarDescartadas(), await tomarDescartadas()], [6, 0], 'la app lo lee una vez y lo pone a cero');
  } finally {
    await db.kvSet('compartidas', antes ?? null);
    await db.kvSet('fallos', fallosAntes || []);
    await db.kvSet('compartidasDescartadas', descartadasAntes ?? null);
    await db.kvSet('compartirActivo', activoAntes ?? null);
  }
});

prueba('compartir: a qué trabajos y fases pueden ir las fotos', async () => {
  const { destinosFotos, fasesFoto, referenciaDe, leerCompartidas } = await import('../js/compartidas.js');
  const inf = { ...borrador(ej.parteInfra()), modificado: '2026-10-14T09:00:00+02:00' };
  inf.trabajos[1].referencia = { tipo: 'SIOS', codigo: '  ', motivo: '' };
  const sup = { ...borrador(ej.parteSuper()), modificado: '2026-10-14T11:00:00+02:00' };
  const otros = [ej.parteSuper(), borrador(maqVia()), { ...borrador(ej.parteInfra()), sinTrabajos: true }];   // enviado/cerrado, maquinaria, sin trabajos
  const d = destinosFotos([inf, ...otros, sup]);
  igual(d.map((x) => [x.ref, x.ti, x.referencia]), [['SUP-9001', 0, 'Incidencia I-1'], ['INF-9001', 0, 'SIOS S-1'], ['INF-9001', 1, '']],
    'solo borradores INFRA y SUPER con trabajos, el más reciente primero; sin código no hay referencia');
  igual(d[0].fases.map((f) => f[0]), ['antes', 'durante', 'despues', 'telentrada', 'telsalida'], 'SUPER con vía: también telefonemas');
  igual(d[1].fases.map((f) => f[0]), ['antes', 'durante', 'despues'], 'INFRA: sin telefonemas');
  igual(fasesFoto(sup, { ...sup.trabajos[0], sinVia: true }).map((f) => f[0]), ['antes', 'durante', 'despues'], 'SUPER sin vía: sin telefonemas');
  igual(referenciaDe({ referencia: { tipo: 'SIN_REF', codigo: '', motivo: ' Cuneta ' } }), 'Cuneta');
  igual(referenciaDe({ referencia: { tipo: '', codigo: '', motivo: '' } }), '');
  const antes = await db.kvGet('compartidas');
  try {
    await db.kvSet('compartidas', [{ id: 'a', archivo: 'no es una foto' }, null, { id: 'b', archivo: await jpeg() }]);
    igual((await leerCompartidas()).map((x) => x.id), ['b'], 'se ignora lo que no es una foto');
    await db.kvSet('compartidas', { roto: true });
    igual(await leerCompartidas(), [], 'si lo guardado no es una lista, no hay fotos');
  } finally {
    await db.kvSet('compartidas', antes ?? null);
  }
});

// El Datos_.txt lo leen el flujo de Power Automate, el portal de la UTE y (pronto) el Excel histórico.
// Esta prueba guarda la «forma» del Datos_ de los 5 partes de ejemplo (qué campos hay y de qué tipo,
// no sus valores) en pruebas/contrato-datos.json. Si un cambio añade, quita o renombra un campo,
// falla. Entonces hay que decidir: o era un error, o es un cambio a propósito, y en ese caso
// se avisa a quien lee el Datos_, se apunta en docs/DATOS-PARTE.md y en el CHANGELOG, se sube
// `version` si se quita o renombra algo, y se actualiza el archivo con el que deja la prueba
// en privado/herramientas/salida/contrato-datos-actual.json.
function formaDe(valor, ruta, salida) {
  const tipo = valor === null ? 'null' : Array.isArray(valor) ? 'lista' : typeof valor;
  if (tipo === 'lista') {
    salida[ruta] = (salida[ruta] || new Set()).add('lista');
    for (const x of valor) formaDe(x, `${ruta}[]`, salida);
  } else if (tipo === 'object') {
    salida[ruta] = (salida[ruta] || new Set()).add('objeto');
    for (const [k, v] of Object.entries(valor)) formaDe(v, ruta ? `${ruta}.${k}` : k, salida);
  } else {
    (salida[ruta] = salida[ruta] || new Set()).add(tipo);
  }
  return salida;
}
prueba('contrato: la forma del Datos_ de cada tipo de parte y de las incidencias no cambia sin avisar', async () => {
  const casos = {
    INFRA: infra(), SUPER: conExtras(ej.parteSuper()), 'MAQUINARIA-via': maqVia(),
    'MAQUINARIA-locomotora': loco(), 'MAQUINARIA-dresina': loco('dresina'), HERBICIDA: conExtras(ej.parteHerbicida()),
    'INCIDENCIA-infra': ej.hojaIncidencia('INFRA'), 'INCIDENCIA-super': ej.hojaIncidencia('SUPER'),
  };
  const actual = {};
  for (const [nombre, p] of Object.entries(casos)) {
    const e = await prepararEnvio(p, ej.config, async () => jpeg(), 'prueba');
    const datos = JSON.parse(await e.archivos.find((a) => a.name.startsWith('Datos_')).text());
    igual([datos.formato, Number.isInteger(datos.version)], [p.tipo === 'INCIDENCIA' ? 'incidencia-lav' : 'parte-lav', true], `${nombre}: formato y versión del Datos_`);
    const forma = formaDe(datos, '', {});
    actual[nombre] = Object.fromEntries(Object.keys(forma).sort().map((k) => [k || '(raíz)', [...forma[k]].sort().join('|')]));
  }
  const guardado = await fetch('contrato-datos.json', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (JSON.stringify(guardado) !== JSON.stringify(actual)) {
    await fetch('/__guardar?nombre=contrato-datos-actual.json', { method: 'POST', body: JSON.stringify(actual, null, 1) }).catch(() => {});
    const dif = [];
    for (const nombre of Object.keys(actual)) {
      const a = actual[nombre];
      const g = (guardado && guardado[nombre]) || {};
      for (const k of Object.keys(a)) if (!(k in g)) dif.push(`${nombre}: campo nuevo ${k} (${a[k]})`); else if (a[k] !== g[k]) dif.push(`${nombre}: ${k} era ${g[k]} y ahora es ${a[k]}`);
      for (const k of Object.keys(g)) if (!(k in a)) dif.push(`${nombre}: campo quitado ${k}`);
    }
    throw new Error(`el Datos_ ha cambiado (${dif.length}): ${dif.slice(0, 8).join(' · ')}${dif.length > 8 ? ' …' : ''}. Mira docs/DATOS-PARTE.md.`);
  }
});

// ---------- registro de fallos ----------

prueba('fallos: se guardan sin datos personales y sin repetir', async () => {
  const antes = await db.kvGet('fallos');
  const perfil = await db.kvGet('perfil');
  await db.kvSet('perfil', undefined);   // sin sesión: se queda en el móvil, no se manda
  await db.kvSet('fallos', []);
  try {
    iniciarFallos('prueba');
    const texto = 'No se pudo leer 1000089762.heic de ana.prueba@gmail.com tel 612345678 https://x.test/a?b=1';
    await registrarFallo('foto', texto);
    await registrarFallo('foto', texto);
    const g = await db.kvGet('fallos');
    igual(g.length, 1, 'repetido');
    igual(g[0].mensaje, 'No se pudo leer [nº].heic de [correo] tel [nº] [url]');
    igual(g[0].version, 'prueba');
    for (let i = 0; i < 30; i++) await registrarFallo('js', 'error ' + 'x'.repeat(i));
    igual((await db.kvGet('fallos')).length, 20, 'máximo 20 guardados');
    await registrarFallo('js', 'y'.repeat(500));
    igual((await db.kvGet('fallos')).at(-1).mensaje.length, 200, 'recortado a 200');
  } finally {
    await db.kvSet('fallos', antes || []);
    await db.kvSet('perfil', perfil);
  }
});

// Hasta la 0.20.2 los intentos de PIN se guardaban en la misma clave que los fallos ({ n, hasta }, no una
// lista). Un móvil que se actualice con eso guardado tiene que seguir apuntando fallos, en la app y en sw.js.
prueba('fallos: un valor antiguo que no es una lista (intentos de PIN de antes) no impide apuntar fallos', async () => {
  const antes = await db.kvGet('fallos');
  const perfil = await db.kvGet('perfil');
  await db.kvSet('perfil', undefined);   // sin sesión: se queda en el móvil, no se manda
  try {
    await db.kvSet('fallos', { n: 2, hasta: 0 });
    iniciarFallos('prueba');
    await registrarFallo('js', 'error tras actualizar');
    igual((await db.kvGet('fallos')).map((f) => f.mensaje), ['error tras actualizar'], 'app');
    const codigo = await fetch('../sw.js', { cache: 'no-store' }).then((r) => r.text());
    const sw = new Function('self', `${codigo}\nreturn { registrarFallo };`)({ addEventListener() {}, clients: {}, skipWaiting() {} });
    await db.kvSet('fallos', { n: 2, hasta: 0 });
    await sw.registrarFallo('envio', 'error en segundo plano');
    igual((await db.kvGet('fallos')).map((f) => f.mensaje), ['error en segundo plano'], 'sw.js');
  } finally {
    await db.kvSet('fallos', antes || []);
    await db.kvSet('perfil', perfil);
  }
});

// ---------- servidor (Code.gs con Google simulado) ----------

let nuevoServidor;
async function servidorListo() {
  if (!nuevoServidor) nuevoServidor = await cargarServidor();
  const E = nuevoServidor();
  E.s.configurar();
  E.hojas.Ajustes.appendRow(['destinatario', 'oficina@ejemplo.test']);
  E.hojas.Usuarios.appendRow(['ana@ejemplo.test', 'Ana Prueba', 'activo', 's', 'h', '0', '0', '2026-01-01', '']);
  E.hojas.Usuarios.appendRow(['rec@ejemplo.test', 'Rechazado Prueba', 'rechazado', 's', 'h', '0', '0', '2026-01-01', '']);
  E.token = E.s.crearSesion_('ana@ejemplo.test');
  E.parte = (extra = {}) => ({
    accion: 'enviar', token: E.token, envioId: crypto.randomUUID(), peticion: crypto.randomUUID(),
    asunto: 'INFRA · INF-9001', ref: 'INF-9001', cuerpo: 'x', archivos: [{ nombre: 'Datos.txt', texto: '{}' }], ...extra,
  });
  return E;
}

prueba('servidor: subir la lista cambia solo los ajustes que trae y conserva los demás', async () => {
  const E = await servidorListo();
  E.props.CLAVE_ADMIN = 'clave-prueba';
  E.hojas.Ajustes.appendRow(['copia', 'copia@ejemplo.test']);
  E.hojas.Ajustes.appendRow(['ajusteFuturo', 'no se toca']);   // uno añadido a mano en la hoja
  const pedir = (o) => E.post({ peticion: crypto.randomUUID(), accion: 'cargarLista', clave: 'clave-prueba', ...o });
  const lista = {
    formato: 'config-partes-lav', nombre: 'Lista 2', fecha: '2026-11-04', destinatario: 'nueva@ejemplo.test',
    cabecera: { jefatura: 'J', ambito: 'A', empresa: 'E', lineaInfra: 'L040', lineaSuper: 'L038' },
  };
  igual(pedir({ config: lista }).ok, true, 'sube la lista');
  const ordenado = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
  igual(ordenado(E.s.ajustes_()), ordenado({
    destinatario: 'nueva@ejemplo.test', copia: 'copia@ejemplo.test', ajusteFuturo: 'no se toca',
    nombre: 'Lista 2', fecha: '2026-11-04', admin: 'nueva@ejemplo.test',
    jefatura: 'J', ambito: 'A', empresa: 'E', lineaInfra: 'L040', lineaSuper: 'L038',
    herbicidaActiva: 'no', herbicidaProbadores: '',   // los pone configurar() (v28)
    planActiva: 'no', planProbadores: '',             // los pone configurar() (v29)
    incidenciasActiva: 'no', incidenciasProbadores: '', incidenciasOficina: '',   // y estos (v30)
  }), 'cambia lo de la lista, conserva «copia» y el ajuste que no conoce');
  const claves = E.hojas.Ajustes._d.slice(1).map((f) => f[0]).filter(Boolean);
  igual(claves.length, new Set(claves).size, 'sin claves repetidas en la hoja');
  // Si la lista trae «copia», se cambia; vacía también vale (quitar la copia).
  igual(pedir({ config: { ...lista, copia: '' } }).ok, true);
  igual([E.s.ajustes_().copia, E.s.ajustes_().ajusteFuturo], ['', 'no se toca'], 'copia vacía y el otro sigue');
  // Sin cabecera, los ajustes no se tocan.
  const antes = JSON.stringify(E.s.ajustes_());
  igual(pedir({ config: { formato: 'config-partes-lav', vehiculos: [] } }).ok, true);
  igual(JSON.stringify(E.s.ajustes_()), antes, 'una lista sin cabecera no toca Ajustes');
  // Con la clave mal, nada.
  igual(pedir({ clave: 'otra', config: { ...lista, nombre: 'Mala' } }).ok, false, 'clave mala');
  igual(E.s.ajustes_().nombre, 'Lista 2');
});

// Datos inventados: el repositorio es público.
const CASOS_HERBICIDA = [
  { caso: '900001', linea: '040', via: 'V1 / V2', pkInicio: '286+808', pkFin: '286+865', superficie: '114', ubicacion: 'DESMONTE', desbroce: 'si' },
  { caso: '900002', linea: '044', via: 'V1', pkInicio: '459+050', pkFin: '459+600', superficie: '1650.5', ubicacion: 'TERRAPLÉN', desbroce: '' },
];

prueba('servidor: listas de herbicida (v28): se cargan y solo las recibe quien ve el botón', async () => {
  const E = await servidorListo();
  E.props.CLAVE_ADMIN = 'clave-prueba';
  const pedir = (o) => E.post({ peticion: crypto.randomUUID(), accion: 'cargarLista', clave: 'clave-prueba', ...o });
  const config = (token = E.token) => E.post({ accion: 'config', token, peticion: crypto.randomUUID() });
  const ajuste = (clave, valor) => { E.hojas.Ajustes._d.find((f) => f[0] === clave)[1] = valor; };
  // configurar() deja las tres hojas y los dos ajustes, con la campaña apagada.
  for (const h of ['CasosHerbicida', 'ProductosHerbicida', 'MaquinasHerbicida']) cierto(E.hojas[h], 'hoja ' + h);
  igual(E.hojas.CasosHerbicida._d[0], ['Caso', 'Linea', 'Via', 'PkInicio', 'PkFin', 'Superficie', 'Ubicacion', 'Desbroce']);
  igual([E.s.ajustes_().herbicidaActiva, E.s.ajustes_().herbicidaProbadores], ['no', '']);
  E.s.configurar();   // repetirlo no duplica los ajustes
  igual(E.hojas.Ajustes._d.filter((f) => f[0] === 'herbicidaActiva').length, 1, 'herbicidaActiva una sola vez');

  // Carga: solo cambia las listas que trae; las filas sin nº de caso no entran.
  const r = pedir({ config: { formato: 'config-partes-lav', herbicida: {
    casos: [...CASOS_HERBICIDA, { caso: '  ', linea: '040' }], productos: [{ nombre: 'Producto X', dosis: '8' }] } } });
  igual(r.ok, true, r.error);
  igual(r.herbicida, { casos: 2, productos: 1 }, 'lo que ha cargado');
  igual(pedir({ config: { formato: 'config-partes-lav', herbicida: { maquinas: [{ descripcion: 'Cuba 1' }] } } }).herbicida, { maquinas: 1 });
  igual(E.hojas.CasosHerbicida._d.filter((f) => f[0]).length - 1, 2, 'los casos siguen');

  // Campaña apagada y sin ser probador: el botón no sale y las listas van vacías.
  let h = config().config.herbicida;
  igual(h, { activa: false, probador: false, visible: false, casos: [], productos: [], maquinas: [] }, 'apagada');
  // Probador (da igual mayúsculas y separadores): las ve. La lista de probadores nunca va al móvil.
  ajuste('herbicidaProbadores', 'otro@ejemplo.test; ANA@ejemplo.test');
  const c = config();
  h = c.config.herbicida;
  igual([h.activa, h.probador, h.visible], [false, true, true], 'probador');
  igual(h.casos, CASOS_HERBICIDA, 'casos tal cual');
  igual(h.productos, [{ nombre: 'Producto X', dosis: '8' }]);
  igual(h.maquinas, [{ descripcion: 'Cuba 1' }]);
  cierto(!JSON.stringify(c).includes('otro@ejemplo.test'), 'sin los correos de los probadores');
  // Activa para todos: «sí», «Sí», «SI», «true»…; cualquier otra cosa la deja apagada.
  ajuste('herbicidaProbadores', '');
  for (const v of ['sí', 'Sí', 'SI', 'si', 'TRUE', '1']) {
    ajuste('herbicidaActiva', v);
    h = config().config.herbicida;
    igual([h.activa, h.visible, h.casos.length], [true, true, 2], 'activa con ' + JSON.stringify(v));
  }
  for (const v of ['no', '', 'NO', 'quizá']) {
    ajuste('herbicidaActiva', v);
    igual(config().config.herbicida.visible, false, 'apagada con ' + JSON.stringify(v));
  }

  // Una cuenta pendiente no recibe nada, aunque la campaña esté activa.
  ajuste('herbicidaActiva', 'sí');
  E.hojas.Usuarios.appendRow(['pen@ejemplo.test', 'Pendiente Prueba', 'pendiente', 's', 'h', '0', '0', '2026-01-01', '']);
  igual(config(E.s.crearSesion_('pen@ejemplo.test')).config.herbicida.casos, [], 'pendiente');

  // Subir la lista de la oficina con cabecera no toca los ajustes de la campaña.
  igual(pedir({ config: { formato: 'config-partes-lav', nombre: 'L', cabecera: {} } }).ok, true);
  igual(E.s.ajustes_().herbicidaActiva, 'sí', 'la cabecera conserva herbicidaActiva');
});

// Plan del portal (v29). Datos inventados: el repositorio es público.
const TRABAJOS_PLAN = [
  { id: '172', fecha: '2026-11-23', plan: 'FSP06', titulo: 'Reparación de cerramiento', naturaleza: 'Reparación',
    vias: ['1'], sios: '900123', incidencia: null, personal: [{ id: 'p1', lista: 'Ana Prueba' }], maquinas: [] },
];

prueba('servidor: planificado (v29): oculto por ajustes, sin bloqueo al llamar al portal y nunca error al capataz', async () => {
  const E = await servidorListo();
  const ajuste = (clave, valor) => { E.hojas.Ajustes._d.find((f) => f[0] === clave)[1] = valor; };
  const config = (token = E.token) => E.post({ accion: 'config', token, peticion: crypto.randomUUID() }).config;
  const plan = (o = {}) => E.post({ accion: 'planificado', token: E.token, peticion: crypto.randomUUID(), fechas: ['2026-11-23'], ...o });
  E.hojas.Trabajadores.appendRow(['Ana Prueba', 'UTE', '', '']);
  E.hojas.Trabajadores.appendRow(['Benito Prueba', 'UTE', '', '']);
  E.props.PORTAL_URL = 'https://portal.simulado/api';
  E.props.PORTAL_CLAVE = 'clave-portal';
  let bloqueadoAlPortal = null;
  let respuesta = { codigo: 200, texto: JSON.stringify({ ok: true, version: 1, persona: { id: 'p1', corto: 'Ana Prueba' }, trabajos: TRABAJOS_PLAN }) };
  E.g.alPortal = () => { bloqueadoAlPortal = E.bloqueado(); if (respuesta instanceof Error) throw respuesta; return respuesta; };

  // configurar() deja los dos ajustes, apagado, una sola vez.
  igual([E.s.ajustes_().planActiva, E.s.ajustes_().planProbadores], ['no', '']);
  E.s.configurar();
  igual(E.hojas.Ajustes._d.filter((f) => f[0] === 'planActiva').length, 1, 'planActiva una sola vez');

  // Apagado y sin ser probador: config lo dice y planificado no llama al portal.
  igual(config().planificador, { activa: false, probador: false, visible: false }, 'apagado');
  let r = plan();
  igual([r.ok, r.visible, r.trabajos], [true, false, []], 'oculto');
  igual(E.portal.length, 0, 'sin llamada al portal');

  // Probador: llama al portal con el nombre de la cuenta, sin el bloqueo puesto.
  ajuste('planProbadores', 'otro@ejemplo.test, ANA@ejemplo.test');
  igual(config().planificador, { activa: false, probador: true, visible: true }, 'probador');
  cierto(!JSON.stringify(config()).includes('otro@ejemplo.test'), 'la lista de probadores no sale');
  r = plan({ fechas: ['2026-11-23', '2026-11-24', '2026-11-23'] });
  igual(r.ok, true, r.error);
  igual([r.visible, r.sinPlan, r.persona], [true, undefined, 'Ana Prueba']);
  igual(r.trabajos, TRABAJOS_PLAN, 'trabajos tal cual');
  igual(r.versionPlan, 1);
  igual(E.portal.length, 1, 'una llamada');
  igual(E.portal[0].url, 'https://portal.simulado/api');
  igual(E.portal[0].o.headers, { 'x-clave': 'clave-portal' });
  igual(JSON.parse(E.portal[0].o.payload), { accion: 'plan', fechas: ['2026-11-23', '2026-11-24'], persona: 'Ana Prueba' }, 'sin fechas repetidas');
  igual(bloqueadoAlPortal, false, 'bloqueo durante la llamada al portal');
  igual(E.bloqueado(), false, 'bloqueo al terminar');

  // Repetir lo mismo en 5 minutos no vuelve a llamar al portal.
  igual(plan({ fechas: ['2026-11-23', '2026-11-24'] }).trabajos, TRABAJOS_PLAN, 'de la caché');
  igual(E.portal.length, 1, 'sin otra llamada');

  // Persona: otro capataz («Cambiar de capataz») solo si tiene cuenta ACTIVA; si no, la de la cuenta.
  const pidio = () => JSON.parse(E.portal.at(-1).o.payload).persona;
  plan({ persona: 'Benito Prueba', fechas: ['2026-11-26'] });
  igual(pidio(), 'Ana Prueba', 'trabajador sin cuenta en la app: no se puede pedir su plan');
  E.hojas.Usuarios.appendRow(['benito@ejemplo.test', 'Benito Prueba', 'activo', 's', 'h', '0', '0', '2026-01-01', '']);
  plan({ persona: 'benito  PRUEBA', fechas: ['2026-11-27'] });
  igual(pidio(), 'Benito Prueba', 'capataz con cuenta activa, sin mirar mayúsculas ni espacios: su nombre de la lista');
  plan({ persona: 'Rechazado Prueba', fechas: ['2026-11-28'] });
  igual(pidio(), 'Ana Prueba', 'cuenta no activa: el de la cuenta');
  plan({ persona: 'Inventado Nadie', fechas: ['2026-11-25'] });
  igual(pidio(), 'Ana Prueba', 'nombre que no está: el de la cuenta');
  plan({ persona: ' ana prueba', fechas: ['2026-11-29'] });
  igual(pidio(), 'Ana Prueba', 'el suyo escrito de otra forma');

  // Fechas mal: error (eso es un fallo de la app, no del portal).
  for (const f of [[], ['23/11/2026'], 'x', Array(8).fill(0).map((_, i) => '2026-11-0' + (i + 1))]) {
    igual(plan({ fechas: f }).ok, false, 'fechas ' + JSON.stringify(f));
  }

  // El portal falla de cualquier forma: ok, sin trabajos, sinPlan, y un solo aviso por hora en Errores.
  const errores = () => E.hojas.Errores._d.filter((f) => f[4] === 'plan').length;
  const casos = [
    [{ codigo: 404, texto: JSON.stringify({ ok: false, codigo: 'persona', error: 'Persona no encontrada' }) }, 'persona'],
    [{ codigo: 500, texto: JSON.stringify({ ok: false, codigo: 'servidor', error: 'roto' }) }, 'portal'],
    [{ codigo: 200, texto: '<html>no es JSON</html>' }, 'portal'],
    [new Error('tiempo agotado'), 'portal'],
  ];
  let dia = 1;
  for (const [resp, motivo] of casos) {
    respuesta = resp;
    r = plan({ fechas: ['2026-12-0' + dia++] });
    igual([r.ok, r.sinPlan, r.motivo, r.trabajos], [true, true, motivo, []], 'falla ' + motivo);
  }
  igual(errores(), 2, 'un aviso por motivo (persona y portal), no uno por llamada');
  // Un fallo no se guarda en la caché: al volver el portal, la siguiente llamada ya trae el plan.
  respuesta = { codigo: 200, texto: JSON.stringify({ ok: true, trabajos: TRABAJOS_PLAN }) };
  igual(plan({ fechas: ['2026-12-01'] }).trabajos, TRABAJOS_PLAN, 'tras un fallo');

  // Sin portal configurado: sinPlan, sin llamar.
  delete E.props.PORTAL_URL;
  const n = E.portal.length;
  r = plan({ fechas: ['2026-12-09'] });
  igual([r.ok, r.sinPlan, r.motivo], [true, true, 'sinPortal']);
  igual(E.portal.length, n, 'sin llamada');
  E.props.PORTAL_URL = 'https://portal.simulado/api';

  // Activo para todos.
  ajuste('planProbadores', '');
  ajuste('planActiva', 'sí');
  igual(config().planificador.visible, true, 'activo');

  // Sesión mala o cuenta no activa: error, como las demás acciones con sesión.
  igual(plan({ token: 'f'.repeat(128) }).ok, false, 'token inventado');
  E.hojas.Usuarios.appendRow(['pen@ejemplo.test', 'Pendiente Prueba', 'pendiente', 's', 'h', '0', '0', '2026-01-01', '']);
  const pen = E.s.crearSesion_('pen@ejemplo.test');
  igual(plan({ token: pen }).ok, false, 'pendiente');
  igual(config(pen).planificador, { activa: false, probador: false, visible: false }, 'pendiente: nada');

  // probarPlanPortal (solo el dueño): dice qué campos trae cada trabajo, sin nombres ni datos personales.
  E.props.PLAN_PRUEBA = JSON.stringify([{ persona: 'Ana Prueba', fechas: ['2026-11-23'] }, { persona: 'Nadie', fechas: ['2026-11-24'] }]);
  respuesta = { codigo: 200, texto: JSON.stringify({ ok: true, version: 1, trabajos: [
    { ...TRABAJOS_PLAN[0], linea: '040', pkInicio: '1+000', pkFin: '2+000', extra: 1, personal: [{ lista: 'Secreta Persona' }], maquinas: [] }] }) };
  E.registro.length = 0;
  E.s.probarPlanPortal();
  const log = E.registro.join('\n');
  cierto(log.includes('1 trabajo(s)') && log.includes('"extra":1') && log.includes('"pkInicio":"1+000"'), log);
  cierto(!log.includes('Secreta Persona') && !log.includes('Ana Prueba'), 'el registro no lleva nombres de personas');
  E.props.PLAN_PRUEBA = '[]';
  let sinCasos = '';
  try { E.s.probarPlanPortal(); } catch (e) { sinCasos = e.message; }
  cierto(sinCasos.includes('PLAN_PRUEBA'), 'sin casos explica qué falta');

  // Subir la lista de la oficina con cabecera conserva los ajustes del plan.
  E.props.CLAVE_ADMIN = 'clave-prueba';
  igual(E.post({ peticion: crypto.randomUUID(), accion: 'cargarLista', clave: 'clave-prueba',
    config: { formato: 'config-partes-lav', nombre: 'L', cabecera: {} } }).ok, true);
  igual(E.s.ajustes_().planActiva, 'sí', 'la cabecera conserva planActiva');
});

// ---------- servidor: incidencias (v30) ----------

const idInc = (n) => `${String(n).repeat(8).slice(0, 8)}-0000-4000-8000-000000000000`;

/** Datos_ de una visita, con la forma que hará la app. Todo inventado. */
function datosVisita({ inc = idInc(1), numero = '9001', id = crypto.randomUUID(), n = 1, rev = 1, fecha = '2026-01-10', llegada = '15:45',
  estado = 'abierta', pendiente = estado === 'abierta' ? 'Cambiar pieza' : '', fijos = {}, incidencia = {}, visita = {}, ...resto } = {}) {
  return {
    formato: 'incidencia-lav', version: 1, tipo: 'INCIDENCIA', ref: `INC-${numero}-V${n}`, rev, fecha,
    carpeta: `Incidencias/2026/${numero}_${inc.slice(0, 4)}/V${n}_${fecha}_${llegada.replace(':', '')}_${id.slice(0, 4)}`,
    incidencia: { id: inc, numero, anio: '2026', tipo: 'SUPER', lugar: 'Estación X · S1', fijos: { fecha: '2026-01-10', estacion: 'Estación X', ...fijos }, ...incidencia },
    visita: { id, n, rev, fecha, llegada, estado, pendiente, banda: false, medidas: 'Se revisa', ...visita }, ...resto,
  };
}

async function servidorIncidencias() {
  const E = await servidorListo();
  E.ajuste = (clave, valor) => { E.hojas.Ajustes._d.find((f) => f[0] === clave)[1] = valor; };
  E.ajuste('incidenciasActiva', 'sí');
  E.hojas.Usuarios.appendRow(['ofi@ejemplo.test', 'Oficina Prueba', 'activo', 's', 'h', '0', '0', '2026-01-01', '']);
  E.ajuste('incidenciasOficina', 'ofi@ejemplo.test');
  E.oficina = E.s.crearSesion_('ofi@ejemplo.test');
  E.sobre = (datos, extra = {}) => E.parte({ ref: datos.ref, asunto: 'PARTE LAV · INCIDENCIA', archivos: [
    { nombre: 'Parte_x.pdf', base64: btoa('%PDF-prueba') }, { nombre: 'Datos_x.txt', texto: JSON.stringify(datos) }], ...extra });
  E.visita = (o, extra) => E.post(E.sobre(datosVisita(o), extra));
  E.lista = (token = E.token) => E.post({ accion: 'incidencias', token, peticion: crypto.randomUUID() });
  E.una = (id = idInc(1)) => E.lista().incidencias.find((i) => i.id === id);
  E.poner = (estado, token = E.oficina, id = idInc(1)) => E.post({ accion: 'estadoIncidencia', token, id, estado, peticion: crypto.randomUUID() });
  return E;
}

prueba('servidor: incidencias (v30): apagadas de fábrica y solo las ve quien debe', async () => {
  const E = await servidorListo();
  const config = (token = E.token) => E.post({ accion: 'config', token, peticion: crypto.randomUUID() }).config.incidencias;
  const lista = () => E.post({ accion: 'incidencias', token: E.token, peticion: crypto.randomUUID() });
  const ajuste = (clave, valor) => { E.hojas.Ajustes._d.find((f) => f[0] === clave)[1] = valor; };
  igual(config(), { activa: false, probador: false, visible: false, oficina: false }, 'apagada');
  igual(lista().ok, false, 'sin verla, no hay lista');
  ajuste('incidenciasOficina', 'ana@ejemplo.test');
  igual(config().oficina, false, 'oficina, pero apagada');
  ajuste('incidenciasProbadores', 'ANA@ejemplo.test');
  igual(config(), { activa: false, probador: true, visible: true, oficina: true }, 'probadora y oficina');
  igual(lista().incidencias, [], 'vacía');
  E.hojas.Usuarios.appendRow(['pen@ejemplo.test', 'Pendiente Prueba', 'pendiente', 's', 'h', '0', '0', '2026-01-01', '']);
  ajuste('incidenciasActiva', 'sí');
  const pen = E.s.crearSesion_('pen@ejemplo.test');
  igual(config(pen).visible, false, 'cuenta pendiente');
  igual(E.post({ accion: 'incidencias', token: pen }).ok, false, 'cuenta pendiente, sin lista');
});

prueba('servidor: incidencia: primera visita, segunda de otro capataz y cierre', async () => {
  const E = await servidorIncidencias();
  E.props.PORTAL_URL = 'https://portal.simulado/partes';
  E.props.PORTAL_CLAVE = 'clave-prueba';
  igual(E.visita({ visita: { banda: true } }).ok, true);
  igual(E.correos.length, 1, 'un correo');
  cierto(E.correos[0].subject.startsWith('PARTE LAV · INCIDENCIA'), 'el asunto que lee el flujo');
  igual(E.portal.length, 0, 'al portal no van todavía');
  let i = E.una();
  igual([i.numero, i.anio, i.tipo, i.estado, i.pendiente, i.banda], ['9001', '2026', 'SUPER', 'abierta', 'Cambiar pieza', true]);
  igual(i.fijos.estacion, 'Estación X');
  igual([i.visitas.length, i.visitas[0].n, i.visitas[0].nombre, i.visitas[0].mia, i.visitas[0].medidas], [1, 1, 'Ana Prueba', true, 'Se revisa']);
  cierto(!JSON.stringify(E.lista()).includes('@ejemplo.test'), 'la lista no lleva correos');
  igual(E.visita({ n: 2, llegada: '23:10', estado: 'cerrada' }, { token: E.oficina }).ok, true);
  i = E.una();
  igual([i.estado, i.pendiente, i.banda, i.visitas.map((v) => v.n), i.visitas[1].mia], ['cerrada', '', false, [1, 2], false]);
  igual(E.hojas.Incidencias._d.length, 2, 'una sola incidencia');
  igual(E.s.ajustes_().incidenciasActiva, 'sí');
  igual(E.post({ accion: 'config', token: E.token }).ultimos.INC, undefined, 'no cuenta como nº de parte');
});

prueba('servidor: incidencia: reenviar no duplica y una corrección sustituye a su visita', async () => {
  const E = await servidorIncidencias();
  const id = crypto.randomUUID();
  const p = E.sobre(datosVisita({ id }));
  E.post(p);
  igual(E.post({ ...p, peticion: crypto.randomUUID() }).repetido, true);
  igual([E.correos.length, E.una().visitas.length], [1, 1], 'reenvío');
  E.visita({ id, rev: 2, visita: { medidas: 'Corregido' }, estado: 'cerrada' });
  let i = E.una();
  igual([i.visitas.length, i.visitas[0].rev, i.visitas[0].medidas, i.estado], [1, 2, 'Corregido', 'cerrada']);
  E.visita({ id, rev: 1 });   // la primera, que llega tarde
  i = E.una();
  igual([i.visitas[0].rev, i.estado], [2, 'cerrada'], 'una revisión vieja no pisa a la nueva');
});

prueba('servidor: incidencia: manda la última visita, aunque lleguen desordenadas o con la fecha mal', async () => {
  const E = await servidorIncidencias();
  const id1 = crypto.randomUUID();
  E.visita({ n: 2, fecha: '2026-01-12', estado: 'cerrada' });
  E.visita({ id: id1, n: 1, fecha: '2026-01-10' });
  igual(E.una().estado, 'cerrada', 'la de antes llega después');
  igual(E.una().visitas.map((v) => v.n), [1, 2], 'en orden');
  E.visita({ id: id1, rev: 2, n: 1, fecha: '2026-01-10' });
  igual(E.una().estado, 'cerrada', 'corregir una visita vieja no reabre');
  // Una fecha del futuro no deja la incidencia bloqueada: la oficina la puede cerrar.
  E.visita({ inc: idInc(2), numero: '9002', fecha: '2099-01-01' });
  igual(E.poner('cerrada', E.oficina, idInc(2)).ok, true);
  igual(E.una(idInc(2)).estado, 'cerrada');
  // Dos visitas que se solapan: manda la que acabó más tarde, no la que llegó más tarde.
  const una = (n, o) => E.visita({ inc: idInc(n), numero: `900${n}`, ...o });
  una(3, { n: 1, llegada: '08:00', estado: 'cerrada', visita: { fin: '14:00' } });
  una(3, { n: 2, llegada: '10:00', visita: { fin: '11:00' } });
  igual(E.una(idInc(3)).estado, 'cerrada', 'la que acabó a las 14:00 la cerró');
  // La que pasa de medianoche acaba al día siguiente.
  una(4, { n: 1, llegada: '23:10', estado: 'cerrada', visita: { fin: '00:50' } });
  una(4, { n: 2, llegada: '23:20', visita: { fin: '23:50' } });
  igual(E.una(idInc(4)).estado, 'cerrada', 'acabó a las 00:50 del día siguiente');
});

prueba('servidor: incidencia: cerrar y reabrir es solo de la oficina, y queda anotado', async () => {
  const E = await servidorIncidencias();
  const id = crypto.randomUUID();
  E.visita({ id });
  cierto(/oficina/.test(E.poner('cerrada', E.token).error), 'un capataz no');
  igual(E.una().estado, 'abierta');
  igual(E.poner('cerrada').ok, true);
  igual(E.poner('cerrada').ok, true, 'repetirlo no da error');
  let i = E.una();
  igual([i.estado, i.cambios.length, i.cambios[0].quien, i.cambios[0].que], ['cerrada', 1, 'Oficina Prueba', 'Cerrada por la oficina']);
  E.visita({ id, rev: 2 });
  igual(E.una().estado, 'cerrada', 'corregir una visita de antes no la reabre');
  E.poner('abierta');
  i = E.una();
  igual([i.estado, i.pendiente, i.cambios.length], ['abierta', 'Cambiar pieza', 2], 'reabierta');
  igual(E.poner('otra').ok, false, 'estado que no existe');
  igual(E.poner('cerrada', E.oficina, idInc(7)).ok, false, 'incidencia que no existe');
});

prueba('servidor: incidencia: los datos fijos solo cambian si se corrigen, y se anota quién', async () => {
  const E = await servidorIncidencias();
  E.visita();
  E.visita({ n: 2, fecha: '2026-01-11', fijos: { estacion: 'Lista vieja' } });
  igual(E.una().fijos.estacion, 'Estación X', 'un móvil con la lista vieja no los pisa');
  E.visita({ n: 3, fecha: '2026-01-12', fijos: { estacion: 'Estación Y' }, incidencia: { corregida: true, lugar: 'Estación Y · S1' } });
  const i = E.una();
  igual([i.fijos.estacion, i.lugar, i.cambios.length, i.cambios[0].quien], ['Estación Y', 'Estación Y · S1', 1, 'Ana Prueba']);
});

prueba('servidor: incidencia: número repetido y dos visitas con el mismo nº salen en el resumen', async () => {
  const E = await servidorIncidencias();
  E.visita({ n: 1 });
  E.visita({ n: 2, fecha: '2026-01-11' });
  E.visita({ n: 2, fecha: '2026-01-11' }, { token: E.oficina });   // otro equipo, el mismo minuto
  igual(E.una().visitas.length, 3, 'no se pierde ninguna');
  E.visita({ inc: idInc(2) });
  E.visita({ inc: idInc(3), numero: '9003' });
  E.visita({ inc: idInc(4), numero: '9003', incidencia: { distinta: true } });   // el capataz ha dicho que es otra
  E.visita({ inc: idInc(5), numero: '9005', estado: 'cerrada' });
  E.s.resumenDiario();
  const t = E.correos.at(-1).body;
  cierto(/Incidencias abiertas: 4/.test(t), t);
  cierto(/9001\/2026 · SUPER · Estación X · S1 · 3 visitas · \d+ días · Pendiente: Cambiar pieza/.test(t), t);
  cierto(/visita 2 está dos veces/.test(t), t);
  igual((t.match(/mismo nº que otra/g) || []).length, 1, t);
  cierto(!t.includes('9005/2026'), 'la cerrada no sale');
});

prueba('servidor: incidencia: si falla el apunte, el correo sale una vez y se apunta después solo', async () => {
  const E = await servidorIncidencias();
  E.visita();
  const h = E.hojas.VisitasIncidencia;
  const bueno = h.appendRow;
  h.appendRow = () => { throw new Error('hoja caída'); };
  const p = E.sobre(datosVisita({ n: 2, fecha: '2026-01-11', estado: 'cerrada' }));
  igual(E.post(p).ok, true, 'para el móvil está enviada');
  igual(E.correos.length, 2);
  igual(E.hojas.IncidenciasPendientes._d.length, 2, 'queda pendiente');
  E.s.resumenDiario();
  cierto(/Visitas sin apuntar: 1/.test(E.correos.at(-1).body), E.correos.at(-1).body);
  h.appendRow = bueno;
  const i = E.una();
  igual([i.estado, i.visitas.length], ['cerrada', 2], 'se apunta al pedir la lista');
  igual(E.hojas.IncidenciasPendientes._d.length, 1, 'ya no queda nada');
  // El servidor se cortó tras el correo y antes de apuntar: el reintento del móvil lo apunta.
  h._d.splice(2, 1);
  const n = E.correos.length;
  igual(E.post({ ...p, peticion: crypto.randomUUID() }).repetido, true);
  igual([E.correos.length, E.una().visitas.length], [n, 2], 'sin otro correo');
});

prueba('servidor: incidencia: con el servidor ocupado, la visita queda pendiente y no se pierde', async () => {
  const E = await servidorIncidencias();
  const LS = E.g.LockService.getScriptLock;
  let cortar = false;
  E.g.alEnviarCorreo = () => { cortar = true; };
  E.g.LockService.getScriptLock = () => { const l = LS(); return { ...l, tryLock: () => (cortar ? false : l.tryLock()) }; };
  igual(E.visita().ok, true);
  cortar = false;
  igual(E.una().visitas.length, 1);
});

prueba('servidor: incidencia: no deja salir una visita mal formada', async () => {
  const E = await servidorIncidencias();
  const no = (o, que) => igual(E.visita(o).ok, false, que);
  no({ numero: '' }, 'sin número');
  no({ numero: '../9' }, 'número con ruta');
  no({ inc: 'x' }, 'sin identificador');
  no({ n: 0 }, 'visita 0');
  no({ estado: 'quizá' }, 'estado');
  no({ estado: 'abierta', pendiente: ' ' }, 'abierta sin pendiente');
  no({ incidencia: { tipo: 'OTRO' } }, 'tipo');
  no({ fecha: '10/01/2026' }, 'fecha');
  no({ llegada: '25:00' }, 'hora');
  igual(E.post(E.sobre({ ...datosVisita(), incidencia: null })).ok, false, 'visita sin incidencia');
  igual(E.post(E.sobre({ ...datosVisita(), tipo: 'SUPER' })).ok, false, 'un parte en carpeta de incidencia');
  no({ carpeta: '2026-01-10/Super/SUP-0001_Ana' }, 'incidencia en carpeta de parte');
  for (const carpeta of ['Incidencias/2026/9001_1111', 'Incidencias/2026/../V1_2026-01-10_1545_abcd', 'Incidencias/2026/9001_1111/V1_2026-01-10_1545_abcd/x',
    'Incidencias/2026/9001/V1_2026-01-10_1545_abcd']) no({ carpeta }, carpeta);
  igual(E.correos.length, 0, 'no ha salido ningún correo');
  igual(E.visita({ incidencia: { lugar: '=1+1' } }).ok, true);
  igual(E.hojas.Incidencias._d.at(-1).filter((v) => /^[=+\-@]/.test(v)).length, 0, 'sin fórmulas en la hoja');
});

prueba('servidor: incidencia: la lista trae las abiertas y solo las cerradas de los últimos 30 días', async () => {
  const E = await servidorIncidencias();
  E.visita({ inc: idInc(1) });                                          // abierta y antigua: sale
  E.visita({ inc: idInc(2), numero: '9002', estado: 'cerrada' });
  E.visita({ inc: idInc(3), numero: '9003', estado: 'cerrada' });
  const cab = E.hojas.Incidencias._d[0];
  E.hojas.Incidencias._d.find((f) => f[0] === idInc(2))[cab.indexOf('Cambiada')] = '2025-01-01T10:00:00+01:00';
  igual(E.lista().incidencias.map((i) => i.numero).sort(), ['9001', '9003']);
});

prueba('servidor: envía un parte sin tener bloqueado al resto', async () => {
  const E = await servidorListo();
  let bloqueadoAlEnviar = null;
  E.g.alEnviarCorreo = () => { bloqueadoAlEnviar = E.bloqueado(); };
  const r = E.post(E.parte());
  igual(r.ok, true, r.error);
  igual(bloqueadoAlEnviar, false, 'bloqueo durante el correo');
  igual(E.bloqueado(), false, 'bloqueo al terminar');
  igual(E.hojas.Envios._d.length, 2, 'fila en Envios');
  cierto(E.correos[0].subject.startsWith('PARTE LAV'), 'asunto del correo');
});

// Un Datos_ con lo mínimo que mira el servidor (la carpeta de SharePoint, A7).
const DATOS_MINIMO = JSON.stringify({ carpeta: '2026-10-14/Infra/INF-9001_Ana_Prueba' });

/** Los 3 adjuntos que manda la app (PDF, Datos y Fotos), con 3 fotos y un formato 1. */
function adjuntosConFotos() {
  const b64 = btoa('foto');
  const datos = {
    ref: 'SUP-0007', rev: 1, fecha: '2026-10-15', carpeta: '2026-10-15/Super/SUP-0007_Ana_Prueba',
    trabajos: [
      { referencia: { tipo: 'SIOS', codigo: '12345' } },
      { referencia: { tipo: 'SIN_REF', motivo: 'Limpieza cuneta Ñ' } },
    ],
  };
  const fotos = [
    { archivo: 'T1_antes_1.jpg', trabajo: 1, fase: 'antes', base64: b64 },
    { archivo: 'T1_antes_2.jpg', trabajo: 1, fase: 'antes', base64: b64 },
    { archivo: 'T2_despues_1.jpg', trabajo: 2, fase: 'despues', base64: b64 },
    { archivo: 'Formato1_1.jpg', trabajo: 0, fase: 'formato', base64: b64 },
  ];
  return [
    { nombre: 'Parte_x.pdf', tipo: 'application/pdf', base64: btoa('%PDF-prueba') },
    { nombre: 'Datos_x.txt', tipo: 'text/plain', texto: JSON.stringify(datos) },
    { nombre: 'Fotos_x.txt', tipo: 'text/plain', texto: JSON.stringify({ formato: 'fotos-parte-lav', fotos }) },
  ];
}

prueba('servidor: sin copia configurada sale un solo correo, igual que siempre', async () => {
  const E = await servidorListo();
  E.post(E.parte({ archivos: adjuntosConFotos() }));
  igual(E.correos.length, 1);
  igual(E.correos[0].cc, undefined);
  igual(E.correos[0].attachments.map((b) => b.getName()), ['Parte_x.pdf', 'Datos_x.txt', 'Fotos_x.txt']);
});

prueba('servidor: copia aparte con PDF y fotos .jpg con nombre completo', async () => {
  const E = await servidorListo();
  E.hojas.Ajustes.appendRow(['copia', ' Otro@Ejemplo.test ; mal-escrito , tercero@ejemplo.test']);
  const r = E.post(E.parte({ archivos: adjuntosConFotos() }));
  igual(r.ok, true, r.error);
  igual(E.correos.length, 2, 'oficina + copia');
  const [oficina, copia] = E.correos;
  igual(oficina.to, 'oficina@ejemplo.test');
  igual(oficina.cc, undefined, 'el correo de la oficina no lleva CC');
  igual(oficina.attachments.map((b) => b.getName()), ['Parte_x.pdf', 'Datos_x.txt', 'Fotos_x.txt'], 'adjuntos de la oficina (Power Automate)');
  igual(copia.to, 'otro@ejemplo.test,tercero@ejemplo.test');
  igual(copia.attachments.map((b) => b.getName()), [
    'Parte_x.pdf',
    'SUP-0007_2026-10-15_T1_SIOS-12345_antes_1.jpg',
    'SUP-0007_2026-10-15_T1_SIOS-12345_antes_2.jpg',
    'SUP-0007_2026-10-15_T2_Limpieza_cuneta_N_despues_1.jpg',
    'SUP-0007_2026-10-15_Formato1_1.jpg',
  ]);
  cierto(copia.attachments.slice(1).every((b) => b.getContentType() === 'image/jpeg'), 'las fotos deben ir como image/jpeg');
  igual(JSON.parse(E.props.CORREOS).n, 3, 'cuenta 1 (oficina) + 2 (copia)');
});

prueba('servidor: registros DRP en el correo de la oficina y en la copia, sin tocar sus bytes', async () => {
  const E = await servidorListo();
  E.hojas.Ajustes.appendRow(['copia', 'otro@ejemplo.test']);
  const crudo = '\xEF\xBB\xBF<?xml?>';
  const drp = (n) => ({ nombre: `495+940 al 495+840 via${n} reg1.drp`, tipo: 'application/octet-stream', base64: btoa(crudo) });
  const r = E.post(E.parte({ archivos: [...adjuntosConFotos(), drp(1), drp(2)] }));
  igual(r.ok, true, r.error);
  const [oficina, copia] = E.correos;
  igual(oficina.attachments.map((b) => b.getName()),
    ['Parte_x.pdf', 'Datos_x.txt', 'Fotos_x.txt', '495_940_al_495_840_via1_reg1.drp', '495_940_al_495_840_via2_reg1.drp'], 'oficina: los 3 de siempre y los DRP detrás');
  igual(oficina.attachments[3].getBytes(), Array.from(crudo, (c) => c.charCodeAt(0)), 'bytes del DRP (con BOM)');
  igual(copia.attachments.filter((b) => /\.drp$/.test(b.getName())).length, 2, 'la copia también lleva los DRP');
  cierto(/2 registro\(s\) DRP/.test(copia.body), 'la copia dice que lleva DRP');
  // 3 de siempre + 6 DRP caben; 13 archivos no.
  const E2 = await servidorListo();
  igual(E2.post(E2.parte({ archivos: [...adjuntosConFotos(), ...[1, 2, 3, 4, 5, 6].map(drp)] })).ok, true, '9 archivos');
  igual(E2.post(E2.parte({ archivos: [...adjuntosConFotos(), ...Array.from({ length: 10 }, (_, i) => drp(i))] })).ok, false, '13 archivos');
});

prueba('servidor: si falla la copia, el parte sale igual y se apunta el error', async () => {
  const E = await servidorListo();
  E.hojas.Ajustes.appendRow(['copia', 'otro@ejemplo.test']);
  let n = 0;
  E.g.alEnviarCorreo = () => { if (++n === 2) throw new Error('fallo en la copia'); };
  const r = E.post(E.parte({ archivos: adjuntosConFotos() }));
  igual(r.ok, true, 'el parte no debe fallar por la copia');
  igual(E.hojas.Envios._d.length, 2, 'el parte queda apuntado en Envios');
  const err = E.hojas.Errores._d.at(-1);
  igual(err[4], 'copia');
  cierto(/fallo en la copia/.test(err[5]), 'mensaje del error');
});

prueba('servidor: manda al portal el Datos_ sin fotos, con quién lo envió, una sola vez', async () => {
  const E = await servidorListo();
  E.post(E.parte({ archivos: adjuntosConFotos() }));
  igual(E.portal.length, 0, 'sin PORTAL_URL y PORTAL_CLAVE no se manda nada');
  E.props.PORTAL_URL = 'https://portal.simulado/partes';
  E.props.PORTAL_CLAVE = 'clave-prueba';
  const p = E.parte({ archivos: adjuntosConFotos() });
  const r = E.post(p);
  igual(r.ok, true, r.error);
  igual(E.portal.length, 1);
  const { url, o } = E.portal[0];
  igual([url, o.method, o.contentType, o.headers['x-clave']], ['https://portal.simulado/partes', 'post', 'application/json', 'clave-prueba']);
  const datos = JSON.parse(o.payload);
  igual([datos.ref, datos.trabajos.length], ['SUP-0007', 2], 'el mismo Datos_ que va a la oficina');
  igual(datos.servidor, { email: 'ana@ejemplo.test', nombre: 'Ana Prueba', recibido: r.recibido, envioId: p.envioId });
  cierto(!/base64/.test(o.payload), 'no deben ir fotos');
  E.post({ ...p, peticion: crypto.randomUUID() });
  igual(E.portal.length, 1, 'un reintento de la app no lo manda otra vez');
  igual(o.headers['x-prueba'], undefined, 'el servidor real no marca nada');
});

prueba('servidor: con PORTAL_PRUEBA (servidor de pruebas) los partes van al portal marcados como prueba y se apunta qué une', async () => {
  const E = await servidorListo();
  E.props.PORTAL_URL = 'https://portal.simulado/partes';
  E.props.PORTAL_CLAVE = 'clave-prueba';
  E.props.PORTAL_PRUEBA = 'sí';
  E.g.alPortal = () => ({ codigo: 200, texto: JSON.stringify({ ok: true, prueba: true, avisos: [], plan: [{ trabajo: 1, encontrados: ['172'] }] }) });
  igual(E.post(E.parte({ archivos: adjuntosConFotos() })).ok, true);
  igual(E.portal.at(-1).o.headers, { 'x-clave': 'clave-prueba', 'x-prueba': '1' }, 'cabecera x-prueba');
  const apunte = E.hojas.Errores._d.filter((f) => f[4] === 'portal-prueba').map((f) => f[5]);
  igual(apunte.length, 1, 'se apunta la respuesta del portal');
  cierto(apunte[0].startsWith('INF-9001: ') && apunte[0].includes('"encontrados":["172"]'), apunte[0]);
  // También en el reintento por lotes.
  E.g.alPortal = () => ({ codigo: 500, texto: 'caído' });
  E.post(E.parte({ ref: 'SUP-0008', archivos: adjuntosConFotos() }));
  E.g.alPortal = null;
  E.s.reintentarPortal();
  igual(E.portal.at(-1).o.headers['x-prueba'], '1', 'el lote también va como prueba');
  // Con «no» o vacío, como el real.
  E.props.PORTAL_PRUEBA = 'no';
  E.post(E.parte({ archivos: adjuntosConFotos() }));
  igual(E.portal.at(-1).o.headers, { 'x-clave': 'clave-prueba' }, 'sin marca');
});

prueba('servidor: si el portal falla, el parte sale igual y se reintenta en lote con el resumen', async () => {
  const E = await servidorListo();
  E.props.PORTAL_URL = 'https://portal.simulado/partes';
  E.props.PORTAL_CLAVE = 'clave-prueba';
  E.g.alPortal = () => ({ codigo: 500, texto: 'caído' });
  igual(E.post(E.parte({ ref: 'SUP-0007', archivos: adjuntosConFotos() })).ok, true, 'el parte no puede fallar por el portal');
  E.g.alPortal = () => ({ codigo: 200, texto: '{"ok":false,"error":"clave incorrecta"}' });
  igual(E.post(E.parte({ ref: 'SUP-0008', archivos: adjuntosConFotos() })).ok, true);
  E.g.alPortal = () => { throw new Error('sin red'); };
  igual(E.post(E.parte({ ref: 'SUP-0009', archivos: adjuntosConFotos() })).ok, true, 'ni aunque UrlFetchApp lance error');
  igual(E.correos.length, 3, 'los tres partes llegan a la oficina');
  igual(E.hojas.Envios._d.length, 4, 'y quedan en Envios');
  igual(E.hojas.PortalPendientes._d.slice(1).map((f) => f[1]), ['SUP-0007', 'SUP-0008', 'SUP-0009']);
  const errores = E.hojas.Errores._d.filter((f) => f[4] === 'portal').map((f) => f[5]);
  cierto(/500: caído/.test(errores[0]) && /clave incorrecta/.test(errores[1]), errores.join(' | '));
  // Mientras el portal siga caído, no se pierde nada.
  igual(E.s.reintentarPortal(), 3);
  // El portal vuelve: el resumen diario los manda en un solo lote y los quita.
  E.g.alPortal = null;
  const antes = E.portal.length;
  E.s.resumenDiario();
  igual(E.portal.length, antes + 1, 'un solo envío');
  const lote = JSON.parse(E.portal.at(-1).o.payload);
  igual(lote.partes.map((x) => x.ref), ['SUP-0007', 'SUP-0007', 'SUP-0007'], 'los tres (el Datos_ de prueba siempre dice SUP-0007)');
  igual(E.hojas.PortalPendientes._d.length, 1, 'solo queda la cabecera');
  cierto(!/pendientes de mandar al portal/.test(E.correos.at(-1).body), 'el resumen no avisa si no queda nada');
});

prueba('servidor: un reintento no manda el correo dos veces', async () => {
  const E = await servidorListo();
  const p = E.parte();
  E.post(p);
  const r = E.post({ ...p, peticion: crypto.randomUUID() });
  igual(r.repetido, true);
  igual(E.correos.length, 1);
});

prueba('servidor: reintento horas después (sin caché) lo encuentra en Envios sin leerla entera', async () => {
  const E = await servidorListo();
  const p = E.parte();
  const r1 = E.post(p);
  for (const k of Object.keys(E.cache)) delete E.cache[k];   // la caché de Google ha caducado
  const lecturas = E.hojas.Envios._lecturas;
  const r2 = E.post({ ...p, peticion: crypto.randomUUID() });
  igual(r2.repetido, true, r2.error);
  igual(r2.recibido, r1.recibido, 'misma fecha de recepción');
  igual(E.correos.length, 1);
  igual(E.hojas.Envios._lecturas, lecturas, 'ha leído Envios entera para buscar un envío');
});

prueba('servidor: si falla el apunte en Envios, el reintento no manda el parte otra vez', async () => {
  const E = await servidorListo();
  E.post(E.parte({ ref: 'INF-0005' }));   // los últimos números ya guardados
  const normal = E.hojas.Envios.appendRow;
  E.hojas.Envios.appendRow = () => { throw new Error('Google no responde'); };
  const p = E.parte({ ref: 'INF-0006' });
  const r1 = E.post(p);
  igual(r1.ok, true, 'el correo salió: no puede dar error');
  igual(E.correos.length, 2);
  cierto(/INF-0006.*no está en Envios/.test(E.hojas.Errores._d.at(-1)[5]), 'aviso en Errores');
  E.hojas.Envios.appendRow = normal;
  const r2 = E.post({ ...p, peticion: crypto.randomUUID() });
  igual(r2.repetido, true, 'el reintento debe saber que ya salió');
  igual(E.correos.length, 2, 'no se manda dos veces');
  igual(E.post({ accion: 'config', token: E.token, peticion: crypto.randomUUID() }).ultimos, { INF: 6 }, 'el número 6 no se puede reutilizar');
});

prueba('servidor: envío en curso → «ocupado», sin guardar esa respuesta', async () => {
  const E = await servidorListo();
  const p = E.parte();
  E.cache['e:' + p.envioId] = '1';
  const r1 = E.post(p);
  igual(r1.reintentar, true);
  delete E.cache['e:' + p.envioId];
  const r2 = E.post(p);   // mismo identificador de petición: no debe devolver el «ocupado» guardado
  igual(r2.ok, true, r2.error);
});

prueba('servidor: si falla el correo se puede reintentar', async () => {
  const E = await servidorListo();
  const p = E.parte();
  E.g.alEnviarCorreo = () => { throw new Error('cuota agotada'); };
  igual(E.post(p).ok, false);
  E.g.alEnviarCorreo = null;
  igual(E.post({ ...p, peticion: crypto.randomUUID() }).ok, true);
  igual(E.hojas.Envios._d.length, 2);
});

prueba('servidor: rechaza sesión no válida, parte sin archivos y cuenta no activa', async () => {
  const E = await servidorListo();
  cierto(/Sesión no válida/.test(E.post(E.parte({ token: 'nada' })).error), 'sesión');
  cierto(/archivos/.test(E.post(E.parte({ archivos: [] })).error), 'sin archivos');
  E.hojas.Usuarios.appendRow(['pen@ejemplo.test', 'Pendiente Prueba', 'pendiente', 's', 'h', '0', '0', '2026-01-01', '']);
  const tp = E.s.crearSesion_('pen@ejemplo.test');
  cierto(/no está aprobado/.test(E.post(E.parte({ token: tp })).error), 'pendiente');
  igual(E.correos.length, 0);
});

// Un token inventado no debe coger el bloqueo ni leer la hoja Sesiones: un bucle así frenaba a todos.
prueba('servidor: un token inventado se rechaza sin leer la hoja de sesiones', async () => {
  const E = await servidorListo();
  cierto(/^[0-9a-f]{128}$/.test(E.token), 'el token nuevo lleva firma: ' + E.token.length);
  const retocado = E.token.slice(0, -1) + (E.token.endsWith('0') ? '1' : '0');
  const falsos = ['nada', 'x'.repeat(128), retocado, E.token.slice(0, 64) + 'f'.repeat(64), undefined];
  const antes = E.hojas.Sesiones._lecturas;
  for (const token of falsos) {
    for (const accion of ['estado', 'config', 'pin', 'fallo']) {
      igual(E.post({ accion, token, peticion: crypto.randomUUID() }).error, 'Sesión no válida. Vuelve a entrar.', accion);
    }
    igual(E.post(E.parte({ token })).error, 'Sesión no válida. Vuelve a entrar.', 'enviar');
  }
  igual(E.hojas.Sesiones._lecturas - antes, 0, 'lecturas de la hoja Sesiones');
  igual(E.post({ accion: 'config', token: E.token, peticion: crypto.randomUUID() }).ok, true, 'el token bueno sigue entrando');
});

prueba('servidor: una cuenta pendiente recibe la lista vacía, y al aprobarla la completa', async () => {
  const E = await servidorListo();
  E.hojas.Trabajadores.appendRow(['Juan Garcia Lopez', 'EmpresaA', 'HAB-777', 'Capataz']);
  E.hojas.Vehiculos.appendRow(['Furgoneta blanca', '1234ABC']);
  E.hojas.Usuarios.appendRow(['pen@ejemplo.test', 'Pendiente Prueba', 'pendiente', 's', 'h', '0', '0', '2026-01-01', '']);
  const tp = E.s.crearSesion_('pen@ejemplo.test');
  const r = E.post({ accion: 'config', token: tp, peticion: crypto.randomUUID() });
  igual([r.ok, r.estado, r.nombre], [true, 'pendiente', 'Pendiente Prueba'], r.error);
  const c = r.config;
  igual(c.formato, 'config-partes-lav', 'misma forma que la lista de verdad');
  for (const [k, v] of Object.entries({ ...c, ...c.herbicida })) {
    if (Array.isArray(v)) igual(v.length, 0, k + ' vacía');
  }
  igual(c.herbicida.visible, false, 'sin botón de herbicida');
  igual([c.destinatario, c.cabecera.empresa, c.motivos.infra.length], ['', '', 0], 'sin datos de la oficina');
  cierto(!JSON.stringify(r).includes('HAB-777') && !JSON.stringify(r).includes('1234ABC'), 'ni habilitaciones ni matrículas');

  const firma = new URL(E.s.enlaceRevision_('pen@ejemplo.test')).searchParams.get('firma');
  E.s.revisarRegistro('pen@ejemplo.test', firma, 'activo');
  const a = E.post({ accion: 'config', token: tp, peticion: crypto.randomUUID() });
  igual(a.estado, 'activo');
  igual(a.config.trabajadores, [{ nombre: 'Juan Garcia Lopez', empresa: 'EmpresaA', habilitacion: 'HAB-777', categoria: 'Capataz' }]);
  igual(a.config.vehiculos, [{ descripcion: 'Furgoneta blanca', matricula: '1234ABC' }]);
});

// A7 de privado/AUDITORIA-SERVIDOR.md: Power Automate guarda en '.../Partes/' + Datos_.carpeta y cada foto con
// Fotos_.fotos[].archivo, tal cual. El servidor solo deja salir los que tienen la forma que hace la app.
prueba('servidor: los partes de la app (5 tipos, rev., tildes, sin trabajos) pasan la comprobación de carpeta y fotos', async () => {
  const E = await servidorListo();
  const foto = await jpeg();
  const casos = [ej.parteInfra(), ej.parteSuper(), ej.parteMaqVia(), ej.parteLoco('locomotora'), ej.parteLoco('dresina'), ej.parteHerbicida()];
  const hr = ej.parteHerbicida(); hr.rev = 2; hr.rectificaA = { id: 'x', ref: hr.ref }; casos.push(hr);
  const r3 = ej.parteSuper(); r3.rev = 3; r3.rectificaA = { id: 'x', ref: r3.ref }; casos.push(r3);
  const t = ej.parteInfra(); t.capataz = "José Ñúñez O'Brien-Gil (2º)"; casos.push(t);
  const s = ej.parteInfra(); s.sinTrabajos = true; s.motivoSinTrabajos = 'Lluvia'; casos.push(s);
  for (const p of casos) {
    const archivos = await archivosParaServidor(await prepararEnvio(p, ej.config, async () => foto, 'prueba'));
    const r = E.post(E.parte({ ref: p.ref, archivos }));
    igual(r.ok, true, `${p.ref} rev. ${p.rev} (${p.capataz}): ${r.error}`);
  }
  igual(E.correos.length, casos.length, 'han salido todos');
});

prueba('servidor: no deja salir un parte con una carpeta o un nombre de foto que la app no hace', async () => {
  const E = await servidorListo();
  const conDatos = (d) => E.post(E.parte({ archivos: [{ nombre: 'Datos_x.txt', texto: JSON.stringify(d) }] }));
  const conFotos = (fotos) => E.post(E.parte({ archivos: [
    { nombre: 'Datos_x.txt', texto: DATOS_MINIMO },
    { nombre: 'Fotos_x.txt', texto: JSON.stringify({ formato: 'fotos-parte-lav', fotos }) }] }));
  const mal = /carpeta o un nombre de foto que no se admite/;
  for (const carpeta of ['../2026-10-14/Infra/x', '2026-10-14/Infra/../../Otra', '2026-10-14/Otro/INF-0001_Ana',
    '2026-10-14/Infra/INF-0001_Ana/sub', '2026-10-14/Infra/.oculta', '2026-10-14/Infra/INF 0001', '', 7]) {
    cierto(mal.test(conDatos({ carpeta }).error), 'carpeta ' + JSON.stringify(carpeta));
  }
  cierto(mal.test(conDatos({}).error), 'Datos_ sin carpeta');
  cierto(mal.test(E.post(E.parte({ archivos: [{ nombre: 'Datos_x.txt', texto: '{rota' }] })).error), 'Datos_ que no se puede leer');
  for (const archivo of ['../x.jpg', 'T1_antes_1.jpg/..', 'T1_antes_1.php', 'T1_ANTES_1.jpg', '/T1_antes_1.jpg', 'a/b.jpg', null]) {
    cierto(mal.test(conFotos([{ archivo: 'T1_antes_1.jpg', base64: 'eA==' }, { archivo, base64: 'eA==' }]).error), 'foto ' + JSON.stringify(archivo));
  }
  cierto(mal.test(E.post(E.parte({ archivos: [{ nombre: 'Fotos_x.txt', texto: '{"fotos":5}' }] })).error), 'Fotos_ sin lista');
  igual(E.correos.length, 0, 'no ha salido ningún correo');
  igual(conFotos([{ archivo: 'T2_telsalida_1_v2.jpg', base64: 'eA==' }, { archivo: 'Formato1_3.jpg', base64: 'eA==' }]).ok, true, 'los buenos sí salen');
  // Herbicida (v28): su carpeta y las fotos con el nº SIOS delante de la fase.
  igual(conDatos({ carpeta: '2026-11-16/Herbicida/HER-0001_Ana_Prueba' }).ok, true, 'carpeta Herbicida');
  igual(conFotos([{ archivo: 'T1_900001_antes_1.jpg', base64: 'eA==' }, { archivo: 'T35_900002_despues_2_v2.jpg', base64: 'eA==' }]).ok, true, 'fotos con SIOS');
  for (const archivo of ['T1_9_0_antes_1.jpg', 'T1_1234567890_antes_1.jpg', 'T1__antes_1.jpg', 'T1_900001_antes.jpg']) {
    cierto(mal.test(conFotos([{ archivo, base64: 'eA==' }]).error), 'foto ' + archivo);
  }
  cierto(mal.test(conDatos({ carpeta: '2026-11-16/herbicida/HER-0001' }).error), 'herbicida en minúsculas');
  // El rechazo no deja la reserva puesta: se puede corregir y reenviar con el mismo envioId.
  const p = E.parte({ archivos: [{ nombre: 'Datos_x.txt', texto: '{}' }] });
  cierto(mal.test(E.post(p).error), 'primero, mal');
  igual(E.post({ ...p, peticion: crypto.randomUUID(), archivos: [{ nombre: 'Datos_x.txt', texto: DATOS_MINIMO }] }).ok, true, 'después, bien');
});

prueba('servidor: solo admite adjuntos PDF, TXT, JSON, JPG y DRP, con el tipo que pone él', async () => {
  const E = await servidorListo();
  for (const nombre of ['programa.exe', 'pagina.html', 'codigo.js', 'orden.bat', 'macro.xlsm', 'sin-extension']) {
    const r = E.post(E.parte({ archivos: [{ nombre: 'Datos_x.txt', texto: DATOS_MINIMO }, { nombre, tipo: 'application/pdf', base64: btoa('x') }] }));
    igual(r.ok, false, nombre);
    cierto(/no se admite/.test(r.error), nombre + ': ' + r.error);
  }
  igual(E.correos.length, 0, 'no sale ningún correo');
  const r = E.post(E.parte({ archivos: [{ nombre: 'Datos_x.txt', texto: DATOS_MINIMO }, { nombre: 'Parte_x.PDF', tipo: 'text/html', base64: btoa('x') }] }));
  igual(r.ok, true, r.error);
  igual(E.correos.at(-1).attachments.map((a) => a.getContentType()), ['text/plain', 'application/pdf'], 'tipo según la extensión');
});

prueba('servidor: los textos del móvil que empiezan por = + - @ no quedan como fórmula en la hoja', async () => {
  const E = await servidorListo();
  const formula = '=HYPERLINK("http://ejemplo.test","x")';
  E.post({ accion: 'fallo', token: E.token, fallos: [{ fecha: '+1', version: '-1', tipo: '@a', mensaje: formula }] });
  igual(E.post(E.parte({ ref: formula })).ok, true);
  cierto(!E.hojas.Errores._d.at(-1).some((v) => /^[=+\-@]/.test(String(v))), 'hoja Errores: ' + E.hojas.Errores._d.at(-1));
  igual(E.hojas.Envios._d.at(-1)[3], "'" + formula, 'Ref en la hoja Envios');
});

prueba('servidor: rechaza acciones con nombres internos de JavaScript y no enseña errores técnicos', async () => {
  const E = await servidorListo();
  for (const accion of ['constructor', 'toString', 'hasOwnProperty', '__proto__']) {
    igual(E.post({ accion }), { ok: false, error: 'Acción desconocida.' }, accion);
  }
  igual(JSON.parse(E.s.doPost({ postData: { contents: '{' } })), { ok: false, error: 'Petición no válida.' });
});

prueba('servidor: las sesiones de antes de la v20 (sin firma) siguen valiendo', async () => {
  const E = await servidorListo();
  const antiguo = E.s.sha256_('sesion-antigua-de-ana');   // 64 cifras, como los tokens de la v19
  E.hojas.Sesiones.appendRow(['h' + E.s.sha256_(antiguo), 'ana@ejemplo.test', '2026-10-01T10:00:00+02:00', '']);
  const r = E.post({ accion: 'config', token: antiguo, peticion: crypto.randomUUID() });
  igual(r.ok, true, r.error);
  igual(E.post(E.parte({ token: antiguo })).ok, true, 'envía un parte con el token antiguo');
  // La lista de tokens antiguos ya está en la caché: uno inventado con la misma forma no lee la hoja.
  const antes = E.hojas.Sesiones._lecturas;
  for (let i = 0; i < 10; i++) {
    const falso = E.s.sha256_('inventado-' + i);
    igual(E.post({ accion: 'estado', token: falso, peticion: crypto.randomUUID() }).error, 'Sesión no válida. Vuelve a entrar.');
  }
  igual(E.hojas.Sesiones._lecturas - antes, 0, 'lecturas de la hoja Sesiones');
});

prueba('servidor: PIN mal: a los 5 fallos se bloquea, y ya ni el PIN bueno entra', async () => {
  const E = await servidorListo();
  igual(E.post({ accion: 'pin', token: E.token, pin: '7391', peticion: crypto.randomUUID() }).ok, true, 'PIN de Ana');
  const entrar = (pin) => E.post({ accion: 'login', email: 'ana@ejemplo.test', pin, peticion: crypto.randomUUID() });
  for (let i = 0; i < 5; i++) igual(entrar('0000').error, 'PIN incorrecto.', `fallo ${i + 1}`);
  cierto(/Demasiados intentos/.test(entrar('7391').error), 'bloqueado aunque el PIN sea el bueno');
  E.hojas.Usuarios._d[1][6] = '0';   // pasa el tiempo de bloqueo (la fila 1 es Ana)
  const r = entrar('7391');
  igual(r.ok, true, r.error);
  cierto(Boolean(r.token), 'entra con el PIN bueno');
});

// La app del almacén usa login, estado y nuevoPin del mismo servidor. Esta prueba fija lo que
// devuelven: si un cambio lo altera, falla y hay que avisar al compañero antes de seguir.
prueba('servidor: contrato con la app del almacén (login, estado y nuevoPin)', async () => {
  const E = await servidorListo();
  const id = () => crypto.randomUUID();
  const claves = (o) => Object.keys(o).sort();
  igual(E.post({ accion: 'pin', token: E.token, pin: '7391', peticion: id() }).ok, true, 'PIN de Ana');

  const l = E.post({ accion: 'login', email: 'ana@ejemplo.test', pin: '7391', peticion: id() });
  igual(claves(l), ['estado', 'nombre', 'ok', 'token'], 'login');
  igual([l.ok, l.estado, l.nombre], [true, 'activo', 'Ana Prueba']);
  cierto(typeof l.token === 'string' && l.token.length > 20, 'token de sesión');
  igual(E.post({ accion: 'login', email: 'ana@ejemplo.test', pin: '0000', peticion: id() }), { ok: false, error: 'PIN incorrecto.' });
  igual(E.post({ accion: 'login', email: 'nadie@ejemplo.test', pin: '7391', peticion: id() }),
    { ok: false, error: 'No hay ninguna cuenta con ese correo. Regístrate primero.' });
  igual(E.post({ accion: 'login', email: 'rec@ejemplo.test', pin: '7391', peticion: id() }),
    { ok: false, error: 'Esta cuenta no está activa. Habla con la oficina.' });

  const e = E.post({ accion: 'estado', token: l.token, peticion: id() });
  igual(claves(e), ['estado', 'nombre', 'ok'], 'estado');
  igual([e.ok, e.estado, e.nombre], [true, 'activo', 'Ana Prueba']);
  E.hojas.Usuarios.appendRow(['pen@ejemplo.test', 'Pendiente Prueba', 'pendiente', 's', 'h', '0', '0', '2026-01-01', '']);
  const ep = E.post({ accion: 'estado', token: E.s.crearSesion_('pen@ejemplo.test'), peticion: id() });
  igual([ep.ok, ep.estado, ep.nombre], [true, 'pendiente', 'Pendiente Prueba'], 'estado no exige cuenta activa');
  const mal = E.post({ accion: 'estado', token: 'nada', peticion: id() });
  igual(mal.ok, false);
  cierto(/Sesión no válida/.test(mal.error), 'sesión no válida');

  E.cache['c:ana@ejemplo.test'] = JSON.stringify({ codigo: '123456', fallos: 0 });
  const n = E.post({ accion: 'nuevoPin', email: 'ana@ejemplo.test', codigo: '123456', pin: '5826', peticion: id() });
  igual(claves(n), ['estado', 'nombre', 'ok', 'token'], 'nuevoPin');
  igual([n.ok, n.estado, n.nombre], [true, 'activo', 'Ana Prueba']);
  igual(E.post({ accion: 'login', email: 'ana@ejemplo.test', pin: '7391', peticion: id() }).error, 'PIN incorrecto.', 'el PIN viejo ya no vale');
  igual(E.post({ accion: 'login', email: 'ana@ejemplo.test', pin: '5826', peticion: id() }).ok, true, 'el PIN nuevo entra');
  const otra = E.post({ accion: 'nuevoPin', email: 'ana@ejemplo.test', codigo: '123456', pin: '6047', peticion: id() });
  igual(otra.ok, false, 'el código solo vale una vez');
  cierto(/caducado/.test(otra.error), 'código gastado: ' + otra.error);
});

prueba('servidor: un parte que pesa más de 24 MB no sale y se puede reintentar sin él', async () => {
  const E = await servidorListo();
  const grande = { nombre: 'Fotos_x.txt', tipo: 'application/octet-stream', base64: btoa('x'.repeat(25 * 1024 * 1024)) };
  const p = E.parte({ archivos: [grande] });
  cierto(/pesa demasiado/.test(E.post(p).error), 'aviso de peso');
  igual(E.correos.length, 0, 'no sale ningún correo');
  igual(E.hojas.Envios._d.length, 1, 'no se apunta en Envios');
  const r = E.post(E.parte({ envioId: p.envioId }));   // mismo envío, ya sin las fotos de más
  igual(r.ok, true, r.error);
  igual(E.correos.length, 1, 'el reintento sale');
});

prueba('servidor: dar de baja con el enlace firmado y volver a activar', async () => {
  const E = await servidorListo();
  igual(E.post({ accion: 'pin', token: E.token, pin: '7391', peticion: crypto.randomUUID() }).ok, true, 'PIN de Ana');
  const url = E.s.enlaceRevision_(' Ana@Ejemplo.test ');
  const firma = new URL(url).searchParams.get('firma');
  cierto(url.includes('accion=revisar') && firma, url);
  let error = '';
  try { E.s.revisarRegistro('ana@ejemplo.test', 'firma-falsa', 'rechazado'); } catch (e) { error = e.message; }
  igual(error, 'Enlace no válido.', 'firma falsa');
  try { E.s.enlaceRevision_('nadie@ejemplo.test'); error = ''; } catch (e) { error = e.message; }
  cierto(/No hay ninguna cuenta/.test(error), 'correo que no existe');
  const todas = E.s.enlaceRevision_();   // sin correo, como el botón «Ejecutar» del editor
  cierto(todas.includes('Ana Prueba <ana@ejemplo.test> · activo') && todas.includes(firma), 'sin correo: todas las cuentas');
  cierto(todas.includes('Rechazado Prueba'), 'también las de baja');

  igual(E.s.revisarRegistro('ana@ejemplo.test', firma, 'rechazado'), 'rechazado');
  const pedir = (o) => E.post({ peticion: crypto.randomUUID(), ...o });
  cierto(/no está activa/.test(E.post(E.parte()).error), 'no puede enviar');
  cierto(/no está activa/.test(pedir({ accion: 'config', token: E.token }).error), 'no recibe la lista');
  cierto(/no está activa/.test(pedir({ accion: 'login', email: 'ana@ejemplo.test', pin: '7391' }).error), 'no puede entrar');
  igual(pedir({ accion: 'estado', token: E.token }).estado, 'rechazado', 'la app ve que está de baja');
  igual(E.correos.length, 0);

  igual(E.s.revisarRegistro('ana@ejemplo.test', firma, 'activo'), 'activo');
  igual(E.post(E.parte()).ok, true, 'reactivada: vuelve a enviar');
});

// Toda función sin «_» se puede llamar desde cualquier navegador con google.script.run (auditoría A1).
prueba('servidor: solo estas funciones son públicas', async () => {
  const E = await servidorListo();
  const publicas = [...E.codigo.matchAll(/^function ([A-Za-z0-9]+)\s*\(/gm)].map((m) => m[1]).sort();
  igual(publicas, ['activarCopiaSemanal', 'activarResumenDiario', 'archivarEnvios', 'configurar', 'copiaSeguridad',
    'doGet', 'doPost', 'enlaceRevision', 'probarPlanPortal', 'reintentarPortal', 'resumenDiario', 'revisarRegistro'],
  'una función nueva sin «_» la puede ejecutar cualquiera: o lleva «_» o empieza por soloDueno_ y se añade aquí');
  // Las de mantenimiento empiezan comprobando quién llama.
  publicas.filter((f) => !['doGet', 'doPost', 'revisarRegistro'].includes(f)).forEach((f) => {
    const cuerpo = new RegExp('^function ' + f + '\\s*\\([^)]*\\)\\s*\\{\\s*soloDueno_\\(', 'm');
    cierto(cuerpo.test(E.codigo), f + ' no empieza por soloDueno_');
  });
});

prueba('servidor: desde una página web nadie ejecuta las funciones de mantenimiento', async () => {
  const E = await servidorListo();
  E.hojas.Envios.appendRow(['x', 'ana@ejemplo.test', 'Ana Prueba', 'INF-1', 'a', '1', '2020-01-01T10:00:00+02:00']);
  E.quien.activo = '';   // visitante anónimo, u otra cuenta de Gmail
  const antes = JSON.stringify(E.hojas);
  const lineas = E.registro.length;   // lo que escribió configurar() al preparar el servidor
  for (const f of ['enlaceRevision', 'resumenDiario', 'copiaSeguridad', 'archivarEnvios', 'reintentarPortal', 'probarPlanPortal',
    'configurar', 'activarCopiaSemanal', 'activarResumenDiario']) {
    let error = '';
    try { E.s[f](); } catch (e) { error = e.message; }
    cierto(/editor/.test(error), f + ': debería dar error y dio «' + error + '»');
    // Con un activador inventado tampoco (la página puede mandar lo que quiera como argumento).
    error = '';
    try { E.s[f]({ triggerUid: '9999' }); } catch (e) { error = e.message; }
    cierto(/editor/.test(error), f + ' con activador falso');
  }
  igual(JSON.stringify(E.hojas), antes, 'no ha cambiado ninguna hoja');
  igual(E.correos.length, 0, 'ningún correo');
  igual(E.copias.length, 0, 'ninguna copia');
  igual(E.registro.length, lineas, 'nada nuevo en el registro');
  E.quien.activo = 'otra@ejemplo.test';   // cuenta del mismo dominio que no es la dueña
  await falla(() => E.s.enlaceRevision(), 'otra cuenta');
});

prueba('servidor: el editor y los activadores sí las ejecutan', async () => {
  const E = await servidorListo();
  // Editor: enlaceRevision escribe los enlaces en el registro y no devuelve nada.
  igual(E.s.enlaceRevision(), undefined, 'no devuelve los enlaces');
  cierto(E.registro.some((t) => t.includes('Ana Prueba <ana@ejemplo.test> · activo') && t.includes('accion=revisar')), 'los enlaces, en el registro');
  igual(E.s.enlaceRevision('ana@ejemplo.test'), undefined);
  cierto(E.registro.at(-1).includes('email=ana%40ejemplo.test'), 'un solo enlace, en el registro');
  // Activador real: la página no muestra quién es («Session» vacío), pero el identificador es de este proyecto.
  E.quien.activo = '';
  E.s.resumenDiario({ triggerUid: '7001' });
  igual(E.correos.length, 1, 'resumen enviado');
  E.s.copiaSeguridad({ triggerUid: '7002' });
  igual(E.copias.length, 1, 'copia hecha');
  // Un activador de otra función no vale para esta.
  await falla(() => E.s.copiaSeguridad({ triggerUid: '7001' }), 'activador de otra función');
});

prueba('servidor: como mucho una copia de seguridad cada 6 horas', async () => {
  const E = await servidorListo();
  for (let i = 0; i < 10; i++) E.s.copiaSeguridad();
  igual(E.copias.length, 1, 'solo la primera');
  igual(E.copias.filter((c) => c.papelera).length, 0, 'ninguna a la papelera');
  E.props.ULTIMA_COPIA = String(Date.now() - 7 * 3600000);
  E.s.copiaSeguridad();
  igual(E.copias.length, 2, 'pasadas 6 horas, otra');
});

/** Registro completo como lo hace un capataz: código por correo, nombre y PIN. */
function alta(E, email, nombre) {
  E.post({ accion: 'codigo', email, peticion: crypto.randomUUID() });
  const codigo = /(\d{6})/.exec(E.correos.at(-1).subject)[1];
  return E.post({ accion: 'registro', email, codigo, nombre, pin: '7391', peticion: crypto.randomUUID() });
}
const firmaDe = (E, email) => new URL(E.s.enlaceRevision_(email)).searchParams.get('firma');

prueba('servidor: el enlace de revisión caduca a los 30 días y no se puede alargar', async () => {
  const E = await servidorListo();
  const firma = firmaDe(E, 'ana@ejemplo.test');
  const [caduca, resto] = firma.split('.');
  const dias = (Number(caduca) - Date.now()) / 86400000;
  cierto(dias > 30 && dias <= 31, 'caduca en ' + dias + ' días');
  const decidir = (f) => { try { return E.s.revisarRegistro('ana@ejemplo.test', f, 'rechazado'); } catch (e) { return e.message; } };
  const pagina = () => E.s.doGet({ parameter: { accion: 'revisar', email: 'ana@ejemplo.test', firma } });
  igual(decidir(Number(caduca) + 365 * 86400000 + '.' + resto), 'Enlace no válido.', 'fecha alargada a mano');
  cierto(/^\d\d\/\d\d\/\d{4}$/.test(pagina().datos.caduca), 'la página dice hasta cuándo vale');
  const ahora = Date.now;
  Date.now = () => ahora() + 32 * 86400000;
  try {
    cierto(/ha caducado/.test(decidir(firma)), 'a los 32 días no da de baja');
    cierto(/ha caducado/.test(pagina().html), 'a los 32 días la página dice que ha caducado');
  } finally {
    Date.now = ahora;
  }
  igual(decidir(firma), 'rechazado', 'dentro de plazo vale');
});

prueba('servidor: los enlaces de antes de la v21 solo sirven para aprobar o rechazar una cuenta pendiente', async () => {
  const E = await servidorListo();
  E.hojas.Usuarios.appendRow(['pen@ejemplo.test', 'Pendiente Prueba', 'pendiente', 's', 'h', '0', '0', '2026-01-01', '']);
  const antiguo = (email) => E.s.firma_('revisar:' + email);
  const decidir = (email, d) => { try { return E.s.revisarRegistro(email, antiguo(email), d); } catch (e) { return e.message; } };
  cierto(/ha caducado/.test(decidir('ana@ejemplo.test', 'rechazado')), 'no sirve para dar de baja');
  igual(decidir('pen@ejemplo.test', 'activo'), 'activo', 'aprueba la pendiente');
  cierto(/ha caducado/.test(decidir('pen@ejemplo.test', 'rechazado')), 'ya aprobada, deja de valer');
});

prueba('servidor: dos solicitudes con el mismo nombre: la oficina recibe las dos y aprueba una', async () => {
  const E = await servidorListo();
  E.hojas.Trabajadores.appendRow(['Pedro Ruiz Sanz', 'UTE', '', '']);
  igual(alta(E, 'otro@ejemplo.test', 'Pedro Ruiz Sanz').ok, true, 'el primero');
  const r = alta(E, 'pedro@ejemplo.test', 'Pedro Ruiz Sanz');
  igual(r.ok, true, 'el segundo no se queda fuera: ' + r.error);
  cierto(E.correos.at(-1).body.includes('otra solicitud con este nombre: otro@ejemplo.test (pendiente)'), 'el correo a la oficina avisa');
  const pagina = E.s.doGet({ parameter: { accion: 'revisar', email: 'pedro@ejemplo.test', firma: firmaDe(E, 'pedro@ejemplo.test') } });
  igual([pagina.datos.otras, pagina.datos.hayPendientes], [['otro@ejemplo.test · pendiente'], true], 'la página avisa');

  igual(E.s.revisarRegistro('pedro@ejemplo.test', firmaDe(E, 'pedro@ejemplo.test'), 'activo'), 'activo');
  const estados = Object.fromEntries(E.hojas.Usuarios._d.map((f) => [f[0], f[2]]));
  igual([estados['pedro@ejemplo.test'], estados['otro@ejemplo.test']], ['activo', 'rechazado'], 'la otra pasa a rechazada');
  // Con una cuenta activa con ese nombre: ni registrarse ni activar otra.
  cierto(/ya tiene una cuenta/.test(alta(E, 'tercero@ejemplo.test', 'Pedro Ruiz Sanz').error), 'registro con el nombre de una cuenta activa');
  let error = '';
  try { E.s.revisarRegistro('otro@ejemplo.test', firmaDe(E, 'otro@ejemplo.test'), 'activo'); } catch (e) { error = e.message; }
  cierto(error.includes('Ya hay una cuenta activa con este nombre (pedro@ejemplo.test)'), 'reactivar la otra: ' + error);
});

prueba('servidor: salir anula esa sesión (repetirlo no da error; un token inventado no abre la hoja)', async () => {
  const E = await servidorListo();
  const pedir = (o) => E.post({ peticion: crypto.randomUUID(), ...o });
  const otra = E.s.crearSesion_('ana@ejemplo.test');
  igual(pedir({ accion: 'salir', token: E.token }).ok, true);
  cierto(/Sesión no válida/.test(pedir({ accion: 'estado', token: E.token }).error), 'el token cerrado ya no vale');
  igual(pedir({ accion: 'estado', token: otra }).estado, 'activo', 'la otra sesión de Ana sigue');
  igual(pedir({ accion: 'salir', token: E.token }).ok, true, 'repetido: ok');
  const antes = E.hojas.Sesiones._lecturas;
  cierto(/Sesión no válida/.test(pedir({ accion: 'salir', token: 'inventado' }).error), 'token inventado');
  igual(E.hojas.Sesiones._lecturas, antes, 'sin leer la hoja');
  igual(E.bloqueado(), false, 'bloqueo al terminar');
});

// A2 de privado/AUDITORIA-SERVIDOR.md: quien entró con un PIN adivinado o un móvil prestado no
// puede seguir dentro después de que el capataz cambie el PIN.
prueba('servidor: cambiar el PIN cierra las demás sesiones de esa cuenta; «He olvidado el PIN», todas', async () => {
  const E = await servidorListo();
  const pedir = (o) => E.post({ peticion: crypto.randomUUID(), ...o });
  const vale = (token) => pedir({ accion: 'estado', token: token }).ok === true;
  E.hojas.Usuarios.appendRow(['luis@ejemplo.test', 'Luis Prueba', 'activo', 's', 'h', '0', '0', '2026-01-01', '']);
  const intruso = E.s.crearSesion_('ana@ejemplo.test');
  const otroMovil = E.s.crearSesion_('ana@ejemplo.test');
  const luis = E.s.crearSesion_('luis@ejemplo.test');

  igual(pedir({ accion: 'pin', token: E.token, pin: '2468' }).ok, true, 'cambiar PIN');
  cierto(vale(E.token), 'el móvil que cambia el PIN sigue dentro');
  cierto(!vale(intruso) && !vale(otroMovil), 'las otras sesiones de Ana ya no valen');
  cierto(vale(luis), 'las de otra cuenta no se tocan');
  igual(E.bloqueado(), false, 'bloqueo al terminar');

  E.cache['c:ana@ejemplo.test'] = JSON.stringify({ codigo: '123456', fallos: 0 });
  const n = pedir({ accion: 'nuevoPin', email: 'ana@ejemplo.test', codigo: '123456', pin: '1357' });
  igual(n.ok, true, n.error);
  cierto(!vale(E.token), 'tras «He olvidado el PIN» la sesión anterior tampoco vale');
  cierto(vale(n.token), 'la sesión nueva entra');
  cierto(vale(luis), 'Luis sigue dentro');
  igual(E.s.tabla_('Sesiones').filas.filter((s) => s.TokenHash && s.Email === 'ana@ejemplo.test').length, 1, 'a Ana le queda una sola sesión');
});

// A3 de privado/AUDITORIA-SERVIDOR.md: PIN nuevos difíciles de adivinar y bloqueo que crece.
prueba('servidor: qué PIN se consideran fáciles', async () => {
  const E = await servidorListo();
  const faciles = ['0000', '111111', '1212', '121212', '123123', '1122', '112233', '1234', '7890', '4321',
    '9876', '567890', '1987', '2015', '2580', '147258'];
  const buenos = ['7391', '5826', '2468', '1357', '482915', '1939', '2040', '1290'];
  igual(faciles.filter((p) => !E.s.pinFacil_(p)), [], 'fáciles que se aceptan');
  igual(buenos.filter((p) => E.s.pinFacil_(p)), [], 'buenos que se rechazan');
});

prueba('servidor: no deja crear un PIN fácil (registro, cambiar y «He olvidado el PIN»); los que ya existen siguen valiendo', async () => {
  const E = await servidorListo();
  const pedir = (o) => E.post({ peticion: crypto.randomUUID(), ...o });
  const facil = /muy fácil de adivinar/;
  cierto(facil.test(pedir({ accion: 'pin', token: E.token, pin: '1234' }).error), 'cambiar PIN');
  E.cache['c:ana@ejemplo.test'] = JSON.stringify({ codigo: '123456', fallos: 0 });
  cierto(facil.test(pedir({ accion: 'nuevoPin', email: 'ana@ejemplo.test', codigo: '123456', pin: '0000' }).error), 'nuevoPin');
  igual(JSON.parse(E.cache['c:ana@ejemplo.test']).codigo, '123456', 'el código no se gasta con un PIN rechazado');
  E.cache['c:nuevo@ejemplo.test'] = JSON.stringify({ codigo: '654321', fallos: 0 });
  cierto(facil.test(pedir({ accion: 'registro', email: 'nuevo@ejemplo.test', codigo: '654321', nombre: 'Ana Prueba', pin: '1990' }).error), 'registro');
  igual(E.s.buscarUsuario_('nuevo@ejemplo.test'), undefined, 'no se crea la cuenta');
  // Un PIN fácil de antes de la v23 sigue entrando: no se obliga a nadie a cambiarlo.
  const ana = E.hojas.Usuarios._d[1];
  ana[4] = 'h' + E.s.firma_(ana[3] + ':1234');
  igual(pedir({ accion: 'login', email: 'ana@ejemplo.test', pin: '1234' }).ok, true, 'PIN antiguo fácil');
});

prueba('servidor: el bloqueo por PIN mal crece (15 min, 1 h, 1 día) y «He olvidado el PIN» lo quita', async () => {
  const E = await servidorListo();
  const pedir = (o) => E.post({ peticion: crypto.randomUUID(), ...o });
  igual(pedir({ accion: 'pin', token: E.token, pin: '7391' }).ok, true, 'PIN de Ana');
  const ana = E.hojas.Usuarios._d[1];   // Intentos [5], BloqueadoHasta [6]
  const fallar = (previos) => {
    ana[5] = String(previos); ana[6] = '0';   // fallos de antes, y el bloqueo anterior ya pasado
    igual(pedir({ accion: 'login', email: 'ana@ejemplo.test', pin: '0000' }).error, 'PIN incorrecto.');
    return ana[6] === '0' ? 0 : Math.round((Number(ana[6]) - Date.now()) / 60000);
  };
  igual(fallar(3), 0, '4.º fallo: sin bloqueo');
  igual(fallar(4), 15, '5.º fallo');
  igual(fallar(8), 15, '9.º fallo');
  igual(fallar(9), 60, '10.º fallo');
  igual(fallar(14), 1440, '15.º fallo');
  const r = pedir({ accion: 'login', email: 'ana@ejemplo.test', pin: '7391' });
  igual(r.error, 'Demasiados intentos. Espera 24 horas o usa «He olvidado el PIN».');
  E.cache['c:ana@ejemplo.test'] = JSON.stringify({ codigo: '123456', fallos: 0 });
  igual(pedir({ accion: 'nuevoPin', email: 'ana@ejemplo.test', codigo: '123456', pin: '5826' }).ok, true, 'He olvidado el PIN');
  igual([ana[5], ana[6]], ['0', '0'], 'fallos y bloqueo a cero');
  igual(pedir({ accion: 'login', email: 'ana@ejemplo.test', pin: '5826' }).ok, true, 'entra con el PIN nuevo');
  igual([E.s.esperaTexto_(60000), E.s.esperaTexto_(14 * 60000 + 1), E.s.esperaTexto_(60 * 60000)], ['1 minuto', '15 minutos', '60 minutos']);
});

// A6 de privado/AUDITORIA-SERVIDOR.md: con el bloqueo cogido por otra petición, las que llegan con un correo
// o un PIN mal formados se contestan igual (sin esperar ni leer la hoja Usuarios).
prueba('servidor: correo o PIN con mala forma se contestan sin bloqueo ni hoja; los demás esperan su turno', async () => {
  const E = await servidorListo();
  const lock = E.g.LockService.getScriptLock();
  // El simulado suelta el bloqueo con cualquier releaseLock (el de Google no): se vuelve a coger antes de cada una.
  const pedir = (o) => { lock.tryLock(30000); return E.post({ peticion: crypto.randomUUID(), ...o }); };
  igual(lock.tryLock(30000), true, 'otra petición coge el bloqueo');
  try {
    const antes = E.hojas.Usuarios._lecturas;
    for (const accion of ['codigo', 'verificar', 'buscarNombre', 'registro', 'login', 'nuevoPin']) {
      igual(pedir({ accion, email: 'no es un correo', pin: '7391' }).error, 'Ese correo no es válido.', accion);
    }
    igual(pedir({ accion: 'login', email: 'ana@ejemplo.test', pin: '12' }).error, 'PIN incorrecto.', 'login: PIN corto');
    igual(pedir({ accion: 'registro', email: 'x@ejemplo.test', pin: 'abcd' }).error, 'El PIN tiene que tener de 4 a 6 cifras.', 'registro');
    igual(pedir({ accion: 'nuevoPin', email: 'ana@ejemplo.test', pin: '1234567' }).error, 'El PIN tiene que tener de 4 a 6 cifras.', 'nuevoPin');
    igual(E.hojas.Usuarios._lecturas, antes, 'sin leer la hoja Usuarios');
    const bien = pedir({ accion: 'login', email: 'ana@ejemplo.test', pin: '7391' });
    igual(bien.reintentar, true, 'una petición bien formada espera al bloqueo: ' + JSON.stringify(bien));
  } finally {
    lock.releaseLock();
  }
  igual(E.hojas.Usuarios._d[1][5], '0', 'el PIN corto no cuenta como fallo');
});

// A5: el código del correo sale de getUuid (azar seguro), siempre con 6 cifras.
prueba('servidor: el código del correo tiene 6 cifras y no se repite', async () => {
  const E = await servidorListo();
  const vistos = new Set();
  for (let i = 0; i < 30; i++) {
    const email = `c${i}@ejemplo.test`;
    igual(E.post({ accion: 'codigo', email, peticion: crypto.randomUUID() }).ok, true, email);
    const c = JSON.parse(E.cache['c:' + email]).codigo;
    cierto(/^[1-9]\d{5}$/.test(c), 'código: ' + c);
    vistos.add(c);
  }
  cierto(vistos.size >= 29, 'códigos distintos: ' + vistos.size);
  cierto(!/Math\.random/.test(await (await fetch('../servidor/Code.gs')).text()), 'el servidor no usa Math.random');
});

prueba('cerrar sesión: se avisa al servidor; sin cobertura se queda en cola', async () => {
  const antes = await db.kvGet('sesionesPorCerrar');
  let conectado = false;
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => conectado });
  try {
    await db.kvSet('sesionesPorCerrar', []);
    const enviados = [];
    await conFetch(async (url, op) => { enviados.push(JSON.parse(op.body)); return respuesta({ ok: true }); }, async () => {
      await apuntarSesionCerrada('token-a');
      igual(await db.kvGet('sesionesPorCerrar'), ['token-a'], 'sin cobertura: en cola');
      igual(enviados.length, 0, 'sin cobertura no se manda');
      conectado = true;
      await cerrarSesionesPendientes();
      igual(enviados.map((e) => [e.accion, e.token]), [['salir', 'token-a']]);
      igual(await db.kvGet('sesionesPorCerrar'), [], 'enviada: fuera de la cola');
    });
    await conFetch(async () => respuesta({ ok: false, error: 'Sesión no válida. Vuelve a entrar.' }), async () => {
      await apuntarSesionCerrada('token-b');
      igual(await db.kvGet('sesionesPorCerrar'), [], 'el servidor ya no la tenía: fuera de la cola');
    });
    await conFetch(async () => { throw new TypeError('sin red'); }, async () => {
      await apuntarSesionCerrada('token-c');
      igual(await db.kvGet('sesionesPorCerrar'), ['token-c'], 'error de red: se queda');
    });
  } finally {
    delete navigator.onLine;
    await db.kvSet('sesionesPorCerrar', antes || []);
  }
});

prueba('servidor: registro de fallos sin nombre ni correo', async () => {
  const E = await servidorListo();
  const r = E.post({ accion: 'fallo', token: E.token, peticion: crypto.randomUUID(), fallos: [{ tipo: 'foto', mensaje: 'm', fecha: 'f', version: 'v' }] });
  igual(r.guardados, 1);
  const fila = E.hojas.Errores._d[1];
  igual(fila.slice(3), ['v', 'foto', 'm']);
  cierto(!JSON.stringify(E.hojas.Errores._d).match(/Ana|@ejemplo/), 'hay datos personales en Errores');
});

prueba('servidor: aviso único a los 70 correos y resumen diario', async () => {
  const E = await servidorListo();
  for (let i = 0; i < 75; i++) E.s.enviarCorreo_({ to: 'x@ejemplo.test', subject: 'c', body: '' });
  igual(E.correos.filter((c) => /^Aviso:/.test(c.subject)).length, 1);
  E.s.resumenDiario();
  const r = E.correos.at(-1);
  cierto(!/PARTE LAV/.test(r.subject), 'el resumen no puede llevar «PARTE LAV» (lo cogería Power Automate)');
  cierto(/Correos enviados hoy/.test(r.body) && /Fallos de campo/.test(r.body), 'faltan líneas en el resumen');
});

prueba('servidor: correo (v31): si falla el aviso de los 70, el parte sale una vez y el aviso no se repite', async () => {
  const E = await servidorListo();
  E.s.enviarCorreo_({ to: 'x@ejemplo.test', subject: 'c', body: '' });
  E.props.CORREOS = JSON.stringify({ ...JSON.parse(E.props.CORREOS), n: 69 });
  let avisos = 0;
  E.g.alEnviarCorreo = (o) => { if (/^Aviso:/.test(o.subject)) { avisos++; throw new Error('cuota agotada'); } };
  const partes = () => E.correos.filter((c) => /^PARTE LAV/.test(c.subject)).length;
  const p = E.parte();
  const r1 = E.post(p);
  igual([r1.ok, partes(), avisos], [true, 1, 1], r1.error);
  const r2 = E.post({ ...p, peticion: crypto.randomUUID() });
  igual([r2.ok, r2.repetido, partes()], [true, true, 1], 'el reintento no lo manda otra vez');
  igual(E.post(E.parte({ ref: 'INF-9002' })).ok, true);
  igual([partes(), avisos], [2, 1], 'el aviso no se intenta en cada correo');
  igual(E.hojas.Errores._d.filter((f) => f[4] === 'correo').length, 1, 'queda apuntado en Errores');
  igual(JSON.parse(E.props.CORREOS).n, 71, 'sigue contando');
});

prueba('servidor: correo (v31): si falla el contador, el parte sale una vez', async () => {
  const E = await servidorListo();
  const P = E.g.PropertiesService.getScriptProperties;
  E.g.PropertiesService.getScriptProperties = () => {
    const x = P();
    return { ...x, setProperty: (k, v) => { if (k === 'CORREOS') throw new Error('Google no responde'); x.setProperty(k, v); } };
  };
  const p = E.parte();
  const r1 = E.post(p);
  igual([r1.ok, E.correos.length], [true, 1], r1.error);
  igual([E.post({ ...p, peticion: crypto.randomUUID() }).repetido, E.correos.length], [true, 1]);
});

prueba('servidor: correo (v31): el parte consta como enviado antes de mandar la copia', async () => {
  const E = await servidorListo();
  E.hojas.Ajustes._d.push(['copia', 'copia@ejemplo.test']);
  const p = E.parte({ archivos: adjuntosConFotos() });
  let marca = 'sin copia';
  let apuntados = 0;
  E.g.alEnviarCorreo = (o) => {
    if (o.to !== 'copia@ejemplo.test') return;
    marca = E.cache['h:' + p.envioId] || 'sin marca';
    apuntados = E.hojas.Envios._d.length - 1;
  };
  const r = E.post(p);
  igual(r.ok, true, r.error);
  igual(marca, r.recibido, 'si Google corta durante la copia, el reintento tiene que saber que ya salió');
  igual(apuntados, 1, 'y ya está en Envios');
});

/** Hora de hace `horas`, escrita como la apunta el servidor. */
const haceHoras = (horas) => {
  const d = new Date(Date.now() - horas * 3600000);
  const p2 = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}+02:00`;
};
const apuntaEnvio = (E, ref, recibido) => E.hojas.Envios.appendRow([crypto.randomUUID(), 'ana@ejemplo.test', 'Ana Prueba', ref, 'x', '1', recibido]);
/** Referencias que salen en el último resumen, en orden. */
const refsResumen = (E) => (E.correos.at(-1).body.match(/INF-\d+/g) || []);

prueba('servidor: resumen (v31): lo que llega después del resumen sale en el siguiente, una sola vez', async () => {
  const E = await servidorListo();
  apuntaEnvio(E, 'INF-0001', haceHoras(28));
  E.s.resumenDiario();
  // Como si ese resumen hubiera sido ayer: después llegó un parte por la tarde y hoy otro.
  const marca = JSON.parse(E.props.ULTIMO_RESUMEN || '{}');
  E.props.ULTIMO_RESUMEN = JSON.stringify({ ...marca, fecha: haceHoras(24) });
  const tarde = haceHoras(20);
  apuntaEnvio(E, 'INF-0002', tarde);
  apuntaEnvio(E, 'INF-0003', haceHoras(0));
  E.s.resumenDiario();
  const r = E.correos.at(-1);
  igual(refsResumen(E), ['INF-0002', 'INF-0003'], r.body);
  cierto(r.body.includes(`${tarde.slice(8, 10)}/${tarde.slice(5, 7)}/${tarde.slice(0, 4)}`), 'dice de qué día es cada uno');
  cierto(/desde el último resumen \(\d\d\/\d\d \d\d:\d\d\): 2/.test(r.body), r.body);
  cierto(/^Resumen del día · .* · 2 partes$/.test(r.subject), r.subject);
  E.s.resumenDiario();
  igual(refsResumen(E), [], 'el siguiente no repite nada');
  cierto(/· 0 partes$/.test(E.correos.at(-1).subject), E.correos.at(-1).subject);
});

prueba('servidor: resumen (v31): un parte apuntado tarde no se pierde', async () => {
  const E = await servidorListo();
  apuntaEnvio(E, 'INF-0001', haceHoras(1));
  E.s.resumenDiario();
  apuntaEnvio(E, 'INF-0002', haceHoras(0.1));   // su correo salió antes del resumen y se apunta ahora
  E.s.resumenDiario();
  igual(refsResumen(E), ['INF-0002']);
});

prueba('servidor: resumen (v31): da igual que alguien ordene la hoja Envios', async () => {
  const E = await servidorListo();
  for (const [ref, h] of [['INF-0001', 50], ['INF-0002', 20], ['INF-0003', 0.5]]) apuntaEnvio(E, ref, haceHoras(h));
  E.s.resumenDiario();
  const d = E.hojas.Envios._d;
  d.splice(1, d.length - 1, ...d.slice(1).reverse());   // de la más nueva a la más vieja
  apuntaEnvio(E, 'INF-0004', haceHoras(0));
  E.s.resumenDiario();
  igual(refsResumen(E), ['INF-0004']);
});

prueba('servidor: resumen (v31): si no sale el correo, el siguiente lo trae todo', async () => {
  const E = await servidorListo();
  E.s.resumenDiario();
  apuntaEnvio(E, 'INF-0001', haceHoras(0));
  E.hojas.Errores.appendRow([haceHoras(0), 'f', 'u', 'v', 'foto', 'm']);
  E.g.alEnviarCorreo = () => { throw new Error('cuota agotada'); };
  await falla(() => E.s.resumenDiario(), 'el resumen tiene que dar error, para que Google avise');
  E.g.alEnviarCorreo = null;
  apuntaEnvio(E, 'INF-0002', haceHoras(0));
  E.s.resumenDiario();
  igual(refsResumen(E), ['INF-0001', 'INF-0002']);
  cierto(/Fallos de campo .*\): 1 \(foto 1/.test(E.correos.at(-1).body), E.correos.at(-1).body);
});

prueba('servidor: resumen (v31): la primera vez, si se borra una fila o si hace días del último, no se salta nada', async () => {
  const E = await servidorListo();
  for (const [ref, h] of [['INF-0001', 40], ['INF-0002', 20], ['INF-0003', 1]]) apuntaEnvio(E, ref, haceHoras(h));
  E.s.resumenDiario();
  igual(refsResumen(E), ['INF-0002', 'INF-0003'], 'primera vez: últimas 25 horas');
  E.hojas.Envios.deleteRows(E.hojas.Envios.getLastRow(), 1);   // alguien borra la última contada (un parte de prueba)
  apuntaEnvio(E, 'INF-0004', haceHoras(0));
  E.s.resumenDiario();
  igual(refsResumen(E), ['INF-0004'], 'sin repetir los ya contados');
  // Y si el último resumen fue hace días, desde entonces.
  E.props.ULTIMO_RESUMEN = JSON.stringify({ fecha: haceHoras(60), contados: [] });
  E.s.resumenDiario();
  igual(refsResumen(E), ['INF-0001', 'INF-0002', 'INF-0004']);
});

prueba('servidor: resumen (v31): los fallos de campo también cuentan desde el resumen anterior', async () => {
  const E = await servidorListo();
  E.s.resumenDiario();
  const marca = JSON.parse(E.props.ULTIMO_RESUMEN || '{}');
  E.props.ULTIMO_RESUMEN = JSON.stringify({ ...marca, fecha: haceHoras(24) });
  for (const h of [26, 20, 1]) E.hojas.Errores.appendRow([haceHoras(h), 'f', 'u' + h, 'v', 'foto', 'm']);
  E.s.resumenDiario();
  cierto(/Fallos de campo .*\): 2 \(foto 2; 2 móviles\)/.test(E.correos.at(-1).body), E.correos.at(-1).body);
});

prueba('servidor: limpieza de sesiones', async () => {
  const E = await servidorListo();
  E.hojas.Sesiones.appendRow(['hVIEJA', 'ana@ejemplo.test', '2025-01-01T10:00:00+01:00', '2025-02-01T10:00:00+01:00']);
  E.hojas.Sesiones.appendRow(['hUSADA', 'ana@ejemplo.test', '2025-01-01T10:00:00+01:00', util.isoLocal()]);
  E.hojas.Sesiones.appendRow(['hRECH', 'rec@ejemplo.test', util.isoLocal(), '']);
  E.hojas.Sesiones.appendRow(['hBORR', 'nadie@ejemplo.test', util.isoLocal(), '']);
  igual(E.s.limpiarSesiones_(), 3);
  igual(E.s.limpiarSesiones_(), 0, 'segunda pasada');
  const quedan = E.s.tabla_('Sesiones').filas.filter((s) => s.TokenHash).map((s) => s.TokenHash);
  cierto(quedan.includes('hUSADA') && quedan.length === 2, 'quedan: ' + quedan);
  igual(E.post({ accion: 'estado', token: E.token }).ok, true, 'la sesión reciente sigue valiendo');
});

prueba('servidor: la lista trae el último número enviado de cada prefijo', async () => {
  const E = await servidorListo();
  E.post(E.parte({ ref: 'INF-0012' }));
  E.post(E.parte({ ref: 'INF-0003' }));
  E.post(E.parte({ ref: 'LOC-0002' }));
  E.hojas.Envios.appendRow(['x', 'otro@ejemplo.test', 'Otro', 'INF-0099', 'a', '1', 'f']);
  const r = E.post({ accion: 'config', token: E.token, peticion: crypto.randomUUID() });
  igual(r.ok, true, r.error);
  igual(r.ultimos, { INF: 12, LOC: 2 }, 'solo los de este capataz, el más alto');
});

prueba('servidor: los últimos números no leen la hoja Envios en cada config', async () => {
  const E = await servidorListo();
  E.post(E.parte({ ref: 'INF-0012' }));
  const config = () => E.post({ accion: 'config', token: E.token, peticion: crypto.randomUUID() });
  const antes = E.hojas.Envios._lecturas;
  igual(config().ultimos, { INF: 12 });
  igual(config().ultimos, { INF: 12 });
  igual(E.hojas.Envios._lecturas, antes, 'config ha leído Envios');
  E.post(E.parte({ ref: 'INF-0013' }));
  igual(config().ultimos, { INF: 13 }, 'se pone al día al enviar');
});

prueba('servidor: últimos números desde un servidor viejo (sin guardar) y rectificativos', async () => {
  const E = await servidorListo();
  // Envíos de antes del cambio: están en Envios pero no en las propiedades.
  E.hojas.Envios.appendRow(['v1', 'ana@ejemplo.test', 'Ana', 'INF-0040', 'a', '1', 'f']);
  E.hojas.Envios.appendRow(['v2', 'ANA@ejemplo.test', 'Ana', 'SUP-0007', 'a', '1', 'f']);
  // Rectificativo de un parte viejo: no puede dejar el número en 3.
  igual(E.post(E.parte({ ref: 'INF-0003' })).ok, true);
  const r = E.post({ accion: 'config', token: E.token, peticion: crypto.randomUUID() });
  igual(r.ultimos, { INF: 40, SUP: 7 });
  // Si se pierde lo guardado, se vuelve a calcular.
  delete E.props['ult:ana@ejemplo.test'];
  igual(E.post({ accion: 'config', token: E.token, peticion: crypto.randomUUID() }).ultimos, { INF: 40, SUP: 7 });
});

/** Registro hasta el paso del código: devuelve una función que pide buscarNombre con lo escrito. */
function registroConCodigo(E, email = 'nuevo@ejemplo.test') {
  E.hojas.Trabajadores.appendRow(['José Pérez Gil', 'UTE', '', '']);
  E.hojas.Trabajadores.appendRow(['José Martínez Gil', 'UTE', '', '']);
  E.hojas.Trabajadores.appendRow(['Ana Prueba', 'UTE', '', '']);
  igual(E.post({ accion: 'codigo', email, peticion: crypto.randomUUID() }).ok, true);
  const codigo = /(\d{6})/.exec(E.correos.at(-1).subject)[1];
  return { codigo, buscar: (texto) => E.post({ accion: 'buscarNombre', email, codigo, texto, peticion: crypto.randomUUID() }) };
}

prueba('servidor: el código ya no devuelve la lista de trabajadores', async () => {
  const E = await servidorListo();
  const { codigo } = registroConCodigo(E);
  const r = E.post({ accion: 'verificar', email: 'nuevo@ejemplo.test', codigo, peticion: crypto.randomUUID() });
  igual(r.ok, true, r.error);
  igual(r.nombres, [], 'la lista de nombres sale del servidor');
  cierto(!/José|Ana/.test(JSON.stringify(r)), 'hay nombres en la respuesta');
});

prueba('servidor: buscar el nombre al registrarse (tildes, orden, ambiguos, ya registrados)', async () => {
  const E = await servidorListo();
  const { codigo, buscar } = registroConCodigo(E);
  igual(buscar('perez jose').nombre, 'José Pérez Gil', 'sin tildes y en otro orden');
  igual(buscar('  JOSÉ   pérez  gil ').nombre, 'José Pérez Gil', 'mayúsculas y espacios');
  cierto(/más de una persona/.test(buscar('José Gil').error), 'dos José Gil');
  cierto(/al menos un apellido/.test(buscar('José').error), 'una sola palabra');
  cierto(/No te encontramos/.test(buscar('Jo Pe').error), 'trozos de palabra no valen');
  cierto(/ya tiene una cuenta/.test(buscar('Ana Prueba').error), 'Ana ya está registrada');
  cierto(/código/.test(E.post({ accion: 'buscarNombre', email: 'nuevo@ejemplo.test', codigo: '000000', texto: 'jose perez', peticion: crypto.randomUUID() }).error), 'código malo');
  // Con el nombre encontrado, el registro termina como siempre.
  const r = E.post({ accion: 'registro', email: 'nuevo@ejemplo.test', codigo, nombre: 'José Pérez Gil', pin: '7391', peticion: crypto.randomUUID() });
  igual(r.ok, true, r.error);
  igual(r.estado, 'pendiente');
});

prueba('servidor: nombre con inicial en la lista («Jose L Bordetas» se encuentra como «Jose Luis Bordetas»)', async () => {
  const E = await servidorListo();
  const { buscar } = registroConCodigo(E);
  E.hojas.Trabajadores.appendRow(['Jose L Bordetas', 'UTE', '', '']);
  igual(buscar('Jose Luis Bordetas').nombre, 'Jose L Bordetas', 'el nombre completo vale');
  igual(buscar('jose bordetas').nombre, 'Jose L Bordetas', 'sin la inicial vale');
  igual(buscar('Bordetas Jose L').nombre, 'Jose L Bordetas', 'tal cual vale');
  cierto(/No te encontramos/.test(buscar('Jose Pablo Bordetas').error), 'otra inicial no vale');
  cierto(/No te encontramos/.test(buscar('José Luis Pérez').error), 'la inicial solo vale si está en la lista');
});

prueba('servidor: «Jose Luis Bordetas Puig» en la lista se encuentra también como «Jose L Bordetas»', async () => {
  const E = await servidorListo();
  const { buscar } = registroConCodigo(E);
  E.hojas.Trabajadores.appendRow(['Jose Luis Bordetas Puig', 'UTE', '', '']);
  for (const t of ['Jose Luis Bordetas Puig', 'Jose Luis Bordetas', 'Jose L Bordetas', 'jose bordetas', 'Bordetas Puig Jose']) {
    igual(buscar(t).nombre, 'Jose Luis Bordetas Puig', t);
  }
  cierto(/No te encontramos/.test(buscar('Jose Pablo Bordetas').error), 'otro segundo nombre no vale');
  cierto(/No te encontramos/.test(buscar('Jose Luis Bordetas Gil').error), 'otro segundo apellido no vale');
});

prueba('servidor: una búsqueda de una sola palabra no gasta intentos', async () => {
  const E = await servidorListo();
  const { buscar } = registroConCodigo(E);
  for (let i = 0; i < 20; i++) cierto(/al menos un apellido/.test(buscar('jose').error), 'una palabra');
  igual(buscar('jose perez gil').nombre, 'José Pérez Gil', 'los intentos siguen enteros');
});

prueba('servidor: no se puede sacar la lista probando nombres', async () => {
  const E = await servidorListo();
  const { buscar } = registroConCodigo(E);
  for (let i = 0; i < 14; i++) buscar('nadie ' + i);
  cierto(/No te encontramos/.test(buscar('nadie 14').error), 'el intento 15 aún vale');
  cierto(/Demasiados intentos/.test(buscar('jose perez').error), 'el 16 se corta, aunque sea bueno');
});

prueba('servidor: códigos por correo (5 por hora; mientras uno vale se reenvía el mismo)', async () => {
  const E = await servidorListo();
  const pide = () => E.post({ accion: 'codigo', email: 'otro@ejemplo.test', peticion: crypto.randomUUID() });
  igual(pide().ok, true);
  const primero = /(\d{6})/.exec(E.correos.at(-1).subject)[1];
  igual(pide().ok, true);
  igual(/(\d{6})/.exec(E.correos.at(-1).subject)[1], primero, 'el mismo código sigue valiendo');
  for (let i = 0; i < 3; i++) igual(pide().ok, true, 'petición ' + (i + 3));
  cierto(/demasiados códigos/.test(pide().error), 'la sexta se corta');
});

// A4 de privado/AUDITORIA-SERVIDOR.md: la caché puede borrar entradas si se llena; los topes del día no
// pueden depender de ella, y los últimos correos del día quedan para los partes.
prueba('servidor: el tope diario de códigos aguanta aunque se vacíe la caché, y los últimos correos son para los partes', async () => {
  const E = await servidorListo();
  const pide = (email) => E.post({ accion: 'codigo', email, peticion: crypto.randomUUID() });
  const vaciarCache = () => Object.keys(E.cache).forEach((k) => delete E.cache[k]);
  igual(pide('uno@ejemplo.test').ok, true);
  const g = JSON.parse(E.props.CODIGOS);
  igual(g.n, 1, 'se cuenta en las propiedades');
  E.props.CODIGOS = JSON.stringify({ dia: g.dia, n: 40 });
  vaciarCache();
  const correos = E.correos.length;
  cierto(/Hoy se han pedido demasiados códigos/.test(pide('dos@ejemplo.test').error), 'tope de 40 con la caché vacía');
  E.props.CODIGOS = JSON.stringify({ dia: '2000-01-01', n: 40 });
  igual(pide('dos@ejemplo.test').ok, true, 'otro día vuelve a empezar');
  E.props.CORREOS = JSON.stringify({ dia: g.dia, n: 70, avisado: true });
  cierto(/guarda los que quedan para los partes/.test(pide('tres@ejemplo.test').error), 'a los 70 correos no salen códigos');
  igual(E.correos.length, correos + 1, 'solo ha salido el código del otro día');
  igual(E.post(E.parte()).ok, true, 'el parte sí sale');
});

prueba('servidor: los errores de las peticiones sin sesión no se guardan en la caché; los aciertos sí', async () => {
  const E = await servidorListo();
  const respuestas = () => Object.keys(E.cache).filter((k) => k.startsWith('p:')).length;
  const antes = respuestas();
  for (let i = 0; i < 20; i++) {
    igual(E.post({ accion: 'login', email: `inventado${i}@ejemplo.test`, pin: '7391', peticion: crypto.randomUUID() }).ok, false);
  }
  igual(respuestas(), antes, 'errores de login sin guardar');
  igual(E.post({ accion: 'codigo', email: 'nuevo@ejemplo.test', peticion: crypto.randomUUID() }).ok, true);
  igual(respuestas(), antes + 1, 'un código enviado sí se guarda (su repetición no manda otro correo)');
});

prueba('servidor: archivo anual de Envios (sin perder números ni duplicar partes)', async () => {
  const E = await servidorListo();
  const viejo = (id, ref, fecha) => E.hojas.Envios.appendRow([id, 'ana@ejemplo.test', 'Ana', ref, 'a', '1', fecha]);
  const idViejo = crypto.randomUUID();
  viejo(idViejo, 'INF-0099', '2024-03-01T08:00:00+01:00');
  viejo(crypto.randomUUID(), 'SUP-0050', '2024-05-01T08:00:00+02:00');
  viejo(crypto.randomUUID(), 'INF-0100', '2025-01-10T08:00:00+01:00');
  const p = E.parte({ ref: 'INF-0101' });
  E.post(p);   // envío de hoy: se queda en Envios
  delete E.props['ult:ana@ejemplo.test'];   // como en un servidor recién actualizado

  igual(E.s.archivarEnvios(), 3, 'archivados');
  igual(E.hojas.Envios._d.slice(1).map((f) => f[3]), ['INF-0101'], 'en Envios queda solo el de hoy');
  igual(E.hojas.EnviosArchivo._d[0][0], 'EnvioId', 'el archivo lleva cabecera');
  igual(E.hojas.EnviosArchivo._d.slice(1).map((f) => f[3]), ['INF-0099', 'SUP-0050', 'INF-0100']);
  igual(E.post({ accion: 'config', token: E.token, peticion: crypto.randomUUID() }).ultimos, { INF: 101, SUP: 50 }, 'los números viejos no se pierden');
  igual(E.s.archivarEnvios(), 0, 'segunda pasada');

  // Un reintento de un envío archivado tampoco se manda otra vez.
  for (const k of Object.keys(E.cache)) delete E.cache[k];
  const r = E.post(E.parte({ envioId: idViejo, ref: 'INF-0099' }));
  igual(r.repetido, true, r.error);
  igual(E.correos.length, 1, 'solo el envío de hoy');
});

prueba('servidor: dice su versión en la lista, en la página de la URL y coincide con el CHANGELOG', async () => {
  const E = await servidorListo();
  const v = E.s.VERSION_SERVIDOR;
  cierto(Number.isInteger(v) && v > 0, 'VERSION_SERVIDOR debe ser un número entero');
  const r = E.post({ accion: 'config', token: E.token, peticion: crypto.randomUUID() });
  igual(r.config.versionServidor, v, 'config');
  cierto(E.s.doGet({ parameter: {} }).html.includes('v' + v), 'página de la URL');
  // Quien despliega una versión nueva tiene que subir el número y contarlo en el CHANGELOG.
  const log = await fetch('../CHANGELOG.md', { cache: 'no-store' }).then((x) => x.text());
  const ultima = Math.max(...[...log.matchAll(/^## Servidor v(\d+)/gm)].map((x) => Number(x[1])));
  igual(ultima, v, 'última «## Servidor vN» del CHANGELOG');
});

prueba('servidor: cada petición abre la hoja una sola vez', async () => {
  // Un entorno simulado es una sola ejecución de Google: el libro se abre una vez (al preparar la
  // prueba) y ninguna petición más lo vuelve a abrir. Antes, config lo abría una vez por cada hoja.
  const E = await servidorListo();
  const antes = E.aperturas();
  igual(antes, 1, 'al preparar la prueba');
  const r = E.post({ accion: 'config', token: E.token, peticion: crypto.randomUUID() });
  igual(r.ok, true, r.error);
  igual(E.post(E.parte()).ok, true);
  igual(E.aperturas(), antes, 'config y enviar no deben volver a abrir el libro');
});

// ---------- pantallas (pruebas de humo) ----------
// La app de verdad, en un marco: se pinta cada pantalla con los partes de ejemplo y se comprueba
// que sale sin errores. Así salta cualquier función que falte o que no se importe al partir
// app.js en módulos. No se guarda nada ni se llama al servidor: solo se pinta (render).

let marco = null;

/** Carga index.html en un marco y coge su módulo estado.js (el mismo que usa la app). */
async function appEnMarco() {
  if (marco) return marco;
  const f = document.createElement('iframe');
  f.style.cssText = 'width:400px;height:700px;border:1px solid #ccc';
  const errores = [];
  await new Promise((res) => { f.onload = res; f.src = '../index.html'; document.body.append(f); });
  // Sin envío en segundo plano: el service worker va por su cuenta (con el servidor de verdad, no con el
  // falso del marco) y reescribe la cola a mitad de otra prueba. Su lógica se prueba aparte, en «cola: …».
  if (f.contentWindow.SyncManager) f.contentWindow.SyncManager.prototype.register = async () => {};
  f.contentWindow.addEventListener('error', (e) => errores.push(e.message));
  f.contentWindow.addEventListener('unhandledrejection', (e) => errores.push(String(e.reason)));
  const inicio = Date.now();
  while (!(f.contentDocument.getElementById('app').innerHTML.length > 100)) {
    if (Date.now() - inicio > 10000) throw new Error('la app no arranca en el marco');
    await new Promise((r) => setTimeout(r, 100));
  }
  // Import desde el propio marco: así el módulo es el mismo que usa la app, no una copia. Sin script en línea
  // (la política de seguridad de index.html no los admite): eval del marco, que ella sí permite por heic2any.
  f.contentWindow.addEventListener('securitypolicyviolation', (e) => errores.push('CSP: ' + e.violatedDirective + ' ' + e.blockedURI));
  const ruta = (r) => JSON.stringify(new URL(r, f.contentWindow.location.href).href);
  const m = await f.contentWindow.eval(`import(${ruta('./js/estado.js')})`);
  const i = await f.contentWindow.eval(`import(${ruta('./js/vista-inicio.js')})`);
  f.contentWindow.moduloInicio = i;
  f.contentWindow.moduloEstado = m;
  marco = { f, m, errores };
  return marco;
}

const perfilEjemplo = () => ({ email: 'ana@ejemplo.test', capataz: 'Ana Prueba', token: 'prueba', cuenta: 'activo', pin: { salt: '', hash: '', iter: 1 } });
const borrador = (p) => ({ ...p, estado: 'borrador' });

/** Pinta una pantalla y comprueba que salen los textos esperados y ningún error. */
async function pantalla(preparar, ...esperados) {
  const { m, errores } = await appEnMarco();
  const { estado, render, app } = m;
  Object.assign(estado, {
    vista: 'inicio', config: ej.config, perfil: perfilEjemplo(), reg: {}, otros: [], lista: [], parte: null, trabajoIdx: null,
    busqueda: '', otroAbierto: false, errores: [], menu: false, eligeMaquina: false, fotoVista: null, procesando: '',
    envio: null, preguntaOtro: false, preguntaExtras: false, repetir: null, avisoCopia: '', nCompartidas: 0, compartidas: null,
    origenFoto: null, verCasos: false, buscaSios: '', plan: null, planUsados: new Set(), planUsadosDe: '', hojaPlan: false, avisoPlan: [],
    incidencias: null, incidenciasAlDia: false, incSel: null, incCapa: null, incIntento: false, enviarSolo: null,
  });
  preparar(estado);
  render();
  await new Promise((r) => setTimeout(r, 100));   // miniaturas y lo que se pinta después
  if (errores.length) throw new Error(`errores en «${estado.vista}»: ${errores.splice(0).join(' | ')}`);
  const texto = app.textContent;
  for (const e of esperados) cierto(texto.includes(e), `en «${estado.vista}» falta el texto «${e}»`);
}

prueba('pantallas: registro, acceso y PIN', async () => {
  const reg = { email: 'ana@ejemplo.test', codigo: '123456', texto: 'ana prueba', nombre: 'Ana Prueba' };
  for (const vista of ['bienvenida', 'reg-email', 'reg-codigo', 'login', 'rec-email', 'rec-pin']) {
    await pantalla((e) => { e.vista = vista; e.perfil = null; e.reg = { ...reg }; });
  }
  await pantalla((e) => { e.vista = 'reg-nombre'; e.perfil = null; e.reg = { ...reg }; }, 'Tu nombre y apellidos', 'Buscarme');
  await pantalla((e) => { e.vista = 'reg-pin'; e.perfil = null; e.reg = { ...reg }; }, 'Ana Prueba', 'Si no eres tú');
  await pantalla((e) => { e.vista = 'pin'; }, 'Ana Prueba');
  for (const vista of ['setup-datos', 'setup-capataz', 'setup-pin']) await pantalla((e) => { e.vista = vista; e.perfil = null; });
});

prueba('pantallas: inicio, menú y elegir máquina', async () => {
  const lista = [borrador(ej.parteInfra()), ej.parteSuper(), { ...ej.parteMaqVia(), estado: 'en-cola' }, { ...ej.parteLoco(), estado: 'enviado' }];
  await pantalla((e) => { e.lista = lista; }, 'Partes LAV', 'INF-9001', 'SUP-9001', '🗑');
  await pantalla((e) => { e.lista = lista; e.menu = true; }, 'Guía rápida', 'Aspecto', 'Automático', 'Oscuro', 'Grande');
  await pantalla((e) => { e.lista = lista; e.menu = true; e.config = { ...ej.config, versionServidor: 17 }; }, 'Servidor: v17');
  await pantalla((e) => { e.lista = lista; e.menu = true; e.espacio = { poco: true, texto: 'Espacio usado: 900 MB. Queda poco sitio' }; }, 'Queda poco sitio');
  await pantalla((e) => { e.eligeMaquina = true; }, '¿Con qué máquina?', 'Bateadora 08-475-4S', 'Dresina');
  cierto(marco.m.app.querySelector('[data-action="nuevo"]'), 'con la cuenta activa se pueden empezar partes');
  // Sin aprobar no llega la lista de la oficina: no se ofrece empezar partes, pero se ven los que haya.
  await pantalla((e) => { e.lista = lista; e.perfil.cuenta = 'pendiente'; }, 'aún no ha aprobado tu registro', 'Comprobar ahora', 'INF-9001');
  cierto(!marco.m.app.querySelector('[data-action="nuevo"]'), 'con la cuenta pendiente no salen INFRA, SUPER ni MAQUINARIA');
});

prueba('pantallas: parte INFRA y SUPER', async () => {
  await pantalla((e) => { e.vista = 'parte'; e.parte = borrador(ej.parteInfra()); }, 'INF-9001', 'Maquinaria', 'Vehículos', 'Horas extra');
  await pantalla((e) => { e.vista = 'parte'; e.parte = borrador(ej.parteSuper()); }, 'SUP-9001', 'Jornada nocturna', 'Maquinaria');
  await pantalla((e) => { e.vista = 'parte'; e.parte = borrador(ej.parteInfra()); e.otroAbierto = true; e.busqueda = 'luis'; }, 'Persona que no está en la lista');
  await pantalla((e) => {
    e.vista = 'parte'; e.parte = borrador(ej.parteInfra()); e.parte.usaExtras = null; e.preguntaExtras = true;
  }, '¿Ha habido horas extra?', 'Sí, apuntarlas');
  await pantalla((e) => {
    e.vista = 'parte'; e.parte = borrador(ej.parteInfra()); e.parte.fecha = '';
    e.errores = [{ msg: 'Falta la fecha de la jornada.', trabajo: null }, { msg: 'Trabajo 1: falta la línea.', trabajo: 0 }];
  }, 'Falta por completar', 'Falta la fecha de la jornada.');
});

prueba('aspecto: tema y letra se guardan, se aplican y los valores raros se ignoran', () => {
  const antes = localStorage.getItem('partes-lav-aspecto');
  const raiz = document.createElement('div');   // una raíz de mentira: la prueba no cambia la página de pruebas
  try {
    localStorage.removeItem('partes-lav-aspecto');
    igual(leerAspecto(), { tema: 'auto', letra: 'normal' }, 'por defecto');
    guardarAspecto({ tema: 'oscuro' }, raiz);
    igual(raiz.dataset.tema, 'oscuro');
    igual(raiz.dataset.letra, undefined, 'la letra no se toca al cambiar el tema');
    guardarAspecto({ letra: 'grande' }, raiz);
    igual(leerAspecto(), { tema: 'oscuro', letra: 'grande' }, 'se recuerda cada ajuste');
    igual([raiz.dataset.tema, raiz.dataset.letra], ['oscuro', 'grande']);
    guardarAspecto({ tema: 'auto', letra: 'normal' }, raiz);
    igual([raiz.dataset.tema, raiz.dataset.letra], [undefined, undefined], 'auto y normal quitan los atributos');
    localStorage.setItem('partes-lav-aspecto', JSON.stringify({ tema: 'rosa', letra: 'enorme' }));
    igual(leerAspecto(), { tema: 'auto', letra: 'normal' }, 'valores raros: por defecto');
    localStorage.setItem('partes-lav-aspecto', '{no es json');
    igual(leerAspecto(), { tema: 'auto', letra: 'normal' }, 'dato roto: por defecto');
    aplicarAspecto({ tema: 'claro', letra: 'grande' }, raiz);
    igual([raiz.dataset.tema, raiz.dataset.letra], ['claro', 'grande']);
  } finally {
    if (antes == null) localStorage.removeItem('partes-lav-aspecto'); else localStorage.setItem('partes-lav-aspecto', antes);
  }
});

prueba('pantallas: jornada sin trabajos', async () => {
  await pantalla((e) => { e.vista = 'parte'; e.parte = borrador(ej.parteInfra()); }, 'Jornada sin trabajos', 'Trabajos');
  await pantalla((e) => {
    e.vista = 'parte'; e.parte = borrador(ej.parteSuper()); e.parte.sinTrabajos = true;
  }, '¿Por qué no se ha podido trabajar?', 'Con «Jornada sin trabajos» solo hace falta');
  await pantalla((e) => {
    e.vista = 'parte'; e.parte = borrador(ej.parteInfra()); e.parte.sinTrabajos = true; e.parte.sinTrabajosOtro = true;
    e.parte.motivoSinTrabajos = 'Se cayó la catenaria';
  }, '¿Por qué no se ha podido trabajar?', 'Otro (escribirlo)');
  await pantalla((e) => { e.lista = [{ ...borrador(ej.parteInfra()), sinTrabajos: true }]; }, 'Jornada sin trabajos');
  // Maquinaria: vía, locomotora y dresina lo llevan; con la casilla marcada no piden horario, viaje ni trabajos.
  for (const [parte, tipoRef] of [[ej.parteMaqVia(), 'MAQ-9001'], [ej.parteLoco(), 'LOC-9001'], [ej.parteLoco('dresina'), 'DRE-9001']]) {
    await pantalla((e) => { e.vista = 'parte'; e.parte = borrador(parte); }, tipoRef, 'Jornada sin trabajos');
    await pantalla((e) => { e.vista = 'parte'; e.parte = borrador(parte); e.parte.sinTrabajos = true; },
      '¿Por qué no se ha podido trabajar?', 'Con «Jornada sin trabajos» solo hace falta la fecha, la máquina y el motivo');
  }
});

prueba('pantallas: trabajo de INFRA', async () => {
  await pantalla((e) => { e.vista = 'trabajo'; e.parte = borrador(ej.parteInfra()); e.trabajoIdx = 0; }, 'Trabajo 1 · INF-9001');
  await pantalla((e) => { e.vista = 'trabajo'; e.parte = borrador(ej.parteInfra()); e.trabajoIdx = 1; e.preguntaOtro = true; }, '¿Has hecho otro trabajo en esta jornada?');
  await pantalla((e) => {
    e.vista = 'trabajo'; e.parte = borrador(ej.parteInfra()); e.trabajoIdx = 0;
    Object.assign(e.parte.trabajos[0], { finalizado: false, noRealizado: true, motivoNoRealizado: 'Falta de material' });
  }, 'No realizado', '¿Por qué no se ha realizado?', 'No hace falta poner horas de vía');
  await pantalla((e) => {
    e.vista = 'trabajo'; e.parte = borrador(ej.parteInfra()); e.trabajoIdx = 0;
    Object.assign(e.parte.trabajos[0], { sinFotos: true, motivoSinFotos: 'algo escrito', sinFotosOtro: true });
  }, 'No se han podido hacer fotos', 'Saldrá en rojo en el PDF');
  await pantalla((e) => {
    e.vista = 'parte'; e.parte = borrador(ej.parteInfra());
    Object.assign(e.parte.trabajos[0], { finalizado: false, noRealizado: true, motivoNoRealizado: 'Falta de material' });
    Object.assign(e.parte.trabajos[1], { sinFotos: true, motivoSinFotos: 'Sin luz suficiente' });
  }, 'No realizado · Falta de material', 'Sin fotos: Sin luz suficiente');
});

// Galería con dos caras (tanda 2 de «fotos desde WhatsApp», fase 2): el móvil que ya tiene «Compartir»
// ve las dos vías; el que aún no, solo «Fotos del móvil» con la ayuda; navegador, iPhone y PC, nada nuevo.
prueba('compartir: qué ve cada móvil al tocar Galería', async () => {
  const { modoOrigen } = await import('../js/compartidas.js');
  igual(modoOrigen({ activo: true, instalada: false, android: true }), 'directo', 'en el navegador, sin hoja');
  igual(modoOrigen({ activo: true, instalada: true, android: false }), 'directo', 'iPhone u ordenador, sin hoja');
  igual(modoOrigen({ activo: false, instalada: true, android: true }), 'directo', 'Android instalada aún sin renovar: como siempre');
  igual(modoOrigen({ activo: true, instalada: true, android: true }), 'activado', 'Android con Compartir');
});

// iPhone en Safari: sus partes van aparte de los del icono y Safari los borra a los 7 días sin uso.
prueba('iPhone: aviso de instalar solo en Safari', async () => {
  const { esIphone, avisarSafari } = await import('../js/compartidas.js');
  const { avisoSafari } = await import('../js/vista-acceso.js');
  const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1';
  const ANDROID = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/158.0 Mobile Safari/537.36';
  igual(esIphone(IPHONE, 'iPhone', 5), true, 'iPhone');
  igual(esIphone('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 5), true, 'iPad (dice ser Mac, táctil)');
  igual(esIphone('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 0), false, 'Mac de verdad');
  igual(esIphone(ANDROID, 'Linux armv8l', 5), false, 'Android');
  igual(avisarSafari({ iphone: true, instalada: false }), true, 'iPhone en Safari: avisa');
  igual(avisarSafari({ iphone: true, instalada: true }), false, 'iPhone desde el icono: nada');
  igual(avisarSafari({ iphone: false, instalada: false }), false, 'Android en Chrome: nada');
  igual(avisoSafari(false), '', 'sin aviso no pinta nada');
  igual(avisoSafari(true).includes('Añadir a pantalla de inicio'), true, 'el aviso dice cómo instalar');
});

// Si el móvil recarga la app con un borrador abierto (iPhone al volver de la cámara), tras el PIN se vuelve a él.
prueba('volver al parte tras el PIN', async () => {
  const { volverA } = await import('../js/modelo.js');
  const ahora = 10 * 3600 * 1000;
  const p = { id: 'a', estado: 'borrador', trabajos: [{}, {}] };
  const d = (x) => ({ parteId: 'a', vista: 'trabajo', trabajoIdx: 1, hora: ahora - 60000, ...x });
  igual(volverA(d(), p, ahora), { vista: 'trabajo', trabajoIdx: 1 }, 'vuelve al trabajo');
  igual(volverA(d({ vista: 'parte', trabajoIdx: null }), p, ahora), { vista: 'parte', trabajoIdx: null }, 'vuelve al parte');
  igual(volverA(d({ trabajoIdx: 5 }), p, ahora), { vista: 'parte', trabajoIdx: null }, 'trabajo que ya no existe: al parte');
  igual(volverA(d({ hora: ahora - 3 * 3600 * 1000 }), p, ahora), null, 'más de 2 horas: a Inicio');
  igual(volverA(d({ hora: ahora + 60000 }), p, ahora), null, 'hora del futuro (reloj cambiado): a Inicio');
  igual(volverA(d(), { ...p, estado: 'en-cola' }, ahora), null, 'ya no es borrador: a Inicio');
  igual(volverA(d(), undefined, ahora), null, 'parte borrado: a Inicio');
  igual(volverA(d({ parteId: 'b' }), p, ahora), null, 'otro parte: a Inicio');
  igual(volverA(null, p, ahora), null, 'nada apuntado: a Inicio');
});

prueba('pantallas: hoja «¿De dónde es la foto?» de las dos caras', async () => {
  const hoja = (modo, paso = 'elige', pendiente = { fase: 'despues', origen: 'galeria' }) => (e) => {
    e.vista = 'trabajo'; e.parte = borrador(ej.parteInfra()); e.trabajoIdx = 1;
    e.origenFoto = { modo, paso, pendiente };
  };
  await pantalla(hoja('activado'), '¿De dónde es la foto?', 'Fotos del móvil', 'Fotos de WhatsApp');
  await pantalla(hoja('activado', 'whatsapp'), 'Irán a: Trabajo 2 · Después', 'Mantén pulsada la foto', 'Desliza hasta ver Partes LAV');
  cierto(!marco.m.app.textContent.includes('Colecciones'), 'sin indicaciones sobre dónde está el álbum (cambia según el móvil)');
  await pantalla((e) => {
    e.vista = 'parte'; e.parte = borrador(ej.parteSuper());
    e.origenFoto = { modo: 'activado', paso: 'whatsapp', pendiente: { formato: true, origen: 'galeria' } };
  }, 'Irán a: ' + util.FORMATO1);
  await pantalla((e) => {
    e.vista = 'trabajo'; e.parte = borrador(ej.parteSuper()); e.trabajoIdx = 0;
    e.origenFoto = { modo: 'activado', paso: 'whatsapp', pendiente: { fase: 'telentrada', origen: 'galeria' } };
  }, 'Telefonema de entrada');
});

prueba('recorrido: Galería abre la hoja solo si hay algo que elegir y «Fotos del móvil» abre el selector', async () => {
  const { m } = await appEnMarco();
  const o = await moduloDelMarco('./js/vista-origen-foto.js');
  const pendiente = { fase: 'antes', origen: 'galeria' };
  const p = { ...borrador(ej.parteInfra()), id: crypto.randomUUID() };   // «Fotos de WhatsApp» lo guarda: se borra al final
  const paseAntes = await db.kvGet('paseWhatsapp');
  try {
  await pantalla((e) => { e.vista = 'trabajo'; e.parte = p; e.trabajoIdx = 0; });
  o.abrirOrigenFoto(pendiente, 'directo');
  igual([m.estado.origenFoto, m.estado.fotoPendiente], [null, pendiente], 'directo: sin hoja, listo para elegir');
  m.estado.fotoPendiente = null;
  o.abrirOrigenFoto(pendiente, 'activado');
  igual([m.estado.origenFoto && m.estado.origenFoto.paso, m.estado.fotoPendiente], ['elige', null], 'activado: hoja y aún nada elegido');
  toca('[data-action="origen-foto-whatsapp"]');
  igual(m.estado.origenFoto.paso, 'whatsapp');
  toca('[data-action="origen-foto-volver"]');
  igual(m.estado.origenFoto.paso, 'elige');
  toca('[data-action="origen-foto-movil"]');
  igual([m.estado.origenFoto, m.estado.fotoPendiente], [null, pendiente], '«Fotos del móvil» cierra la hoja y abre el selector');
  o.abrirOrigenFoto(pendiente, 'activado');
  toca('[data-action="origen-foto-cerrar"]');
  igual(m.estado.origenFoto, null, 'se puede cancelar');
  m.estado.fotoPendiente = null;
  } finally {
    await new Promise((r) => setTimeout(r, 200));   // que acaben el guardado y el pase de «Fotos de WhatsApp»
    m.estado.parte = null;
    await descartarDelMovil(p.id);
    await db.kvSet('paseWhatsapp', paseAntes ?? null);
  }
});

prueba('pantallas: varios aparatos en un trabajo', async () => {
  const conAparatos = (e, aparato) => {
    e.vista = 'trabajo'; e.config = { ...ej.config, aparatos: APARATOS }; e.parte = borrador(ej.parteInfra()); e.trabajoIdx = 0;
    Object.assign(e.parte.trabajos[0], { aparato, pkInicio: '', pkFin: '' });
  };
  await pantalla((e) => conAparatos(e, ''), '+ Añadir otro aparato', 'Sin aparato');
  await pantalla((e) => conAparatos(e, 'S2 PRU 2, aguja 3'), 'AD V2 200+050', 'PK del más bajo al más alto');
  {
    // Los de dilatación, con el nombre del viaducto o el antiguo «AD …», van juntos en su grupo.
    const { m } = await appEnMarco();
    const grupo = m.app.querySelector('select[data-aparato="0"] optgroup[label="Aparatos de dilatación"]');
    igual([...grupo.querySelectorAll('option')].map((o) => o.value), ['AD V2 200+050', 'Sobre el Barranco de Prueba E1 · 210+050']);
  }
  // Elegir, añadir otro, elegir y quitar, como lo haría el capataz.
  const { m } = await appEnMarco();
  const { app } = m;
  const t = m.estado.parte.trabajos[0];
  igual(t.filasAparato.map((f) => f.otro), [false, true], 'el escrito a mano sale como «Otro»');
  const elegir = (i, valor) => {
    const s = app.querySelector(`select[data-aparato="${i}"]`);
    s.value = valor;
    s.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const pulsar = (sel) => app.querySelector(sel).click();
  pulsar('[data-action="quitar-aparato"][data-i="1"]');
  igual([t.aparato, t.pkInicio, t.pkFin], ['S2 PRU 2', '100+250', '100+430'], 'queda uno: sus PK');
  pulsar('[data-action="anadir-aparato"]');
  igual(t.aparato, 'S2 PRU 2', 'la fila vacía no cuenta');
  elegir(1, 'S1 PRU 1');
  igual([t.aparato, t.pkInicio, t.pkFin], ['S2 PRU 2, S1 PRU 1', '100+250', '100+820'], 'dos: del más bajo al más alto');
  elegir(1, '__otro');
  const inp = app.querySelector('input[data-aparato-txt="1"]');
  inp.value = 'aguja 3';
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  igual(t.aparato, 'S2 PRU 2, aguja 3', 'escrito a mano');
});

prueba('pantallas: desvío / AD del tajo de maquinaria, con la misma lista que los aparatos de SUPER', async () => {
  const conLista = (e, desvio, lista = APARATOS) => {
    e.vista = 'parte'; e.config = { ...ej.config, aparatos: lista }; e.parte = borrador(ej.parteMaqVia());
    Object.assign(e.parte.tajos[0], { desvio, pkInicio: '', pkFin: '' });
  };
  // Sin lista de la oficina: la caja de texto de siempre.
  await pantalla((e) => conLista(e, 'Desvío viejo', []), 'Nombre del desvío / AD');
  {
    const { m } = await appEnMarco();
    igual(m.app.querySelector('input[data-bind="tajos.0.desvio"]').value, 'Desvío viejo');
  }
  // Con lista: desplegable agrupado, y un tajo antiguo con texto libre sale como «Otro».
  await pantalla((e) => conLista(e, ''), 'Desvío / AD', 'Sin desvío', '+ Añadir otro desvío');
  await pantalla((e) => conLista(e, 'S2 PRU 2, desvío 3'), 'PK del más bajo al más alto');
  const { m } = await appEnMarco();
  const { app } = m;
  const grupo = app.querySelector('select[data-desvio="0.0"] optgroup[label="Aparatos de dilatación"]');
  igual([...grupo.querySelectorAll('option')].map((o) => o.value), ['AD V2 200+050', 'Sobre el Barranco de Prueba E1 · 210+050']);
  const t = m.estado.parte.tajos[0];
  igual(t.filasDesvio.map((f) => f.otro), [false, true], 'el escrito a mano sale como «Otro»');
  const elegir = (i, valor) => {
    const s = app.querySelector(`select[data-desvio="0.${i}"]`);
    s.value = valor;
    s.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const pulsar = (sel) => app.querySelector(sel).click();
  pulsar('[data-action="quitar-desvio"][data-t="0"][data-i="1"]');
  igual([t.desvio, t.pkInicio, t.pkFin], ['S2 PRU 2', '100+250', '100+430'], 'queda uno: sus PK en el tajo');
  pulsar('[data-action="anadir-desvio"][data-t="0"]');
  igual(t.desvio, 'S2 PRU 2', 'la fila vacía no cuenta');
  elegir(1, 'S1 PRU 1');
  igual([t.desvio, t.pkInicio, t.pkFin], ['S2 PRU 2, S1 PRU 1', '100+250', '100+820'], 'dos: del más bajo al más alto');
  elegir(1, '__otro');
  igual([t.pkInicio, t.pkFin], ['100+250', '100+430'], '«Otro» no tiene PK: quedan los del de la lista (igual que en SUPER)');
  t.pkFin = '100+500';   // el capataz lo corrige a mano
  const inp = app.querySelector('input[data-desvio-txt="0.1"]');
  inp.value = 'desvío 3';
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  igual(t.desvio, 'S2 PRU 2, desvío 3', 'escrito a mano');
  igual(t.pkFin, '100+500', 'escribir a mano no toca los PK');
  // Cada tajo con su desvío: tocar el segundo no cambia el primero.
  m.estado.parte.tajos.push({ ...structuredClone(t), id: 't2', desvio: '', pkInicio: '', pkFin: '' });
  delete m.estado.parte.tajos[1].filasDesvio;
  m.render();
  const s2 = app.querySelector('select[data-desvio="1.0"]');
  s2.value = 'AD V2 200+050';
  s2.dispatchEvent(new Event('change', { bubbles: true }));
  igual([m.estado.parte.tajos[1].desvio, m.estado.parte.tajos[1].pkInicio], ['AD V2 200+050', '200+010']);
  igual(t.desvio, 'S2 PRU 2, desvío 3', 'el primer tajo sigue igual');
  // El Datos_ no lleva las filas de pantalla (solo el texto `desvio`, como siempre).
  const datos = JSON.parse(await (await prepararEnvio(m.estado.parte, ej.config, async () => null, 'prueba')).archivos[1].text());
  cierto(datos.tajos.every((x) => !('filasDesvio' in x)), 'filasDesvio fuera del Datos_');
  igual(datos.tajos[0].desvio, 'S2 PRU 2, desvío 3');
});

prueba('pantallas: maquinaria de vía, locomotora y dresina', async () => {
  await pantalla((e) => { e.vista = 'parte'; e.parte = borrador(ej.parteMaqVia()); }, 'MAQ-9001', 'Tajo 1', 'Viaje', 'Encargado de trabajo', 'entrega de vía bloqueada (EVB)', 'Registros DRP', 'Añadir archivos DRP');
  // Si se cambia la bateadora por otra máquina, los DRP ya añadidos siguen a la vista para poder quitarlos.
  await pantalla((e) => {
    e.vista = 'parte';
    e.parte = borrador(ej.parteMaqVia());
    Object.assign(e.parte.maquinasVia[0], { descripcion: 'Perfiladora PDB-110', trabajo: 'Perfilado' });
    e.parte.drp = [{ id: 'd1', nombre: 'a.drp', tam: 2048 }];
  }, 'Registros DRP', 'a.drp', 'no es una bateadora');
  await pantalla((e) => { e.vista = 'parte'; e.parte = borrador(ej.parteLoco()); }, 'LOC-9001', 'Vagones', 'Trabajo realizado', 'Responsable de trabajos');
  await pantalla((e) => { e.vista = 'parte'; e.parte = borrador(ej.parteLoco('dresina')); }, 'DRE-9001', 'Telefonemas', 'ET / al amparo de', 'entrega de vía bloqueada (EVB)', 'OMI', 'Piloto');
});

prueba('pantallas: parte nuevo de los 5 tipos', async () => {
  const { f, m, errores } = await appEnMarco();
  const { nuevoParte } = f.contentWindow.moduloInicio;
  f.contentWindow.confirm = () => true;   // «Ya tienes un parte… ¿Quieres empezar otro?»
  const casos = [
    ['INFRA', null, 'INF-', 'Medidas antiincendios'], ['SUPER', null, 'SUP-', 'Jornada nocturna'],
    ['MAQUINARIA', { descripcion: 'Bateadora prueba', uic: '0', trabajo: 'Bateo', parte: 'via' }, 'MAQ-', 'Tajo 1'],
    ['MAQUINARIA', { descripcion: '', uic: '', parte: 'locomotora', otro: true }, 'LOC-', 'Vagones'],
    ['MAQUINARIA', { descripcion: 'Dresina prueba', uic: '0', trabajo: '', parte: 'dresina' }, 'DRE-', 'Telefonemas'],
  ];
  for (const [tipo, maquina, prefijo, texto] of casos) {
    Object.assign(m.estado, { config: ej.config, perfil: perfilEjemplo(), parte: null, vista: 'inicio', errores: [] });
    await nuevoParte(tipo, maquina);
    // Si ya hay un parte anterior del mismo tipo, pregunta si copiarlo: aquí, en blanco.
    if (m.estado.repetir) await f.contentWindow.moduloInicio.contestarRepetir(false);
    await new Promise((r) => setTimeout(r, 100));
    if (errores.length) throw new Error(`errores al crear ${prefijo}: ${errores.splice(0).join(' | ')}`);
    igual(m.estado.vista, 'parte', `${prefijo} abre el parte`);
    cierto(m.estado.parte.ref.startsWith(prefijo), `referencia ${m.estado.parte.ref}`);
    cierto(m.app.textContent.includes(texto), `en el parte ${prefijo} falta «${texto}»`);
  }
});

prueba('pantallas: parte nuevo de madrugada (INFRA y SUPER: noche de ayer)', async () => {
  const { f, m, errores } = await appEnMarco();
  const { nuevoParte } = f.contentWindow.moduloInicio;
  f.contentWindow.confirm = () => true;
  const DateReal = f.contentWindow.Date;
  // Las 03:00 del 12/11/2026: la jornada empezó el 11/11.
  f.contentWindow.Date = class extends DateReal {
    constructor(...a) { if (a.length) super(...a); else super(2026, 10, 12, 3, 0, 0); }
  };
  try {
    for (const tipo of ['INFRA', 'SUPER']) {
      Object.assign(m.estado, { config: ej.config, perfil: perfilEjemplo(), parte: null, vista: 'inicio', errores: [] });
      await nuevoParte(tipo);
      if (m.estado.repetir) await f.contentWindow.moduloInicio.contestarRepetir(false);
      await new Promise((r) => setTimeout(r, 100));
      if (errores.length) throw new Error(`errores al crear ${tipo}: ${errores.splice(0).join(' | ')}`);
      igual(m.estado.parte.fecha, '2026-11-11', `${tipo}: fecha de la noche de ayer`);
      igual(m.estado.parte.nocturna, true, `${tipo}: marcado como nocturno`);
      cierto(m.app.textContent.includes('Jornada nocturna'), `${tipo}: falta la casilla «Jornada nocturna»`);
    }
  } finally {
    f.contentWindow.Date = DateReal;
  }
});

prueba('pantallas: parte nuevo igual que el anterior', async () => {
  const { f, m, errores } = await appEnMarco();
  const { nuevoParte, contestarRepetir } = f.contentWindow.moduloInicio;
  f.contentWindow.confirm = () => true;
  const previo = { ...ej.parteSuper(), id: crypto.randomUUID(), ref: 'SUP-8001', fecha: '2099-01-01' };   // el más reciente
  Object.assign(m.estado, { config: ej.config, perfil: perfilEjemplo(), parte: previo, vista: 'inicio', errores: [] });
  await m.guardarYa();
  m.estado.parte = null;
  try {
    await nuevoParte('SUPER');
    igual(m.estado.vista, 'inicio', 'antes de crear, pregunta');
    cierto(m.app.textContent.includes('¿Empezar igual que el último parte?') && m.app.textContent.includes('SUP-8001'), 'sale la hoja');
    cierto(m.app.textContent.includes('Luis Ejemplo'), 'dice a quién copia');
    // Desmarca vehículos y copia el resto.
    m.app.querySelector('[data-repetir="vehiculos"]').checked = false;
    await contestarRepetir(true);
    await new Promise((r) => setTimeout(r, 100));
    if (errores.length) throw new Error(errores.splice(0).join(' | '));
    const p = m.estado.parte;
    igual(m.estado.vista, 'parte');
    cierto(p.id !== previo.id && p.ref !== 'SUP-8001', 'es un parte nuevo');
    igual(p.personal.map((x) => x.nombre), ['Ana Prueba', 'Luis Ejemplo']);
    igual([p.usaMaquinaria, p.maquinas.length, p.usaVehiculos, p.medidas], [true, 1, null, ['Extintor en el vehículo']]);
    igual([p.trabajos.length, p.formato1.length, p.usaExtras], [0, 0, null], 'sin trabajos, formato 1 ni extras');
    cierto(m.app.textContent.includes('Copiado del SUP-8001'), 'aviso en el parte');
    // «No, empezar en blanco».
    await m.ir('inicio');
    await nuevoParte('SUPER');
    await contestarRepetir(false);
    igual(m.estado.parte.personal.length, 1, 'en blanco: solo el capataz');
    cierto(!m.app.textContent.includes('Copiado del'), 'sin aviso');
  } finally {
    const db = await import('../js/db.js');
    for (const p of await db.listarPartes()) if (p.fecha === '2099-01-01' || p.estado === 'borrador') await db.borrarParte(p.id);
  }
});

// Los datos salen de la hoja de la oficina y de lo que escribe el capataz, y las pantallas se pintan
// con texto HTML (esc() a mano en cada dato). Esta prueba mete en los campos de texto libre un
// «trozo de HTML» y comprueba que no se convierte en elementos ni en atributos de la pantalla.
prueba('pantallas: textos con trampa (< > " \' &) no crean elementos ni atributos', async () => {
  const T = '<b id="trampa">x</b><img src=x onerror="window.__trampa=1">" onfocus="window.__trampa=1" x=\'&amp;';
  const libres = new Set(['nombre', 'capataz', 'empresa', 'categoria', 'habilitacion', 'matricula', 'descripcion', 'observaciones',
    'motivo', 'motivoNoRealizado', 'motivoSinFotos', 'aparato', 'lugar', 'procedencia', 'acta', 'trabajo', 'medidasOtras', 'texto', 'etiqueta']);
  const ensucia = (o) => {
    if (Array.isArray(o)) o.forEach(ensucia);
    else if (o && typeof o === 'object') {
      for (const [k, v] of Object.entries(o)) {
        if (typeof v === 'string' && libres.has(k)) o[k] = T + v; else ensucia(v);
      }
    }
    return o;
  };
  const sucio = (p) => ensucia(borrador(p));
  let vistoLiteral = 0;
  const revisar = async (que, preparar) => {
    await pantalla((e) => {
      e.config = ensucia(structuredClone(ej.config));
      e.perfil.capataz = T;
      preparar(e);
    });
    const { f, m } = marco;
    cierto(!m.app.querySelector('#trampa'), `«${que}»: la trampa se ha convertido en un elemento`);
    cierto(f.contentWindow.__trampa === undefined, `«${que}»: se ha ejecutado código de la trampa`);
    for (const el of m.app.querySelectorAll('*')) {
      for (const a of el.attributes) cierto(!/^on/i.test(a.name), `«${que}»: atributo ${a.name} en <${el.localName}>`);
    }
    if (m.app.textContent.includes('<b id="trampa">')) vistoLiteral++;
  };
  await revisar('inicio', (e) => { e.lista = [sucio(ej.parteInfra()), { ...sucio(ej.parteSuper()), estado: 'enviado' }]; });
  await revisar('menú', (e) => { e.lista = [sucio(ej.parteInfra())]; e.menu = true; });
  await revisar('parte INFRA', (e) => { e.vista = 'parte'; e.parte = sucio(ej.parteInfra()); });
  await revisar('buscador de personal', (e) => { e.vista = 'parte'; e.parte = sucio(ej.parteInfra()); e.otroAbierto = true; e.busqueda = 'a'; });
  await revisar('trabajo INFRA', (e) => { e.vista = 'trabajo'; e.parte = sucio(ej.parteInfra()); e.trabajoIdx = 0; });
  await revisar('parte SUPER', (e) => { e.vista = 'parte'; e.parte = sucio(ej.parteSuper()); });
  await revisar('maquinaria de vía', (e) => { e.vista = 'parte'; e.parte = sucio(ej.parteMaqVia()); });
  await revisar('locomotora', (e) => { e.vista = 'parte'; e.parte = sucio(ej.parteLoco()); });
  await revisar('dresina', (e) => { e.vista = 'parte'; e.parte = sucio(ej.parteLoco('dresina')); });
  await revisar('errores del parte', (e) => {
    e.vista = 'parte'; e.parte = sucio(ej.parteInfra());
    e.errores = [{ msg: T, trabajo: null }, { msg: 'Trabajo 1: ' + T, trabajo: 0 }];
  });
  await revisar('envío', (e) => { e.vista = 'envio'; e.parte = { ...sucio(ej.parteInfra()), estado: 'en-cola', errorEnvio: T }; });
  await revisar('PIN', (e) => { e.vista = 'pin'; });
  await revisar('registro: nombre', (e) => { e.vista = 'reg-nombre'; e.perfil = null; e.reg = { email: T, texto: T, nombre: T, codigo: T }; });
  await revisar('registro: PIN', (e) => { e.vista = 'reg-pin'; e.perfil = null; e.reg = { email: T, texto: T, nombre: T, codigo: T }; });
  cierto(vistoLiteral > 0, 'ninguna pantalla enseñó la trampa como texto: la prueba no está comprobando nada');
});

/** Carga un módulo dentro del marco (el mismo que usa la app, no una copia). Sin script en línea: lo prohíbe la CSP. */
async function moduloDelMarco(ruta) {
  const { f } = await appEnMarco();
  return f.contentWindow.eval(`import(${JSON.stringify(new URL(ruta, f.contentWindow.location.href).href)})`);
}

// Antes, los intentos de PIN y los fallos pendientes compartían clave: con fallos guardados el bloqueo
// no funcionaba, y al acertar el PIN se borraban los fallos sin mandar.
prueba('pantallas: PIN mal 5 veces bloquea, y ni fallar ni acertar borra los fallos pendientes', async () => {
  const { m } = await appEnMarco();
  const acceso = await moduloDelMarco('./js/vista-acceso.js');
  const guardado = { fallos: await db.kvGet('fallos'), intentosPin: await db.kvGet('intentosPin') };
  const pendientes = [{ tipo: 'js', mensaje: 'pendiente de mandar', fecha: '2026-10-27T10:00:00.000Z', version: 'prueba' }];
  const salt = btoa('sal-de-prueba-16');
  // Sin token: al entrar no se llama al servidor.
  const perfil = { capataz: 'Ana Prueba', token: '', pin: { salt, hash: await acceso.hashPin('1234', salt, 1), iter: 1 } };
  const probar = async (pin) => {
    await pantalla((e) => { e.vista = 'pin'; e.perfil = perfil; });
    const form = m.app.querySelector('form[data-form="pin"]');
    form.pin.value = pin;
    form.requestSubmit();
    await new Promise((r) => setTimeout(r, 300));
    return m.estado.vista;
  };
  try {
    await db.kvSet('fallos', pendientes);
    await db.kvSet('intentosPin', null);
    await db.kvSet(modelo.CLAVE_DONDE, null);   // otra prueba ha podido dejar un borrador abierto, y tras el PIN se vuelve a él
    for (let i = 0; i < 5; i++) igual(await probar('0000'), 'pin', `PIN malo ${i + 1}`);
    igual(await db.kvGet('fallos'), pendientes, 'los fallos siguen tras 5 PIN malos');
    cierto(((await db.kvGet('intentosPin')) || {}).hasta > Date.now(), 'a los 5 fallos queda bloqueado');
    igual(await probar('1234'), 'pin', 'bloqueado: ni el PIN bueno entra');
    await db.kvSet('intentosPin', { n: 5, hasta: 0 });   // pasa el tiempo de bloqueo
    igual(await probar('1234'), 'inicio', 'entra con el PIN bueno');
    igual(await db.kvGet('fallos'), pendientes, 'entrar no borra los fallos sin mandar');
    igual(await db.kvGet('intentosPin'), null, 'entrar pone los intentos a cero');
  } finally {
    await db.kvSet('fallos', guardado.fallos || []);
    await db.kvSet('intentosPin', guardado.intentosPin ?? null);
  }
});

// ---------- pantallas: recorridos con toques ----------
// La app de verdad en el marco, con el servidor simulado: se tocan los botones como un capataz
// (Cerrar parte → Enviar a la oficina) y se mira lo que queda en el móvil y lo que llega al servidor.

const toca = (que) => {
  const el = marco.m.app.querySelector(que);
  if (!el) throw new Error(`no hay ningún botón «${que}» en la pantalla «${marco.m.estado.vista}»`);
  if (el.disabled) throw new Error(`el botón «${que}» está desactivado en la pantalla «${marco.m.estado.vista}»`);
  el.click();
};
async function esperar(cond, que, ms = 10000) {
  const inicio = Date.now();
  while (!cond()) {
    if (Date.now() - inicio > ms) {
      const { estado } = marco.m;
      throw new Error(`${que} (pantalla «${estado.vista}»${estado.errores.length ? ', faltaba: ' + estado.errores.map((x) => x.msg).join(' | ') : ''})`);
    }
    await new Promise((r) => setTimeout(r, 50));
  }
}
/** El servidor de Google falso para el marco: contesta «recibido» y apunta cada petición. */
async function conServidorFalso(fn) {
  const { f } = await appEnMarco();
  const real = f.contentWindow.fetch;
  const llamadas = [];
  f.contentWindow.fetch = async (url, op) => {
    if (!String(url).startsWith(SERVIDOR_URL)) return real.call(f.contentWindow, url, op);
    llamadas.push(JSON.parse(op.body));
    return respuesta({ ok: true, recibido: '2026-10-27T10:01:00+01:00' });
  };
  try { return await fn(llamadas); } finally { f.contentWindow.fetch = real; }
}
const perfilConToken = () => ({ ...perfilEjemplo(), token: 'token-prueba' });

prueba('pantallas: Cambiar PIN avisa de un PIN fácil sin preguntar al servidor y, si el servidor lo rechaza, dice por qué', async () => {
  const { f, m } = await appEnMarco();
  const real = f.contentWindow.fetch;
  const llamadas = [];
  f.contentWindow.fetch = async (url, op) => {
    if (!String(url).startsWith(SERVIDOR_URL)) return real.call(f.contentWindow, url, op);
    llamadas.push(JSON.parse(op.body));
    return respuesta({ ok: false, error: 'Rechazado por el servidor de prueba.' });
  };
  const aviso = () => (m.app.ownerDocument.getElementById('toast') || {}).textContent || '';
  const probar = async (pin) => {
    const form = m.app.querySelector('form[data-form="crear-pin"]');
    form.pin1.value = pin;
    form.pin2.value = pin;
    form.requestSubmit();
    await new Promise((r) => setTimeout(r, 300));
  };
  try {
    await pantalla((e) => { e.vista = 'setup-pin'; e.cambiandoPin = true; e.perfil = perfilConToken(); }, 'Cambiar PIN');
    const antes = JSON.stringify(m.estado.perfil.pin);
    await probar('1234');
    cierto(aviso().includes('muy fácil de adivinar'), 'aviso: ' + aviso());
    igual(llamadas.length, 0, 'un PIN fácil no llega al servidor');
    await probar('7391');
    igual(llamadas.map((l) => [l.accion, l.pin]), [['pin', '7391']]);
    igual(aviso(), 'Rechazado por el servidor de prueba.', 'se ve el motivo del servidor, no «hace falta cobertura»');
    igual(m.estado.vista, 'setup-pin', 'sigue en la pantalla');
    igual(JSON.stringify(m.estado.perfil.pin), antes, 'el PIN del móvil no cambia si el servidor no lo acepta');
  } finally {
    f.contentWindow.fetch = real;
    m.estado.cambiandoPin = false;
  }
});

// La app comprueba el PIN nuevo antes de mandarlo; si su regla y la del servidor no coinciden, o la
// app deja pasar uno que el servidor rechaza, o rechaza uno bueno.
prueba('PIN nuevo: la app y el servidor dan por fácil exactamente los mismos', async () => {
  const E = await servidorListo();
  const distintos = [];
  for (const largo of [4, 5, 6]) {
    for (let n = 0; n < 10 ** largo; n++) {
      const pin = String(n).padStart(largo, '0');
      if (val.pinFacil(pin) !== E.s.pinFacil_(pin)) distintos.push(pin);
    }
  }
  igual(distintos.slice(0, 10), [], 'PIN en los que no coinciden');
  igual(val.errorPinNuevo('12a4'), 'El PIN tiene que tener de 4 a 6 cifras.');
  igual(val.errorPinNuevo('7391'), '');
});
/** Guarda el parte con sus fotos en el móvil y lo abre en la app. */
async function abrirParteEnApp(p) {
  const fotos = [...(p.trabajos || []).flatMap((t) => t.fotos), ...(p.formato1 || [])];
  for (const x of fotos) await db.putFoto({ id: x.id, parteId: p.id, blob: await jpeg() });
  await db.putParte(p);
  await pantalla((e) => { e.vista = 'parte'; e.parte = p; e.perfil = perfilConToken(); });
  return fotos.length;
}

prueba('recorrido: «+ Añadir trabajo» ofrece lo planificado que queda, de uno en uno, y luego la ficha en blanco', async () => {
  const { m, errores } = await appEnMarco();
  // Fecha que no usa ningún otro parte de las pruebas: así nada cuenta como «ya usado en otro parte».
  const fecha = '2031-05-20';
  const p = { ...borrador(ej.parteSuper()), id: crypto.randomUUID(), ref: 'SUP-7701', fecha, trabajos: [], formato1: [],
    personal: [modelo.persona({ nombre: 'Ana Prueba', categoria: 'Capataz' })], usaMaquinaria: null, maquinas: [] };
  const texto = () => m.app.textContent;
  const opciones = () => [...m.app.querySelectorAll('input[name="plan-elegido"]')];
  const otrosAntes = await db.kvGet('otros');
  try {
    await abrirParteEnApp(p);
    m.estado.config = { ...ej.config, motivos: { infra: [], super: ['Bateo'] } };
    m.estado.plan = { persona: 'Ana Prueba', dias: { [fecha]: [PLAN_EJ.cuneta, PLAN_EJ.bateo] } };
    m.render();
    cierto(texto().includes('Tienes 2 trabajos planificados por añadir.'), 'aviso en Trabajos');

    // La hoja: los dos (primero el de noche, que es SUPER), el primero marcado; se elige el segundo.
    toca('[data-action="nuevo-trabajo"]');
    igual(opciones().map((x) => [x.value, x.checked]), [['132', true], ['173', false]], 'dos opciones');
    cierto(texto().includes('Bateo L040 V1 tramo 1') && texto().includes('SIOS 900123') && texto().includes('Empezar en blanco'), 'textos de la hoja');
    opciones()[1].checked = true;
    toca('[data-action="plan-anadir"]');
    await esperar(() => m.estado.vista === 'trabajo', 'abre la ficha del trabajo');
    igual(m.estado.parte.trabajos.map((t) => [t.plan, t.referencia.codigo, t.via]), [[['173'], '2654', '1, 2']], 'relleno');
    cierto(texto().includes('Rellenado desde el plan') && texto().includes('«Naturaleza Nueva»'), 'avisos en la ficha');

    // «Listo» → «Sí, añadir otro trabajo» → la hoja otra vez, solo con el que queda; ahora en blanco.
    toca('[data-action="trabajo-listo"]');
    toca('[data-action="nuevo-trabajo"]');
    igual(opciones().map((x) => x.value), ['132'], 'solo el que queda');
    toca('[data-action="plan-blanco"]');
    await esperar(() => m.estado.parte.trabajos.length === 2 && texto().includes('Trabajo 2 ·'), 'trabajo en blanco');
    igual([m.estado.vista, m.estado.parte.trabajos[1].plan, m.estado.hojaPlan], ['trabajo', [], false], 'en blanco');
    cierto(!texto().includes('Rellenado desde el plan'), 'sin el aviso del plan');

    // De vuelta al parte: queda 1. Se añade y ya no queda nada: personal y máquinas sumados.
    toca('[data-action="volver-parte"]');
    await esperar(() => m.estado.vista === 'parte', 'vuelve al parte');
    cierto(texto().includes('Tienes 1 trabajo planificado por añadir.'), 'queda 1');
    toca('[data-action="nuevo-trabajo"]');
    toca('[data-action="cerrar-hoja-plan"]');
    igual([m.estado.hojaPlan, m.estado.parte.trabajos.length], [false, 2], 'cerrar la hoja no añade nada');
    toca('[data-action="nuevo-trabajo"]');
    toca('[data-action="plan-anadir"]');
    await esperar(() => m.estado.parte.trabajos.length === 3 && m.estado.vista === 'trabajo', 'el tercero');
    igual(m.estado.parte.trabajos[2].plan, ['132']);
    igual(m.estado.parte.personal.map((x) => x.nombre), ['Ana Prueba', 'Luis Ejemplo', 'Pepe Subcontrata'], 'personal sumado');
    igual(m.estado.parte.usaMaquinaria, true, 'maquinaria');
    toca('[data-action="volver-parte"]');
    await esperar(() => m.estado.vista === 'parte', 'vuelve al parte');
    cierto(!texto().includes('planificado por añadir'), 'sin aviso');
    // Sin nada del plan, «+ Añadir otro trabajo» abre la ficha en blanco, como siempre.
    toca('[data-action="nuevo-trabajo"]');
    await esperar(() => m.estado.parte.trabajos.length === 4 && m.estado.vista === 'trabajo', 'ficha en blanco directa');
    igual(m.estado.hojaPlan, false, 'sin hoja');
    igual((await db.getParte(p.id)).trabajos.slice(0, 3).map((t) => t.plan), [['173'], [], ['132']], 'guardado en el móvil');
    // Un trabajo a mano se elimina como siempre.
    cierto(m.app.querySelector('[data-action="borrar-trabajo"]') && !m.app.querySelector('[data-action="plan-no-hecho"]'), 'a mano: Eliminar');
    toca('[data-action="volver-parte"]');
    await esperar(() => m.estado.vista === 'parte', 'vuelve al parte');
    cierto(texto().includes('Planificado · 173') && texto().includes('Planificado · 132'), 'marca en la lista de trabajos');

    // Ficha de un trabajo del plan: marca, «No se hizo» y, por si se añadió por error, quitarlo con aviso.
    toca('[data-action="editar-trabajo"][data-i="0"]');
    await esperar(() => m.estado.vista === 'trabajo' && texto().includes('Trabajo 1 ·'), 'ficha del trabajo 1');
    cierto(texto().includes('Planificado · 173'), 'marca en la ficha');
    cierto(!texto().includes('Eliminar este trabajo'), 'sin «Eliminar»');
    toca('[data-action="plan-no-hecho"]');
    const t0 = m.estado.parte.trabajos[0];
    igual([t0.noRealizado, t0.finalizado], [true, false], '«No se hizo» = No realizado');
    cierto(texto().includes('¿Por qué no se ha realizado?') && !m.app.querySelector('[data-action="plan-no-hecho"]'), 'pide el motivo');
    let pregunta = '';
    m.app.ownerDocument.defaultView.confirm = (q) => { pregunta = q; return false; };
    toca('[data-action="borrar-trabajo"]');
    await new Promise((r) => setTimeout(r, 50));
    cierto(pregunta.includes('volverá a la lista de planificados'), pregunta);
    igual(m.estado.parte.trabajos.length, 4, 'cancelado: no se quita');
    m.app.ownerDocument.defaultView.confirm = () => true;
    toca('[data-action="borrar-trabajo"]');
    await esperar(() => m.estado.vista === 'parte', 'quitado');
    igual(m.estado.parte.trabajos.map((t) => t.plan.join()), ['', '132', ''], 'quitado el 173');
    cierto(texto().includes('Tienes 1 trabajo planificado por añadir.'), 'vuelve a quedar pendiente');
    igual(m.estado.parte.personal.map((x) => x.nombre), ['Ana Prueba', 'Luis Ejemplo', 'Pepe Subcontrata'], 'Luis sigue: lo necesita el 132');
    cierto(m.estado.otros.some((x) => x.nombre === 'Pepe Subcontrata'), 'la persona de fuera queda en «otros»');
    // La hoja abierta sin nada que ofrecer (el plan cambió) se cierra sola y no deja la pantalla bloqueada.
    m.estado.plan = { persona: 'Ana Prueba', dias: {} };
    m.estado.hojaPlan = true;
    m.render();
    cierto(!m.estado.hojaPlan && !m.app.ownerDocument.body.classList.contains('sin-scroll'), 'sin hoja ni bloqueo');
    if (errores.length) throw new Error(`errores en la app: ${errores.splice(0).join(' | ')}`);
  } finally {
    await new Promise((r) => setTimeout(r, 700));   // que pase el guardado diferido del parte
    Object.assign(m.estado, { plan: null, vista: 'inicio', parte: null, hojaPlan: false, avisoPlan: [], otros: otrosAntes || [] });
    await db.kvSet('otros', otrosAntes || []);
    await db.borrarParte(p.id);
  }
});

prueba('recorrido: cada tipo de parte se cierra, se envía y queda «enviado» (cola vacía, un solo envío)', async () => {
  const { f, errores } = await appEnMarco();
  const perfilAntes = await db.kvGet('perfil');
  const colaAntes = await db.listarSalida();
  for (const it of colaAntes) await db.borrarSalida(it.id);
  await db.kvSet('perfil', perfilConToken());
  f.contentWindow.confirm = () => true;   // «¿Cerrar el parte?»
  const casos = [
    ['INFRA', infra], ['SUPER', () => conExtras(ej.parteSuper())], ['maquinaria de vía', maqVia],
    ['locomotora', () => loco()], ['dresina', () => loco('dresina')],
  ];
  try {
    for (const [nombre, crear] of casos) {
      const p = borrador(crear());
      const nFotos = await abrirParteEnApp(p);
      try {
        const llamadas = await conServidorFalso(async (ll) => {
          toca('[data-action="cerrar-parte"]');
          await esperar(() => marco.m.estado.vista === 'envio' && marco.m.estado.envio && marco.m.estado.envio.listo, `${nombre}: no llega a la pantalla de envío`);
          toca('[data-action="enviar"]');
          await esperar(() => marco.m.estado.parte && marco.m.estado.parte.estado === 'enviado', `${nombre}: no queda «enviado»`);
          return ll;
        });
        const g = await db.getParte(p.id);
        igual([g.estado, g.envios.length, Boolean(g.recibido)], ['enviado', 1, true], `${nombre}: parte guardado`);
        igual((await db.listarSalida()).length, 0, `${nombre}: cola vacía`);
        igual(llamadas.map((x) => x.accion), ['enviar'], `${nombre}: peticiones al servidor`);
        const env = llamadas[0];
        igual([env.ref, env.token], [p.ref, 'token-prueba'], `${nombre}: referencia y sesión`);
        const nombres = env.archivos.map((x) => x.nombre);
        cierto(nombres.some((x) => /^Parte_.*\.pdf$/.test(x)), `${nombre}: falta el PDF (${nombres})`);
        cierto(nombres.some((x) => /^Datos_.*\.txt$/.test(x)), `${nombre}: falta Datos_ (${nombres})`);
        if (nFotos) cierto(nombres.some((x) => /^Fotos_.*\.txt$/.test(x)), `${nombre}: falta Fotos_ (${nombres})`);
        const datos = JSON.parse(env.archivos.find((x) => /^Datos_/.test(x.nombre)).texto);
        igual([datos.ref, datos.tipo], [p.ref, p.tipo], `${nombre}: Datos_`);
        if (errores.length) throw new Error(`${nombre}: errores en la app: ${errores.splice(0).join(' | ')}`);
      } finally {
        await descartarDelMovil(p.id);
      }
    }
  } finally {
    for (const it of await db.listarSalida()) await db.borrarSalida(it.id);
    for (const it of colaAntes) await db.putSalida(it);
    await db.kvSet('perfil', perfilAntes);
  }
});

prueba('recorrido: las fotos compartidas desde WhatsApp se colocan en el trabajo y la fase elegidos', async () => {
  const { m, errores } = await appEnMarco();
  const antes = await db.kvGet('compartidas');
  const p = borrador(ej.parteInfra());
  const yaEnDespues = p.trabajos[0].fotos.filter((x) => x.fase === 'despues').length;
  const llega = async (n) => ({ id: n, archivo: new File([await jpeg(320, 240)], n, { type: 'image/jpeg' }), llegada: '2026-11-03T10:00:00+01:00' });
  try {
    await abrirParteEnApp(p);
    await db.kvSet('compartidas', [await llega('WA1.jpg'), await llega('WA2.jpg')]);
    await pantalla((e) => { e.vista = 'inicio'; e.nCompartidas = 2; }, 'Tienes 2 fotos compartidas esperando');
    toca('[data-action="compartidas-abrir"]');
    await esperar(() => m.estado.compartidas, 'no se abre la hoja de las fotos compartidas');
    cierto(m.app.textContent.includes('¿De qué trabajo son?'), 'con varios trabajos pregunta cuál');
    const k = m.estado.compartidas.destinos.findIndex((d) => d.parteId === p.id && d.ti === 0);
    cierto(k >= 0, 'el trabajo 1 del parte no sale en la lista');
    toca(`[data-action="compartidas-trabajo"][data-k="${k}"]`);
    cierto(m.app.textContent.includes('¿Dónde van?'), 'después pregunta la fase');
    // Dos toques seguidos (pasa en móviles lentos): las fotos no deben entrar dos veces.
    const boton = m.app.querySelector('[data-action="compartidas-fase"][data-fase="despues"]');
    boton.click();
    boton.click();
    for (let i = 0; i < 200 && ((await db.kvGet('compartidas')) !== null || m.estado.procesando); i++) await new Promise((r) => setTimeout(r, 50));
    igual(m.estado.vista, 'trabajo', 'acaba en el trabajo');
    const g = await db.getParte(p.id);
    const nuevas = g.trabajos[0].fotos.filter((x) => x.fase === 'despues').slice(yaEnDespues);
    igual(nuevas.map((x) => [x.origen, x.fuenteFecha]), [['galeria', 'archivo'], ['galeria', 'archivo']], 'dos fotos más en Después, como de galería');
    for (const x of nuevas) cierto(await db.getFoto(x.id), 'la foto está guardada en el móvil');
    igual(g.trabajos[1].fotos.length, p.trabajos[1].fotos.length, 'el otro trabajo no cambia');
    igual(await db.kvGet('compartidas'), null, 'ya no quedan esperando');
    if (errores.length) throw new Error(`errores en la app: ${errores.splice(0).join(' | ')}`);
  } finally {
    await descartarDelMovil(p.id);
    await db.kvSet('compartidas', antes ?? null);
  }
});

// Tras compartir, la app se recarga y pide el PIN: al acertarlo tiene que salir la hoja sola y,
// si alguna no se pudo guardar, decirlo.
prueba('recorrido: tras el PIN se abre sola la hoja de las fotos compartidas y avisa de las descartadas', async () => {
  const { m, errores } = await appEnMarco();
  const acceso = await moduloDelMarco('./js/vista-acceso.js');
  const guardado = { c: await db.kvGet('compartidas'), d: await db.kvGet('compartidasDescartadas'), i: await db.kvGet('intentosPin') };
  const salt = btoa('sal-de-prueba-16');
  const perfil = { capataz: 'Ana Prueba', token: '', pin: { salt, hash: await acceso.hashPin('1234', salt, 1), iter: 1 } };
  try {
    await db.kvSet('intentosPin', null);
    await db.kvSet('compartidas', [{ id: 'wa', archivo: new File([await jpeg()], 'WA.jpg', { type: 'image/jpeg' }), llegada: '2026-11-03T10:00:00+01:00' }]);
    await db.kvSet('compartidasDescartadas', 2);
    await pantalla((e) => { e.vista = 'pin'; e.perfil = perfil; });
    const form = m.app.querySelector('form[data-form="pin"]');
    form.pin.value = '1234';
    form.requestSubmit();
    await esperar(() => m.estado.vista === 'inicio' && m.estado.compartidas, 'tras el PIN no se abre la hoja');
    cierto(m.app.textContent.includes('1 foto compartida'), 'la hoja dice cuántas hay');
    cierto(((m.app.ownerDocument.getElementById('toast') || {}).textContent || '').includes('2 fotos compartidas no se han podido guardar'), 'no avisa de las descartadas');
    igual(await db.kvGet('compartidasDescartadas'), null, 'el aviso sale una sola vez');
    toca('[data-action="compartidas-cerrar"]');
    cierto(m.app.textContent.includes('Tienes 1 foto compartida esperando'), '«Ahora no» deja el aviso en Inicio');
    if (errores.length) throw new Error(`errores en la app: ${errores.splice(0).join(' | ')}`);
  } finally {
    await db.kvSet('compartidas', guardado.c ?? null);
    await db.kvSet('compartidasDescartadas', guardado.d ?? null);
    await db.kvSet('intentosPin', guardado.i ?? null);
  }
});

// ---------- pase de 5 minutos sin PIN para las fotos de WhatsApp (tanda 2, fase 3) ----------
// «Fotos de WhatsApp» guarda a dónde van (pase). Compartir recarga la app: si hay fotos esperando y el
// pase vale, entra sin PIN, las pone en su sitio y renueva el pase. Si no, el PIN de siempre.

prueba('pase de WhatsApp: cuándo vale', async () => {
  const { paseValido, PASE_MS } = await import('../js/compartidas.js');
  const t = 1_800_000_000_000;
  const p = { parteId: 'p', trabajoId: 't', fase: 'antes', desde: t, hasta: t + PASE_MS };
  igual(PASE_MS, 5 * 60 * 1000, 'cinco minutos');
  cierto(paseValido(p, t + 1000), 'recién hecho vale');
  cierto(!paseValido(p, t + PASE_MS), 'a los 5 minutos ya no');
  cierto(!paseValido(p, t - 1000), 'si el reloj del móvil va hacia atrás, no vale');
  cierto(!paseValido({ ...p, hasta: t + 10 * PASE_MS }, t + 1000), 'uno que dure más de 5 minutos no vale (tocado a mano)');
  cierto(!paseValido({ ...p, parteId: '' }, t + 1000), 'sin parte no vale');
  for (const raro of [null, 'x', 5, {}, { ...p, desde: String(t) }]) cierto(!paseValido(raro, t + 1000), `no vale: ${JSON.stringify(raro)}`);
});

/** Deja un parte en el móvil, un pase y fotos esperando; devuelve lo necesario para probar y deshacer. */
async function prepararPase({ pase = {}, fotos = 2, intentos = null } = {}) {
  const { m, errores } = await appEnMarco();
  const comp = await moduloDelMarco('./js/compartidas.js');
  const vc = await moduloDelMarco('./js/vista-compartidas.js');
  const guardado = { c: await db.kvGet('compartidas'), pa: await db.kvGet('paseWhatsapp'), i: await db.kvGet('intentosPin') };
  const p = { ...borrador(ej.parteInfra()), id: crypto.randomUUID() };
  await db.putParte(p);
  const ahora = Date.now();
  await db.kvSet('paseWhatsapp', { parteId: p.id, trabajoId: p.trabajos[0].id, fase: 'despues', desde: ahora, hasta: ahora + comp.PASE_MS, ...pase });
  const llega = async (n) => ({ id: n, archivo: new File([await jpeg(320, 240)], n, { type: 'image/jpeg' }), llegada: '2026-11-11T10:00:00+01:00' });
  await db.kvSet('compartidas', fotos ? await Promise.all(Array.from({ length: fotos }, (_, k) => llega(`WA${k}.jpg`))) : null);
  await db.kvSet('intentosPin', intentos);
  Object.assign(m.estado, { vista: '', parte: null, trabajoIdx: null, perfil: perfilConToken(), config: ej.config, origenFoto: null, compartidas: null });
  const deshacer = async () => {
    m.estado.parte = null;
    m.estado.origenFoto = null;
    await descartarDelMovil(p.id);
    await db.kvSet('compartidas', guardado.c ?? null);
    await db.kvSet('paseWhatsapp', guardado.pa ?? null);
    await db.kvSet('intentosPin', guardado.i ?? null);
  };
  return { m, errores, vc, p, deshacer };
}

prueba('pase de WhatsApp: con fotos esperando y pase válido entra sin PIN y las pone en su sitio', async () => {
  const { m, errores, vc, p, deshacer } = await prepararPase();
  try {
    const antes = (await db.kvGet('paseWhatsapp')).desde;
    await new Promise((r) => setTimeout(r, 20));
    igual(await vc.entrarConPase(), true, 'entra');
    igual([m.estado.vista, m.estado.trabajoIdx], ['trabajo', 0], 'en el trabajo del pase');
    const g = await db.getParte(p.id);
    const nuevas = g.trabajos[0].fotos.slice(p.trabajos[0].fotos.length);
    igual(nuevas.map((x) => [x.fase, x.origen]), [['despues', 'galeria'], ['despues', 'galeria']], 'las dos en Después');
    igual(await db.kvGet('compartidas'), null, 'ya no quedan esperando');
    cierto((await db.kvGet('paseWhatsapp')).desde > antes, 'el pase se renueva con cada foto');
    cierto(m.app.textContent.includes('Fotos de WhatsApp') && m.app.textContent.includes('Hecho'), 'vuelve a la hoja de WhatsApp para la siguiente');
    toca('[data-action="origen-foto-hecho"]');
    for (let i = 0; i < 40 && (await db.kvGet('paseWhatsapp')); i++) await new Promise((r) => setTimeout(r, 25));
    igual([await db.kvGet('paseWhatsapp'), m.estado.origenFoto], [null, null], '«Hecho» acaba el pase');
    if (errores.length) throw new Error(`errores en la app: ${errores.splice(0).join(' | ')}`);
  } finally {
    await deshacer();
  }
});

prueba('pase de WhatsApp: sin pase válido o sin fotos, pide el PIN y no toca nada', async () => {
  const { PASE_MS } = await import('../js/compartidas.js');
  const casos = [
    ['sin fotos esperando', { fotos: 0 }],
    ['pase caducado', { pase: { desde: Date.now() - PASE_MS - 1000, hasta: Date.now() - 1000 } }],
    ['PIN bloqueado por intentos', { intentos: { n: 5, hasta: Date.now() + 60000 } }],
    ['trabajo que ya no existe', { pase: { trabajoId: 'no-existe' } }],
    ['fase que no es de ese trabajo', { pase: { fase: 'telentrada' } }],
  ];
  for (const [que, op] of casos) {
    const { m, vc, p, deshacer } = await prepararPase(op);
    try {
      igual(await vc.entrarConPase(), false, `${que}: no entra`);
      igual(m.estado.parte, null, `${que}: no abre ningún parte`);
      igual((await db.getParte(p.id)).trabajos[0].fotos.length, p.trabajos[0].fotos.length, `${que}: no añade fotos`);
      if (op.fotos !== 0) igual(((await db.kvGet('compartidas')) || []).length, 2, `${que}: las fotos siguen esperando`);
    } finally {
      await deshacer();
    }
  }
  // Un parte que ya no es borrador: no entra y el pase se acaba.
  const { vc, p, deshacer } = await prepararPase();
  try {
    await db.putParte({ ...p, estado: 'cerrado' });
    igual(await vc.entrarConPase(), false, 'parte cerrado: no entra');
    igual(await db.kvGet('paseWhatsapp'), null, 'y el pase se borra');
  } finally {
    await deshacer();
  }
});

// Si una foto no cabe (formato de SUPER ya lleno) sigue esperando: el pase no puede renovarse, o
// cada vez que se abriera la app se entraría sin PIN para siempre.
prueba('pase de WhatsApp: si alguna foto no cabe, el pase se acaba y no dice «Añadida»', async () => {
  const { m, vc, p, deshacer } = await prepararPase({ fotos: 1 });
  try {
    const sup = { ...borrador(ej.parteSuper()), id: p.id };
    sup.formato1 = Array.from({ length: util.MAX_FORMATO1 }, (_, k) => ({ id: `f${k}`, origen: 'camara', etiqueta: 'X', anadida: '2026-11-11T09:00:00+01:00' }));
    await db.putParte(sup);
    const pase = await db.kvGet('paseWhatsapp');
    await db.kvSet('paseWhatsapp', { parteId: p.id, formato: true, desde: pase.desde, hasta: pase.hasta });
    igual(await vc.entrarConPase(), true, 'entra (las fotos tenían a dónde ir)');
    igual((await db.kvGet('compartidas') || []).length, 1, 'la que no cabe sigue esperando');
    igual(await db.kvGet('paseWhatsapp'), null, 'y el pase se acaba');
    cierto(!m.app.textContent.includes('✓ Añadida'), 'no dice «Añadida»');
  } finally {
    await deshacer();
  }
});

prueba('pase de WhatsApp: «Fotos de WhatsApp» lo crea, «Atrás» y «Bloquear» lo quitan', async () => {
  const { m, deshacer, p } = await prepararPase({ fotos: 0 });
  try {
    await db.kvSet('paseWhatsapp', null);
    const o = await moduloDelMarco('./js/vista-origen-foto.js');
    await pantalla((e) => { e.vista = 'trabajo'; e.parte = p; e.trabajoIdx = 1; e.perfil = perfilConToken(); });
    o.abrirOrigenFoto({ fase: 'durante', origen: 'galeria' }, 'activado');
    toca('[data-action="origen-foto-whatsapp"]');
    for (let i = 0; i < 40 && !(await db.kvGet('paseWhatsapp')); i++) await new Promise((r) => setTimeout(r, 25));
    const pase = await db.kvGet('paseWhatsapp');
    igual([pase && pase.parteId, pase && pase.trabajoId, pase && pase.fase], [p.id, p.trabajos[1].id, 'durante'], 'guarda a dónde van');
    cierto(!m.app.querySelector('.capa[data-action]'), 'tocar fuera de la hoja no la cierra (se perdería el pase)');
    toca('[data-action="origen-foto-volver"]');
    for (let i = 0; i < 40 && (await db.kvGet('paseWhatsapp')); i++) await new Promise((r) => setTimeout(r, 25));
    igual(await db.kvGet('paseWhatsapp'), null, '«Atrás» lo quita');
    toca('[data-action="origen-foto-whatsapp"]');
    for (let i = 0; i < 40 && !(await db.kvGet('paseWhatsapp')); i++) await new Promise((r) => setTimeout(r, 25));
    m.app.insertAdjacentHTML('beforeend', '<button data-action="bloquear" id="b-bloquear"></button>');
    toca('#b-bloquear');
    for (let i = 0; i < 40 && (await db.kvGet('paseWhatsapp')); i++) await new Promise((r) => setTimeout(r, 25));
    igual(await db.kvGet('paseWhatsapp'), null, '«Bloquear» lo quita');
  } finally {
    await deshacer();
  }
});

// La prueba de verdad: la app recién abierta (como tras compartir) con pase entra sin PIN; sin pase, al PIN.
prueba('pase de WhatsApp: al abrir la app, con pase entra al trabajo y sin pase pide el PIN', async () => {
  const perfilAntes = await db.kvGet('perfil');
  const configAntes = await db.kvGet('config');
  const arrancar = async () => {
    const f = document.createElement('iframe');
    f.style.cssText = 'width:400px;height:700px;border:0';
    await new Promise((res) => { f.onload = res; f.src = '../index.html'; document.body.append(f); });
    const m = await f.contentWindow.eval(`import(${JSON.stringify(new URL('./js/estado.js', f.contentWindow.location.href).href)})`);
    for (let i = 0; i < 200 && !['pin', 'trabajo'].includes(m.estado.vista); i++) await new Promise((r) => setTimeout(r, 50));
    for (let i = 0; i < 200 && m.estado.procesando; i++) await new Promise((r) => setTimeout(r, 50));
    const vista = m.estado.vista;
    f.remove();
    return vista;
  };
  const { p, deshacer } = await prepararPase({ fotos: 1 });
  try {
    await db.kvSet('perfil', { ...perfilConToken(), pin: { salt: btoa('sal-de-prueba-16'), hash: 'x', iter: 1 } });
    await db.kvSet('config', ej.config);
    igual(await arrancar(), 'trabajo', 'con pase y foto esperando: directo al trabajo');
    igual((await db.getParte(p.id)).trabajos[0].fotos.length, p.trabajos[0].fotos.length + 1, 'con la foto puesta');
    await db.kvSet('paseWhatsapp', null);
    await db.kvSet('compartidas', [{ id: 'z', archivo: new File([await jpeg()], 'z.jpg', { type: 'image/jpeg' }), llegada: '2026-11-11T10:00:00+01:00' }]);
    igual(await arrancar(), 'pin', 'sin pase: PIN');
  } finally {
    await deshacer();
    await db.kvSet('perfil', perfilAntes ?? null);
    await db.kvSet('config', configAntes ?? null);
  }
});

prueba('recorrido: un parte con algo sin rellenar no se cierra y dice qué falta', async () => {
  const { f, m } = await appEnMarco();
  f.contentWindow.confirm = () => true;
  const p = borrador(infra());
  p.fecha = '';
  await abrirParteEnApp(p);
  try {
    toca('[data-action="cerrar-parte"]');
    await esperar(() => m.estado.errores.length > 0, 'no avisa de lo que falta');
    igual(m.estado.vista, 'parte', 'sigue en el parte');
    igual((await db.getParte(p.id)).estado, 'borrador', 'sigue siendo borrador');
    cierto(m.app.textContent.includes('Falta por completar'), 'la pantalla enseña lo que falta');
  } finally {
    await descartarDelMovil(p.id);
  }
});

prueba('pantallas: parte y caso HERBICIDA (con y sin lista de la campaña)', async () => {
  const { m } = await appEnMarco();
  const p = borrador(ej.parteHerbicida());
  await pantalla((e) => { e.vista = 'parte'; e.parte = p; e.config = ej.configHer; },
    'Ocupaciones de vía', 'Ocupación 1', '¿Cómo se ha regado?', 'Cuba prueba 1', 'Casos SIOS regados', 'SIOS 900001 · 919000',
    'Ver y añadir casos SIOS', 'Producto y caldo', 'Producto prueba A', 'Caldo por hectárea', 'Medidas antiincendios', 'Cualificado', 'Básico');
  cierto(!m.app.textContent.includes('¿Se ha usado maquinaria?'), 'no lleva las preguntas de maquinaria y vehículos de INFRA');
  // Lista de casos (como la maqueta): buscador y cada caso con sus fotos, medio y «¿Solo una parte?».
  await pantalla((e) => { e.vista = 'parte'; e.parte = p; e.config = ej.configHer; e.verCasos = true; },
    'Escribe el nº de cada caso regado hoy', 'SIOS 900001', 'SIOS 919000', 'Antes', 'Después', '¿Solo una parte?', 'Más datos', 'Volver al parte');
  igual(m.app.querySelectorAll('[data-action="foto"][data-i="1"]').length, 4, 'caso 2: cámara y galería para antes y después');
  cierto(m.app.querySelector('input[name="trabajos.1.medio"]'), 'con mochila y máquina, el medio en cada caso');
  cierto(!m.app.querySelector('[data-action="cerrar-parte"]'), 'desde la lista no se cierra el parte');
  // «Hoy no se ha ocupado la vía»: horas de inicio y fin en vez de las fichas.
  await pantalla((e) => { e.vista = 'parte'; e.parte = { ...p, sinOcupacion: true }; e.config = ej.configHer; }, 'Hora de inicio', 'Hora de fin');
  cierto(!m.app.querySelector('[data-action="nueva-ocupacion"]'), 'sin el botón de añadir ocupación');
  // Caso de la lista con mochila y máquina: pregunta el medio; fotos solo de antes y después.
  await pantalla((e) => { e.vista = 'trabajo'; e.parte = p; e.trabajoIdx = 1; e.config = ej.configHer; },
    'Caso SIOS', 'Datos de la lista de la campaña', '¿Con qué se ha regado este caso?', '¿Solo una parte?', 'Antes', 'Después', 'No se han podido hacer fotos');
  cierto(!m.app.textContent.includes('Durante') && !m.app.textContent.includes('Telefonema'), 'ni «durante» ni telefonemas en el caso');
  // Sin la lista de la campaña en el móvil: se avisa y se rellena a mano.
  const q = { ...borrador(ej.parteHerbicida()), trabajos: [{ ...modelo.nuevoCaso(), referencia: { tipo: 'SIOS', codigo: '123', motivo: '' } }] };
  await pantalla((e) => { e.vista = 'trabajo'; e.parte = q; e.trabajoIdx = 0; e.config = ej.config; }, 'La lista de casos de la campaña no está en este móvil');
  // Inicio: el botón solo con la campaña visible, y nunca a una cuenta pendiente.
  await pantalla((e) => { e.vista = 'inicio'; e.config = ej.configHer; }, 'Campaña de herbicida');
  await pantalla((e) => { e.vista = 'inicio'; e.config = ej.config; });
  cierto(!m.app.querySelector('[data-tipo="HERBICIDA"]'), 'sin campaña no sale el botón');
  await pantalla((e) => { e.vista = 'inicio'; e.config = { ...ej.configHer, herbicida: { ...ej.configHer.herbicida, visible: false } }; });
  cierto(!m.app.querySelector('[data-tipo="HERBICIDA"]'), 'campaña oculta');
  await pantalla((e) => { e.vista = 'inicio'; e.config = ej.configHer; e.perfil = { ...perfilEjemplo(), cuenta: 'pendiente' }; });
  cierto(!m.app.querySelector('[data-tipo="HERBICIDA"]'), 'cuenta pendiente');
});

prueba('recorrido: parte HERBICIDA con toques (ocupación, medios, casos con autocompletado, cálculos y cierre)', async () => {
  const { f, m, errores } = await appEnMarco();
  f.contentWindow.confirm = () => true;
  const escribe = (sel, v) => {
    const el = m.app.querySelector(sel);
    if (!el) throw new Error(`no hay ningún campo «${sel}» en la pantalla «${m.estado.vista}»`);
    el.value = v;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const elige = (sel, v) => { const el = m.app.querySelector(sel); el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); };
  const propuestas = () => [...m.app.querySelectorAll('[data-action="anadir-caso"]')].map((b) => b.dataset.caso);
  const sugeridos = () => m.app.querySelector('#casos-sugeridos').textContent;
  let id = null;
  try {
    await pantalla((e) => { e.vista = 'inicio'; e.config = ej.configHer; e.perfil = perfilConToken(); }, 'HERBICIDA');
    toca('[data-action="nuevo"][data-tipo="HERBICIDA"]');
    await esperar(() => m.estado.vista === 'parte' || m.estado.repetir, 'HERBICIDA no abre el parte');
    if (m.estado.repetir) await f.contentWindow.moduloInicio.contestarRepetir(false);
    await esperar(() => m.estado.vista === 'parte', 'no llega al parte');
    const p = m.estado.parte;
    id = p.id;
    cierto(p.ref.startsWith('HER-'), `referencia ${p.ref}`);
    igual([p.tipo, p.personal.map((x) => x.nombre), p.ocupaciones.length, p.productos.length], ['HERBICIDA', ['Ana Prueba'], 0, 1]);
    // Ocupación de vía y medios (casillas de verdad).
    toca('[data-action="nueva-ocupacion"]');
    await esperar(() => p.ocupaciones.length === 1 && m.app.querySelector('.ocupacion'), 'no aparece la ocupación');
    toca('input[data-bind="usaMochila"]');
    toca('input[data-bind="usaMaquina"]');
    igual([p.usaMochila, p.usaMaquina], [true, true], 'mochila y máquina');
    elige('select[data-maqher]', '0');
    igual(p.maquinaHer, { descripcion: 'Cuba prueba 1', otro: false }, 'máquina de la lista');
    // Casos, como la maqueta: una lista con un solo buscador; desde 3 cifras propone y cada toque añade un caso.
    toca('[data-action="abrir-casos"]');
    await esperar(() => m.app.querySelector('#buscar-sios'), 'no abre la lista de casos');
    escribe('#buscar-sios', '90');
    igual(propuestas(), [], 'con 2 cifras no propone');
    escribe('#buscar-sios', '9000');
    igual(propuestas(), ['900001', '900002', '919000'], 'propuestas: los que empiezan por lo escrito, primero');
    escribe('#buscar-sios', '90000');
    igual(propuestas(), ['900001', '900002'], 'propuestas');
    cierto(sugeridos().includes('falta el desbroce'), 'avisa del desbroce que falta');
    toca('[data-action="anadir-caso"][data-caso="900001"]');
    await esperar(() => p.trabajos.length === 1 && m.app.querySelector('#buscar-sios').value === '', 'tocar la propuesta no añade el caso');
    const t0 = p.trabajos[0];
    igual([t0.referencia.codigo, t0.linea, t0.via, t0.pkInicio, t0.pkFin, t0.superficie, t0.deLista], ['900001', '040', 'V1 / V2', '286+808', '286+865', '114', true]);
    igual([m.estado.vista, m.estado.verCasos], ['parte', true], 'sigue en la lista para escribir el siguiente');
    // El mismo SIOS no entra dos veces.
    escribe('#buscar-sios', '900001');
    cierto(sugeridos().includes('Ya está en la lista (caso 1)'), 'avisa del repetido');
    toca('[data-action="anadir-caso"][data-caso="900001"]');
    await new Promise((r) => setTimeout(r, 100));
    igual(p.trabajos.length, 1, 'un SIOS repetido no se añade');
    escribe('#buscar-sios', '919');
    toca('[data-action="anadir-caso"][data-caso="919000"]');
    await esperar(() => p.trabajos.length === 2 && p.trabajos[1].deLista, 'no añade el caso 919000');
    // Un nº que no está en la lista de la campaña: se añade a mano y se abre su ficha; «Listo» vuelve a la lista.
    escribe('#buscar-sios', '777777');
    cierto(sugeridos().includes('No está en la lista de la campaña'), 'dice que no está');
    toca('[data-action="anadir-caso-mano"]');
    await esperar(() => p.trabajos.length === 3 && m.estado.vista === 'trabajo' && m.estado.trabajoIdx === 2, 'a mano no abre su ficha');
    igual([p.trabajos[2].referencia.codigo, p.trabajos[2].deLista], ['777777', false]);
    toca('[data-action="trabajo-listo"]');
    await esperar(() => m.estado.vista === 'parte' && m.app.querySelector('#buscar-sios'), 'la ficha no vuelve a la lista');
    toca('[data-action="borrar-trabajo"][data-i="2"]');
    await esperar(() => p.trabajos.length === 2 && m.app.querySelector('#buscar-sios'), 'no quita el caso desde la lista');
    // En cada fila: medio, «¿Solo una parte?» y sus fotos (cámara o galería) sin salir de la lista.
    toca('input[name="trabajos.0.medio"][value="ambas"]');
    igual(t0.medio, 'ambas', 'medio del caso 1');
    toca('input[data-bind="trabajos.0.parcial"]');
    await esperar(() => m.app.querySelector('[data-bind="trabajos.0.m2Hechos"]'), 'no pide los m² hechos');
    escribe('[data-bind="trabajos.0.m2Hechos"]', '50');
    igual([t0.parcial, t0.m2Hechos], [true, '50'], 'solo una parte');
    toca('input[name="trabajos.1.medio"][value="maquina"]');
    let abierta = '';
    m.app.querySelector('#in-camara').click = () => { abierta = 'camara'; };
    toca('[data-action="foto"][data-i="1"][data-fase="despues"][data-origen="camara"]');
    igual([abierta, m.estado.trabajoIdx, m.estado.fotoPendiente && m.estado.fotoPendiente.fase], ['camara', 1, 'despues'], 'la foto va al caso 2, después');
    m.estado.fotoPendiente = null;
    toca('[data-action="cerrar-casos"]');
    await esperar(() => m.estado.vista === 'parte' && !m.estado.verCasos && m.app.querySelector('[data-action="abrir-casos"]'), 'no vuelve al parte');
    // Producto de la lista (trae su dosis habitual), dosis del día y caldo: los cálculos cambian al escribir.
    elige('select[data-producto="0"]', '0');
    igual([p.productos[0].nombre, p.productos[0].dosis], ['Producto prueba A', '13'], 'dosis habitual de la lista');
    escribe('[data-bind="productos.0.dosis"]', '10');
    escribe('[data-bind="caldo"]', '170');
    // 50 + 1650 m² = 0,17 ha; 170 L × 10 ml/L = 1,7 L de producto, 10 L/ha.
    const calc = m.app.querySelector('#calc-her').textContent;
    cierto(calc.includes('0,17 ha') && calc.includes('1,7 L') && calc.includes('10 L/ha'), `cálculos: ${calc}`);
    // Cerrar: dice lo que falta.
    toca('[data-action="cerrar-parte"]');
    await esperar(() => m.estado.errores.length > 0, 'no avisa de lo que falta');
    const faltan = m.estado.errores.map((e) => e.msg).join(' | ');
    for (const txt of ['Ocupación 1: falta el nº de acta', 'Caso 1: falta al menos una foto de ANTES', 'son las cantidades reales', 'medida antiincendios']) {
      cierto(faltan.includes(txt), `falta «${txt}» en: ${faltan}`);
    }
    toca('[data-action="cerrar-errores"]');
    // Completo (las fotos, como si se hubieran hecho): ya se puede cerrar y pregunta por las horas extra.
    Object.assign(p.ocupaciones[0], { acta: '1', telefonema: '2', entrada: '08:00', salida: '12:00', linea: '040', via: '1', pkInicio: '286+000', pkFin: '287+000', terminada: true });
    p.trabajos.forEach((t, k) => { t.fotos = [{ id: `hx${k}a`, fase: 'antes' }, { id: `hx${k}d`, fase: 'despues' }]; });
    Object.assign(p, { confirmaCantidades: true, medidas: ['Extintor en el vehículo'], antiincendios: 'Extintor en el vehículo' });
    igual(val.validarHer(p), [], 'el parte ya está completo');
    toca('[data-action="cerrar-parte"]');
    await esperar(() => m.estado.preguntaExtras, 'no pregunta por las horas extra');
    toca('[data-action="extras-volver"]');
    igual((await db.getParte(id)).estado, 'borrador', 'sigue en borrador (el PDF y el envío llegan en el paso 3)');
    if (errores.length) throw new Error(`errores en la app: ${errores.splice(0).join(' | ')}`);
  } finally {
    await new Promise((r) => setTimeout(r, 600));   // que acaben los guardados y repintados pendientes antes de limpiar
    m.estado.vista = 'inicio';
    m.estado.parte = null;
    if (id) await descartarDelMovil(id);
  }
});

prueba('recorrido: Corregir un parte enviado crea la revisión 2 en borrador, con sus fotos, y deja el original', async () => {
  const { f, m } = await appEnMarco();
  f.contentWindow.confirm = () => true;
  const original = { ...infra(), estado: 'enviado', recibido: '2026-10-14T10:05:00+02:00', envios: [{ fecha: '2026-10-14T10:04:00+02:00', recibido: '2026-10-14T10:05:00+02:00' }], cierre: '2026-10-14T10:00:00+02:00' };
  const nFotos = await abrirParteEnApp(original);
  await pantalla((e) => { e.vista = 'envio'; e.parte = original; e.perfil = perfilConToken(); });
  let nuevoId = null;
  try {
    toca('[data-action="corregir"]');
    await esperar(() => m.estado.vista === 'parte' && m.estado.parte.id !== original.id, 'Corregir no abre la revisión nueva');
    const n = m.estado.parte;
    nuevoId = n.id;
    igual([n.rev, n.estado, n.rectificaA.id, n.rectificaA.rev, n.envios], [2, 'borrador', original.id, 1, []], 'revisión nueva');
    igual((await db.fotosDeParte(n.id)).length, nFotos, 'fotos copiadas');
    igual((await db.fotosDeParte(original.id)).length, nFotos, 'el original conserva sus fotos');
    const o = await db.getParte(original.id);
    igual([o.estado, o.rev], ['enviado', 1], 'el original no cambia');
    cierto(!(await db.getParte(n.id)).recibido, 'la revisión no hereda «recibido»');
  } finally {
    await descartarDelMovil(original.id);
    if (nuevoId) await descartarDelMovil(nuevoId);
  }
});

prueba('recorrido: Descartar un parte cerrado lo quita del móvil con sus fotos, y un enviado no ofrece descartar', async () => {
  const { f, m } = await appEnMarco();
  const confirmaciones = [];
  f.contentWindow.confirm = (t) => { confirmaciones.push(t); return true; };
  const cerrado = infra();
  const otro = infra();
  for (const t of otro.trabajos) for (const x of t.fotos) x.id = crypto.randomUUID();   // los ejemplos comparten ids de foto
  await abrirParteEnApp(otro);
  await abrirParteEnApp(cerrado);
  await pantalla((e) => { e.vista = 'envio'; e.parte = cerrado; e.perfil = perfilConToken(); });
  try {
    toca('[data-action="descartar-parte"]');
    await esperar(() => m.estado.vista === 'inicio', 'Descartar no vuelve al inicio');
    igual(confirmaciones.length, 1, 'pide confirmación una vez');
    igual(await db.getParte(cerrado.id), undefined, 'el parte descartado');
    igual((await db.fotosDeParte(cerrado.id)).length, 0, 'sus fotos');
    cierto(await db.getParte(otro.id), 'el otro parte sigue');
    igual((await db.fotosDeParte(otro.id)).length > 0, true, 'las fotos del otro siguen');
    const enviado = { ...infra(), estado: 'enviado', recibido: '2026-10-14T10:05:00+02:00' };
    await pantalla((e) => { e.vista = 'envio'; e.parte = enviado; e.perfil = perfilConToken(); });
    cierto(!m.app.querySelector('[data-action="descartar-parte"]'), 'un parte enviado no se puede descartar');
  } finally {
    await descartarDelMovil(cerrado.id);
    await descartarDelMovil(otro.id);
  }
});

// ---------- solo se toca un borrador (regla de eventos.js) ----------
// Botones de onClick que NO modifican el parte abierto (navegar, menú, envío, cuenta…). Toda acción
// de eventos.js tiene que estar aquí o en ACCIONES_BORRADOR: si se añade un botón nuevo, la prueba
// obliga a decidir en cuál va.
const ACCIONES_LIBRES = [
  'elegir-config', 'config-ejemplo', 'elegir-capataz', 'olvido-pin', 'ir', 'reenviar-codigo', 'comprobar-cuenta',
  'enviar-pendientes', 'actualizar-lista', 'cerrar-sesion', 'reintentar-salida', 'enviar-gmail', 'descartar-parte',
  'menu', 'cerrar-menu', 'cambiar-pin', 'cambiar-capataz', 'bloquear', 'ir-inicio', 'nuevo', 'elegir-maquina',
  'cerrar-eleccion', 'repetir-si', 'repetir-no', 'cerrar-repetir', 'compartidas-abrir', 'compartidas-cerrar',
  'compartidas-trabajo', 'compartidas-otro', 'compartidas-fase', 'compartidas-descartar', 'abrir', 'extras-volver',
  'abrir-otro', 'cancelar-otro', 'editar-trabajo', 'ir-trabajo', 'volver-parte', 'trabajo-listo', 'cerrar-pregunta',
  'ver-foto', 'cerrar-foto', 'borrar-borrador', 'guardar-salir', 'cerrar-errores', 'reintentar-envio', 'enviar',
  'ver-pdf', 'corregir', 'origen-foto-volver', 'origen-foto-cerrar', 'origen-foto-hecho', 'abrir-casos', 'cerrar-casos',
  'cerrar-hoja-plan',
  'inc-lista', 'inc-tipo', 'inc-anteriores', 'inc-cerrar-capa', 'inc-nueva', 'inc-ver', 'inc-continuar', 'inc-corregir', 'inc-oficina', 'volver-entrar',
];

prueba('eventos: cada botón está apuntado como «toca el parte» o «no lo toca»', async () => {
  const fuente = await fetch('../js/eventos.js', { cache: 'no-store' }).then((r) => r.text());
  const desde = fuente.indexOf('export async function onClick');
  const acciones = [...fuente.slice(desde).matchAll(/case '([^']+)':/g)].map((x) => x[1]);
  cierto(acciones.length > 50, `solo se han encontrado ${acciones.length} acciones en onClick`);
  const ev = await moduloDelMarco('./js/eventos.js');
  const borrador = [...ev.ACCIONES_BORRADOR];
  const sinApuntar = acciones.filter((a) => !borrador.includes(a) && !ACCIONES_LIBRES.includes(a));
  igual(sinApuntar, [], 'acciones nuevas: ponlas en ACCIONES_BORRADOR (eventos.js) si cambian el parte, o en ACCIONES_LIBRES (esta prueba) si no');
  igual(borrador.filter((a) => ACCIONES_LIBRES.includes(a)), [], 'apuntadas en las dos listas');
  igual(borrador.filter((a) => !acciones.includes(a)), [], 'en ACCIONES_BORRADOR pero ya no existen');
});

/** Botones y campos de prueba para un parte de cada tipo: uno por cada manera de cambiarlo. */
function tocarTodo(p, acciones) {
  const clics = [...acciones].map((a) => `<button data-action="${a}" data-i="0" data-t="0" data-lista="vehiculos" data-id="${p.trabajos?.[0]?.fotos?.[0]?.id || 'x'}" data-fase="antes" data-origen="camara" data-nombre="Luis Ejemplo"></button>`);
  const cambios = `
    <input data-bind="observaciones" value="cambiado">
    <select data-maqvia="0"><option value="otro" selected></option></select>
    <select data-puesto="operario"><option value="otro" selected></option></select>
    <select data-lista="vehiculos" data-i="0"><option value="otro" selected></option></select>
    <input type="checkbox" data-coste="POI" checked>
    <input type="checkbox" data-vias-op="trabajos.0.via" value="2" checked>
    <input type="checkbox" data-medida="Batefuegos" checked>
    <input type="radio" data-fin="1" value="noreal" checked>
    <select data-motivo-parte data-otro="motivoSinTrabajosOtro" data-campo="motivoSinTrabajos"><option value="Lluvia" selected></option></select>
    <select data-motivo-lista="trabajos.0" data-otro="motivoNoRealizadoOtro" data-campo="motivoNoRealizado"><option value="Lluvia" selected></option></select>
    <select data-motivo="trabajos.0"><option value="Otro motivo" selected></option></select>
    <select data-aparato="0"><option value="__otro" selected></option></select>
    <select data-maqher><option value="otro" selected></option></select>
    <select data-producto="0"><option value="otro" selected></option></select>`;
  const escritos = `<input data-bind="observaciones" value="escrito"><input data-aparato-txt="0" value="escrito">
    <input id="buscar-caso" data-bind="trabajos.0.referencia.codigo" value="escrito"><input id="buscar-sios" data-nombre="buscar-sios" value="9000">`;
  return { clics, cambios, escritos };
}
prueba('eventos: ningún botón ni campo cambia un parte enviado', async () => {
  const { f, m, errores } = await appEnMarco();
  const ev = await moduloDelMarco('./js/eventos.js');
  // Un guardado diferido (500 ms) de la prueba anterior no puede caer sobre el parte enviado de esta:
  // se deja pasar antes de abrir ninguno (sin parte abierto, guardarYa no hace nada).
  m.estado.parte = null;
  await new Promise((r) => setTimeout(r, 700));
  f.contentWindow.confirm = () => true;
  const malos = [];
  const casos = [['INFRA', () => ej.parteInfra()], ['SUPER', () => ej.parteSuper()], ['maquinaria de vía', () => ej.parteMaqVia()],
    ['locomotora', () => ej.parteLoco()], ['dresina', () => ej.parteLoco('dresina')], ['HERBICIDA', () => ej.parteHerbicida()], ['INCIDENCIA', () => ej.hojaIncidencia()]];
  for (const [nombre, crear] of casos) {
    const p = { ...crear(), id: crypto.randomUUID(), estado: 'enviado', recibido: '2026-10-14T10:05:00+02:00' };
    for (const x of [...p.trabajos.flatMap((t) => t.fotos), ...(p.formato1 || [])]) await db.putFoto({ id: x.id, parteId: p.id, blob: await jpeg() });
    await db.putParte(p);
    const foto = JSON.stringify(p);
    const { clics, cambios, escritos } = tocarTodo(p, ev.ACCIONES_BORRADOR);
    const probar = async (que, html, hacer) => {
      Object.assign(m.estado, { vista: 'envio', parte: p, trabajoIdx: 0, perfil: perfilConToken(), config: ej.config, errores: [] });
      const caja = m.app.ownerDocument.createElement('div');
      caja.innerHTML = html;
      m.app.append(caja);
      try { hacer(caja.firstElementChild); } catch { /* un elemento de prueba incompleto puede dar error: lo que importa es el parte */ }
      await new Promise((r) => setTimeout(r, 60));
      caja.remove();
      // Una sincronización de una prueba anterior puede acabar ahora y recargar el parte abierto desde la base
      // de datos (refrescarVista): es otro objeto con el mismo id. Eso no es cambiarlo: se mira su contenido.
      const abierto = m.estado.parte;
      const recargado = abierto && abierto !== p && abierto.id === p.id;
      const ahora = abierto === p ? JSON.stringify(p)
        : recargado ? (JSON.stringify(abierto) === foto ? JSON.stringify(p) : 'el parte recargado no es igual que el enviado')
          : 'el parte abierto ha cambiado por otro';
      if (ahora !== foto) {
        const antes = JSON.parse(foto);
        const campos = abierto === p ? Object.keys({ ...antes, ...p }).filter((k) => JSON.stringify(p[k]) !== JSON.stringify(antes[k])) : [];
        malos.push(`${nombre} · ${que}${campos.length ? ` (cambia: ${campos.join(', ')})` : ''}`);
      }
      Object.assign(p, JSON.parse(foto));
      for (const k of Object.keys(p)) if (!(k in JSON.parse(foto))) delete p[k];
    };
    try {
      for (const b of clics) await probar(b.match(/data-action="([^"]+)"/)[1], b, (el) => el.click());
      const tmp = m.app.ownerDocument.createElement('div');
      tmp.innerHTML = cambios;
      for (const el of [...tmp.children]) await probar(`cambiar ${el.outerHTML.match(/data-[\w-]+/)[0]}`, el.outerHTML, (x) => x.dispatchEvent(new Event('change', { bubbles: true })));
      tmp.innerHTML = escritos;
      for (const el of [...tmp.children]) await probar(`escribir ${el.outerHTML.match(/data-[\w-]+/)[0]}`, el.outerHTML, (x) => x.dispatchEvent(new Event('input', { bubbles: true })));
      const g = await db.getParte(p.id);
      if (!g) malos.push(`${nombre} · el parte enviado se ha borrado del móvil`);
      else if (g.estado !== 'enviado') malos.push(`${nombre} · el parte guardado ha pasado a «${g.estado}»`);
    } finally {
      await descartarDelMovil(p.id);
    }
  }
  m.estado.parte = null;
  m.estado.vista = 'inicio';
  await new Promise((r) => setTimeout(r, 300));
  errores.splice(0);   // los elementos de prueba incompletos dejan errores que no son de la app
  igual(malos, [], 'han cambiado un parte enviado');
  // Y al revés: en un borrador, los mismos botones y campos sí lo cambian.
  const b = { ...borrador(ej.parteInfra()), id: crypto.randomUUID() };
  Object.assign(m.estado, { vista: 'parte', parte: b, trabajoIdx: 0, perfil: perfilConToken(), config: ej.config, errores: [] });
  // Cada uno en su caja: un botón repinta la pantalla y se llevaría los demás.
  const hacer = async (html, fn) => {
    const caja = m.app.ownerDocument.createElement('div');
    caja.innerHTML = html;
    m.app.append(caja);
    fn(caja.firstElementChild);
    await new Promise((r) => setTimeout(r, 60));
    caja.remove();
  };
  try {
    await hacer('<button data-action="nuevo-equipo" data-lista="vehiculos"></button>', (x) => x.click());
    await hacer('<input data-bind="observaciones" value="cambiado">', (x) => x.dispatchEvent(new Event('change', { bubbles: true })));
    await hacer('<input type="checkbox" data-medida="Batefuegos" checked>', (x) => x.dispatchEvent(new Event('change', { bubbles: true })));
    await hacer('<input data-aparato-txt="0" value="Desvío 1">', (x) => x.dispatchEvent(new Event('input', { bubbles: true })));
    igual([b.vehiculos.length, b.observaciones, b.medidas.includes('Batefuegos'), b.trabajos[0].aparato],
      [2, 'cambiado', true, 'Desvío 1'], 'un borrador sí se puede cambiar (botón, campo, casilla y texto)');
  } finally {
    m.estado.parte = null;
    m.estado.vista = 'inicio';
    await descartarDelMovil(b.id);
  }
});

// ---------- partes fósiles (guardados por versiones antiguas, ver fosiles.js) ----------
// Cada caso se prueba aparte y se apuntan todos los que fallan, para ver de una vez qué versión rompe qué.

async function cadaFosil(fn) {
  const malos = [];
  for (const x of fosiles.todos()) {
    try { await fn(x); } catch (e) { malos.push(`${x.nombre} de la ${x.v}: ${e.message}`); }
  }
  if (malos.length) throw new Error(`${malos.length} fallo(s):\n  ${malos.join('\n  ')}`);
}
const validarCualquiera = (p) => (p.tipo !== 'MAQUINARIA' ? val.validar(p) : p.subtipo === 'via' ? val.validarMaq(p) : val.validarLD(p));

prueba('fósiles: PDF y Datos_ de los partes cerrados de cada versión', async () => {
  const foto = await jpeg();
  const leer = async () => foto;
  await cadaFosil(async ({ p }) => {
    const pdf = await generarPDF(p, ej.config, 'prueba', leer);
    igual(await pdf.slice(0, 5).text(), '%PDF-', 'cabecera del PDF');
    const r = await prepararEnvio(p, ej.config, leer, 'prueba');
    const datos = JSON.parse(await r.archivos[1].text());
    igual([datos.ref, datos.carpeta], [p.ref, carpetaDestino(p)], 'Datos_');
    cierto(r.asunto.startsWith('PARTE LAV · '), 'asunto');
  });
});

prueba('fósiles: los borradores de cada versión se validan y se repiten sin error', async () => {
  const lista = modelo.MEDIDAS_PROVISIONALES;
  await cadaFosil(async ({ p }) => {
    const b = modelo.migrarParte(borrador(p));
    cierto(Array.isArray(validarCualquiera(b)), 'validar');
    if (p.tipo === 'MAQUINARIA') return;
    const copiables = modelo.apartadosCopiables(p, 'Ana Prueba', lista);
    const nuevo = {
      ...ej.parteSuper(), tipo: p.tipo, ref: 'X-1', estado: 'borrador', personal: [], trabajos: [], formato1: [],
      usaMaquinaria: null, maquinas: [], usaVehiculos: null, vehiculos: [], usaExtras: null, extras: [],
      medidas: [], medidasOtrasSi: false, medidasOtras: '', antiincendios: '', observaciones: '',
    };
    const q = modelo.repetirParte(nuevo, p, copiables.map((c) => c.clave), lista);
    cierto(Array.isArray(q.maquinas) && Array.isArray(q.vehiculos) && Array.isArray(q.medidas), 'repetir deja un parte completo');
  });
});

prueba('fósiles: migrarParte pone al día los borradores y no cambia lo que se ve de los cerrados', async () => {
  // Un borrador de la 0.5.0: los vehículos estaban en «usaMaquinaria» y las medidas eran texto.
  const b = modelo.migrarParte(borrador(fosiles.fosil(ej.parteInfra(), '0.5.0')));
  igual([b.esquema, b.version, b.usaMaquinaria, b.usaVehiculos, b.maquinas, b.vehiculos.length], [modelo.ESQUEMA, 1, null, true, [], 1], 'maquinaria y vehículos (y «version», la del Datos_, no cambia)');
  igual([b.medidas, b.medidasOtrasSi, b.medidasOtras], [[], true, 'Extintor en el vehículo'], 'medidas');
  igual([b.usaExtras, b.extras, b.formato1], [null, [], []], 'horas extra y formato 1');
  const t = b.trabajos[0];
  igual([t.aparato, t.horaInicio, t.horaFin, t.tipoCoste, t.noRealizado, t.motivoNoRealizado, t.sinFotos, t.motivoSinFotos],
    ['', '', '', '', false, '', false, ''], 'campos nuevos del trabajo');
  igual(t.plan, [], 'plan del planificador (esquema 4): lista vacía');
  igual(t.telefonema, { numero: '11', hora: '08:05', salida: '' }, 'el telefonema antiguo { numero, hora } gana «salida» y conserva la hora');
  // Dos veces da lo mismo que una.
  const otra = JSON.stringify(b);
  igual(JSON.stringify(modelo.migrarParte(b)), otra, 'migrar dos veces no cambia nada');
  // Un borrador actual no cambia.
  const actual = borrador(ej.parteInfra());
  actual.esquema = modelo.ESQUEMA;
  const antesActual = JSON.stringify(actual);
  igual(JSON.stringify(modelo.migrarParte(actual)), antesActual, 'un borrador actual no cambia');
  // Cerrado de la 0.5.0: no se le añade «maquinas» (su PDF sale con la tabla única de antes) ni nada que cambie el PDF.
  const c = fosiles.fosil(ej.parteInfra(), '0.5.0');
  const antesC = structuredClone(c);
  const mc = modelo.migrarParte(c);
  cierto(!('maquinas' in mc) && !('medidas' in mc) && mc.usaMaquinaria === antesC.usaMaquinaria, 'un cerrado antiguo conserva su forma');
  igual(mc.trabajos[0].telefonema, antesC.trabajos[0].telefonema, 'ni su telefonema');
  igual(JSON.stringify(mc), JSON.stringify(antesC), 'un cerrado no cambia en nada');
  // Un borrador de hoy sin «esquema» (creado antes de la 0.27.0) se queda igual, solo con el número.
  const sinNumero = borrador(ej.parteSuper());
  for (const x of sinNumero.trabajos) Object.assign(x, { noRealizado: false, motivoNoRealizado: '', sinFotos: false, motivoSinFotos: '' });
  const sinNumeroAntes = JSON.stringify({ ...sinNumero, esquema: modelo.ESQUEMA });
  igual(JSON.stringify(modelo.migrarParte(sinNumero)), sinNumeroAntes, 'un borrador de la 0.26 solo gana «esquema»');
  // «esquema» no sale en el Datos_ (es solo del móvil); «version» sí, como siempre.
  const foto = await jpeg();
  const r = await prepararEnvio({ ...ej.parteInfra(), esquema: modelo.ESQUEMA }, ej.config, async () => foto, 'prueba');
  const datos = JSON.parse(await r.archivos[1].text());
  cierto(!('esquema' in datos) && datos.version === 1, 'Datos_ sin «esquema» y con version 1');
  // Lo que no es un parte se devuelve tal cual.
  igual([modelo.migrarParte(null), modelo.migrarParte(undefined)], [null, undefined]);
});

prueba('fósiles: la base de datos entrega los borradores ya migrados', async () => {
  const p = borrador(fosiles.fosil(ej.parteSuper(), '0.5.0'));
  await db.putParte(p);
  try {
    const g = await db.getParte(p.id);
    igual([g.esquema, Array.isArray(g.maquinas), Array.isArray(g.medidas)], [modelo.ESQUEMA, true, true], 'getParte');
    const l = (await db.listarPartes()).find((x) => x.id === p.id);
    igual([l.esquema, Array.isArray(l.maquinas)], [modelo.ESQUEMA, true], 'listarPartes');
  } finally {
    await db.borrarParte(p.id);
  }
});

prueba('fósiles: pantallas de inicio, parte, trabajos y envío de cada versión', async () => {
  await pantalla((e) => { e.lista = fosiles.todos().map((x) => x.p); }, 'Partes LAV');
  await cadaFosil(async ({ p }) => {
    // Lo que hace la app al leerlo de la base de datos.
    const b = modelo.migrarParte(borrador(structuredClone(p)));
    await pantalla((e) => { e.vista = 'parte'; e.parte = b; }, p.ref);
    for (let i = 0; i < (b.trabajos || []).length; i++) {
      await pantalla((e) => { e.vista = 'trabajo'; e.parte = b; e.trabajoIdx = i; }, `Trabajo ${i + 1}`);
    }
    if (b.tipo !== 'MAQUINARIA') await pantalla((e) => { e.vista = 'parte'; e.parte = b; e.preguntaExtras = true; });
    await pantalla((e) => { e.vista = 'envio'; e.parte = modelo.migrarParte(structuredClone(p)); }, 'Cerrado · falta enviarlo');
    const enviado = { ...structuredClone(p), estado: 'enviado', recibido: '2026-10-14T10:05:00+02:00' };
    await pantalla((e) => { e.vista = 'envio'; e.parte = modelo.migrarParte(enviado); }, 'Recibido en la oficina', 'Corregir el parte');
  });
});

prueba('fósiles: Corregir un parte enviado de cada versión abre un borrador que se puede rellenar', async () => {
  const { f, m, errores } = await appEnMarco();
  f.contentWindow.confirm = () => true;
  await cadaFosil(async ({ p }) => {
    const original = { ...p, estado: 'enviado', recibido: '2026-10-14T10:05:00+02:00', envios: [{ fecha: '2026-10-14T10:04:00+02:00', recibido: '2026-10-14T10:05:00+02:00' }] };
    // Como abrirParteEnApp, pero sin pintarlo como borrador: un enviado se abre en la pantalla de envío.
    for (const x of [...(original.trabajos || []).flatMap((t) => t.fotos), ...(original.formato1 || [])]) await db.putFoto({ id: x.id, parteId: original.id, blob: await jpeg() });
    await db.putParte(original);
    const leido = await db.getParte(original.id);
    await pantalla((e) => { e.vista = 'envio'; e.parte = leido; e.perfil = perfilConToken(); });
    let nuevoId = null;
    try {
      toca('[data-action="corregir"]');
      await esperar(() => m.estado.vista === 'parte' && m.estado.parte.id !== original.id, 'Corregir no abre la revisión nueva');
      nuevoId = m.estado.parte.id;
      const n = await db.getParte(nuevoId);
      igual([n.rev, n.estado, n.esquema], [2, 'borrador', modelo.ESQUEMA], 'revisión nueva migrada');
      cierto(Array.isArray(n.maquinas) && Array.isArray(n.medidas) && Array.isArray(n.extras), 'la revisión tiene los apartados de hoy');
      cierto(Array.isArray(validarCualquiera(n)), 'se puede validar');
      if (errores.length) throw new Error(`errores en la app: ${errores.splice(0).join(' | ')}`);
    } finally {
      await descartarDelMovil(original.id);
      if (nuevoId) await descartarDelMovil(nuevoId);
    }
  });
});

prueba('pantallas: envío', async () => {
  await pantalla((e) => { e.vista = 'envio'; e.parte = ej.parteInfra(); }, 'Cerrado · falta enviarlo');
  await pantalla((e) => { e.vista = 'envio'; e.parte = { ...ej.parteSuper(), estado: 'en-cola', errorEnvio: 'Sin cobertura' }; }, 'No se ha podido enviar');
  await pantalla((e) => { e.vista = 'envio'; e.parte = { ...ej.parteMaqVia(), estado: 'enviado', recibido: '2026-10-14T10:05:00+02:00' }; }, 'Recibido en la oficina');
  await pantalla((e) => { e.vista = 'envio'; e.perfil.token = ''; e.parte = ej.parteLoco('dresina'); }, 'Cómo enviarlo');
  const borradas = { ...ej.parteInfra(), estado: 'enviado', recibido: '2026-10-14T10:05:00+02:00', fotosBorradas: '2026-11-14T08:00:00+01:00' };
  await pantalla((e) => { e.vista = 'envio'; e.parte = borradas; }, 'Recibido en la oficina', 'Las fotos se borraron de este móvil', 'Corregir el parte');
  await pantalla((e) => { e.vista = 'envio'; e.perfil.token = ''; e.parte = borradas; e.envio = { listo: true }; }, 'Las fotos se borraron de este móvil');
  cierto(!marco.m.app.querySelector('[data-action="enviar"]') && marco.m.app.querySelector('[data-action="ver-pdf"]'),
    'sin fotos no se ofrece volver a mandarlo por Gmail, pero sí ver el PDF');
  marco.f.remove();
  marco = null;
});

// ---------- política de seguridad (CSP) ----------

prueba('index.html: lleva la política de seguridad, sin scripts ni estilos en línea', async () => {
  const html = await fetch('../index.html', { cache: 'no-store' }).then((r) => r.text());
  const csp = (/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(html) || [])[1] || '';
  cierto(csp, 'falta la meta Content-Security-Policy');
  cierto(html.indexOf('Content-Security-Policy') < html.indexOf('<script'), 'la política va antes que cualquier script');
  const dir = (n) => (new RegExp(`(?:^|;\\s*)${n} ([^;]*)`).exec(csp) || [])[1] || '';
  cierto(dir('default-src') === "'self'", 'default-src');
  cierto(/^'self' https:\/\/cdnjs\.cloudflare\.com/.test(dir('script-src')) && !/'unsafe-inline'/.test(csp), 'script-src sin unsafe-inline');
  cierto(dir('connect-src').includes(new URL(SERVIDOR_URL).origin), 'connect-src deja hablar con el servidor');
  cierto(dir('base-uri') === "'self'" && dir('form-action') === "'none'", 'base-uri y form-action');
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
  cierto(scripts.length >= 2, 'faltan scripts');
  for (const [, atributos, cuerpo] of scripts) cierto(/\bsrc=/.test(atributos) && !cuerpo.trim(), 'script en línea: ' + cuerpo.trim().slice(0, 40));
  cierto(!/\sstyle=|<style\b|\son[a-z]+=/i.test(html), 'estilo o evento en línea');
});

// ---------- la app arranca ----------

prueba('la app carga sin errores', () => new Promise((res, rej) => {
  const f = document.createElement('iframe');
  f.style.cssText = 'width:400px;height:700px;border:1px solid #ccc';
  const errores = [];
  f.onload = () => {
    f.contentWindow.addEventListener('error', (e) => errores.push(e.message));
    f.contentWindow.addEventListener('unhandledrejection', (e) => errores.push(String(e.reason)));
    const inicio = Date.now();
    const mirar = async () => {
      const app = f.contentDocument.getElementById('app');
      if (errores.length) return rej(new Error('errores: ' + errores.join(' | ')));
      if (app && app.innerHTML.length > 100) {
        // Que el service worker de la app no se quede sirviendo copias viejas en este navegador.
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
        f.remove();
        return res();
      }
      if (Date.now() - inicio > 10000) return rej(new Error('la pantalla sigue vacía tras 10 s'));
      setTimeout(mirar, 200);
    };
    mirar();
  };
  f.src = '../index.html';
  document.body.append(f);
}));

// ---------- incidencias en la app ----------

const incMod = () => import('../js/incidencias.js');

prueba('incidencias: la hoja completa se puede enviar y cada dato que falta se dice', async () => {
  const inc = await incMod();
  for (const tipo of ['INFRA', 'SUPER']) igual(inc.faltasIncidencia(ej.hojaIncidencia(tipo)), [], `${tipo} completa`);
  const sin = (tipo, fn) => { const p = ej.hojaIncidencia(tipo); fn(p, p.incidencia, p.incidencia.fijos, p.visita); return inc.faltasIncidencia(p); };
  const casos = [
    ['INFRA', (p, i) => { i.numero = ' '; }, 'Nº de incidencia'],
    ['INFRA', (p, i) => { i.numero = '30/01'; }, 'Nº de incidencia: solo cifras, letras y guiones'],
    ['INFRA', (p, i) => { i.anio = '26'; }, 'Año (4 cifras)'],
    ['INFRA', (p, i, f) => { f.avisa = 'otro'; f.avisaOtro = ''; }, 'Quién avisa'],
    ['INFRA', (p, i, f) => { f.pkFin = ''; }, 'PK inicio y final'],
    ['INFRA', (p, i, f) => { f.clases = { cerramiento: false }; }, 'Tipo de incidencia'],
    ['INFRA', (p, i, f, v) => { v.puntos = [{ pk: '', via: '1', txt: 'x' }]; }, 'PK del punto 1'],
    ['SUPER', (p, i, f) => { f.estacion = ''; }, 'Estación'],
    ['SUPER', (p, i, f, v) => { f.clases = {}; v.causa = {}; v.otras = ''; }, 'Tipo de avería o causa'],
    ['SUPER', (p, i, f, v) => { v.inicio = ''; }, 'Hora de inicio de la reparación'],
    ['SUPER', (p, i, f, v) => { v.llegada = '25:00'; }, 'Hora de llegada'],
    ['SUPER', (p) => { p.personal = []; }, 'Personas que intervienen'],
    ['INFRA', (p) => { p.trabajos[0].fotos = p.trabajos[0].fotos.filter((x) => x.fase !== 'antes'); }, 'Foto de antes'],
    ['INFRA', (p) => { p.trabajos[0].fotos.find((x) => x.fase === 'despues').fase = 'impsondeo'; }, 'Foto de después'],
    ['INFRA', (p, i, f, v) => { v.estado = ''; }, 'Cerrada o sigue abierta'],
    ['INFRA', (p, i, f, v) => { v.estado = 'abierta'; v.pendiente = ' '; }, 'Qué queda pendiente'],
  ];
  for (const [tipo, fn, falta] of casos) igual(sin(tipo, fn), [falta], falta);
  igual(sin('SUPER', (p, i, f, v) => { f.clases = {}; v.causa = {}; v.sinAveria = true; }), [], 'sin avería no pide causa');
});

prueba('incidencias: minutos, días, nº de visita, revisión y número repetido', async () => {
  const inc = await incMod();
  igual([inc.minutos('22:45', '23:10'), inc.minutos('23:10', '00:50'), inc.minutos('', '10:00')], [25, 100, null]);
  cierto(inc.duracion({ comunicacion: '22:45', llegada: '23:10', fin: '00:50' }).endsWith('(acaba al día siguiente)'));
  const d = (fecha) => inc.diasAbierta({ fijos: { fecha } }, '2026-03-30');   // con un cambio de hora en medio
  igual([d('2026-03-30'), d('2026-03-29'), d('2026-03-24'), d('2026-04-02')], ['abierta hoy', 'abierta desde ayer', 'abierta hace 6 días', 'abierta hoy']);
  const hoja = { ...ej.hojaIncidencia(), estado: 'enviado' };
  const lista = [{ id: hoja.incidencia.id, numero: '3001', anio: '2026', visitas: [{ id: hoja.visita.id, n: 1, rev: 3 }] }];
  igual(inc.siguienteVisita(lista, [], hoja.incidencia.id), 2);
  hoja.visita.n = 4;
  igual(inc.siguienteVisita(lista, [hoja], hoja.incidencia.id), 5, 'cuenta la enviada desde este móvil que aún no está en la lista');
  igual(inc.siguienteVisita(lista, [borrador(hoja)], hoja.incidencia.id), 2, 'un borrador no gasta número');
  igual(inc.siguienteVisita([], [], 'otra'), 1);
  igual(inc.siguienteRev(lista, [hoja], hoja.visita.id), 4, 'más que la del servidor y las del móvil');
  igual(inc.mismoNumero(lista, { numero: ' 3001 ', anio: '2026', id: 'x' }).length, 1);
  igual([inc.mismoNumero(lista, { numero: '3001', anio: '2025', id: 'x' }).length, inc.mismoNumero(lista, { numero: '', anio: '2026', id: 'x' }).length,
    inc.mismoNumero(lista, { numero: '3001', anio: '2026', id: hoja.incidencia.id }).length], [0, 0, 0], 'otro año, sin número y ella misma');
});

prueba('incidencias: lo que se manda no lleva lo desmarcado y una corrección conserva su carpeta', async () => {
  const inc = await incMod();
  const p = ej.hojaIncidencia('INFRA');
  p.incidencia.fijos.avisa = 'crc';
  p.incidencia.fijos.avisaOtro = 'se escribió antes';
  p.visita.pendiente = 'se escribió antes';
  p.visita.banda = true;
  p.visita.material.poste = { si: false, cant: '4' };
  p.visita.material.tensor = { si: true, cant: '' };
  const d = inc.datosIncidencia(p);
  igual([d.incidencia.fijos.avisaOtro, d.visita.pendiente, d.visita.banda], ['', '', false], 'cerrada y CRC');
  igual(d.visita.material, { colocada: '50x50', tensor: 'X' });
  igual([d.visita.fotos, d.visita.impresos], [{ antes: 1, durante: 0, despues: 1 }, ['Sondeo']]);
  cierto(!('estacion' in d.incidencia.fijos) && !('causa' in d.visita) && !('corregida' in d.incidencia), 'solo lo de INFRA');
  p.incidencia.fijos.clases.cerramiento = false;
  igual(inc.datosIncidencia(p).visita.material, {}, 'sin cerramiento no hay material');
  const carpeta = inc.carpetaIncidencia(p);
  cierto(/^Incidencias\/2026\/3001_[0-9a-f]{4}\/V1_2026-10-14_0831_[0-9a-f]{4}$/.test(carpeta), carpeta);
  p.incidencia.carpeta = carpeta;
  p.fecha = '2026-10-15';
  p.visita.llegada = '09:00';
  igual(inc.carpetaIncidencia(p), carpeta);
  p.incidencia.editaFijos = true;
  p.incidencia.fijosAntes = JSON.stringify(p.incidencia.fijos);
  cierto(!('corregida' in inc.datosIncidencia(p).incidencia), 'abrir los datos sin cambiarlos no es corregir');
  p.incidencia.fijos.tramo = 'OTRO';
  igual(inc.datosIncidencia(p).incidencia.corregida, true);
});

/** Dibuja el PDF de una hoja y apunta qué se escribe, en qué página y si algo se sale por abajo. */
async function dibujoIncidencia(p, leerFoto = async () => jpeg()) {
  const J = window.jspdf.jsPDF;
  const r = { textos: [], imagenes: 0, fuera: [], paginas: 0, orientacion: '' };
  window.jspdf.jsPDF = function (o) {
    r.orientacion = o.orientation;
    const d = new J(o);
    const { text, addImage, rect } = d;
    const pag = () => d.getCurrentPageInfo().pageNumber;
    d.text = (t, x, y, ...z) => {
      const ls = [].concat(t).map(String);
      const fin = y + ls.length * d.getFontSize() * 0.3528 * 1.18;
      if (fin > 293 || x < 7 || x > 203) r.fuera.push(`texto «${ls[0]}» en ${x},${fin}`);
      r.textos.push(...ls.map((s) => ({ s, pag: pag() })));
      return text.call(d, t, x, y, ...z);
    };
    d.rect = (x, y, w, h, ...z) => { if (y + h > 285.5 || x + w > 202.5) r.fuera.push(`caja en ${x},${y} de ${w}x${h}`); return rect.call(d, x, y, w, h, ...z); };
    d.addImage = (...a) => { r.imagenes++; if (a[3] + a[5] > 285) r.fuera.push('foto'); return addImage.apply(d, a); };
    const output = d.output;
    d.output = (...a) => { r.paginas = d.getNumberOfPages(); return output.apply(d, a); };
    return d;
  };
  try { r.pdf = await generarPDF(p, ej.config, 'prueba', leerFoto); } finally { window.jspdf.jsPDF = J; }
  r.texto = r.textos.map((x) => x.s).join('\n');
  return r;
}

prueba('incidencias: PDF de INFRA y de SUPER: una hoja vertical con sus datos y las firmas vacías, y las fotos detrás', async () => {
  const infraHoja = ej.hojaIncidencia('INFRA');
  infraHoja.visita.puntos = [{ pk: '100+010', via: '1', txt: 'Se cose la malla' }];
  const superHoja = ej.hojaIncidencia('SUPER');
  Object.assign(superHoja.visita, { llegada: '23:10', inicio: '23:20', fin: '00:50', estado: 'abierta', pendiente: 'Cambiar la biela', banda: true, temp: '21', accionamientos: { 3: true } });
  superHoja.rev = 2;
  superHoja.rectificaA = { rev: 1 };
  const casos = [
    [infraHoja, ['PARTE DE INCIDENCIAS DE INFRA', '3001 / 2026', 'TRAMO-A', '100+000', 'Logística', '50x50', '100+010', 'Se cose la malla', 'Se repara el vallado',
      'INCIDENCIA CERRADA', 'Encargado de Infraestructura', 'Jefe de Obra', 'Sin restricciones', '16 / 89 min', 'Ana Prueba']],
    [superHoja, ['PARTE DE INCIDENCIAS DE SUPER', 'Estación prueba', 'S1 PRU 1', 'Mecánica', 'SIGUE ABIERTA · PASA A BANDA', 'Queda pendiente: Cambiar la biela',
      'Revisión 2', 'Encargado de Desvíos', '15/10/2026', 'Número de accionamiento', 'Tirante de mando']],
  ];
  for (const [p, esperados] of casos) {
    const r = await dibujoIncidencia(p);
    igual(await r.pdf.slice(0, 5).text(), '%PDF-');
    igual([r.orientacion, r.fuera], ['portrait', []], p.incidencia.tipo);
    for (const t of esperados) cierto(r.texto.includes(t), `${p.incidencia.tipo}: falta «${t}»`);
    cierto(!r.texto.includes('PROVISIONAL'), 'ya no es el provisional');
    // Hoja, fotos (antes y después) y el impreso en su propia página para que se lea.
    igual([r.paginas, r.imagenes], [3, 3], `${p.incidencia.tipo}: páginas y fotos`);
    igual(r.textos.filter((x) => x.s.includes('Jefe de Obra')).map((x) => x.pag), [1], 'las firmas, en la primera hoja');
    cierto(r.texto.includes('página 3 de 3'), 'pie');
  }
  igual((await dibujoIncidencia(infraHoja, null)).paginas, 1, 'sin las fotos en el móvil, solo la hoja');
  // Con cualquier largo de texto, las firmas no se quedan solas en una hoja: debajo de las observaciones.
  for (const tipo of ['INFRA', 'SUPER']) {
    for (let n = 0; n < 60; n++) {
      const p = ej.hojaIncidencia(tipo);
      Object.assign(p.visita, { medidas: 'Se repara el vallado\n'.repeat(n + 1).trim(), obs: 'nota\n'.repeat(n % 5).trim(), ru: String(n), puntos: tipo === 'INFRA' && n % 3 === 0 ? [{ pk: '100+010', via: '1', txt: 'punto' }] : [] });
      const r = await dibujoIncidencia(p, null);
      const pag = (t) => r.textos.find((x) => x.s === t).pag;
      igual([r.fuera, pag('Jefe de Obra') - pag('Observaciones')], [[], 0], `${tipo} con ${n + 1} líneas`);
      if (n < 10) igual(r.paginas, 1, `${tipo} con ${n + 1} líneas cabe en una hoja`);
    }
  }
});

prueba('incidencias: PDF con textos largos, muchos puntos, mucha gente y muchas fotos: no se corta ni se pierde nada', async () => {
  for (const tipo of ['INFRA', 'SUPER']) {
    const p = ej.hojaIncidencia(tipo);
    const palabras = (letra, n) => Array.from({ length: n }, (_, k) => `${letra}${k}z`);
    const listas = { m: palabras('m', 1500), o: palabras('o', 700), q: palabras('q', 300), t: tipo === 'INFRA' ? palabras('t', 1200) : [] };
    Object.assign(p.visita, { medidas: listas.m.join(' '), obs: listas.o.join(' '), estado: 'abierta', pendiente: listas.q.join(' ') });
    if (tipo === 'INFRA') p.visita.puntos = [{ pk: '100+000', via: '1', txt: listas.t.join(' ') }, ...Array.from({ length: 60 }, (_, k) => ({ pk: `100+${100 + k}`, via: '1', txt: `punto${k}z` }))];
    p.personal = Array.from({ length: 22 }, (_, k) => ({ ...p.personal[0], nombre: `Persona Prueba ${k}z` }));
    p.trabajos[0].fotos = Array.from({ length: 13 }, (_, k) => ({ ...p.trabajos[0].fotos[0], id: `f${k}`, fase: k % 2 ? 'antes' : 'despues' }));
    const r = await dibujoIncidencia(p);
    igual(r.fuera, [], `${tipo}: nada se sale de la página`);
    igual(r.imagenes, 13);
    const salen = r.texto.split(/\s+/);
    for (const l of Object.values(listas)) {
      const letra = l[0] && l[0][0];
      if (letra) igual(salen.filter((x) => new RegExp(`^${letra}\\d+z$`).test(x)), l, `${tipo}: texto entero, en orden y sin repetir`);
    }
    if (tipo === 'INFRA') for (let k = 0; k < 60; k++) cierto(salen.includes(`punto${k}z`), `punto ${k}`);
    for (let k = 0; k < 22; k++) cierto(r.texto.includes(`Prueba ${k}z`), `persona ${k}`);
    for (let k = 1; k <= r.paginas; k++) cierto(r.textos.some((x) => x.pag === k && x.s.includes('PARTE DE INCIDENCIAS')), `la página ${k} lleva la cabecera`);
    igual(r.textos.filter((x) => x.s.includes('Jefe de Obra')).length, 1, 'una sola firma');
  }
});

prueba('incidencias: el servidor admite los adjuntos de la app (INFRA y SUPER)', async () => {
  const E = await servidorIncidencias();
  const foto = await jpeg();
  for (const tipo of ['INFRA', 'SUPER']) {
    const p = ej.hojaIncidencia(tipo);
    p.incidencia.numero = tipo === 'INFRA' ? '3001' : '3002';
    const r = await prepararEnvio(p, ej.config, async () => foto, 'prueba');
    const archivos = await archivosParaServidor(r);
    const res = E.post(E.parte({ ref: p.ref, asunto: r.asunto, cuerpo: r.cuerpo, archivos }));
    igual(res.ok, true, `${tipo}: ${res.error}`);
    igual(JSON.parse(archivos[2].texto).fotos.map((x) => x.archivo), ['T1_antes_1.jpg', 'T1_despues_1.jpg', 'T1_impreso_1.jpg'], tipo);
    const i = E.una(p.incidencia.id);
    igual([i.numero, i.tipo, i.estado, i.visitas[0].n, i.visitas[0].mia], [p.incidencia.numero, tipo, 'cerrada', 1, true], tipo);
  }
  igual((await prepararEnvio(ej.hojaIncidencia(), ej.config, async () => foto, 'x')).asunto, 'PARTE LAV · INCIDENCIA 3001/2026 · visita 1 · CERRADA');
});

prueba('incidencias: lista guardada: se conserva sin cobertura, se borra si la cuenta ya no las ve y no se mezcla de sesión', async () => {
  const { descargarIncidencias, CLAVE_INCIDENCIAS } = await incMod();
  const antes = await db.kvGet(CLAVE_INCIDENCIAS);
  const si = { incidencias: { visible: true } };
  const perfil = { token: 't' };
  const llega = async () => ({ oficina: false, incidencias: [{ id: 'a' }] });
  try {
    let r = await descargarIncidencias(si, perfil, { pedir: llega });
    igual([r.alDia, r.lista.incidencias.length], [true, 1]);
    r = await descargarIncidencias(si, perfil, { pedir: async () => { throw new Error('sin red'); } });
    igual([r.alDia, r.lista.incidencias.length], [false, 1], 'sin cobertura');
    r = await descargarIncidencias(si, perfil, { pedir: async () => ({ incidencias: [] }), vigente: () => false });
    igual((await db.kvGet(CLAVE_INCIDENCIAS)).incidencias.length, 1, 'otra sesión: no se guarda');
    r = await descargarIncidencias({}, perfil, { pedir: llega });
    igual([r.lista, await db.kvGet(CLAVE_INCIDENCIAS)], [null, null], 'servidor antiguo o apagadas');
  } finally {
    await db.kvSet(CLAVE_INCIDENCIAS, antes ?? null);
  }
});

prueba('incidencias: una hoja en borrador se completa al migrar, se vuelve a ella tras el PIN y admite fotos compartidas', async () => {
  const p = borrador(ej.hojaIncidencia());
  p.esquema = 6;
  delete p.visita.banda;
  delete p.incidencia.fijos.claseTxt;
  const m = modelo.migrarParte(p);
  igual([m.esquema, m.visita.banda, m.incidencia.fijos.claseTxt, m.visita.medidas], [modelo.ESQUEMA, false, '', 'Se repara el vallado']);
  const otra = JSON.stringify(m);
  igual(JSON.stringify(modelo.migrarParte({ ...m, esquema: 6 })), otra, 'repetible');
  igual(modelo.volverA({ parteId: p.id, vista: 'incidencia', trabajoIdx: 0, hora: 1000 }, p, 2000), { vista: 'incidencia', trabajoIdx: 0 });
  const { destinosFotos } = await import('../js/compartidas.js');
  const [d] = destinosFotos([p]);
  igual([d.ti, d.referencia, d.fases.map((f) => f[0])], [0, 'Incidencia 3001', ['antes', 'durante', 'despues', 'impsondeo', 'impdesvio', 'impcomprob', 'imptelefonema']]);
  p.trabajos[0].referencia.codigo = '';
  igual(destinosFotos([p])[0].referencia, 'Incidencia sin nº', 'sin número también se pueden poner fotos');
});

/** La app del marco contra el servidor simulado entero (Code.gs), con incidencias activadas. */
async function conIncidencias(fn, { oficina = false } = {}) {
  const { f, m, errores } = await appEnMarco();
  const E = await servidorIncidencias();
  if (oficina) E.ajuste('incidenciasOficina', 'ana@ejemplo.test');
  const real = f.contentWindow.fetch;
  const red = { hay: true, llamadas: [] };
  f.contentWindow.fetch = async (url, op) => {
    if (!String(url).startsWith(SERVIDOR_URL)) return real.call(f.contentWindow, url, op);
    if (!red.hay) throw new TypeError('sin red');
    const d = JSON.parse(op.body);
    red.llamadas.push(d);
    return respuesta(E.post(d));
  };
  const guardado = { perfil: await db.kvGet('perfil'), config: await db.kvGet('config'), incidencias: await db.kvGet('incidencias') };
  const cola = await db.listarSalida();
  for (const it of cola) await db.borrarSalida(it.id);
  const mias = new Set((await db.listarPartes()).map((p) => p.id));
  f.contentWindow.confirm = () => true;
  const perfil = { ...perfilEjemplo(), token: E.token };
  await db.kvSet('perfil', perfil);
  try {
    const config = { ...ej.config, incidencias: { activa: true, probador: false, visible: true, oficina } };
    await pantalla((e) => { e.perfil = perfil; e.config = config; });
    await fn({ E, m, f, red });
    if (errores.length) throw new Error('errores en la app: ' + errores.splice(0).join(' | '));
  } finally {
    f.contentWindow.fetch = real;
    m.estado.parte = null;
    m.estado.vista = 'inicio';
    await new Promise((r) => setTimeout(r, 700));   // que el guardado diferido no caiga sobre otra prueba
    for (const it of await db.listarSalida()) await db.borrarSalida(it.id);
    for (const p of await db.listarPartes()) if (p.tipo === 'INCIDENCIA' && !mias.has(p.id)) await descartarDelMovil(p.id);
    for (const it of cola) await db.putSalida(it);
    for (const [k, v] of Object.entries(guardado)) await db.kvSet(k, v ?? null);
    Object.assign(m.estado, { incidencias: null, incCapa: null, incSel: null });
  }
}

const campoInc = (que) => {
  const el = marco.m.app.querySelector(que);
  if (!el) throw new Error(`no está el campo «${que}» en «${marco.m.estado.vista}»`);
  return el;
};
/** Escribe como un dedo: input y, al salir, change. */
function escribe(que, valor) {
  const el = campoInc(que);
  el.value = valor;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}
const marca = (ruta, valor) => campoInc(valor == null ? `[data-bind="${ruta}"]` : `[data-bind="${ruta}"][value="${valor}"]`).click();
async function ponFoto(fase) {
  const antes = marco.m.estado.parte.trabajos[0].fotos.length;
  toca(`[data-action="foto"][data-fase="${fase}"][data-origen="camara"]`);
  const dt = new DataTransfer();
  dt.items.add(new File([await jpeg()], 'f.jpg', { type: 'image/jpeg' }));
  const el = campoInc('#in-camara');
  el.files = dt.files;
  el.dispatchEvent(new Event('change', { bubbles: true }));
  await esperar(() => marco.m.estado.parte.trabajos[0].fotos.length > antes && !marco.m.estado.procesando, `no entra la foto de ${fase}`);
}
function horasVisita(com, lleg, fin) {
  escribe('[data-hora="visita.comunicacion"]', com);
  escribe('[data-hora="visita.llegada"]', lleg);
  escribe('[data-hora="visita.fin"]', fin);
}
function restoVisita(medidas, estado) {
  escribe('[data-bind="visita.medidas"]', medidas);
  marca('visita.queda', 'Sin restricciones');
  marca('visita.solucion', 'Inspección visual');
  marca('visita.vehiculo.coche');
  marca('visita.estado', estado);
}
const enviada = () => esperar(() => marco.m.estado.vista === 'envio' && marco.m.estado.parte && marco.m.estado.parte.estado === 'enviado', 'la hoja no llega a la oficina');
const enLista = (cond, que) => esperar(() => marco.m.estado.incidencias && cond(marco.m.estado.incidencias.incidencias), que);
const textoApp = () => marco.m.app.textContent;

prueba('recorrido incidencia: nueva sin número, fotos, número, abierta, continuar, corregir datos fijos y cerrar', async () => {
  await conIncidencias(async ({ E, m, red }) => {
    toca('[data-action="inc-lista"]');
    await enLista((l) => l.length === 0, 'no baja la lista');
    toca('[data-action="inc-tipo"]');
    toca('[data-action="inc-nueva"][data-tipo="INFRA"]');
    await esperar(() => m.estado.vista === 'incidencia', 'no abre la hoja');
    cierto(!campoInc('#aviso-numero').hidden, 'avisa de que falta el nº');
    await ponFoto('antes');
    igual(m.estado.parte.trabajos[0].fotos[0].etiqueta, 'INCIDENCIA', 'sello sin número');
    // Salir y volver: el borrador sale en la lista y en Inicio, sin número.
    toca('[data-action="inc-lista"]');
    await esperar(() => m.estado.vista === 'incidencias', 'no sale');
    cierto(textoApp().includes('Falta el nº de incidencia'), 'borrador sin número en la lista');
    toca('[data-action="ir-inicio"]');
    await esperar(() => m.estado.vista === 'inicio', 'no va a Inicio');
    const hoja1 = m.estado.lista.find((x) => x.tipo === 'INCIDENCIA').id;
    cierto(textoApp().includes('Incidencias sin enviar') && textoApp().includes('1 sin enviar'), 'en su propio grupo de Inicio');
    igual(m.app.querySelectorAll(`[data-action="abrir"][data-id="${hoja1}"]`).length, 1, 'y no otra vez en Borradores');
    toca(`[data-action="abrir"][data-id="${hoja1}"]`);
    await esperar(() => m.estado.vista === 'incidencia', 'no vuelve a la hoja');
    // Datos fijos.
    escribe('[data-bind="incidencia.numero"]', '3001');
    marca('incidencia.fijos.avisa', 'crc');
    escribe('[data-hora="incidencia.fijos.hora"]', '814');
    igual(m.estado.parte.incidencia.fijos.hora, '08:14');
    escribe('[data-bind="incidencia.fijos.tramo"]', 'TRAMO-A');
    marca('incidencia.fijos.via', '1');
    for (const k of ['pkInicio', 'pkFin']) {
      escribe(`[data-pk="incidencia.fijos.${k}"][data-pk-parte="km"]`, '100');
      escribe(`[data-pk="incidencia.fijos.${k}"][data-pk-parte="m"]`, '20');
    }
    marca('incidencia.fijos.clases.cerramiento');
    marca('visita.material.colocada.si');
    escribe('[data-bind="visita.material.colocada.cant"]', '50x50');
    toca('[data-action="inc-punto"]');
    escribe('[data-pk="visita.puntos.0.pk"][data-pk-parte="km"]', '100');
    escribe('[data-pk="visita.puntos.0.pk"][data-pk-parte="m"]', '30');
    // Enviar con cosas por poner: lo dice y no envía.
    toca('[data-action="inc-enviar"]');
    await esperar(() => textoApp().includes('Para enviar falta'), 'no dice qué falta');
    cierto(textoApp().includes('Foto de después') && m.estado.parte.estado === 'borrador', 'sigue en borrador');
    horasVisita('0815', '0831', '0940');
    await esperar(() => campoInc('#duracion').textContent === 'Hasta llegar: 16 min · Trabajando: 69 min', 'no calcula los minutos');
    restoVisita('Se cose la malla', 'abierta');
    escribe('[data-bind="visita.pendiente"]', 'Falta un poste');
    marca('visita.banda');
    await ponFoto('despues');
    await ponFoto('impsondeo');
    await new Promise((r) => setTimeout(r, 20));
    igual(campoInc('#btn-enviar-inc').textContent, 'Enviar');
    toca('[data-action="inc-enviar"]');
    await enviada();
    igual(red.llamadas.filter((x) => x.accion === 'enviar').length, 1, 'un solo envío');
    await enLista((l) => l.length === 1, 'la lista no se actualiza al enviar');
    const id = m.estado.incidencias.incidencias[0].id;
    let i = E.una(id);
    igual([i.numero, i.estado, i.pendiente, i.banda, i.lugar], ['3001', 'abierta', 'Falta un poste', true, 'TRAMO-A · vía 1 · PK 100+020']);
    igual([i.visitas[0].material, i.visitas[0].puntos], [{ colocada: '50x50' }, [{ pk: '100+030', via: '', txt: '' }]]);

    // Continuar: datos fijos puestos, lo anterior solo para consultar.
    toca('[data-action="inc-lista"]');
    await esperar(() => m.estado.vista === 'incidencias', 'no vuelve a la lista');
    toca(`[data-action="inc-ver"][data-id="${id}"]`);
    await esperar(() => m.estado.vista === 'incidencia-ver', 'no abre la ficha');
    toca('[data-action="inc-continuar"]');
    toca('[data-action="inc-continuar"]');   // dos toques seguidos
    await esperar(() => m.estado.vista === 'incidencia', 'no abre la segunda hoja');
    await new Promise((r) => setTimeout(r, 100));
    igual((await db.listarPartes()).filter((x) => x.tipo === 'INCIDENCIA' && x.estado === 'borrador' && x.incidencia.id === id).length, 1, 'una sola hoja');
    const p2 = m.estado.parte;
    igual([p2.visita.n, p2.incidencia.nueva, p2.incidencia.fijos.tramo, p2.visita.medidas, p2.trabajos[0].fotos.length], [2, false, 'TRAMO-A', '', 0]);
    cierto(!m.app.querySelector('[data-bind="incidencia.numero"]') && textoApp().includes('Pendiente: Falta un poste'), 'datos fijos cerrados y pendiente a la vista');
    toca('[data-action="inc-anteriores"]');
    cierto(textoApp().includes('Se cose la malla'), 'lo que se hizo antes');
    toca('.hoja [data-action="inc-cerrar-capa"]');
    toca('[data-action="inc-editar-fijos"]');
    escribe('[data-bind="incidencia.fijos.tramo"]', 'TRAMO-B');
    horasVisita('1000', '1030', '1200');
    // La fecha de la visita es la de hoy, como la primera, y llega más tarde: manda ella.
    restoVisita('Se pone el poste', 'cerrada');
    await ponFoto('antes');
    await ponFoto('despues');
    toca('[data-action="inc-enviar"]');
    await enviada();
    i = E.una(id);
    igual([i.lugar.startsWith('TRAMO-B'), i.visitas.length, i.cambios.length], [true, 2, 1], 'datos corregidos y anotados');
    igual(i.visitas.map((v) => v.n).sort(), [1, 2]);
  });
});

prueba('recorrido incidencia: corregir una enviada, con la hoja en el móvil y sin ella', async () => {
  await conIncidencias(async ({ E, m, f }) => {
    const p = borrador(ej.hojaIncidencia('SUPER'));
    for (const x of p.trabajos[0].fotos) await db.putFoto({ id: x.id, parteId: p.id, blob: await jpeg() });
    await db.putParte(p);
    m.estado.parte = await db.getParte(p.id);
    await m.ir('incidencia');
    toca('[data-action="inc-enviar"]');
    await enviada();
    const visita = p.visita.id;
    const ver = async () => {
      await m.ir('incidencias');
      await enLista((l) => l.length === 1, 'no está en la lista');
      m.estado.incSel = p.incidencia.id;
      await m.ir('incidencia-ver');
      toca('[data-action="inc-corregir"]');
      await esperar(() => m.estado.vista === 'incidencia', 'no abre la corrección');
    };
    await ver();
    igual([m.estado.parte.rev, m.estado.parte.visita.id, m.estado.parte.trabajos[0].fotos.length], [2, visita, 3], 'misma visita, con sus fotos');
    escribe('[data-hora="visita.llegada"]', '0905');
    escribe('[data-bind="visita.medidas"]', 'Texto corregido');
    toca('[data-action="inc-enviar"]');
    await enviada();
    let i = E.una(p.incidencia.id);
    igual([i.visitas.length, i.visitas[0].rev, i.visitas[0].medidas, /_0831_/.test(i.visitas[0].carpeta)], [1, 2, 'Texto corregido', true], 'revisión 2 en su carpeta');
    // Otro móvil: aquí ya no está la hoja.
    for (const x of await db.listarPartes()) if (x.tipo === 'INCIDENCIA' && x.visita.id === visita) await descartarDelMovil(x.id);
    await ver();
    const c = m.estado.parte;
    igual([c.rev, c.visita.id, c.visita.medidas, c.visita.causa.mecanica, c.personal.map((x) => x.nombre), c.trabajos[0].fotos.length],
      [3, visita, 'Texto corregido', true, ['Ana Prueba', 'Luis Ejemplo'], 0], 'datos del servidor, sin fotos');
    await ponFoto('antes');
    await ponFoto('despues');
    toca('[data-action="inc-enviar"]');
    await enviada();
    i = E.una(p.incidencia.id);
    igual([i.visitas.length, i.visitas[0].rev, /_0831_/.test(i.visitas[0].carpeta)], [1, 3, true]);
    cierto(f, '');
  });
});

prueba('recorrido incidencia: nº repetido (es la misma / es otra), oficina y envío sin cobertura', async () => {
  await conIncidencias(async ({ E, m, red }) => {
    E.visita({ inc: idInc(1), numero: '3001', visita: { personal: ['Luis Ejemplo'] }, incidencia: { tipo: 'INFRA' } });
    const id = E.lista().incidencias[0].id;
    const hoja = async () => {
      const p = borrador(ej.hojaIncidencia('INFRA'));
      p.incidencia.numero = '';
      p.incidencia.anio = '2026';
      for (const x of p.trabajos[0].fotos) await db.putFoto({ id: x.id, parteId: p.id, blob: await jpeg() });
      await db.putParte(p);
      m.estado.parte = await db.getParte(p.id);
      await m.ir('incidencia');
      escribe('[data-bind="incidencia.numero"]', '3001');
      await esperar(() => m.estado.incCapa && m.estado.incCapa.c === 'repetida', 'no pregunta si es la misma');
      return p;
    };
    await m.ir('incidencias');
    await enLista((l) => l.length === 1, 'no baja la lista');
    await hoja();
    toca('[data-action="inc-es-misma"]');
    await esperar(() => !m.estado.incCapa && m.estado.parte.visita.n === 2, 'no pasa a ser la visita 2');
    igual([m.estado.parte.incidencia.id, m.estado.parte.visita.n, m.estado.parte.ref], [id, 2, 'INC-3001-V2'], 'pasa a ser la visita 2 de la que había');
    await hoja();
    toca('[data-action="inc-es-otra"]');
    await esperar(() => !m.estado.incCapa, 'no se cierra la pregunta');
    // Sin cobertura se queda en cola y sale después, una sola vez.
    red.hay = false;
    const otra = m.estado.parte.incidencia.id;
    toca('[data-action="inc-enviar"]');
    await esperar(() => m.estado.parte && m.estado.parte.estado === 'en-cola', 'no entra en la cola');
    cierto(!m.app.querySelector('[data-action="enviar-gmail"]'), 'sin Gmail: el servidor no se enteraría');
    await esperar(() => !textoApp().includes('Preparando…'), 'sigue preparando');
    red.hay = true;
    await new Promise((r) => setTimeout(r, 100));
    await m.sincronizar({ lista: false });
    await esperar(() => m.estado.parte && m.estado.parte.estado === 'enviado', 'no sale al volver la cobertura', 40000);
    igual([E.una(otra).numero, E.una(otra).repetida, E.lista().incidencias.length], ['3001', false, 2], 'otra incidencia con el mismo número, sin aviso de repetida');
    // La oficina cierra y reabre.
    m.estado.incSel = id;
    await m.ir('incidencias');
    await enLista((l) => l.length === 2, 'faltan incidencias');
    await m.ir('incidencia-ver');
    toca('[data-action="inc-oficina"]');
    await esperar(() => textoApp().includes('Reabrir incidencia'), 'no se cierra');
    igual(E.una(id).estado, 'cerrada');
    cierto(!m.app.querySelector('[data-action="inc-continuar"]'), 'cerrada: no se continúa');
    toca('[data-action="inc-oficina"]');
    await esperar(() => textoApp().includes('Cerrar incidencia'), 'no se reabre');
    igual(E.una(id).estado, 'abierta');
  }, { oficina: true });
});

prueba('incidencias: botón oculto si no toca, sin perder los borradores, y lo que escriben otros no se ejecuta', async () => {
  const p = borrador(ej.hojaIncidencia());
  await pantalla((e) => { e.perfil = perfilConToken(); e.lista = [p, ej.parteInfra()]; }, 'Incidencias sin enviar', '3001');
  cierto(!marco.m.app.querySelector('[data-action="inc-lista"]'), 'el botón sale sin permiso');
  const malo = '<img src=x onerror="window.pinchado=1">';
  const lista = { descargada: '2026-01-01T07:40:00+01:00', oficina: false, incidencias: [{
    id: 'x1', numero: malo, anio: '2026', tipo: 'INFRA', lugar: malo, fijos: { clases: {}, avisa: 'otro', avisaOtro: malo }, estado: 'abierta', pendiente: malo, banda: true,
    creada: '2026-01-01', cambiada: '2026-01-01', cambios: [{ fecha: '2026-01-01', quien: malo, que: malo }],
    visitas: [{ id: 'v1', n: 1, rev: 1, fecha: '2026-01-01', llegada: malo, medidas: malo, nombre: malo, recortada: true }] }] };
  const conLista = (e) => { e.perfil = perfilConToken(); e.config = { ...ej.config, incidencias: { visible: true } }; e.incidencias = lista; e.incidenciasAlDia = false; };
  await pantalla((e) => { conLista(e); e.vista = 'incidencias'; }, 'Lista guardada el 01/01/2026 a las 07:40', 'Abiertas (1)', 'Banda');
  igual(marco.m.app.querySelectorAll('img').length, 0, 'lista');
  await pantalla((e) => { conLista(e); e.vista = 'incidencia-ver'; e.incSel = 'x1'; }, 'Visitas (1)', 'Continuar');
  igual(marco.m.app.querySelectorAll('img').length, 0, 'ficha');
  cierto(!marco.m.app.querySelector('[data-action="inc-oficina"]') && !marco.m.app.querySelector('[data-action="inc-corregir"]'), 'ni oficina ni visita propia');
  await pantalla((e) => { conLista(e); e.vista = 'inicio'; }, 'INCIDENCIAS', '1 abierta');
});

// ---------- guardar sin perder nada (0.36.1) ----------

/** En el marco, guardar un parte falla mientras `roto.si` sea verdadero (móvil lleno). Lo demás se guarda. */
async function conGuardadoRoto(fn) {
  const { f, errores } = await appEnMarco();
  const w = f.contentWindow;
  const real = w.IDBObjectStore.prototype.put;
  const confirmar = w.confirm;
  const roto = { si: true, puestos: 0, desde: 0 };   // desde: falla a partir de ese guardado
  w.IDBObjectStore.prototype.put = function put(...a) {
    if (this.name === 'partes' && roto.si && ++roto.puestos > roto.desde) throw new w.DOMException('Sin espacio', 'QuotaExceededError');
    return real.apply(this, a);
  };
  try { return await fn(roto, w); } finally {
    w.IDBObjectStore.prototype.put = real;
    w.confirm = confirmar;
    marco.m.estado.parte = null;
    marco.m.estado.sinGuardar = false;
    marco.m.estado.procesando = '';
    errores.splice(0);
  }
}
const rotulo = () => marco.m.app.querySelector('#guardado').textContent;
const avisoToast = () => marco.f.contentDocument.getElementById('toast').textContent;
const escribirObs = (texto) => {
  const el = marco.m.app.querySelector('[data-bind="observaciones"]');
  el.value = texto;
  el.dispatchEvent(new marco.f.contentWindow.Event('input', { bubbles: true }));
};

prueba('guardar: si el móvil no puede guardar se avisa, y el siguiente cambio lo guarda', async () => {
  const p = { ...borrador(ej.parteInfra()), id: crypto.randomUUID() };
  await abrirParteEnApp(p);
  try {
    await conGuardadoRoto(async (roto) => {
      escribirObs('uno');
      await esperar(() => rotulo().includes('Sin guardar'), 'no avisa de que no se ha guardado');
      cierto(/no hay espacio/i.test(avisoToast()), 'aviso: ' + avisoToast());
      marco.m.render();
      cierto(rotulo().includes('Sin guardar'), 'al repintar sigue el rótulo');
      marco.f.contentDocument.getElementById('toast').textContent = '';
      escribirObs('dos');
      await new Promise((r) => setTimeout(r, 800));
      igual(avisoToast(), '', 'el aviso no se repite en cada tecla');
      igual(marco.errores.splice(0), [], 'ningún error suelto');
      roto.si = false;
      escribirObs('tres');
      await esperar(() => rotulo().includes('Guardado'), 'no vuelve a «Guardado»');
      igual((await db.getParte(p.id)).observaciones, 'tres');
    });
  } finally { await descartarDelMovil(p.id); }
});

prueba('guardar: al salir sin poder guardar se pregunta; «no» deja en el parte y «sí» sale', async () => {
  const p = { ...borrador(ej.parteInfra()), id: crypto.randomUUID() };
  await abrirParteEnApp(p);
  try {
    await conGuardadoRoto(async (roto, w) => {
      const preguntas = [];
      let respuestaSalir = false;
      w.confirm = (t) => { preguntas.push(t); return respuestaSalir; };
      const { m } = marco;
      m.estado.parte.observaciones = 'sin guardar';
      toca('[data-action="ir-inicio"]');
      await esperar(() => preguntas.length === 1, 'no pregunta');
      await new Promise((r) => setTimeout(r, 200));
      igual([m.estado.vista, m.estado.parte && m.estado.parte.observaciones], ['parte', 'sin guardar'], 'se queda con lo escrito');
      // «Guardar y salir»: también pregunta, y no dice que se ha guardado.
      toca('[data-action="guardar-salir"]');
      await esperar(() => preguntas.length === 2, '«Guardar y salir» no pregunta');
      respuestaSalir = true;
      toca('[data-action="guardar-salir"]');
      await esperar(() => m.estado.vista === 'inicio', 'no sale');
      cierto(!avisoToast().includes('Parte guardado'), 'dice «Parte guardado» sin serlo');
      igual(m.estado.sinGuardar, false);
      // Entre las pantallas del mismo parte no se pregunta: no se pierde nada.
      m.estado.parte = p;
      m.estado.trabajoIdx = 0;
      m.estado.vista = 'parte';
      await m.ir('trabajo');
      igual([m.estado.vista, preguntas.length], ['trabajo', 3], 'del parte al trabajo');
    });
  } finally { await descartarDelMovil(p.id); }
});

prueba('guardar: si no se puede guardar el cierre, el parte sigue en borrador', async () => {
  const p = { ...borrador(ej.parteInfra()), id: crypto.randomUUID(), usaExtras: false };
  await abrirParteEnApp(p);
  try {
    await conGuardadoRoto(async (roto, w) => {
      w.confirm = () => true;
      roto.desde = 1;   // el guardado del principio va bien; el del cierre, no
      toca('[data-action="cerrar-parte"]');
      await esperar(() => roto.puestos >= 2, 'no llega a cerrar');
      await new Promise((r) => setTimeout(r, 200));
      const { estado } = marco.m;
      igual([estado.vista, estado.parte.estado, estado.parte.cierre], ['parte', 'borrador', p.cierre || null]);
      igual((await db.getParte(p.id)).estado, 'borrador');
    });
  } finally { await descartarDelMovil(p.id); }
});

prueba('guardar: con varias fotos, el parte se guarda tras cada una y un fallo no bloquea la pantalla', async () => {
  const base = borrador(ej.parteInfra());
  const p = { ...base, id: crypto.randomUUID(), trabajos: [{ ...base.trabajos[0], fotos: [] }] };
  await abrirParteEnApp(p);
  try {
    const fotosMod = await marco.f.contentWindow.eval(`import(${JSON.stringify(new URL('./js/vista-trabajo.js', marco.f.contentWindow.location.href).href)})`);
    const archivos = [];
    for (let i = 0; i < 3; i++) archivos.push(new marco.f.contentWindow.File([await jpeg()], `f${i}.jpg`, { type: 'image/jpeg' }));
    await conGuardadoRoto(async (roto) => {
      const { m } = marco;
      m.estado.trabajoIdx = 0;
      await m.ir('trabajo');   // este guardado también falla: se sigue en el parte
      roto.puestos = 0;
      roto.desde = 2;          // se guardan las dos primeras; la tercera ya no cabe
      const vistas = [];
      await fotosMod.anadirFotos(archivos, { fase: 'antes', origen: 'galeria', trasCada: async (k) => { vistas.push(k); } });
      igual(m.estado.procesando, '', 'la espera no se queda puesta');
      igual(m.estado.parte.trabajos[0].fotos.length, 2, 'fotos en la pantalla');
      igual(vistas, [0, 1], 'la que no se ha guardado sigue esperando');
      cierto(/2 fotos añadidas/.test(avisoToast()), 'aviso: ' + avisoToast());
      igual((await db.getParte(p.id)).trabajos[0].fotos.length, 2, 'fotos en el parte guardado');
      igual((await db.fotosDeParte(p.id)).length, 2, 'la tercera no deja su archivo suelto');
    });
  } finally { await descartarDelMovil(p.id); }
});

prueba('guardar: el aviso «Sin guardar» no pasa al parte siguiente', async () => {
  const p = { ...borrador(ej.parteInfra()), id: crypto.randomUUID() };
  const otro = { ...borrador(ej.parteInfra()), id: crypto.randomUUID() };
  await abrirParteEnApp(p);
  try {
    await conGuardadoRoto(async (roto, w) => {
      const { m } = marco;
      w.confirm = () => true;
      escribirObs('uno');
      await esperar(() => rotulo().includes('Sin guardar'), 'no avisa de que no se ha guardado');
      toca('[data-action="borrar-parte"]');
      await esperar(() => m.estado.vista === 'inicio', 'no se borra');
      roto.si = false;
      await abrirParteEnApp(otro);
      igual([rotulo(), m.estado.sinGuardar], ['', false], 'el otro parte está bien guardado');
      roto.si = true;
      marco.f.contentDocument.getElementById('toast').textContent = '';
      escribirObs('dos');
      await esperar(() => /no hay espacio/i.test(avisoToast()), 'no avisa del fallo del otro parte');
    });
  } finally { await descartarDelMovil(p.id); await descartarDelMovil(otro.id); }
});

prueba('guardar: si el móvil corta la conexión con la base de datos, se abre otra', async () => {
  const real = IDBDatabase.prototype.transaction;
  let conexion = null;
  IDBDatabase.prototype.transaction = function transaction(...a) { conexion = this; return real.apply(this, a); };
  try {
    await db.kvSet('prueba-conexion', 1);
    conexion.close();
    await db.kvSet('prueba-conexion', 2);
    igual(await db.kvGet('prueba-conexion'), 2, 'cerrada a mano');
    // Corte a media operación, como lo da el iPhone.
    let cortes = 1;
    IDBDatabase.prototype.transaction = function transaction(...a) {
      if (cortes-- > 0) throw new DOMException('Connection to Indexed Database server lost', 'UnknownError');
      return real.apply(this, a);
    };
    igual(await db.kvGet('prueba-conexion'), 2, 'conexión perdida');
    // Si sigue fallando, da el error: no se queda dando vueltas.
    cortes = 99;
    await falla(() => db.kvGet('prueba-conexion'), 'fallo seguido');
    igual(cortes, 97, 'solo se repite una vez');
  } finally {
    IDBDatabase.prototype.transaction = real;
    await db.kvSet('prueba-conexion', null);
  }
});

prueba('guardar: si el corte llega con la operación ya empezada, también se repite, y el error dice la causa', async () => {
  const real = IDBObjectStore.prototype.put;
  let cortes = 1;
  let nombre = 'UnknownError';
  // La petición falla de verdad (`add` de una clave que ya está); solo se le cambia el nombre al error.
  IDBObjectStore.prototype.put = function put(v, k) {
    if (k !== 'prueba-corte' || cortes-- <= 0) return real.call(this, v, k);
    const req = this.add(v, k);
    Object.defineProperty(req, 'error', { get: () => new DOMException('Error de prueba', nombre) });
    return req;
  };
  try {
    cortes = 0;
    await db.kvSet('prueba-corte', 1);
    cortes = 1;
    await db.kvSet('prueba-corte', 2);
    igual(await db.kvGet('prueba-corte'), 2, 'repetida');
    nombre = 'QuotaExceededError';
    cortes = 1;
    let error = 'sin error';
    try { await db.kvSet('prueba-corte', 3); } catch (e) { error = e && e.name; }
    igual(error, 'QuotaExceededError', 'llega la causa');
  } finally {
    IDBObjectStore.prototype.put = real;
    await db.kvSet('prueba-corte', null);
  }
});

// ---------- no enviar ni crear dos veces (0.36.1) ----------

/** Un parte INFRA cerrado, en su pantalla de envío y ya preparado, con la cola vacía. */
async function enPantallaDeEnvio(fn, preparar = async () => {}) {
  const { f, m, errores } = await appEnMarco();
  const perfilAntes = await db.kvGet('perfil');
  const colaAntes = await db.listarSalida();
  for (const it of colaAntes) await db.borrarSalida(it.id);
  await db.kvSet('perfil', perfilConToken());
  const ve = await importarEnMarco('./js/vista-envio.js');
  const p = { ...ej.parteInfra(), id: crypto.randomUUID(), estado: 'cerrado' };
  const deEste = (ll) => ll.filter((x) => x.accion === 'enviar').map((x) => x.envioId);
  try {
    await abrirParteEnApp(p);
    await preparar(p);
    await m.ir('envio');
    await esperar(() => m.estado.envio && m.estado.envio.listo, 'no se prepara el envío');
    await fn({ p, m, ve, deEste, w: f.contentWindow });
    if (errores.length) throw new Error('errores en la app: ' + errores.splice(0).join(' | '));
  } finally {
    m.estado.parte = null;
    m.estado.enviarSolo = null;
    await pausa(200);   // que acabe lo que quede a medias, para no estropear la prueba siguiente
    errores.splice(0);
    await descartarDelMovil(p.id);
    for (const it of await db.listarSalida()) await db.borrarSalida(it.id);
    for (const it of colaAntes) await db.putSalida(it);
    await db.kvSet('perfil', perfilAntes);
  }
}
const importarEnMarco = (ruta) => marco.f.contentWindow.eval(`import(${JSON.stringify(new URL(ruta, marco.f.contentWindow.location.href).href)})`);
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));

prueba('una vez: dos toques en «Enviar a la oficina» son un solo envío', () => enPantallaDeEnvio(async ({ p, m, ve, deEste }) => {
  const enviados = await conServidorFalso(async (ll) => {
    toca('[data-action="enviar"]');
    const b = m.app.querySelector('[data-action="enviar"]');
    cierto(b.disabled && b.textContent === 'Enviando…', `el botón sigue activo: «${b.textContent}»`);
    cierto(m.app.querySelector('[data-action="descartar-parte"]').disabled, 'mientras tanto no se puede descartar');
    await Promise.all([ve.enviarServidor(), ve.enviarServidor()]);
    await esperar(() => m.estado.parte.estado === 'enviado', 'no llega');
    await pausa(200);
    return deEste(ll);
  });
  igual(enviados.length, 1, 'peticiones');
  igual([(await db.getParte(p.id)).envios.length, (await db.listarSalida()).length], [1, 0], 'envíos y cola');
}));

prueba('una vez: salir a Inicio nada más pulsar Enviar deja el parte «en cola», y al volver no se manda otro', () => enPantallaDeEnvio(async ({ p, m, w }) => {
  const real = w.fetch;
  w.fetch = async (url, op) => (String(url).startsWith(SERVIDOR_URL) ? respuesta({ ok: false, error: 'Rechazado de prueba.' }) : real.call(w, url, op));
  try {
    toca('[data-action="enviar"]');
    await m.ir('inicio');
    const lista = async () => (await db.listarSalida()).length;
    for (let i = 0; i < 100 && !(await lista()); i++) await pausa(50);
    for (let i = 0; i < 100 && !(await db.getParte(p.id)).errorEnvio; i++) await pausa(50);
    const g = await db.getParte(p.id);
    igual([g.estado, g.errorEnvio, await lista()], ['en-cola', 'Rechazado de prueba.', 1]);
    await esperar(() => m.estado.lista.some((x) => x.id === p.id && x.estado === 'en-cola'), 'Inicio no se entera');
  } finally { w.fetch = real; }
}));

prueba('una vez: un parte cerrado que ya estaba en la cola usa el mismo envío', () => enPantallaDeEnvio(async ({ p, m, deEste }) => {
  const id = crypto.randomUUID();
  await db.putSalida({ id, parteId: p.id, creado: '2026-10-14T10:00:00+02:00', datos: { ref: p.ref, asunto: 'x', cuerpo: '', archivos: [] } });
  const enviados = await conServidorFalso(async (ll) => {
    toca('[data-action="enviar"]');
    await esperar(() => m.estado.parte.estado === 'enviado', 'no llega');
    return deEste(ll);
  });
  igual(enviados, [id]);
  igual((await db.listarSalida()).length, 0, 'cola vacía');
}));

prueba('una vez: si ya había llegado a la oficina, no se vuelve a mandar', () => enPantallaDeEnvio(async ({ p, m, deEste }) => {
  await db.putParte({ ...p, estado: 'enviado', recibido: '2026-10-14T10:01:00+02:00' });   // lo ha enviado el service worker
  const enviados = await conServidorFalso(async (ll) => {
    toca('[data-action="enviar"]');
    await esperar(() => m.estado.parte.estado === 'enviado', 'no se entera');
    return deEste(ll);
  });
  igual([enviados.length, (await db.listarSalida()).length], [0, 0]);
}));

prueba('una vez: si no se puede meter en la cola se avisa, y se puede volver a intentar', () => enPantallaDeEnvio(async ({ p, m, w, deEste }) => {
  const real = w.IDBObjectStore.prototype.put;
  w.IDBObjectStore.prototype.put = function put(...a) {
    if (this.name === 'salida') throw new w.DOMException('Sin espacio', 'QuotaExceededError');
    return real.apply(this, a);
  };
  const enviados = await conServidorFalso(async (ll) => {
    try {
      toca('[data-action="enviar"]');
      await esperar(() => /no hay espacio/i.test(avisoToast()), 'no avisa');
      await esperar(() => m.app.querySelector('[data-action="enviar"]').textContent === 'Enviar a la oficina', 'el botón no vuelve');
      igual(m.estado.parte.estado, 'cerrado');
      igual((await db.getParte(p.id)).estado, 'cerrado');
    } finally { w.IDBObjectStore.prototype.put = real; }
    toca('[data-action="enviar"]');
    await esperar(() => m.estado.parte.estado === 'enviado', 'el segundo intento no sale');
    return deEste(ll);
  });
  igual(enviados.length, 1);
}));

prueba('una vez: una sincronización a mitad no deja el parte en «Preparando…»', () => enPantallaDeEnvio(async ({ m }) => {
  m.ir('envio');
  await esperar(() => m.estado.envio && !m.estado.envio.listo, 'no vuelve a preparar');
  await m.refrescarVista();   // lo que hace al acabar de enviar otro parte
  await esperar(() => m.estado.envio && m.estado.envio.listo, 'se queda en «Preparando…»', 5000);
  igual(m.app.querySelector('[data-action="enviar"]').textContent, 'Enviar a la oficina');
}));

prueba('una vez: mandado por Gmail queda «enviado» aunque se sincronice con Gmail abierto', () => enPantallaDeEnvio(async ({ p, m, w }) => {
  await db.putSalida({ id: crypto.randomUUID(), parteId: p.id, creado: '2026-10-14T10:00:00+02:00', datos: { ref: p.ref, archivos: [] } });
  w.confirm = () => true;
  const nav = w.Navigator.prototype;
  const antes = ['canShare', 'share'].map((k) => [k, Object.getOwnPropertyDescriptor(nav, k)]);
  const pon = (k, value) => Object.defineProperty(nav, k, { value, configurable: true, writable: true });
  pon('canShare', () => true);
  pon('share', async () => { await m.refrescarVista(); });
  try {
    toca('[data-action="enviar-gmail"]');
    await esperar(() => m.app.textContent.includes('Enviado por Gmail'), 'no queda enviado');
    await pausa(100);
    const g = await db.getParte(p.id);
    igual([g.estado, g.porGmail, (await db.listarSalida()).map((x) => [x.parteId === p.id, x.creado, x.datos.ref])], ['enviado', true, []]);
  } finally {
    for (const [k, d] of antes) if (d) Object.defineProperty(nav, k, d); else delete nav[k];
  }
}));

prueba('una vez: dos toques al crear un parte hacen un borrador y gastan un número', async () => {
  const { f, m, errores } = await appEnMarco();
  f.contentWindow.confirm = () => true;
  const contador = async (prefijo) => (await db.kvGet(modelo.claveContador(prefijo))) || 0;
  const ids = async () => (await db.listarPartes()).map((x) => x.id);
  const antes = await ids();
  try {
    // Dresina: se crea sin preguntar si se copia el anterior.
    const n = await contador('DRE');
    await pantalla((e) => { e.eligeMaquina = true; });
    const dresina = [...m.app.querySelectorAll('[data-action="elegir-maquina"]')].find((x) => /dresina/i.test(x.textContent));
    dresina.click();
    dresina.click();
    await esperar(() => m.estado.vista === 'parte', 'no se crea');
    await pausa(300);
    igual([(await ids()).length - antes.length, await contador('DRE') - n], [1, 1], 'un borrador y un número');
    if (errores.length) throw new Error(errores.splice(0).join(' | '));
    // Y se puede crear otro después.
    await m.ir('inicio');
    await f.contentWindow.moduloInicio.nuevoParte('MAQUINARIA', { descripcion: 'Dresina prueba', uic: '0', trabajo: '', parte: 'dresina' });
    igual((await ids()).length - antes.length, 2, 'el siguiente');
  } finally {
    m.estado.parte = null;
    for (const id of await ids()) if (!antes.includes(id)) await db.borrarParte(id);
  }
});

// ---------- una sola corrección por revisión (0.36.1) ----------

prueba('corrección: cuál se corrige y con qué número', () => {
  const de = (id, rev, estado, rectifica = null, mas = {}) => ({ id, tipo: 'INFRA', ref: 'INF-0007', rev, estado, rectificaA: rectifica && { id: rectifica }, ...mas });
  const r = (partes, p) => { const x = modelo.correccionDe(partes, p); return [x.empezada && x.empezada.id, x.ultima.id, x.rev]; };
  const a = de('a', 1, 'enviado');
  igual(r([a], a), [null, 'a', 2], 'la primera');
  igual(r([], a), [null, 'a', 2], 'aunque no salga en la lista');
  igual(r([a, de('b', 2, 'borrador', 'a')], a), ['b', 'a', 2], 'ya empezada');
  for (const e of ['cerrado', 'en-cola', 'enviado']) igual(r([a, de('b', 2, e, 'a')], a), [null, 'b', 3], `hay una posterior: ${e}`);
  igual(r([a, de('b', 2, 'enviado', 'a'), de('c', 3, 'borrador', 'b')], a), ['c', 'b', 3], 'empezada desde la última');
  // De versiones anteriores: dos «rev. 2» del mismo parte. Se parte de la que se cerró después.
  igual(r([a, de('c', 2, 'enviado', 'a', { cierre: '2026-10-15T09:00:00+02:00' }), de('b', 2, 'enviado', 'a', { cierre: '2026-10-14T09:00:00+02:00' })], a), [null, 'c', 3], 'dos rev. 2');
  igual(r([a, de('b', 2, 'enviado', 'a'), de('c', 2, 'borrador', 'a')], a), ['c', 'b', 3], 'la empezada no repite número');
  // Falta la del medio en el móvil: sigue siendo el mismo parte.
  igual(r([a, de('c', 3, 'enviado', 'b')], a), [null, 'c', 4], 'cadena rota');
  // Otros partes: otro número, otro tipo, u otro parte con el número repetido (doble toque hasta la 0.36.0).
  igual(r([a, { ...de('x', 5, 'enviado', 'y'), ref: 'INF-0008' }, { ...de('z', 5, 'enviado', 'y'), tipo: 'SUPER' }], a), [null, 'a', 2]);
  igual(r([a, de('g', 1, 'enviado'), de('h', 2, 'borrador', 'g')], a), [null, 'a', 3], 'un gemelo no se confunde con este');
  igual(r([a, de('g', 1, 'enviado'), de('h', 2, 'enviado', 'g')], a), [null, 'a', 3], 'ni se repite su revisión');
  igual(r([de('g', 1, 'borrador'), de('b', 2, 'enviado', 'a')], de('b', 2, 'enviado', 'a')), [null, 'b', 3], 'sin el original en el móvil, un parte sin enviar con el mismo número no es su corrección');
});

/** Un parte enviado con sus fotos, abierto en su pantalla. Al acabar quita todo lo que tenga su número. */
async function conEnviado(fn) {
  const { f, m, errores } = await appEnMarco();
  const w = f.contentWindow;
  const preguntas = [];
  const confirmar = w.confirm;
  w.confirm = (t) => { preguntas.push(t); return true; };
  const ref = `INF-T${String(Math.random()).slice(2, 8)}`;
  const original = { ...infra(), ref, estado: 'enviado', cierre: '2026-10-14T10:00:00+02:00', recibido: '2026-10-14T10:05:00+02:00' };
  const familia = async () => (await db.listarPartes()).filter((x) => x.ref === ref);
  const abrir = async (p) => { const g = await db.getParte(p.id); await pantalla((e) => { e.vista = 'envio'; e.parte = g; e.perfil = perfilConToken(); }); };
  try {
    const nFotos = await abrirParteEnApp(original);
    await abrir(original);
    f.contentDocument.getElementById('toast').textContent = '';
    await fn({ original, familia, abrir, m, w, preguntas, nFotos });
    if (errores.length) throw new Error('errores en la app: ' + errores.splice(0).join(' | '));
  } finally {
    await pausa(200);
    errores.splice(0);
    w.confirm = confirmar;
    m.estado.vista = 'inicio';
    m.estado.parte = null;
    for (const x of await familia()) await descartarDelMovil(x.id);
  }
}

prueba('corrección: corregir dos veces la rev. 1 abre el mismo borrador, y avisa', () => conEnviado(async ({ original, familia, abrir, m, preguntas }) => {
  toca('[data-action="corregir"]');
  await esperar(() => m.estado.vista === 'parte', 'no abre la corrección');
  const id = m.estado.parte.id;
  escribirObs('cambio de la corrección');
  await m.ir('inicio');
  await abrir(original);
  toca('[data-action="corregir"]');
  await esperar(() => m.estado.vista === 'parte', 'no abre la empezada');
  igual([m.estado.parte.id, m.estado.parte.observaciones, m.estado.parte.rev], [id, 'cambio de la corrección', 2]);
  igual((await familia()).length, 2, 'original y una corrección');
  igual(preguntas.length, 1, 'no pregunta si crear otra');
  cierto(/ya ten[ií]as empezada/i.test(avisoToast()), `no avisa: «${avisoToast()}»`);
}));

prueba('corrección: con la rev. 2 enviada, corregir la rev. 1 parte de la 2 y hace la 3', () => conEnviado(async ({ original, familia, abrir, m, preguntas }) => {
  toca('[data-action="corregir"]');
  await esperar(() => m.estado.vista === 'parte', 'no abre la rev. 2');
  const r2 = m.estado.parte;
  await m.ir('inicio');
  await db.putParte({ ...r2, observaciones: 'lo de la rev. 2', estado: 'enviado', cierre: '2026-10-15T10:00:00+02:00' });
  await abrir(original);
  toca('[data-action="corregir"]');
  await esperar(() => m.estado.vista === 'parte', 'no abre la rev. 3');
  const n = m.estado.parte;
  igual([n.rev, n.observaciones, n.rectificaA], [3, 'lo de la rev. 2', { id: r2.id, rev: 2, cierre: '2026-10-15T10:00:00+02:00' }]);
  cierto(/rev\. 2/.test(preguntas[1]), `la pregunta no dice que se parte de la rev. 2: «${preguntas[1]}»`);
  igual((await db.fotosDeParte(n.id)).length, (await db.fotosDeParte(r2.id)).length, 'fotos de la rev. 2');
  igual((await familia()).length, 3);
}));

prueba('corrección: dos toques en «Corregir» hacen una sola copia', () => conEnviado(async ({ familia, m, nFotos }) => {
  const b = m.app.querySelector('[data-action="corregir"]');
  b.click();
  b.click();
  await esperar(() => m.estado.vista === 'parte', 'no abre la corrección');
  await pausa(400);
  const [n, ...mas] = (await familia()).filter((x) => x.rev > 1);
  igual([mas.length, (await db.fotosDeParte(n.id)).length], [0, nFotos]);
}));

prueba('corrección: si no caben las fotos en el móvil, avisa, no deja restos y se puede repetir', () => conEnviado(async ({ original, familia, m, w, nFotos }) => {
  cierto(nFotos > 1, 'la prueba necesita dos fotos');
  const cuantas = () => new Promise((res, rej) => {
    const ab = indexedDB.open('partes-lav');
    ab.onerror = () => rej(ab.error);
    ab.onsuccess = () => {
      const q = ab.result.transaction('fotos').objectStore('fotos').count();
      q.onsuccess = () => { ab.result.close(); res(q.result); };
    };
  });
  const antes = await cuantas();
  const real = w.IDBObjectStore.prototype.put;
  let puestas = 0;
  w.IDBObjectStore.prototype.put = function put(...a) {
    if (this.name === 'fotos' && ++puestas > 1) throw new w.DOMException('Sin espacio', 'QuotaExceededError');
    return real.apply(this, a);
  };
  try {
    toca('[data-action="corregir"]');
    await esperar(() => /no hay espacio/i.test(avisoToast()), 'no avisa');
    await pausa(200);
  } finally { w.IDBObjectStore.prototype.put = real; }
  igual([m.estado.vista, m.estado.parte.id, (await familia()).length, await cuantas()], ['envio', original.id, 1, antes], 'sigue en el original, sin restos');
  toca('[data-action="corregir"]');
  await esperar(() => m.estado.vista === 'parte', 'no deja repetir');
  igual((await db.fotosDeParte(m.estado.parte.id)).length, nFotos);
}));

// ---------- volver a entrar sin cerrar sesión (0.36.1) ----------

const SESION = 'Sesión no válida. Vuelve a entrar.';

prueba('sesión: la app reconoce el rechazo del servidor (mismo texto que en Code.gs) y no lo confunde con otros', async () => {
  const { api, SESION_NO_VALIDA } = await import('../js/servidor.js');
  const gs = await fetch('../servidor/Code.gs', { cache: 'no-store' }).then((r) => r.text());
  igual(SESION_NO_VALIDA, /const SESION_NO_VALIDA = '([^']+)'/.exec(gs)[1]);
  const error = async (falso) => { try { await conFetch(falso, () => api('config', { token: 'x' }, { intentos: 1 })); } catch (e) { return [Boolean(e.sesion), Boolean(e.red)]; } return 'sin error'; };
  igual(await error(async () => respuesta({ ok: false, error: SESION })), [true, false]);
  igual(await error(async () => respuesta({ ok: false, error: 'PIN incorrecto.' })), [false, false]);
  igual(await error(async () => { throw new TypeError('sin red'); }), [false, true]);
});

/**
 * Un parte en la cola y un borrador, en un móvil cuya sesión ya no vale para el servidor. `srv.pin` es el PIN
 * bueno; `srv.enviar`, para cambiar lo que contesta a un envío.
 */
async function conSesionCaducada(fn, { cola = {}, parte = {} } = {}) {
  const { f, m, errores } = await appEnMarco();
  const w = f.contentWindow;
  const real = w.fetch;
  const guardado = {};
  for (const k of ['perfil', 'config', 'intentosPin', 'fallos']) guardado[k] = await db.kvGet(k);
  const colaAntes = await db.listarSalida();
  for (const it of colaAntes) await db.borrarSalida(it.id);
  const perfil = { ...perfilEjemplo(), token: 'token-viejo' };
  const envioId = crypto.randomUUID();
  const p = { ...ej.parteInfra(), id: crypto.randomUUID(), estado: 'en-cola', enCola: util.isoLocal(), ...parte };
  const b = { ...borrador(ej.parteSuper()), id: crypto.randomUUID() };
  const srv = { pin: '4827', llamadas: [], red: true, enviar: null };
  w.fetch = async (url, op) => {
    if (!String(url).startsWith(SERVIDOR_URL)) return real.call(w, url, op);
    const d = JSON.parse(op.body);
    srv.llamadas.push(d);
    if (!srv.red) throw new TypeError('sin red');
    if (d.accion === 'login') return respuesta(d.pin === srv.pin ? { ok: true, token: 'token-nuevo', estado: 'activo', nombre: 'Ana Prueba' } : { ok: false, error: 'PIN incorrecto.' });
    if (d.accion === 'enviar' && srv.enviar) await srv.enviar(d);
    if (d.token !== 'token-nuevo') return respuesta({ ok: false, error: SESION });
    if (d.accion === 'config') return respuesta({ ok: true, config: ej.config, estado: 'activo' });
    return respuesta({ ok: true, recibido: '2026-10-27T10:01:00+01:00', incidencias: [] });
  };
  const deEnvio = (token) => srv.llamadas.filter((x) => x.accion === 'enviar' && (!token || x.token === token)).map((x) => x.envioId);
  const entrar = async (pin) => {
    const form = m.app.querySelector('form[data-form="reentrar"]');
    form.pin.value = pin;
    f.contentDocument.getElementById('toast').textContent = '';
    form.requestSubmit();
  };
  try {
    await db.kvSet('perfil', perfil);
    await db.kvSet('fallos', []);
    for (const x of p.trabajos.flatMap((t) => t.fotos)) await db.putFoto({ id: x.id, parteId: p.id, blob: await jpeg() });
    await db.putParte(p);
    await db.putParte(b);
    await db.putSalida({ id: envioId, parteId: p.id, creado: '2026-10-14T10:00:00+02:00', datos: { ref: p.ref, archivos: [] }, ...cola });
    await pantalla((e) => { e.perfil = perfil; });
    await fn({ p, b, m, w, srv, envioId, deEnvio, entrar });
    if (errores.length) throw new Error('errores en la app: ' + errores.splice(0).join(' | '));
  } finally {
    await pausa(300);
    errores.splice(0);
    w.fetch = real;
    m.estado.vista = 'inicio';
    m.estado.parte = null;
    m.estado.perfil = perfilEjemplo();
    await descartarDelMovil(p.id);
    await descartarDelMovil(b.id);
    for (const it of await db.listarSalida()) await db.borrarSalida(it.id);
    for (const it of colaAntes) await db.putSalida(it);
    for (const [k, v] of Object.entries(guardado)) await db.kvSet(k, v === undefined ? null : v);
  }
}
const botonEntrar = () => marco.m.app.querySelector('[data-action="volver-entrar"]');

prueba('sesión: aviso en Inicio, PIN (el nuevo) y se envía con el mismo identificador, sin perder nada', () => conSesionCaducada(async ({ p, b, m, w, srv, envioId, deEnvio, entrar }) => {
  await m.sincronizar();
  await esperar(botonEntrar, 'no sale el aviso');
  cierto(m.app.textContent.includes('Tu sesión ha caducado'), 'falta el texto del aviso');
  cierto(!m.app.querySelector('[data-action="enviar-pendientes"]'), '«Enviar ahora» no sirve de nada sin sesión');
  toca('[data-action="volver-entrar"]');
  await esperar(() => m.app.querySelector('form[data-form="reentrar"]'), 'no se abre la pantalla');
  cierto(m.app.textContent.includes('ana@ejemplo.test') && !m.app.querySelector('input[name="email"]'), 'el correo va fijo');
  cierto(m.app.querySelector('[data-action="olvido-pin"]'), 'falta «He olvidado el PIN»');

  const intacto = async (cuando) => {
    igual([m.estado.vista, (await db.kvGet('perfil')).token, (await db.listarSalida()).map((x) => x.id)], ['reentrar', 'token-viejo', [envioId]], cuando);
    igual([(await db.getParte(p.id)).estado, (await db.getParte(b.id)).estado], ['en-cola', 'borrador'], cuando);
  };
  await entrar('1111');
  await esperar(() => /PIN incorrecto/.test(avisoToast()), 'no dice que el PIN está mal');
  await intacto('PIN mal');
  igual(m.app.querySelector('form[data-form="reentrar"]').pin.value, '', 'se vacía para repetir');
  // Sin red.
  srv.red = false;
  Object.defineProperty(w.navigator, 'onLine', { value: false, configurable: true });
  try {
    await entrar('4827');
    await esperar(() => /Sin conexi[oó]n/.test(avisoToast()), 'no dice que no hay conexión');
    await intacto('sin red');
  } finally { delete w.navigator.onLine; srv.red = true; }

  await entrar('4827');
  for (let i = 0; i < 200 && (await db.getParte(p.id)).estado !== 'enviado'; i++) await pausa(50);
  igual([(await db.getParte(p.id)).estado, (await db.listarSalida()).length, deEnvio('token-nuevo')], ['enviado', 0, [envioId]]);
  igual((await db.getParte(b.id)).estado, 'borrador', 'el borrador sigue');
  const g = await db.kvGet('perfil');
  const { hashPin } = await moduloDelMarco('./js/vista-acceso.js');
  igual([g.token, g.email, g.capataz, g.pin.hash], ['token-nuevo', 'ana@ejemplo.test', 'Ana Prueba', await hashPin('4827', g.pin.salt, g.pin.iter)], 'perfil');
  await esperar(() => m.estado.vista === 'inicio' && !botonEntrar(), 'el aviso no se quita');
}));

prueba('sesión: si el rechazo llegó en segundo plano (sw.js), avisa en Inicio y en el parte, y se vuelve a él', () => conSesionCaducada(async ({ p, m, srv, envioId, deEnvio, entrar }) => {
  await m.ir('inicio');
  cierto(botonEntrar(), 'no avisa en Inicio');
  igual(srv.llamadas.length, 0, 'sin preguntar al servidor');
  toca(`[data-action="abrir"][data-id="${p.id}"]`);
  await esperar(() => m.estado.vista === 'envio' && botonEntrar(), 'no avisa en el parte');
  cierto(!m.app.querySelector('[data-action="reintentar-salida"]'), '«Intentarlo ahora» no sirve de nada sin sesión');
  toca('[data-action="volver-entrar"]');
  await esperar(() => m.estado.vista === 'reentrar', 'no se abre la pantalla');
  await entrar('4827');
  await esperar(() => m.estado.vista === 'envio' && m.app.textContent.includes('Recibido en la oficina'), 'no vuelve al parte enviado');
  igual([m.estado.parte.id, deEnvio()], [p.id, [envioId]]);
}, { cola: { error: SESION, intentos: 1 }, parte: { errorEnvio: SESION } }));

prueba('sesión: al entrar, lo pendiente se pide también en segundo plano, por si se va la cobertura', () => conSesionCaducada(async ({ m, w, entrar }) => {
  const pedidos = [];
  const real = w.SyncManager.prototype.register;
  w.SyncManager.prototype.register = async (t) => { pedidos.push(t); };
  try {
    await m.ir('reentrar');
    await entrar('4827');
    await esperar(() => m.estado.vista === 'inicio', 'no entra');
    await esperar(() => pedidos.length, 'no se pide');
    pedidos.length = 0;
    const { terminarAcceso } = await moduloDelMarco('./js/vista-acceso.js');
    await terminarAcceso({ token: 'token-nuevo', estado: 'activo', nombre: 'Ana Prueba' }, 'ana@ejemplo.test', '4827');
    await esperar(() => pedidos.length, 'no se pide tras «He olvidado el PIN»');
    igual(pedidos, ['partes-salida']);
  } finally { w.SyncManager.prototype.register = real; }
}));

prueba('sesión: si aún se estaba enviando con la sesión vieja, al entrar se manda igual', () => conSesionCaducada(async ({ p, m, srv, envioId, deEnvio, entrar }) => {
  let soltar;
  srv.enviar = (d) => (d.token === 'token-viejo' ? new Promise((r) => { soltar = r; }) : null);
  const { procesarSalida } = await moduloDelMarco('./js/salida.js');
  const vieja = procesarSalida();
  for (let i = 0; i < 100 && !soltar; i++) await pausa(20);
  await m.ir('reentrar');
  await entrar('4827');
  await esperar(() => m.estado.vista === 'inicio', 'no entra');
  await pausa(300);
  soltar();
  await vieja;
  for (let i = 0; i < 100 && (await db.getParte(p.id)).estado !== 'enviado'; i++) await pausa(50);
  igual([(await db.getParte(p.id)).estado, deEnvio('token-nuevo'), (await db.listarSalida()).length], ['enviado', [envioId], 0]);
  await esperar(() => !botonEntrar(), 'el aviso no se quita');
}));

prueba('sesión: si el móvil no puede guardar la sesión nueva, avisa y sigue como estaba', () => conSesionCaducada(async ({ m, w, envioId, entrar }) => {
  await m.ir('reentrar');
  const real = w.IDBObjectStore.prototype.put;
  w.IDBObjectStore.prototype.put = function put(...a) {
    if (this.name === 'kv' && a[1] === 'perfil') throw new w.DOMException('Sin espacio', 'QuotaExceededError');
    return real.apply(this, a);
  };
  try {
    await entrar('4827');
    await esperar(() => /no hay espacio/i.test(avisoToast()), 'no avisa');
  } finally { w.IDBObjectStore.prototype.put = real; }
  igual([m.estado.vista, m.estado.perfil.token, (await db.kvGet('perfil')).token, (await db.listarSalida()).map((x) => x.id)], ['reentrar', 'token-viejo', 'token-viejo', [envioId]]);
}));

prueba('sesión: con «He olvidado el PIN» también se quita el aviso, y desde el PIN no se puede saltar la entrada', () => conSesionCaducada(async ({ p, m }) => {
  await m.ir('pin');
  toca('[data-action="olvido-pin"]');
  await esperar(() => m.estado.vista === 'rec-email', 'no abre «PIN nuevo»');
  igual(m.app.querySelector('.btn-volver').dataset.vista, 'pin', '«Atrás» vuelve al PIN, no dentro de la app');
  const { terminarAcceso } = await moduloDelMarco('./js/vista-acceso.js');
  await terminarAcceso({ token: 'token-nuevo', estado: 'activo', nombre: 'Ana Prueba' }, 'ana@ejemplo.test', '4827');
  cierto(!botonEntrar(), 'sigue el aviso');
  for (let i = 0; i < 100 && (await db.getParte(p.id)).estado !== 'enviado'; i++) await pausa(50);
  igual((await db.getParte(p.id)).estado, 'enviado');
}, { cola: { error: SESION, intentos: 1 }, parte: { errorEnvio: SESION } }));

// ---------- ejecutar ----------

async function ejecutar() {
  const salida = document.getElementById('resultado');
  // ?solo=texto: solo las pruebas que lo llevan en el nombre (para ir rápido al programar; publicar las pasa todas).
  // ?parte=2/3: una de cada tres, para repartirlas entre varios navegadores a la vez.
  const op = new URLSearchParams(location.search);
  const solo = op.get('solo') || '';
  const [parte, partes] = (op.get('parte') || '1/1').split('/').map(Number);
  for (const { nombre, fn } of pruebas.filter((x, i) => x.nombre.includes(solo) && i % partes === parte - 1)) {
    const t0 = performance.now();
    try {
      await fn();
      resultados.push({ nombre, ok: true, ms: Math.round(performance.now() - t0) });
    } catch (e) {
      resultados.push({ nombre, ok: false, error: String((e && e.message) || e) });
    }
    salida.textContent = resultados.map((r) => `${r.ok ? 'OK   ' : 'FALLO'} ${r.nombre}${r.ok ? '' : '\n      ' + r.error}`).join('\n');
  }
  const fallos = resultados.filter((r) => !r.ok).length;
  const resumen = { total: resultados.length, fallos, resultados };
  salida.textContent += `\n\n${fallos ? `HAY ${fallos} FALLO(S)` : 'TODO CORRECTO'} · ${resultados.length} pruebas`;
  document.title = fallos ? 'FALLOS' : 'OK';
  // Para pruebas.ps1: el servidor local lo guarda en privado/herramientas/salida/.
  await fetch(`/__guardar?nombre=resultado-pruebas${partes > 1 ? `-${parte}` : ''}.json`, { method: 'POST', body: JSON.stringify(resumen) }).catch(() => {});
}

window.addEventListener('load', ejecutar);
