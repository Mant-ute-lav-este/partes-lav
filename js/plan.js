// Precarga del planificador del portal (servidor v29+, DISEÑO\PLAN-PLANIFICADOR.md).
// Al sincronizar, la app pide al servidor los trabajos planificados del capataz para ayer, hoy y
// mañana, y los guarda en el móvil (clave «planDia» de kv) para ofrecerlos sin cobertura al añadir
// trabajos. Va en segundo plano: si falla, no se avisa y el parte se hace a mano como siempre.

import * as db from './db.js';
import { api } from './servidor.js';
import { fechaLocal, isoLocal } from './util.js';

export const CLAVE_PLAN = 'planDia';
export const TIEMPO_PLAN = 15000;   // el servidor no puede cortar la llamada al portal: corta la app

/** Ayer, hoy y mañana (de madrugada el parte es de ayer; de noche se prepara el de mañana). */
export function fechasPlan(ahora = new Date()) {
  return [-1, 0, 1].map((n) => {
    const d = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate() + n);
    return fechaLocal(d);
  });
}

/**
 * Une lo descargado (`r`: { persona, fechas, trabajos }) con lo guardado (`previo`). Los días pedidos se
 * reemplazan enteros (un trabajo quitado del plan desaparece); los demás guardados se conservan si son
 * de la misma persona y no son anteriores a ayer. Cada trabajo va al día de su `fecha` (si no es uno de
 * los pedidos, no se guarda).
 * Forma: { persona, descargado, dias: { 'aaaa-mm-dd': [trabajos del portal] } }.
 */
export function unirPlan(previo, r, ahora = new Date()) {
  const desde = fechasPlan(ahora)[0];
  const dias = {};
  if (previo && previo.persona === r.persona && previo.dias && typeof previo.dias === 'object') {
    for (const [f, l] of Object.entries(previo.dias)) if (f >= desde && Array.isArray(l)) dias[f] = l;
  }
  const pedidas = Array.isArray(r.fechas) ? r.fechas : [];
  for (const f of pedidas) dias[f] = [];
  for (const t of Array.isArray(r.trabajos) ? r.trabajos : []) {
    const f = t && String(t.fecha || '');
    if (pedidas.includes(f)) dias[f].push(t);
  }
  return { persona: r.persona, descargado: isoLocal(ahora), dias };
}

/**
 * Descarga el plan y lo guarda. Nunca lanza error. Devuelve el plan guardado, o null si no se ha
 * guardado nada nuevo. Si la cuenta no ve la precarga (config.planificador.visible), se borra lo guardado.
 * Si el portal no da plan (sinPlan) o no hay red, se queda lo que hubiera.
 */
export async function descargarPlan(config, perfil, { ahora = new Date(), llamar = api } = {}) {
  try {
    if (!perfil || !perfil.token) return null;
    if (!(config && config.planificador && config.planificador.visible)) {
      await borrarPlan();
      return null;
    }
    const r = await llamar('planificado', { token: perfil.token, fechas: fechasPlan(ahora), persona: perfil.capataz || '' },
      { timeout: TIEMPO_PLAN, intentos: 1 });
    if (!r.visible) {
      await borrarPlan();
      return null;
    }
    if (r.sinPlan) return null;
    const plan = unirPlan(await db.kvGet(CLAVE_PLAN), r, ahora);
    await db.kvSet(CLAVE_PLAN, plan);
    return plan;
  } catch {
    return null;
  }
}

async function borrarPlan() {
  if (await db.kvGet(CLAVE_PLAN)) await db.kvSet(CLAVE_PLAN, null);
}
