// La hoja de una visita de incidencia: datos fijos, horas, personas, qué se ha hecho, fotos y cómo queda.
// Se guarda sola como un parte (tipo INCIDENCIA). Reglas y datos, en incidencias.js.

import * as db from './db.js';
import { esc, isoLocal, toast } from './util.js';
import { FASES, FASES_IMPRESO, nuevoPunto } from './modelo.js';
import {
  CLASES_INFRA, TIPOS_SUPER, CAUSAS, ELEMENTOS, MATERIALES, SOLUCIONES, VEHICULOS,
  faltasIncidencia, duracion, lugar, clase, mismoNumero, siguienteVisita, deLista, ponerAlDia,
} from './incidencias.js';
import { estado, ir, render, guardarSiPuede, guardarPronto } from './estado.js';
import { campo, campoHora, campoPk, radio } from './campos.js';
import { seccionPersonal, avisoPeso } from './vista-parte.js';
import { vFotoGrande } from './vista-trabajo.js';
import { vOrigenFoto } from './vista-origen-foto.js';
import { avisoPendiente, barraInc, incidenciaPorId, listaIncidencias, visitaResumen } from './vista-incidencias.js';

const OB = ' <span class="oblig">obligatorio</span>';
const area = (t, ruta, valor, filas) => `<label class="campo"><span>${t}</span><textarea data-bind="${ruta}" rows="${filas}">${esc(valor)}</textarea></label>`;
const uno = (t, ruta, ops, actual) => `<div class="campo">${t ? `<span>${t}</span>` : ''}<div class="segmentado${ops.length > 3 ? ' largo' : ''}">${
  ops.map(([v, n]) => radio(ruta, v, n, actual, 'data-rerender')).join('')}</div></div>`;
const casilla = (ruta, si, texto) => `<label><input type="checkbox" data-bind="${ruta}" data-rerender ${si ? 'checked' : ''}><span>${texto}</span></label>`;
const varios = (t, ruta, nombres, valor) => {
  const l = Object.entries(nombres);
  return `<div class="campo"><span>${t}</span><div class="segmentado${l.length > 3 ? ' largo' : ''}">${l.map(([k, n]) => casilla(`${ruta}.${k}`, valor[k], n)).join('')}</div></div>`;
};
const check = (ruta, si, texto) => `<label class="check"><input type="checkbox" data-bind="${ruta}" data-rerender ${si ? 'checked' : ''}><span>${texto}</span></label>`;

const titulo = (p) => (p.incidencia.numero ? `Incidencia ${esc(p.incidencia.numero)}` : 'Incidencia nueva');

export function vIncidencia() {
  const p = estado.parte;
  const { incidencia: i, visita: v } = p;
  const f = i.fijos;
  const sup = i.tipo === 'SUPER';
  const inc = i.nueva ? null : incidenciaPorId(i.id);
  return `
  ${barraInc('inc-lista', 'Salir', titulo(p), `${i.tipo} · visita ${v.n}${p.rectificaA ? ' · corrección' : ''}`, i.tipo.toLowerCase())}
  <main class="contenido con-pie">
    <div class="aviso" id="aviso-numero" ${i.numero ? 'hidden' : ''}>Falta el nº de incidencia. Puedes ir rellenando y ponerlo cuando te lo dé Adif.</div>
    ${p.rectificaA ? '<div class="aviso">Corrección de una visita ya enviada. La oficina guardará las dos versiones.</div>' : ''}
    ${inc && !p.rectificaA ? `${avisoPendiente(inc)}
    <button class="btn secundario inc-anteriores" data-action="inc-anteriores">Ver lo que se hizo antes (${inc.visitas.length})</button>` : ''}
    ${i.nueva || i.editaFijos ? datosFijos(i, sup) : `
    <section class="tarjeta"><h2>Datos de la incidencia</h2>
      <div class="valor-fijo">${esc(i.numero)}/${esc(i.anio)} · ${esc(clase(i.tipo, f) || 'Sin tipo')}<br>${esc(lugar(i.tipo, f))}</div>
      <button class="btn enlace" data-action="inc-editar-fijos">Hay un dato mal: corregirlo</button></section>`}

    <section class="tarjeta"><h2>Esta visita</h2>
      ${campo('Nº RU <small>(autorización de entrada, si la hay)</small>', 'visita.ru', v.ru, 'inputmode="numeric" autocomplete="off"')}
      <label class="campo"><span>Fecha de llegada</span><input type="date" data-bind="fecha" value="${esc(p.fecha)}"></label>
      <div class="dos">${campoHora('Comunicación', 'visita.comunicacion', v.comunicacion)}${campoHora('Llegada', 'visita.llegada', v.llegada)}</div>
      <div class="dos">${sup ? campoHora('Inicio reparación', 'visita.inicio', v.inicio) : ''}${campoHora('Fin', 'visita.fin', v.fin)}</div>
      <p class="nota" id="duracion">${duracion(v)}</p>
    </section>

    ${seccionPersonal(p, 'Personas que intervienen', campo('Empresas externas <small>(opcional)</small>', 'visita.externos', v.externos, 'autocomplete="off"'))}

    ${sup ? bloqueSuper(v) : bloqueInfra(f, v)}

    <section class="tarjeta"><h2>Qué se ha hecho</h2>
      ${area(`Medidas adoptadas${OB}`, 'visita.medidas', v.medidas, 5)}
      ${area('Observaciones <small>(opcional)</small>', 'visita.obs', v.obs, 2)}
      ${uno('¿Cómo queda la vía?', 'visita.queda', [['Sin restricciones', 'Sin restricciones'], ['Limitación temporal de velocidad', 'Con LTV']], v.queda)}
      ${uno('Solución adoptada', 'visita.solucion', SOLUCIONES.map((s) => [s, s]), v.solucion)}
      ${varios('Vehículo', 'visita.vehiculo', VEHICULOS, v.vehiculo)}
    </section>

    <section class="tarjeta"><h2>Fotos <small>(mínimo una de antes y una de después)</small></h2>
      ${FASES.map(([k, t]) => bloqueFotos(p, k, t, k !== 'durante')).join('')}
    </section>

    <section class="tarjeta"><h2>Impresos en papel <small>(opcional)</small></h2>
      <p class="nota">Hazles una foto. Van aparte de las fotos de la incidencia.</p>
      ${FASES_IMPRESO.map(([k, t]) => bloqueFotos(p, k, t, false)).join('')}
    </section>

    <section class="tarjeta"><h2>¿Cómo queda la incidencia?</h2>
      ${uno('', 'visita.estado', [['cerrada', '✓ Cerrada'], ['abierta', 'Sigue abierta']], v.estado)}
      ${v.estado === 'abierta' ? `${area(`Qué queda pendiente${OB}`, 'visita.pendiente', v.pendiente, 3)}
      ${check('visita.banda', v.banda, 'Pasa a la banda de mantenimiento')}
      <p class="nota">Les saldrá a todos los capataces en «Abiertas».</p>` : ''}
    </section>
    <div id="lista-faltas">${listaFaltas(p)}</div>
    <button class="btn peligro-texto" data-action="borrar-parte">Borrar esta hoja</button>
  </main>
  <footer class="pie"><button class="btn primario grande" id="btn-enviar-inc" data-action="inc-enviar">${textoEnviar(p)}</button></footer>
  <input type="file" id="in-camara" accept="image/*" capture="environment" hidden>
  <input type="file" id="in-galeria" accept="image/*" multiple hidden>
  ${estado.fotoVista ? vFotoGrande() : ''}
  ${estado.origenFoto ? vOrigenFoto() : ''}
  ${estado.incCapa ? vCapa(inc) : ''}`;
}

function datosFijos(i, sup) {
  const f = i.fijos;
  const r = 'incidencia.fijos';
  const detalle = ['otros', 'animales', 'sonicas', 'antivandalicas'].some((k) => f.clases[k]);
  return `
    <section class="tarjeta"><h2>Datos de la incidencia</h2>
      ${i.nueva ? `<div class="dos">${campo('Nº de incidencia', 'incidencia.numero', i.numero, 'inputmode="numeric" maxlength="15" autocomplete="off"')}${
    campo('Año', 'incidencia.anio', i.anio, 'inputmode="numeric" maxlength="4" autocomplete="off"')}</div>`
    : `<p class="nota">El cambio vale para las visitas siguientes y queda anotado con tu nombre.</p>
      <div class="valor-fijo">${esc(i.numero)}/${esc(i.anio)}</div>`}
      ${uno('¿Quién avisa?', `${r}.avisa`, [['crc', 'CRC'], ['otro', 'Otro']], f.avisa)}
      ${f.avisa === 'otro' ? campo('¿Quién?', `${r}.avisaOtro`, f.avisaOtro, 'placeholder="Logística, Instalaciones…" autocomplete="off"') : ''}
      <div class="dos"><label class="campo"><span>Fecha</span><input type="date" data-bind="${r}.fecha" value="${esc(f.fecha)}"></label>${campoHora('Hora de la incidencia', `${r}.hora`, f.hora)}</div>
      ${sup ? `
      ${campo('Estación', `${r}.estacion`, f.estacion, 'autocomplete="off"')}
      ${campo('Aparato <small>(o el PK, si es en vía)</small>', `${r}.aparato`, f.aparato, 'autocomplete="off"')}
      ${varios('Tipo de avería', `${r}.clases`, TIPOS_SUPER, f.clases)}` : `
      ${campo('Tramo', `${r}.tramo`, f.tramo, 'placeholder="RQU - CDF" autocomplete="off"')}
      ${uno('Vía', `${r}.via`, [['1', '1'], ['2', '2'], ['1 y 2', '1 y 2']], f.via)}
      <div class="dos">${campoPk('PK inicio', `${r}.pkInicio`, f.pkInicio)}${campoPk('PK final', `${r}.pkFin`, f.pkFin)}</div>
      ${varios('Tipo de incidencia', `${r}.clases`, CLASES_INFRA, f.clases)}
      ${detalle ? campo('Detalle', `${r}.claseTxt`, f.claseTxt, 'autocomplete="off"') : ''}`}
    </section>`;
}

const bloqueInfra = (f, v) => `
    ${f.clases.cerramiento ? `<section class="tarjeta"><h2>Material del cerramiento</h2>
      <p class="nota">Marca lo que has usado y escribe cuánto: «50x50», «40 grapas», «3 m»…</p>
      ${Object.entries(MATERIALES).map(([k, t]) => {
    const m = v.material[k] || {};
    return `${check(`visita.material.${k}.si`, m.si, t)}${m.si ? `<input data-bind="visita.material.${k}.cant" value="${esc(m.cant)}" placeholder="Cantidad" aria-label="Cantidad de ${t}" autocomplete="off">` : ''}`;
  }).join('')}</section>` : ''}
    <section class="tarjeta"><h2>Varios puntos <span class="contador">${v.puntos.length}</span></h2>
      <p class="nota">Solo si has actuado en más de un PK.</p>
      ${v.puntos.map((x, k) => `<div class="sub-tarjeta"><div class="tajo-cab"><h3>Punto ${k + 1}</h3><button class="btn-quitar" data-action="inc-quitar-punto" data-i="${k}" aria-label="Quitar el punto ${k + 1}">✕</button></div>
        <div class="dos">${campoPk('PK', `visita.puntos.${k}.pk`, x.pk)}${uno('Vía', `visita.puntos.${k}.via`, [['1', '1'], ['2', '2']], x.via)}</div>
        ${campo('Qué se hizo', `visita.puntos.${k}.txt`, x.txt, 'autocomplete="off"')}</div>`).join('')}
      <button class="btn anadir" data-action="inc-punto">+ Añadir punto</button></section>`;

const bloqueSuper = (v) => `
    <section class="tarjeta"><h2>Avería</h2>
      ${check('visita.sinAveria', v.sinAveria, 'Sin avería')}
      ${varios('Causa', 'visita.causa', CAUSAS, v.causa)}
      ${varios('No comprueba', 'visita.noComprueba', { menos: '−', mas: '+' }, v.noComprueba)}
      <div class="campo"><span>Nº de accionamiento</span><div class="accion">${Array.from({ length: 14 }, (_, k) => casilla(`visita.accionamientos.${k + 1}`, v.accionamientos[k + 1], k + 1)).join('')}</div></div>
      ${varios('Elemento', 'visita.elemento', ELEMENTOS, v.elemento)}
      ${campo('Otras causas', 'visita.otras', v.otras, 'placeholder="Golpe de vía…" autocomplete="off"')}
      <div class="dos">${campo('Temp. carril (°C)', 'visita.temp', v.temp, 'inputmode="numeric" autocomplete="off"')}${campo('Clima', 'visita.clima', v.clima, 'autocomplete="off"')}</div>
    </section>`;

function bloqueFotos(p, fase, texto, obligatoria) {
  const fs = p.trabajos[0].fotos.filter((x) => x.fase === fase);
  return `
      <div class="fase">
        <div class="fase-cab"><strong>${texto}</strong> <span class="contador">${fs.length}</span>${obligatoria && !fs.length ? OB : ''}</div>
        ${fase === 'despues' ? '<p class="nota">Aunque no haya un «después», pon aquí una foto de cómo queda.</p>' : ''}
        <div class="fila-botones">
          <button class="btn secundario" data-action="foto" data-fase="${fase}" data-origen="camara">📷 Cámara</button>
          <button class="btn secundario" data-action="foto" data-fase="${fase}" data-origen="galeria">🖼️ Galería</button>
        </div>
        ${fs.length ? `<div class="miniaturas">${fs.map((x) => `
          <button class="mini-foto" data-action="ver-foto" data-id="${x.id}"><img data-foto-id="${x.id}" alt="Foto ${texto.toLowerCase()}"></button>`).join('')}</div>` : ''}
      </div>`;
}

function vCapa(inc) {
  const c = estado.incCapa;
  if (c.c === 'anteriores' && inc) {
    return `<div class="capa" data-action="inc-cerrar-capa"><div class="hoja" data-stop>
      <h2>Lo que se hizo antes</h2><p class="nota">Solo para consultar. No se copia en tu hoja.</p>
      ${inc.visitas.map((v) => visitaResumen(inc, v, false)).reverse().join('')}
      <button class="btn primario" data-action="inc-cerrar-capa">Seguir con mi hoja</button></div></div>`;
  }
  const i = c.c === 'repetida' && incidenciaPorId(c.id);
  if (!i) return '';
  // Tocar fuera no la cierra: hay que decir si es la misma.
  return `<div class="capa"><div class="hoja" data-stop>
      <h2>La ${esc(i.numero)}/${esc(i.anio)} ya existe</h2>
      <p><span class="etiqueta ${i.tipo === 'SUPER' ? 'super' : 'infra'}">${esc(i.tipo)}</span> ${esc(i.lugar)}</p>
      <p class="nota">${esc(clase(i.tipo, i.fijos || {}))} · ${esc(i.estado)} · ${i.visitas.length} visita(s)</p>
      <h3>¿Es esta misma?</h3>
      ${i.tipo === estado.parte.incidencia.tipo
    ? `<button class="btn primario" data-action="inc-es-misma" data-id="${esc(i.id)}">${i.estado === 'abierta' ? 'Sí, añadir mi visita a esa' : 'Sí, reabrirla con mi visita'}</button>`
    : `<p class="error">Esa es de ${esc(i.tipo)} y tu hoja es de ${esc(estado.parte.incidencia.tipo)}. Si es la misma, sal, ábrela en la lista y pulsa «Continuar».</p>`}
      <button class="btn secundario" data-action="inc-es-otra">No, es otra con el mismo número</button>
      <button class="btn" data-action="inc-cerrar-capa">Cambiar el número</button></div></div>`;
}

// ---------- Lo que se mueve al escribir (sin repintar, para no perder el teclado) ----------

const textoEnviar = (p) => {
  const n = faltasIncidencia(p).length;
  if (n) return n === 1 ? 'Falta 1 dato para enviar' : `Faltan ${n} datos para enviar`;
  return p.rectificaA ? 'Reenviar corregida' : 'Enviar';
};
const listaFaltas = (p) => {
  const l = estado.incIntento ? faltasIncidencia(p) : [];
  return l.length ? `<section class="tarjeta inc-faltas"><h2>Para enviar falta</h2><ul class="errores">${l.map((t) => `<li><span class="falta">${esc(t)}</span></li>`).join('')}</ul></section>` : '';
};

/** Tras cada cambio en la hoja (lo llama eventos.js): referencia al día y textos que dependen de lo escrito. */
export function alCambiarHoja() {
  const p = estado.parte;
  if (!p || p.tipo !== 'INCIDENCIA' || p.estado !== 'borrador') return;
  ponerAlDia(p);
  const pon = (id, fn) => { const el = document.getElementById(id); if (el) fn(el); };
  if (estado.vista !== 'incidencia') return;
  pon('btn-enviar-inc', (el) => { el.textContent = textoEnviar(p); });
  pon('lista-faltas', (el) => { el.innerHTML = listaFaltas(p); });
  pon('duracion', (el) => { el.textContent = duracion(p.visita); });
  pon('aviso-numero', (el) => { el.hidden = Boolean(p.incidencia.numero); });
  pon('titulo-inc', (el) => { el.innerHTML = titulo(p); });
}

// ---------- Número repetido ----------

/** Si el número ya existe (y no se ha dicho que es otra), pregunta y devuelve true. */
export function preguntarRepetida() {
  const p = estado.parte;
  if (!p.incidencia.nueva || p.incidencia.distinta) return false;
  const [otra] = mismoNumero(listaIncidencias(), p.incidencia);
  if (!otra) return false;
  estado.incCapa = { c: 'repetida', id: otra.id };
  render();
  return true;
}

/** Al cambiar el número o el año, lo contestado antes ya no vale. */
export function cambioDeNumero() {
  estado.parte.incidencia.distinta = false;
  preguntarRepetida();
}

export async function esLaMisma(id) {
  const inc = incidenciaPorId(id);
  const p = estado.parte;
  estado.incCapa = null;
  if (!inc || inc.tipo !== p.incidencia.tipo) return render();
  p.incidencia = deLista(inc);
  p.visita.n = siguienteVisita(listaIncidencias(), await db.listarPartes(), id);
  ponerAlDia(p);
  await guardarSiPuede();
  render();
  toast('Tu hoja se añadirá como otra visita', 4000);
}

export async function esOtra() {
  estado.parte.incidencia.distinta = true;
  estado.incCapa = null;
  await guardarSiPuede();
  render();
}

export function editarFijos() {
  const i = estado.parte.incidencia;
  if (!i.editaFijos) { i.fijosAntes = JSON.stringify(i.fijos); i.editaFijos = true; }
  guardarPronto();
  render();
}

export function anadirPunto() { estado.parte.visita.puntos.push(nuevoPunto()); guardarPronto(); render(); }
export function quitarPunto(k) { estado.parte.visita.puntos.splice(k, 1); guardarPronto(); render(); }

// ---------- Enviar ----------

/** Cierra la hoja y la manda: en una incidencia es un solo paso, no «cerrar» y luego «enviar». */
export async function enviarIncidencia() {
  const p = estado.parte;
  if (faltasIncidencia(p).length) {
    estado.incIntento = true;
    await guardarSiPuede();
    render();
    const el = document.getElementById('lista-faltas');
    if (el) el.scrollIntoView({ block: 'center' });
    return;
  }
  if (preguntarRepetida()) return;   // la lista ha podido cambiar desde que se escribió el número
  const aviso = await avisoPeso(p);
  if (aviso && !confirm(aviso)) return;
  // Otro equipo ha podido mandar una visita mientras se rellenaba esta.
  if (!p.rectificaA) p.visita.n = siguienteVisita(listaIncidencias(), await db.listarPartes(), p.incidencia.id);
  if (estado.parte !== p || p.estado !== 'borrador') return;   // un segundo toque
  ponerAlDia(p);
  const cierreAntes = p.cierre;
  p.cierre = isoLocal();
  p.estado = 'cerrado';
  if (!await guardarSiPuede()) {   // sigue en borrador, como está guardado
    p.cierre = cierreAntes;
    p.estado = 'borrador';
    return;
  }
  estado.enviarSolo = p.id;
  await ir('envio');
}
