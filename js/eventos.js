// Manejadores de los eventos de la app (escribir, cambiar, enviar formularios y pulsar botones).
// Se enganchan una sola vez al contenedor #app desde app.js.

import * as db from './db.js';
import { api, hayServidor, SESION_NO_VALIDA } from './servidor.js';
import { procesarSalida } from './salida.js';
import { setPath, toast, MAX_FORMATO1 } from './util.js';
import { nombrePuesto, unirVias, errorPinNuevo } from './validaciones.js';
import {
  nuevaMaquinaVia, nuevoTajo, nuevoRealizado, persona, EQUIPOS, textoMedidas, nuevaOcupacion, nuevoProducto, MAX_PRODUCTOS, aplicarCasoLista, quitarDatosLista, codigoSios,
  nuevoCaso, vistaDeParte,
} from './modelo.js';
import { herbicidaCfg, pintarCasos, pintarCalculosHer } from './vista-herbicida.js';
import {
  app, estado, entrarApp, sincronizar, cargarConfigServidor, refrescarVista, registrarSync, sesionCaducada, ir, render,
  guardarSiPuede, guardarPronto, maquinasDeVia, maquinasViaCfg, personalMaqCfg, catalogo, equiposCfg, medidasCfg,
} from './estado.js';
import { aplicarHora, aplicarPk, conEspera } from './campos.js';
import {
  ITER_PIN, terminarAcceso, reentrar, cerrarSesion, hashPin, cargarConfigArchivo, guardarConfig,
} from './vista-acceso.js';
import { nuevoParte, contestarRepetir } from './vista-inicio.js';
import { textoEspacio } from './espacio.js';
import { guardarAspecto } from './aspecto.js';
import { aplicarExtra, extrasATodos } from './vista-extras.js';
import { pintarResultados, copiarPersonal, anadirOtro, borrarParte, cerrarParte } from './vista-parte.js';
import {
  trabajoActual, nuevoTrabajo, pedirTrabajo, anadirDelPlan, copiarTrabajoAnterior, anadirFotos, borrarFoto, borrarTrabajo,
  filasAparato, aplicarAparatos, destinoAparato,
} from './vista-trabajo.js';
import { anadirDrp, quitarDrp } from './vista-drp.js';
import { referenciaDe, borrarPase, avisarSafari } from './compartidas.js';
import {
  abrirOrigenFoto, origenFotoMovil, origenFotoWhatsapp, origenFotoVolver, origenFotoHecho, cerrarOrigenFoto,
} from './vista-origen-foto.js';
import {
  abrirCompartidas, cerrarCompartidas, elegirTrabajoCompartidas, otroTrabajoCompartidas, colocarCompartidas, descartarCompartidas,
} from './vista-compartidas.js';
import {
  enviarServidor, procesarYMostrar, enviarPorGmail, enviar, corregir, prepararEnvioActual, descartarParte,
} from './vista-envio.js';
import { nuevaIncidencia, continuarIncidencia, corregirVisita, cambiarEstado } from './vista-incidencias.js';
import {
  alCambiarHoja, cambioDeNumero, esLaMisma, esOtra, editarFijos, anadirPunto, quitarPunto, enviarIncidencia,
} from './vista-incidencia.js';

// ---------- Solo se toca un borrador ----------
// Un parte cerrado, en cola o enviado ya no se cambia (solo se corrige con una revisión nueva).
// La regla se comprueba UNA vez, aquí: al principio de onClick para las acciones de esta lista, y
// al principio de onInput/onChange para todos los campos del parte. Al añadir un botón nuevo que
// cambie el parte, ponlo en esta lista; la prueba «eventos: cada botón está apuntado…» obliga a
// decidirlo.
export const ACCIONES_BORRADOR = new Set([
  'nuevo-realizado', 'quitar-realizado', 'nuevo-vagon', 'quitar-vagon', 'quitar-persona', 'anadir-persona',
  'copiar-personal', 'anadir-otro', 'extras-a-todos', 'extras-no', 'extras-si', 'extras-cerrar',
  'nuevo-trabajo', 'copiar-trabajo-anterior', 'borrar-trabajo', 'anadir-aparato', 'quitar-aparato',
  'anadir-desvio', 'quitar-desvio', 'nuevo-equipo', 'quitar-equipo', 'nueva-maqvia', 'quitar-maqvia',
  'nuevo-tajo', 'quitar-tajo', 'foto', 'foto-formato', 'anadir-drp', 'quitar-drp', 'borrar-foto',
  'borrar-parte', 'cerrar-parte', 'origen-foto-movil', 'origen-foto-whatsapp',
  'nueva-ocupacion', 'quitar-ocupacion', 'elegir-caso', 'nuevo-producto', 'quitar-producto',
  'anadir-caso', 'anadir-caso-mano', 'plan-anadir', 'plan-blanco', 'plan-no-hecho',
  'inc-editar-fijos', 'inc-es-misma', 'inc-es-otra', 'inc-punto', 'inc-quitar-punto', 'inc-enviar',
]);

const esBorrador = () => Boolean(estado.parte && estado.parte.estado === 'borrador');

export function aplicarBind(el) {
  if (!esBorrador()) return;
  let v;
  if (el.type === 'checkbox') v = el.checked;
  else if (el.type === 'radio') {
    if (!el.checked) return;
    v = el.dataset.tipo === 'bool' ? el.value === 'si' : el.value;
  } else if (el.type === 'number') v = el.value === '' ? null : Number(el.value);
  else v = el.value;
  setPath(estado.parte, el.dataset.bind, v);
  if (estado.parte.medidas) estado.parte.antiincendios = textoMedidas(estado.parte);
  const g = document.getElementById('guardado');
  if (g) g.textContent = 'Guardando…';
  guardarPronto();
}

export function onInput(e) {
  const el = e.target;
  if (el.id === 'buscar-persona') {
    estado.busqueda = el.value;
    pintarResultados();
    return;
  }
  if (el.id === 'buscar-sios') {   // HERBICIDA, lista de casos: lo escrito no es del parte hasta elegir
    estado.buscaSios = el.value;
    pintarCasos();
    return;
  }
  // Todo lo demás que se escribe es un campo del parte.
  if (!esBorrador()) return;
  setTimeout(alCambiarHoja);   // INCIDENCIA: cuánto falta para enviar, minutos… después de guardar el dato
  // HERBICIDA: nº de SIOS con propuestas de la lista de la campaña (sin repintar, para no perder el teclado).
  if (el.id === 'buscar-caso') {
    aplicarBind(el);
    const t = trabajoActual();
    // Venía de la lista y se cambia el nº a mano: la línea, vía, PK y m² eran de otro caso, se vacían
    // (una sola vez: luego deLista ya es false). Se repinta y el cursor vuelve al final del nº.
    if (t && t.deLista) {
      quitarDatosLista(t);
      guardarPronto();
      render();
      const nuevo = app.querySelector('#buscar-caso');
      if (nuevo) { nuevo.focus(); const n = nuevo.value.length; nuevo.setSelectionRange(n, n); }
      return;
    }
    pintarCasos();
    return;
  }
  if (el.dataset.pk) { aplicarPk(el, false); return; }
  if (el.dataset.hora) { aplicarHora(el, false); return; }
  if (el.dataset.extra) { aplicarExtra(el); return; }
  if (el.dataset.aparatoTxt || el.dataset.desvioTxt) {
    const { t, prop, i } = destinoAparato(el, 'Txt');
    if (!t) return;
    filasAparato(t, prop)[i].nombre = el.value;
    aplicarAparatos(t, false, prop);
    guardarPronto();
    return;
  }
  if (el.matches('[data-bind]') && el.type !== 'radio' && el.type !== 'checkbox') {
    aplicarBind(el);
    pintarCalculosHer();   // HERBICIDA: dosis y caldo cambian los cálculos al momento
  }
}

export async function onChange(e) {
  const el = e.target;
  if (el.id === 'in-config') {
    const f = el.files[0];
    el.value = '';
    if (f) cargarConfigArchivo(f);
    return;
  }
  // Menú → Aspecto (tema y letra): se aplica y se guarda en este móvil al instante, sin repintar el Menú.
  if (el.dataset.aspecto) {
    guardarAspecto({ [el.dataset.aspecto]: el.value });
    return;
  }
  // Todo lo demás (fotos, DRP y campos) cambia el parte abierto.
  if (!esBorrador()) {
    if (el.files) el.value = '';
    return;
  }
  setTimeout(alCambiarHoja);
  if (el.id === 'in-camara' || el.id === 'in-galeria') {
    const files = [...el.files];
    el.value = '';
    if (files.length && estado.fotoPendiente) await anadirFotos(files, estado.fotoPendiente);
    return;
  }
  if (el.id === 'in-drp') {
    const files = [...el.files];
    el.value = '';
    if (files.length) await anadirDrp(files);
    return;
  }
  if (el.dataset.aparato || el.dataset.desvio) {
    const { t, prop, i } = destinoAparato(el);
    if (!t) return;
    const otro = el.value === '__otro';
    filasAparato(t, prop)[i] = { nombre: otro ? '' : el.value, otro };
    aplicarAparatos(t, true, prop);
    guardarPronto();
    render();
    if (otro) {
      const inp = app.querySelector(el.dataset.desvio ? `[data-desvio-txt="${el.dataset.desvio}"]` : `[data-aparato-txt="${i}"]`);
      if (inp) inp.focus();
    }
    return;
  }
  // ¿Trabajo finalizado? Sí / No, sin terminar / No realizado (un no realizado tampoco está finalizado).
  if (el.dataset.fin) {
    const t = trabajoActual();
    if (!t || !el.checked) return;
    t.finalizado = el.value === 'si';
    t.noRealizado = el.value === 'noreal';
    guardarPronto();
    render();
    return;
  }
  // Motivo de «jornada sin trabajos»: es del parte, no de un trabajo.
  if (el.matches('[data-motivo-parte]')) {
    const p = estado.parte;
    p[el.dataset.otro] = el.value === '__otro';
    p[el.dataset.campo] = p[el.dataset.otro] ? '' : el.value;
    guardarPronto();
    render();
    if (p[el.dataset.otro]) { const inp = app.querySelector(`[data-bind="${el.dataset.campo}"]`); if (inp) inp.focus(); }
    return;
  }
  if (el.dataset.motivoLista) {
    const t = trabajoActual();
    if (!t) return;
    const motivo = el.dataset.campo;
    const esOtro = el.dataset.otro;
    t[esOtro] = el.value === '__otro';
    t[motivo] = t[esOtro] ? '' : el.value;
    guardarPronto();
    render();
    if (t[esOtro]) { const inp = app.querySelector(`[data-bind="${el.dataset.motivoLista}.${motivo}"]`); if (inp) inp.focus(); }
    return;
  }
  if (el.dataset.motivo) {
    const t = trabajoActual();
    if (!t) return;
    t.motivoOtro = el.value === '__otro';
    t.motivoActuacion = t.motivoOtro ? '' : el.value;
    guardarPronto();
    render();
    if (t.motivoOtro) { const inp = app.querySelector(`[data-bind="${el.dataset.motivo}.motivoActuacion"]`); if (inp) inp.focus(); }
    return;
  }
  if (el.matches('select[data-maqvia]')) {
    const p = estado.parte;
    const i = Number(el.dataset.maqvia);
    const horas = p.maquinasVia[i].horas;
    const c = maquinasDeVia()[Number(el.value)];
    p.maquinasVia[i] = el.value === 'otro' ? { ...nuevaMaquinaVia(), horas, otro: true }
      : c ? { descripcion: c.descripcion, uic: c.uic || '', trabajo: c.trabajo || '', horas, otro: false }
        : { ...nuevaMaquinaVia(), horas };
    guardarPronto();
    render();
    if (el.value === 'otro') { const inp = app.querySelector(`[data-bind="maquinasVia.${i}.descripcion"]`); if (inp) inp.focus(); }
    return;
  }
  if (el.matches('select[data-puesto]')) {
    const p = estado.parte;
    if (el.value === '') return;
    const puesto = el.dataset.puesto;
    const c = personalMaqCfg()[Number(el.value)];
    if (el.value !== 'otro' && c && p.personal.some((x) => x.puesto === puesto && x.nombre === c.nombre)) {
      toast(`${c.nombre} ya está en ${nombrePuesto(p, puesto)}`);
      render();
      return;
    }
    p.personal.push({ ...persona(el.value === 'otro' ? { otro: true } : c), puesto });
    guardarPronto();
    render();
    if (el.value === 'otro') {
      const inp = app.querySelector(`[data-bind="personal.${p.personal.length - 1}.nombre"]`);
      if (inp) inp.focus();
    }
    return;
  }
  // HERBICIDA: máquina de la lista de la campaña (u «Otra»).
  if (el.matches('select[data-maqher]')) {
    const c = herbicidaCfg().maquinas[Number(el.value)];
    estado.parte.maquinaHer = el.value === 'otro' ? { descripcion: '', otro: true }
      : { descripcion: c && el.value !== '' ? c.descripcion : '', otro: false };
    guardarPronto();
    render();
    if (el.value === 'otro') { const inp = app.querySelector('[data-bind="maquinaHer.descripcion"]'); if (inp) inp.focus(); }
    return;
  }
  // HERBICIDA: producto de la lista (u «Otro»). La dosis escrita se conserva; si no hay, la habitual de la lista.
  if (el.matches('select[data-producto]')) {
    const k = Number(el.dataset.producto);
    const x = estado.parte.productos[k];
    if (!x) return;
    const c = herbicidaCfg().productos[Number(el.value)];
    if (el.value === 'otro') Object.assign(x, { nombre: '', otro: true });
    else Object.assign(x, { nombre: c && el.value !== '' ? c.nombre : '', otro: false, dosis: x.dosis || (c && c.dosis) || '' });
    guardarPronto();
    render();
    if (el.value === 'otro') { const inp = app.querySelector(`[data-bind="productos.${k}.nombre"]`); if (inp) inp.focus(); }
    return;
  }
  if (el.matches('select[data-lista]')) {
    const lista = el.dataset.lista;
    const c = equiposCfg(lista)[Number(el.value)];
    estado.parte[lista][Number(el.dataset.i)] = el.value === 'otro' ? { descripcion: '', matricula: '', otro: true }
      : c ? { descripcion: c.descripcion, matricula: c.matricula || '', otro: false }
        : { descripcion: '', matricula: '', otro: false };
    guardarPronto();
    render();
    if (el.value === 'otro') {
      const inp = app.querySelector(`[data-bind="${lista}.${el.dataset.i}.descripcion"]`);
      if (inp) inp.focus();
    }
    return;
  }
  if (el.dataset.pk) { aplicarPk(el, true); return; }
  if (el.dataset.hora) { aplicarHora(el, true); return; }
  if (el.dataset.extra) { aplicarExtra(el); return; }
  if (el.dataset.coste) {
    const t = trabajoActual();
    if (!t) return;
    // Una casilla o ninguna: al marcar una se desmarca la otra; al quitarla, queda en ninguno.
    t.tipoCoste = el.checked ? el.dataset.coste : '';
    guardarPronto();
    render();
    return;
  }
  // Vías (SUPER, tajo de vía, trabajo de locomotora/dresina): se pueden marcar varias.
  if (el.dataset.viasOp) {
    const p = estado.parte;
    const marcadas = [...app.querySelectorAll(`input[data-vias-op="${el.dataset.viasOp}"]:checked`)].map((x) => x.value);
    setPath(p, el.dataset.viasOp, unirVias(marcadas));
    guardarPronto();
    return;
  }
  if (el.dataset.medida != null) {
    const p = estado.parte;
    const m = el.dataset.medida;
    p.medidas = el.checked ? [...new Set([...p.medidas, m])] : p.medidas.filter((x) => x !== m);
    // Mismo orden que la lista, para que el PDF salga siempre igual.
    p.medidas.sort((a, b) => medidasCfg().indexOf(a) - medidasCfg().indexOf(b));
    p.antiincendios = textoMedidas(p);
    guardarPronto();
    return;
  }
  if (!el.matches('[data-bind]')) return;
  aplicarBind(el);
  if (el.dataset.bind === 'incidencia.numero' || el.dataset.bind === 'incidencia.anio') { cambioDeNumero(); return; }
  // «Máquina averiada»: la fecha sale puesta con la del parte (se puede cambiar).
  if (el.dataset.bind === 'averia.si' && el.checked && estado.parte.averia && !estado.parte.averia.fecha) estado.parte.averia.fecha = estado.parte.fecha;
  // Al contestar «Sí», aparece directamente la primera fila para elegir.
  for (const [lista, e] of Object.entries(EQUIPOS)) {
    if (el.dataset.bind === e.usa && estado.parte[e.usa] && !estado.parte[lista].length) {
      estado.parte[lista].push({ descripcion: '', matricula: '', otro: false });
    }
  }
  if (el.hasAttribute('data-rerender')) render();
}

export async function onSubmit(e) {
  e.preventDefault();
  const f = e.target;
  const tipo = f.dataset.form;
  if (tipo === 'capataz-otro') {
    const nombre = f.nombre.value.trim();
    if (!nombre) return;
    estado.setupCapataz = nombre;
    ir('setup-pin');
  } else if (tipo === 'crear-pin') {
    const pin1 = f.pin1.value.trim();
    const pin2 = f.pin2.value.trim();
    if (errorPinNuevo(pin1)) return toast(errorPinNuevo(pin1), 5000);
    if (pin1 !== pin2) return toast('Los dos PIN no coinciden');
    const salt = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
    const hash = await hashPin(pin1, salt, ITER_PIN);
    const nuevoPin = { salt, hash, iter: ITER_PIN };
    if (estado.cambiandoPin) {
      if (estado.perfil.token) {
        // Con registro, el PIN también es la contraseña del servidor: se cambia en los dos sitios.
        const ok = await conEspera('Guardando el PIN…', () => api('pin', { token: estado.perfil.token, pin: pin1 }));
        if (!ok) return;   // conEspera ya ha dicho por qué (sin conexión, PIN fácil…)
      }
      estado.perfil = { ...estado.perfil, pin: nuevoPin };
    } else {
      estado.perfil = { capataz: estado.setupCapataz, pin: nuevoPin };
    }
    await db.kvSet('perfil', estado.perfil);
    await db.kvSet('intentosPin', null);
    estado.cambiandoPin = false;
    toast('PIN guardado');
    ir('inicio');
  } else if (tipo === 'reg-email') {
    const email = f.email.value.trim().toLowerCase();
    const ok = await conEspera('Enviando el código…', () => api('codigo', { email }));
    if (ok) { estado.reg = { email }; ir('reg-codigo'); }
  } else if (tipo === 'reg-codigo') {
    const codigo = f.codigo.value.trim();
    const r = await conEspera('Comprobando…', () => api('verificar', { email: estado.reg.email, codigo }));
    if (r) { estado.reg.codigo = codigo; ir('reg-nombre'); }
  } else if (tipo === 'reg-nombre') {
    const texto = f.texto.value.trim();
    estado.reg.texto = texto;
    const { email, codigo } = estado.reg;
    const r = await conEspera('Buscando…', () => api('buscarNombre', { email, codigo, texto }));
    if (r) { estado.reg.nombre = r.nombre; ir('reg-pin'); }
  } else if (tipo === 'reg-pin') {
    const pin1 = f.pin1.value.trim();
    const pin2 = f.pin2.value.trim();
    if (errorPinNuevo(pin1)) return toast(errorPinNuevo(pin1), 5000);
    if (pin1 !== pin2) return toast('Los dos PIN no coinciden');
    const { email, codigo, nombre } = estado.reg;
    const r = await conEspera('Registrando…', () => api('registro', { email, codigo, nombre, pin: pin1 }));
    if (r) await terminarAcceso(r, email, pin1);
  } else if (tipo === 'login') {
    const email = f.email.value.trim().toLowerCase();
    const pin = f.pin.value.trim();
    const r = await conEspera('Entrando…', () => api('login', { email, pin }));
    if (r) await terminarAcceso(r, email, pin);
  } else if (tipo === 'reentrar') {
    if (!await reentrar(f.pin.value.trim())) f.pin.value = '';
  } else if (tipo === 'rec-email') {
    const email = f.email.value.trim().toLowerCase();
    const ok = await conEspera('Enviando el código…', () => api('codigo', { email, para: 'pin' }));
    if (ok) { estado.reg = { email, para: 'pin' }; ir('rec-pin'); }
  } else if (tipo === 'rec-pin') {
    const codigo = f.codigo.value.trim();
    const pin1 = f.pin1.value.trim();
    const pin2 = f.pin2.value.trim();
    if (errorPinNuevo(pin1)) return toast(errorPinNuevo(pin1), 5000);
    if (pin1 !== pin2) return toast('Los dos PIN no coinciden');
    const { email } = estado.reg;
    const r = await conEspera('Guardando el PIN…', () => api('nuevoPin', { email, codigo, pin: pin1 }));
    if (r) await terminarAcceso(r, email, pin1);
  } else if (tipo === 'pin') {
    // Clave propia: hasta la 0.20.2 compartía «fallos» con los errores pendientes y se pisaban.
    const guardados = await db.kvGet('intentosPin');
    const fallos = guardados && typeof guardados.n === 'number' ? guardados : { n: 0, hasta: 0 };
    if (Date.now() < fallos.hasta) {
      return toast(`Demasiados intentos. Espera ${Math.ceil((fallos.hasta - Date.now()) / 1000)} segundos.`);
    }
    const { salt, hash, iter } = estado.perfil.pin;
    if ((await hashPin(f.pin.value.trim(), salt, iter)) === hash) {
      await db.kvSet('intentosPin', null);
      return entrarApp();
    }
    fallos.n += 1;
    if (fallos.n >= 5) fallos.hasta = Date.now() + 60000 * (fallos.n - 4);
    await db.kvSet('intentosPin', fallos);
    f.pin.value = '';
    toast('PIN incorrecto');
  }
  return undefined;
}

export async function onClick(e) {
  const el = e.target.closest('[data-action],[data-stop]');
  if (!el || !app.contains(el) || el.hasAttribute('data-stop')) return;
  const p = estado.parte;
  const i = el.dataset.i == null ? null : Number(el.dataset.i);
  if (ACCIONES_BORRADOR.has(el.dataset.action) && !esBorrador()) return;
  switch (el.dataset.action) {
    case 'elegir-config': document.getElementById('in-config').click(); break;
    case 'config-ejemplo':
      try {
        await guardarConfig(await (await fetch('ejemplo/config-ejemplo.json')).json());
      } catch (err) { toast(`No se han podido cargar los datos de ejemplo: ${err.message}`, 5000); }
      break;
    case 'elegir-capataz': estado.setupCapataz = el.dataset.nombre; ir('setup-pin'); break;
    case 'olvido-pin':
      if (hayServidor()) {
        // Desde «Ya tengo cuenta», con el correo que haya escrito; desde el PIN, con el de su cuenta.
        const escrito = app.querySelector('input[name="email"]');
        estado.reg = { email: (escrito && escrito.value.trim().toLowerCase()) || (estado.perfil && estado.perfil.email) || '' };
        ir('rec-email');
      } else if (confirm('Vas a crear un PIN nuevo. Tus partes no se borran. ¿Seguir?')) {
        estado.setupCapataz = estado.perfil.capataz;
        ir('setup-pin');
      }
      break;
    case 'ir': ir(el.dataset.vista); break;
    case 'volver-entrar': ir('reentrar'); break;
    case 'reenviar-codigo': {
      const { email, para } = estado.reg;
      const ok = await conEspera('Enviando otro código…', () => api('codigo', { email, para }));
      if (ok) toast('Te hemos enviado otro código', 3500);
      break;
    }
    case 'comprobar-cuenta': {
      const ok = await conEspera('Comprobando…', () => sincronizar({ avisar: true }));
      if (ok && estado.perfil.cuenta === 'pendiente') toast('La oficina aún no ha aprobado tu registro. Prueba más tarde.', 4000);
      break;
    }
    case 'enviar-pendientes':
      await conEspera('Enviando…', async () => {
        const r = await procesarSalida();
        if (r.enviados) toast(r.enviados === 1 ? 'Parte recibido en la oficina ✓' : `${r.enviados} partes recibidos en la oficina ✓`, 4000);
        else if (r.pendientes) {
          // El rechazo de una sesión vieja no cuenta si ya se ha vuelto a entrar.
          const fallo = (await db.listarSalida()).find((i) => i.error && (i.error !== SESION_NO_VALIDA || sesionCaducada()));
          toast(fallo ? fallo.error : 'Todavía no se ha podido enviar. Se enviará solo cuando haya cobertura.', 5000);
        }
        refrescarVista();
      });
      break;
    case 'actualizar-lista': {
      estado.menu = false;
      render();
      const ok = await conEspera('Descargando la lista…', () => cargarConfigServidor().then(() => true));
      if (ok && estado.perfil.cuenta === 'pendiente') toast('La oficina aún no ha aprobado tu registro: la lista llegará cuando lo haga.', 5000);
      else if (ok) toast(`Lista actualizada: ${estado.config.trabajadores.length} trabajadores`);
      break;
    }
    case 'cerrar-sesion': {
      // Lo que está en cola sale con la cuenta que haya al enviarlo: no se deja cerrar con partes sin enviar.
      const ps = await db.listarPartes();
      const sinEnviar = ps.filter((x) => x.estado === 'cerrado' || x.estado === 'en-cola').length;
      if (sinEnviar) {
        estado.menu = false;
        render();
        toast(`Tienes ${sinEnviar === 1 ? '1 parte' : `${sinEnviar} partes`} sin enviar. Envíalos antes de cerrar sesión.`, 6000);
        break;
      }
      const borradores = ps.filter((x) => x.estado === 'borrador').length;
      const aviso = borradores
        ? `Hay ${borradores === 1 ? '1 borrador' : `${borradores} borradores`} sin terminar: quien entre después en este móvil los verá. `
        : '';
      if (confirm(`${aviso}Se cerrará la sesión en este móvil. Los partes no se borran. ¿Seguir?`)) cerrarSesion();
      break;
    }
    case 'reintentar-salida': registrarSync(); await procesarYMostrar(p.id); break;
    case 'enviar-gmail': enviarPorGmail(); break;
    case 'descartar-parte': descartarParte(); break;
    case 'menu':
      estado.menu = true;
      render();
      try { estado.espacio = textoEspacio(await navigator.storage.estimate()); render(); } catch { /* navegador sin estimate: no sale la línea */ }
      break;
    case 'cerrar-menu': estado.menu = false; render(); break;
    case 'cambiar-pin': estado.cambiandoPin = true; ir('setup-pin'); break;
    case 'cambiar-capataz':
      if (confirm('Vas a elegir otro capataz y crear su PIN. Los partes ya hechos no se borran. ¿Seguir?')) {
        estado.cambiandoPin = false;
        ir('setup-capataz');
      }
      break;
    case 'bloquear': borrarPase().catch(() => {}); ir('pin'); break;   // bloquear acaba también el pase de WhatsApp
    case 'ir-inicio': ir('inicio'); break;
    case 'nuevo':
      if (avisarSafari()) { toast('En Safari no se pueden empezar partes: abre la app desde su icono.', 5000); break; }
      if (el.dataset.tipo === 'MAQUINARIA') { estado.eligeMaquina = true; render(); } else nuevoParte(el.dataset.tipo);
      break;
    case 'elegir-maquina': {
      estado.eligeMaquina = false;
      if (avisarSafari()) { render(); break; }
      const m = el.dataset.otra ? { descripcion: '', uic: '', parte: el.dataset.otra, otro: true }
        : maquinasViaCfg()[Number(el.dataset.j)];
      if (m) nuevoParte('MAQUINARIA', m);
      break;
    }
    case 'cerrar-eleccion': estado.eligeMaquina = false; render(); break;
    case 'repetir-si': contestarRepetir(true); break;
    case 'repetir-no': contestarRepetir(false); break;
    case 'cerrar-repetir': estado.repetir = null; render(); break;
    case 'compartidas-abrir': abrirCompartidas(); break;
    case 'compartidas-cerrar': cerrarCompartidas(); break;
    case 'compartidas-trabajo': elegirTrabajoCompartidas(Number(el.dataset.k)); break;
    case 'compartidas-otro': otroTrabajoCompartidas(); break;
    case 'compartidas-fase': colocarCompartidas(el.dataset.fase); break;
    case 'compartidas-descartar': descartarCompartidas(); break;
    case 'nuevo-realizado': p.realizados.push(nuevoRealizado()); await guardarSiPuede(); render(); break;
    case 'quitar-realizado':
      if (confirm(`¿Quitar el trabajo ${i + 1}?`)) { p.realizados.splice(i, 1); guardarPronto(); render(); }
      break;
    case 'nueva-ocupacion': p.ocupaciones.push(nuevaOcupacion(p.ocupaciones[p.ocupaciones.length - 1])); await guardarSiPuede(); render(); break;
    case 'quitar-ocupacion':
      if (confirm(`¿Quitar la ocupación ${i + 1}?`)) { p.ocupaciones.splice(i, 1); guardarPronto(); render(); }
      break;
    case 'nuevo-producto':
      if (p.productos.length < MAX_PRODUCTOS) { p.productos.push(nuevoProducto()); guardarPronto(); render(); }
      break;
    case 'quitar-producto': p.productos.splice(i, 1); guardarPronto(); render(); break;
    case 'elegir-caso': {
      const t = trabajoActual();
      const c = herbicidaCfg().casos.find((x) => String(x.caso) === el.dataset.caso);
      if (!t || !c) break;
      const n = String(c.caso).replace(/\D/g, '');
      const ya = p.trabajos.findIndex((x) => x !== t && codigoSios(x) === n);
      if (ya >= 0) { toast(`El SIOS ${c.caso} ya está en el caso ${ya + 1}.`, 4000); break; }
      aplicarCasoLista(t, c);
      await guardarSiPuede();
      render();
      if (!c.desbroce) toast(`Ojo: en la lista al caso ${c.caso} le falta el desbroce.`, 5000);
      break;
    }
    case 'abrir-casos': estado.verCasos = true; estado.buscaSios = ''; render(); window.scrollTo(0, 0); break;
    case 'cerrar-casos': estado.verCasos = false; render(); window.scrollTo(0, 0); break;
    case 'anadir-caso': {
      const c = herbicidaCfg().casos.find((x) => String(x.caso) === el.dataset.caso);
      if (!c) break;
      const ya = p.trabajos.findIndex((x) => codigoSios(x) === String(c.caso).replace(/\D/g, ''));
      if (ya >= 0) { toast(`El SIOS ${c.caso} ya está en la lista (caso ${ya + 1}).`, 4000); break; }
      p.trabajos.push(aplicarCasoLista(nuevoCaso(), c));
      estado.buscaSios = '';
      await guardarSiPuede();
      render();
      const b = app.querySelector('#buscar-sios');
      if (b) b.focus();   // para seguir escribiendo el siguiente nº
      toast(c.desbroce ? `SIOS ${c.caso} añadido (caso ${p.trabajos.length})` : `SIOS ${c.caso} añadido. Ojo: en la lista le falta el desbroce.`, c.desbroce ? 2500 : 5000);
      break;
    }
    case 'anadir-caso-mano': {
      // Un nº que no está en la lista de la campaña: se abre su ficha para poner línea, vía, PK y m².
      const n = el.dataset.caso;
      if (!n || p.trabajos.some((x) => codigoSios(x) === n)) break;
      const t = nuevoCaso();
      t.referencia.codigo = n;
      p.trabajos.push(t);
      estado.buscaSios = '';
      estado.trabajoIdx = p.trabajos.length - 1;
      ir('trabajo');
      break;
    }
    case 'nuevo-vagon': p.vagones.push({ tipo: '', uic: '', m3: '' }); await guardarSiPuede(); render(); break;
    case 'quitar-vagon': p.vagones.splice(i, 1); guardarPronto(); render(); break;
    case 'abrir': {
      estado.parte = await db.getParte(el.dataset.id);
      if (estado.parte) ir(estado.parte.estado === 'borrador' ? vistaDeParte(estado.parte) : 'envio');
      break;
    }
    case 'quitar-persona': p.personal.splice(i, 1); guardarPronto(); render(); break;
    case 'extras-a-todos': extrasATodos(); break;
    case 'extras-no': p.usaExtras = false; estado.preguntaExtras = false; await guardarSiPuede(); cerrarParte(); break;
    case 'extras-si': p.usaExtras = true; await guardarSiPuede(); render(); break;
    case 'extras-cerrar': estado.preguntaExtras = false; render(); cerrarParte(); break;
    case 'extras-volver': estado.preguntaExtras = false; render(); break;
    case 'anadir-persona': {
      const x = catalogo().find((y) => y.nombre === el.dataset.nombre);
      if (x) { p.personal.push(persona(x)); guardarPronto(); render(); toast(`${x.nombre} añadido`); }
      break;
    }
    case 'copiar-personal': copiarPersonal(); break;
    case 'abrir-otro': estado.otroAbierto = true; render(); break;
    case 'cancelar-otro': estado.otroAbierto = false; render(); break;
    case 'anadir-otro': anadirOtro(); break;
    case 'nuevo-trabajo': pedirTrabajo(); break;
    case 'plan-anadir': {
      const el = app.querySelector('input[name="plan-elegido"]:checked');
      anadirDelPlan(el && el.value);
      break;
    }
    case 'plan-blanco': estado.hojaPlan = false; nuevoTrabajo(); break;
    case 'plan-no-hecho': {
      // Trabajo del plan que no se hizo: queda como «No realizado» y se pide el motivo (no se quita).
      const t = trabajoActual();
      if (!t) break;
      t.finalizado = false;
      t.noRealizado = true;
      guardarPronto();
      render();
      const sel = app.querySelector('[data-motivo-lista]');
      if (sel) sel.scrollIntoView({ block: 'center' });
      break;
    }
    case 'cerrar-hoja-plan': estado.hojaPlan = false; render(); break;
    case 'editar-trabajo':
    case 'ir-trabajo': estado.trabajoIdx = i; ir('trabajo'); break;
    case 'volver-parte': ir('parte'); break;
    case 'trabajo-listo':
      // Solo se pregunta al terminar el último; si edita uno anterior, vuelve directo al parte.
      // HERBICIDA vuelve siempre a su lista de casos, donde se añade el siguiente.
      if (p.tipo !== 'HERBICIDA' && estado.trabajoIdx === p.trabajos.length - 1) { estado.preguntaOtro = true; render(); } else ir('parte');
      break;
    case 'cerrar-pregunta': estado.preguntaOtro = false; render(); break;
    case 'copiar-trabajo-anterior': copiarTrabajoAnterior(); break;
    case 'borrar-trabajo':
      if (i != null) estado.trabajoIdx = i;   // desde la lista de casos de HERBICIDA
      borrarTrabajo();
      break;
    case 'anadir-aparato': filasAparato(trabajoActual()).push({ nombre: '', otro: false }); guardarPronto(); render(); break;
    case 'quitar-aparato': {
      const t = trabajoActual();
      filasAparato(t).splice(i, 1);
      aplicarAparatos(t, true);
      guardarPronto();
      render();
      break;
    }
    case 'anadir-desvio': filasAparato(p.tajos[Number(el.dataset.t)], 'desvio').push({ nombre: '', otro: false }); guardarPronto(); render(); break;
    case 'quitar-desvio': {
      const t = p.tajos[Number(el.dataset.t)];
      filasAparato(t, 'desvio').splice(i, 1);
      aplicarAparatos(t, true, 'desvio');
      guardarPronto();
      render();
      break;
    }
    case 'nuevo-equipo': p[el.dataset.lista].push({ descripcion: '', matricula: '', otro: false }); guardarPronto(); render(); break;
    case 'quitar-equipo': p[el.dataset.lista].splice(i, 1); guardarPronto(); render(); break;
    case 'nueva-maqvia': p.maquinasVia.push(nuevaMaquinaVia()); guardarPronto(); render(); break;
    case 'quitar-maqvia': p.maquinasVia.splice(i, 1); guardarPronto(); render(); break;
    case 'nuevo-tajo': {
      p.tajos.push(nuevoTajo());
      await guardarSiPuede();
      render();
      const tajos = app.querySelectorAll('.tajo');
      if (tajos.length) tajos[tajos.length - 1].scrollIntoView({ block: 'start', behavior: 'smooth' });
      break;
    }
    case 'quitar-tajo':
      if (confirm(`¿Quitar el tajo ${i + 1}?`)) { p.tajos.splice(i, 1); guardarPronto(); render(); }
      break;
    case 'foto': {
      if (i != null) estado.trabajoIdx = i;   // desde la lista de casos de HERBICIDA
      if (!referenciaDe(trabajoActual())) {
        toast('Pon primero la referencia: sale en el sello de la foto.', 3500);
        break;
      }
      const pendiente = { fase: el.dataset.fase, origen: el.dataset.origen };
      if (pendiente.origen === 'galeria') { abrirOrigenFoto(pendiente); break; }
      estado.fotoPendiente = pendiente;
      document.getElementById('in-camara').click();
      break;
    }
    case 'foto-formato':
      if ((p.formato1 || []).length >= MAX_FORMATO1) { toast(`Ya hay ${MAX_FORMATO1} fotos: borra alguna para añadir otra.`, 3500); break; }
      {
        const pendiente = { formato: true, origen: el.dataset.origen };
        if (pendiente.origen === 'galeria') { abrirOrigenFoto(pendiente); break; }
        estado.fotoPendiente = pendiente;
        document.getElementById('in-camara').click();
      }
      break;
    case 'origen-foto-movil': origenFotoMovil(); break;
    case 'origen-foto-whatsapp': origenFotoWhatsapp(); break;
    case 'origen-foto-volver': origenFotoVolver(); break;
    case 'origen-foto-cerrar': cerrarOrigenFoto(); break;
    case 'origen-foto-hecho': origenFotoHecho(); break;
    case 'anadir-drp': document.getElementById('in-drp').click(); break;
    case 'quitar-drp': quitarDrp(el.dataset.id); break;
    case 'ver-foto': estado.fotoVista = el.dataset.id; render(); break;
    case 'cerrar-foto': estado.fotoVista = null; render(); break;
    case 'borrar-foto': borrarFoto(el.dataset.id); break;
    case 'borrar-parte': borrarParte(); break;
    case 'borrar-borrador': borrarParte(el.dataset.id); break;
    case 'cerrar-parte': cerrarParte(); break;
    case 'guardar-salir':
      // ir() guarda al salir; si no puede y se sale igual, no se dice que se ha guardado.
      if (!await ir('inicio') || !await db.getParte(p.id).then((x) => x && x.modificado === p.modificado)) break;
      toast('Parte guardado. Puedes seguir con él desde «Borradores».', 4000);
      break;
    case 'cerrar-errores': estado.errores = []; render(); break;
    case 'reintentar-envio': prepararEnvioActual(); break;
    case 'enviar': if (estado.perfil.token) enviarServidor(); else enviar(); break;
    case 'ver-pdf': {
      const url = URL.createObjectURL(estado.envio.pdf);
      window.open(url, '_blank');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      break;
    }
    case 'corregir': corregir(); break;
    case 'inc-lista': ir('incidencias'); break;
    case 'inc-tipo': estado.incCapa = { c: 'tipo' }; render(); break;
    case 'inc-anteriores': estado.incCapa = { c: 'anteriores' }; render(); break;
    case 'inc-cerrar-capa': estado.incCapa = null; render(); break;
    case 'inc-nueva': if (estado.incCapa) nuevaIncidencia(el.dataset.tipo); break;
    case 'inc-ver': estado.incSel = el.dataset.id; ir('incidencia-ver'); break;
    case 'inc-continuar': continuarIncidencia(el.dataset.id); break;
    case 'inc-corregir': corregirVisita(el.dataset.id, el.dataset.visita); break;
    case 'inc-oficina': cambiarEstado(el.dataset.id); break;
    case 'inc-editar-fijos': editarFijos(); break;
    case 'inc-es-misma': esLaMisma(el.dataset.id); break;
    case 'inc-es-otra': esOtra(); break;
    case 'inc-punto': anadirPunto(); break;
    case 'inc-quitar-punto': quitarPunto(i); break;
    case 'inc-enviar': enviarIncidencia(); break;
    default: break;
  }
}
