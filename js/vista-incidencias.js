// Incidencias: botón y borradores del Inicio, lista de abiertas y cerradas, ficha con todas las visitas, y
// abrir una hoja (nueva, continuar o corregir). La hoja que se rellena está en vista-incidencia.js.

import * as db from './db.js';
import { api } from './servidor.js';
import { esc, fmtFecha, toast } from './util.js';
import { ESQUEMA, persona } from './modelo.js';
import {
  descargarIncidencias, nuevaHoja, hojaDeVisita, siguienteVisita, lugar, clase, diasAbierta, cuandoLista,
} from './incidencias.js';
import { estado, ir, render, guardarSiPuede, textoGuardado, capatazComoPersona, catalogo } from './estado.js';
import { conEspera } from './campos.js';
import { estadoTexto } from './vista-inicio.js';
import { corregir } from './vista-envio.js';
import { avisarSafari } from './compartidas.js';
import { APP_VERSION } from './app.js';

/** Permisos que manda el servidor (v30). Con un servidor anterior no hay nada: apagado. */
export function incidenciasCfg() {
  const i = (estado.config && estado.config.incidencias) || {};
  return { visible: Boolean(i.visible), oficina: Boolean(i.visible && i.oficina) };
}
export const listaIncidencias = () => (estado.incidencias && estado.incidencias.incidencias) || [];
export const incidenciaPorId = (id) => listaIncidencias().find((i) => i.id === id);

/** Vuelve a bajar la lista y repinta si se está viendo. No se espera: nunca frena ni avisa. */
export async function actualizarIncidencias() {
  const token = estado.perfil && estado.perfil.token;
  const vigente = () => Boolean(token && estado.perfil && estado.perfil.token === token);
  const { lista, alDia } = await descargarIncidencias(estado.config, estado.perfil, { vigente });
  if (token && !vigente()) return;
  estado.incidencias = lista;
  estado.incidenciasAlDia = alDia;
  if (['inicio', 'incidencias', 'incidencia-ver'].includes(estado.vista)) render();
}

// ---------- Inicio ----------

const esHoja = (p) => p.tipo === 'INCIDENCIA';
const sinEnviar = () => estado.lista.filter((p) => esHoja(p) && p.estado !== 'enviado')
  .sort((a, b) => (b.modificado || '').localeCompare(a.modificado || ''));

export function botonIncidencias() {
  if (!incidenciasCfg().visible) return '';
  const abiertas = listaIncidencias().filter((i) => i.estado === 'abierta').length;
  const n = sinEnviar().length;
  return `<button class="btn-tipo incidencia" data-action="inc-lista"><span class="tipo-grande">INCIDENCIAS</span><span>${
    estado.incidencias ? `${abiertas} abierta${abiertas === 1 ? '' : 's'}` : 'Ver y añadir'}${n ? ` · ${n} sin enviar` : ''}</span></button>`;
}

/** Hojas de este móvil que aún no han llegado a la oficina. Salen aunque el botón se apague: no se pierden. */
export function grupoHojas(titulo = 'Incidencias sin enviar') {
  const l = sinEnviar();
  return l.length ? `<h2 class="titulo-grupo">${titulo}</h2>${l.map(itemHoja).join('')}` : '';
}

function itemHoja(p) {
  const { numero, tipo, fijos } = p.incidencia;
  const abrir = `
  <button class="item item-parte ${p.estado}" data-action="abrir" data-id="${p.id}">
    <span class="etiqueta ${tipo.toLowerCase()}">${tipo}</span>
    <span class="item-info"><strong>${numero ? esc(numero) : '<span class="falta">Falta el nº de incidencia</span>'}</strong> · visita ${p.visita.n}${p.rev > 1 ? ' · corrección' : ''}
      <br><small>${esc(lugar(tipo, fijos) || 'Sin lugar todavía')} · ${estadoTexto(p)}</small></span>
    <span class="flecha">›</span>
  </button>`;
  return p.estado === 'borrador'
    ? `<div class="fila-parte">${abrir}<button class="papelera" data-action="borrar-borrador" data-id="${p.id}" aria-label="Borrar borrador de incidencia">🗑</button></div>` : abrir;
}

// ---------- Lista ----------

export const barraInc = (volver, textoVolver, titulo, sub, cls = 'incidencia') => `
  <header class="barra ${cls}">
    <button class="btn-volver" data-action="${volver}">‹ ${textoVolver}</button>
    <div class="barra-textos"><div class="barra-titulo" id="titulo-inc">${titulo}</div><div class="barra-sub">${sub}</div></div>
    <span class="guardado" id="guardado">${textoGuardado()}</span>
  </header>`;

function itemIncidencia(i) {
  const abierta = i.estado === 'abierta';
  return `
  <button class="item" data-action="inc-ver" data-id="${esc(i.id)}">
    <span class="etiqueta ${i.tipo === 'SUPER' ? 'super' : 'infra'}">${esc(i.tipo)}</span>
    <span class="item-info"><strong>${esc(i.numero)}</strong> · ${esc(i.lugar)}
      <br><small>${abierta ? diasAbierta(i) : 'cerrada'} · ${i.visitas.length} visita(s)</small>${abierta && i.banda ? ' <span class="mini">Banda</span>' : ''}
      ${abierta && i.pendiente ? `<br><small>Pendiente: ${esc(i.pendiente)}</small>` : ''}</span>
    <span class="flecha">›</span>
  </button>`;
}

export function vIncidencias() {
  const l = listaIncidencias();
  const abiertas = l.filter((i) => i.estado === 'abierta');
  const cerradas = l.filter((i) => i.estado !== 'abierta');
  const guardada = estado.incidencias;
  return `
  ${barraInc('ir-inicio', 'Inicio', 'Incidencias', esc(estado.perfil.capataz))}
  <main class="contenido">
    <button class="btn primario grande" data-action="inc-tipo">+ Incidencia nueva</button>
    ${grupoHojas('Sin enviar')}
    <h2 class="titulo-grupo">Abiertas (${abiertas.length})</h2>
    <p class="nota">${!guardada ? '⚠ Todavía no se ha podido descargar la lista. Hace falta cobertura.'
    : estado.incidenciasAlDia ? `Actualizada ${cuandoLista(guardada.descargada)}. Las ven todos los capataces.`
      : `⚠ Lista guardada ${cuandoLista(guardada.descargada)}: puede faltar alguna reciente.`}</p>
    ${abiertas.map(itemIncidencia).join('') || (guardada ? '<p class="vacio">No hay ninguna abierta.</p>' : '')}
    ${guardada ? `<h2 class="titulo-grupo">Cerradas hace poco</h2>${cerradas.map(itemIncidencia).join('') || '<p class="vacio">Ninguna.</p>'}` : ''}
  </main>
  ${estado.incCapa && estado.incCapa.c === 'tipo' ? vTipo() : ''}`;
}

const vTipo = () => `
  <div class="capa" data-action="inc-cerrar-capa"><div class="hoja" data-stop>
    <h2>Incidencia nueva</h2>
    <div class="tipos">
      <button class="btn-tipo infra" data-action="inc-nueva" data-tipo="INFRA"><span class="tipo-grande">INFRA</span><span>Vallado, pantallas, animales…</span></button>
      <button class="btn-tipo super" data-action="inc-nueva" data-tipo="SUPER"><span class="tipo-grande">SUPER</span><span>Desvíos, golpes de vía…</span></button>
    </div>
    <p class="nota">¿Ya ha ido alguien antes? No la crees otra vez: búscala en «Abiertas».</p>
    <button class="btn" data-action="inc-cerrar-capa">Cancelar</button>
  </div></div>`;

// ---------- Ficha ----------

export const avisoPendiente = (i) => (i.estado === 'abierta' && i.pendiente
  ? `<div class="aviso">${i.banda ? 'Banda de mantenimiento. ' : ''}Pendiente: ${esc(i.pendiente)}</div>` : '');

/** Una visita ya enviada. `botones`: en la ficha sí; al consultarla desde la hoja, no. */
export function visitaResumen(i, v, botones) {
  const fotos = Object.values(v.fotos || {}).reduce((a, n) => a + (Number(n) || 0), 0);
  const local = botones && estado.lista.find((p) => esHoja(p) && p.visita.id === v.id && p.rev === v.rev && p.estado === 'enviado');
  const personal = Array.isArray(v.personal) ? v.personal.join(', ') : v.nombre;
  return `
  <section class="tarjeta">
    <h2>Visita ${esc(v.n)}${v.rev > 1 ? ` <span class="mini">rev. ${esc(v.rev)}</span>` : ''} <small>${fmtFecha(v.fecha)} · ${esc(v.llegada)}${v.fin ? ` a ${esc(v.fin)}` : ''}</small></h2>
    <p class="texto-largo">${esc(v.medidas)}</p>
    <p class="nota">${esc(personal)}${v.externos ? ` · ${esc(v.externos)}` : ''} · ${fotos} foto(s)</p>
    ${v.pendiente ? `<p class="nota"><strong>Quedó pendiente:</strong> ${esc(v.pendiente)}</p>` : ''}
    ${botones && (local || v.mia) ? `<div class="fila-botones">
      ${local ? `<button class="btn secundario" data-action="abrir" data-id="${local.id}">Ver hoja enviada</button>` : ''}
      ${v.mia ? `<button class="btn secundario" data-action="inc-corregir" data-id="${esc(i.id)}" data-visita="${esc(v.id)}">Corregir</button>` : ''}
    </div>` : ''}
  </section>`;
}

export function vIncidenciaVer() {
  const i = incidenciaPorId(estado.incSel);
  if (!i) {
    return `${barraInc('inc-lista', 'Incidencias', 'Incidencia', '')}
  <main class="contenido"><p class="vacio">Esta incidencia ya no está en la lista.</p></main>`;
  }
  const f = i.fijos || {};
  const abierta = i.estado === 'abierta';
  return `
  ${barraInc('inc-lista', 'Lista', `${esc(i.numero)}/${esc(i.anio)}`, abierta ? diasAbierta(i) : 'Cerrada', i.tipo === 'SUPER' ? 'super' : 'infra')}
  <main class="contenido ${abierta ? 'con-pie' : ''}">
    <section class="tarjeta">
      <h2><span class="etiqueta ${i.tipo === 'SUPER' ? 'super' : 'infra'}">${esc(i.tipo)}</span> ${esc(clase(i.tipo, f) || 'Sin tipo')}</h2>
      <p>${esc(i.lugar)}</p>
      <p class="nota">Avisa: ${esc(f.avisa === 'crc' ? 'CRC' : f.avisaOtro || '')} · ${fmtFecha(f.fecha)} a las ${esc(f.hora)}</p>
      ${i.repetida ? '<p class="nota">⚠ Hay otra incidencia con este mismo número.</p>' : ''}
      ${(i.cambios || []).map((c) => `<p class="nota">✎ ${esc(c.que)} · ${esc(c.quien)} · ${fmtFecha(c.fecha)}</p>`).join('')}
    </section>
    ${avisoPendiente(i)}
    <h2 class="titulo-grupo">Visitas (${i.visitas.length})</h2>
    ${i.visitas.map((v) => visitaResumen(i, v, true)).reverse().join('')}
    ${incidenciasCfg().oficina ? `
    <section class="tarjeta"><h2>Oficina</h2>
      <button class="btn ${abierta ? 'peligro' : 'primario'}" data-action="inc-oficina" data-id="${esc(i.id)}">${abierta ? 'Cerrar incidencia' : 'Reabrir incidencia'}</button></section>` : ''}
  </main>
  ${abierta ? `<footer class="pie"><button class="btn primario grande" data-action="inc-continuar" data-id="${esc(i.id)}">Continuar: hoja nueva</button></footer>` : ''}`;
}

// ---------- Abrir una hoja ----------

const paraHoja = () => ({ capataz: estado.perfil.capataz, personal: [capatazComoPersona()], version: APP_VERSION, esquema: ESQUEMA });

function enSafari() {
  if (!avisarSafari()) return false;
  toast('En Safari no se pueden empezar hojas: abre la app desde su icono.', 5000);
  return true;
}

async function abrirHoja(p) {
  estado.parte = p;
  if (!await guardarSiPuede()) { estado.parte = null; estado.sinGuardar = false; return; }   // no se ha creado
  await ir('incidencia');
}

export async function nuevaIncidencia(tipo) {
  if (enSafari()) return;
  estado.incCapa = null;   // un segundo toque no crea otra
  await abrirHoja(nuevaHoja({ tipo, ...paraHoja() }));
}

/** Visita nueva de una abierta. Si ya hay una hoja empezada en este móvil, se sigue con ella. */
export async function continuarIncidencia(id) {
  const inc = incidenciaPorId(id);
  if (!inc || enSafari()) return;
  const partes = await db.listarPartes();
  if (estado.parte) return;   // un segundo toque: la hoja ya se está abriendo
  const empezada = partes.find((p) => esHoja(p) && p.estado === 'borrador' && !p.rectificaA && p.incidencia.id === id);
  await abrirHoja(empezada || nuevaHoja({ tipo: inc.tipo, inc, n: siguienteVisita(listaIncidencias(), partes, id), ...paraHoja() }));
}

/** Corrige una visita propia: con la hoja de este móvil (y sus fotos) si está; si no, con lo que tiene el servidor. */
export async function corregirVisita(id, visitaId) {
  const inc = incidenciaPorId(id);
  const v = inc && inc.visitas.find((x) => x.id === visitaId);
  if (!v || !v.mia) return;
  const suyas = (await db.listarPartes()).filter((p) => esHoja(p) && p.visita.id === visitaId).sort((a, b) => b.rev - a.rev);
  if (estado.parte) return;   // un segundo toque
  const empezada = suyas.find((p) => p.estado === 'borrador');
  if (empezada) { await abrirHoja(empezada); return; }
  if (suyas.length && suyas[0].rev >= v.rev) {
    estado.parte = suyas[0];
    await corregir();
    if (estado.vista === 'incidencia-ver') estado.parte = null;   // ha dicho que no
    return;
  }
  if (!confirm('Esta visita no está en este móvil. Se abre con sus datos, pero hay que volver a poner las fotos. ¿Seguir?')) return;
  const nombres = Array.isArray(v.personal) ? v.personal : [];
  const gente = nombres.map((nombre) => persona(catalogo().find((x) => x.nombre === nombre) || { nombre, otro: true }));
  await abrirHoja(hojaDeVisita(inc, v, { ...paraHoja(), personal: gente }));
}

/** La oficina cierra o reabre sin hacer una visita (lo comprueba también el servidor). */
export async function cambiarEstado(id) {
  const inc = incidenciaPorId(id);
  if (!inc || !incidenciasCfg().oficina) return;
  const nuevo = inc.estado === 'abierta' ? 'cerrada' : 'abierta';
  if (!confirm(nuevo === 'cerrada' ? `¿Cerrar la incidencia ${inc.numero}? Dejará de salir a los capataces en «Abiertas».`
    : `¿Reabrir la incidencia ${inc.numero}? Volverá a salir a todos los capataces.`)) return;
  const r = await conEspera('Guardando…', () => api('estadoIncidencia', { token: estado.perfil.token, id, estado: nuevo }));
  if (!r) return;
  await conEspera('Actualizando la lista…', actualizarIncidencias);
  toast(nuevo === 'cerrada' ? 'Incidencia cerrada' : 'Reabierta: vuelve a salir a los capataces', 4000);
}
