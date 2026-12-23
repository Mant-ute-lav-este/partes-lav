/**
 * Partes LAV · servidor de envío (Google Apps Script)
 *
 * - Registra a los capataces (Gmail + código por correo + nombre de la lista + PIN).
 *   Cada registro queda pendiente hasta que la oficina lo aprueba desde un enlace.
 *   Si alguien olvida el PIN, crea otro con un código que le llega al correo.
 * - Sirve a la app la lista de la oficina (trabajadores, máquinas, vehículos, aparatos con sus PK, medidas antiincendios, motivos, cabecera, y máquinas de vía y su personal para el parte de maquinaria;
 *   y, a quien ve el botón HERBICIDA, los casos SIOS de la campaña, los productos y las máquinas).
 * - Recibe los partes y los manda por correo a la oficina, donde Power Automate los
 *   guarda en la carpeta de Teams.
 * - Guarda las incidencias con sus visitas y si están abiertas o cerradas (v30).
 * - Manda los datos de cada parte (sin fotos) al portal de la UTE, si está configurado.
 *
 * Los datos viven en la hoja de cálculo «Partes LAV · Datos», que crea configurar().
 * Los secretos (PIMIENTA y CLAVE_ADMIN) se generan solos y se guardan en las
 * propiedades del script: este archivo no contiene ningún dato privado.
 *
 * Instalación: ejecutar configurar() una vez y publicar como aplicación web
 * (Ejecutar como: yo · Quién tiene acceso: cualquier usuario).
 */

// Número de esta versión del servidor. SUBIRLO en cada despliegue (el mismo que «Versión N» en
// Gestionar implementaciones) y apuntarlo en el CHANGELOG. Sale en la lista que pide la app
// (Menú → «Servidor: vN») y en la página de la URL: así se comprueba qué versión está en marcha.
const VERSION_SERVIDOR = 31;
const ZONA = 'Europe/Madrid';
const MAX_ADJUNTOS_BYTES = 24 * 1024 * 1024;   // Gmail admite 25 MB por correo
const MAX_ARCHIVOS = 12;   // PDF, Datos y Fotos, más hasta 6 registros DRP de la bateadora (con margen)
// Adjuntos que se admiten en un parte (por extensión) y el tipo con el que salen en el correo.
const TIPOS_ADJUNTO = {
  pdf: 'application/pdf', txt: 'text/plain', json: 'application/json',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', drp: 'application/octet-stream',
};

const ACCIONES = {
  codigo: pedirCodigo_,
  verificar: verificarCodigo_,
  buscarNombre: buscarNombre_,
  registro: registrar_,
  estado: estado_,
  login: entrar_,
  config: config_,
  enviar: enviar_,
  pin: cambiarPin_,
  nuevoPin: nuevoPin_,
  cargarLista: cargarLista_,
  fallo: registrarFallos_,
  salir: salir_,
  planificado: planificado_,
  incidencias: incidencias_,
  estadoIncidencia: estadoIncidencia_,
};

// Acciones que se bloquean ellas mismas solo en los tramos cortos: enviar un parte con fotos
// tarda segundos y, con el bloqueo puesto, dejaba esperando a todos los demás móviles. Lo mismo
// pedir el plan al portal: si el portal va lento no puede parar el envío de partes de nadie.
const SIN_BLOQUEO = { enviar: true, planificado: true };

// Acciones que llevan el token de sesión del móvil (las que llaman a usuarioDeSesion_).
const CON_SESION = { estado: true, config: true, enviar: true, pin: true, fallo: true, salir: true, planificado: true,
  incidencias: true, estadoIncidencia: true };

// Acciones sin sesión que llevan el correo (y algunas el PIN). Su forma se mira antes del bloqueo: una
// ráfaga de peticiones con correos o PIN inventados al azar ya no deja «ocupado» a los demás móviles.
const CON_CORREO = { codigo: true, verificar: true, buscarNombre: true, registro: true, login: true, nuevoPin: true };

/** Los mismos errores que darían las acciones, pero sin bloqueo y sin abrir la hoja. */
function formaPrevia_(d) {
  email_(d.email);
  const pinMal = !/^\d{4,6}$/.test(String(d.pin || ''));
  if (d.accion === 'login' && pinMal) throw new Error('PIN incorrecto.');   // nunca acertaría: no cuenta como fallo
  if ((d.accion === 'registro' || d.accion === 'nuevoPin') && pinMal) throw new Error('El PIN tiene que tener de 4 a 6 cifras.');
}

// ---------- Entrada ----------

function doPost(e) {
  let texto;
  const lock = LockService.getScriptLock();
  try {
    let datos;
    try {
      datos = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    } catch (x) {
      throw new Error('Petición no válida.');   // sin el detalle técnico del error de lectura
    }
    // Solo las acciones propias: «constructor» o «toString» también existen en cualquier objeto.
    const accion = Object.prototype.hasOwnProperty.call(ACCIONES, datos.accion) ? ACCIONES[datos.accion] : null;
    if (!accion) throw new Error('Acción desconocida.');
    // Un token inventado se descarta aquí, antes de coger el bloqueo y sin leer la hoja Sesiones.
    if (CON_SESION[datos.accion] && !tokenPosible_(datos.token)) throw new Error(SESION_NO_VALIDA);
    // Igual con las que van sin sesión: un correo o un PIN con mala forma no coge el bloqueo ni lee la hoja.
    if (CON_CORREO[datos.accion]) formaPrevia_(datos);
    if (SIN_BLOQUEO[datos.accion]) texto = responder_(datos, accion);
    else texto = lock.tryLock(30000)
      ? responder_(datos, accion)
      : JSON.stringify({ ok: false, reintentar: true, error: 'El servidor está ocupado. Se reintentará.' });
  } catch (err) {
    texto = JSON.stringify({ ok: false, error: String((err && err.message) || err) });
  } finally {
    try { lock.releaseLock(); } catch (x) { /* no estaba bloqueado */ }
  }
  return ContentService.createTextOutput(texto).setMimeType(ContentService.MimeType.JSON);
}

/**
 * Hace cada petición una sola vez. A veces Google pierde la respuesta por el camino (la app
 * recibe una página de error aunque la acción se haya hecho) y la app repite la petición con
 * el mismo identificador: entonces se devuelve la respuesta guardada, sin volver a mandar el
 * código, registrar a nadie ni enviar el parte otra vez.
 */
function responder_(datos, accion) {
  const id = String(datos.peticion || '');
  const clave = /^[0-9a-f-]{36}$/i.test(id)
    ? 'p:' + sha256_([id, datos.accion, datos.token || '', datos.email || ''].join('|'))
    : '';
  const cache = CacheService.getScriptCache();
  const guardada = clave ? cache.get(clave) : null;
  if (guardada) return guardada;
  let respuesta;
  try {
    respuesta = Object.assign({ ok: true }, accion(datos));
  } catch (err) {
    respuesta = { ok: false, error: String((err && err.message) || err) };
    if (err && err.reintentar) respuesta.reintentar = true;
  }
  const texto = JSON.stringify(respuesta);
  // «Ocupado» no se guarda: el reintento con el mismo identificador tiene que volver a probar.
  // Los errores de las acciones sin sesión tampoco (A4): cualquiera los provoca con un correo inventado, y
  // guardarlos a miles podría hacer que la caché borrase los topes por correo. Repetirlas da el mismo error.
  const sinGuardar = respuesta.reintentar || (!respuesta.ok && CON_CORREO[datos.accion]);
  if (clave && !sinGuardar) {
    try { cache.put(clave, texto, 1800); } catch (x) { /* demasiado grande para la caché: no se guarda */ }
  }
  return texto;
}

function doGet(e) {
  const p = (e && e.parameter) || {};
  if (p.accion === 'revisar') {
    const email = String(p.email || '').toLowerCase();
    if (enlaceValido_(email, p.firma, 'pendiente') === 'no-valido') return HtmlService.createHtmlOutput('<p>Enlace no válido.</p>');
    const usuarios = tabla_('Usuarios').filas;
    const u = usuarios.find((f) => String(f.Email).toLowerCase() === email);
    if (!u) return HtmlService.createHtmlOutput('<p>Ese registro no existe.</p>');
    if (enlaceValido_(email, p.firma, String(u.Estado)) !== 'ok') return HtmlService.createHtmlOutput('<p>' + ENLACE_CADUCADO + '</p>');
    const t = HtmlService.createTemplate(PAGINA_REVISION_);
    t.email = email;
    t.nombre = String(u.Nombre);
    t.estado = String(u.Estado);
    t.firma = p.firma;
    t.caduca = fechaCaducidad_(p.firma);
    const otras = otrasConNombre_(usuarios, u);
    t.otras = otras.map((o) => o.Email + ' · ' + o.Estado);
    t.hayPendientes = otras.some((o) => o.Estado === 'pendiente');
    return t.evaluate().setTitle('Partes LAV · Registro').addMetaTag('viewport', 'width=device-width, initial-scale=1');
  }
  return HtmlService.createHtmlOutput('<p>Partes LAV · servidor de envío · v' + VERSION_SERVIDOR + '</p>');
}

// ---------- Instalación ----------

/**
 * Toda función sin «_» al final la puede llamar desde el navegador cualquiera que abra la página del
 * servidor (google.script.run), y se ejecuta como el dueño. Por eso las de mantenimiento empiezan por
 * aquí: solo siguen si las lanza un activador de este proyecto hecho para esa misma función, o el dueño
 * desde el editor. Una función pública nueva tiene que empezar por aquí (lo vigila una prueba).
 */
function soloDueno_(e, funcion) {
  const uid = e && e.triggerUid ? String(e.triggerUid) : '';
  if (uid && funcion && ScriptApp.getProjectTriggers().some((t) =>
    String(t.getUniqueId()) === uid && t.getHandlerFunction() === funcion)) return;
  const activo = Session.getActiveUser().getEmail();
  if (activo && activo === Session.getEffectiveUser().getEmail()) return;
  throw new Error('Esta función solo se puede ejecutar desde el editor de Apps Script.');
}

function configurar() {
  soloDueno_();
  const p = props_();
  let libro;
  if (p.getProperty('HOJA_ID')) {
    libro = libro_();
  } else {
    libro = SpreadsheetApp.create('Partes LAV · Datos');
    p.setProperty('HOJA_ID', libro.getId());
  }
  crearHoja_(libro, 'Usuarios', ['Email', 'Nombre', 'Estado', 'Sal', 'PinHash', 'Intentos', 'BloqueadoHasta', 'Creado', 'Revisado']);
  crearHoja_(libro, 'Sesiones', ['TokenHash', 'Email', 'Creado', 'UltimoUso']);
  crearHoja_(libro, 'Envios', ['EnvioId', 'Email', 'Nombre', 'Ref', 'Asunto', 'Bytes', 'Recibido']);
  crearHoja_(libro, 'Trabajadores', ['Nombre', 'Empresa', 'Habilitacion', 'Categoria']);
  crearHoja_(libro, 'Maquinas', ['Descripcion']);
  crearHoja_(libro, 'Antiincendios', ['Medida']);
  crearHoja_(libro, 'Aparatos', ['Nombre', 'PkInicio', 'PkFin']);
  crearHoja_(libro, 'Vehiculos', ['Descripcion', 'Matricula']);
  crearHoja_(libro, 'MaquinasVia', ['Descripcion', 'UIC', 'Trabajo', 'Parte']);
  crearHoja_(libro, 'PersonalMaquinaria', ['Nombre', 'Empresa', 'Categoria']);
  crearHoja_(libro, 'Motivos', ['Tipo', 'Motivo']);
  Object.keys(HERBICIDA_).forEach((k) => crearHoja_(libro, HERBICIDA_[k].hoja, HERBICIDA_[k].cab));
  crearHoja_(libro, 'Incidencias', CAB_INCIDENCIAS);
  crearHoja_(libro, 'VisitasIncidencia', CAB_VISITAS);
  crearHoja_(libro, 'IncidenciasPendientes', CAB_INC_PENDIENTES);
  const ajustes = crearHoja_(libro, 'Ajustes', ['Clave', 'Valor']);
  // Los ajustes de la campaña de herbicida, si aún no están: la campaña empieza apagada.
  const claves = ajustes.getDataRange().getValues().map((f) => String(f[0]));
  // Y los de la precarga del planificador (v29) y las incidencias (v30): también empiezan apagadas.
  [['herbicidaActiva', 'no'], ['herbicidaProbadores', ''], ['planActiva', 'no'], ['planProbadores', ''],
    ['incidenciasActiva', 'no'], ['incidenciasProbadores', ''], ['incidenciasOficina', '']].forEach((a) => {
    if (claves.indexOf(a[0]) < 0) ajustes.appendRow(a);
  });
  crearHoja_(libro, 'Errores', ['Recibido', 'Fecha', 'Usuario', 'Version', 'Tipo', 'Mensaje']);
  const sobra = libro.getSheetByName('Hoja 1') || libro.getSheetByName('Sheet1');
  if (sobra && libro.getSheets().length > 1) libro.deleteSheet(sobra);
  if (!p.getProperty('PIMIENTA')) p.setProperty('PIMIENTA', Utilities.getUuid() + Utilities.getUuid());
  if (!p.getProperty('CLAVE_ADMIN')) p.setProperty('CLAVE_ADMIN', Utilities.getUuid().replace(/-/g, ''));
  Logger.log('Hoja de datos: ' + libro.getUrl());
  Logger.log('Clave de administración: ' + p.getProperty('CLAVE_ADMIN'));
}

function crearHoja_(libro, nombre, cabeceras) {
  let h = libro.getSheetByName(nombre);
  if (!h) h = libro.insertSheet(nombre);
  if (h.getLastRow() === 0) h.appendRow(cabeceras);
  // Todo como texto: así Sheets no convierte fechas ni códigos en números.
  h.getRange(1, 1, h.getMaxRows(), Math.max(cabeceras.length, h.getMaxColumns())).setNumberFormat('@');
  h.setFrozenRows(1);
  return h;
}

// ---------- Registro y acceso ----------

const SEGUNDOS_CODIGO = 1800;   // el código por correo vale 30 minutos

const MAX_CODIGOS_DIA = 40;

/** Códigos pedidos hoy (propiedad CODIGOS = {dia, n}), como correosHoy_. */
function codigosHoy_() {
  const dia = Utilities.formatDate(new Date(), ZONA, 'yyyy-MM-dd');
  let o = null;
  try { o = JSON.parse(props_().getProperty('CODIGOS') || 'null'); } catch (e) { o = null; }
  if (!o || o.dia !== dia || typeof o.n !== 'number') o = { dia: dia, n: 0 };
  return o;
}

/** Código por correo para registrarse o, con para: 'pin', para crear un PIN nuevo. */
function pedirCodigo_(d) {
  const email = email_(d.email);
  const paraPin = d.para === 'pin';
  const u = buscarUsuario_(email);
  if (paraPin) {
    if (!u) throw new Error('No hay ninguna cuenta con ese correo. Regístrate primero.');
    if (u.Estado === 'rechazado') throw new Error('Esta cuenta no está activa. Habla con la oficina.');
  } else if (u) {
    throw new Error('Este correo ya está registrado. Usa «Ya tengo cuenta».');
  }
  const cache = CacheService.getScriptCache();
  const kn = 'n:' + email;
  const n = Number(cache.get(kn) || 0);
  if (n >= 5) throw new Error('Has pedido demasiados códigos. Espera una hora y vuelve a intentarlo.');
  // Los topes del día van en propiedades, no en la caché: la caché puede borrar entradas si se llena (A4).
  const g = codigosHoy_();
  if (g.n >= MAX_CODIGOS_DIA) throw new Error('Hoy se han pedido demasiados códigos. Inténtalo mañana o avisa a la oficina.');
  // Los últimos correos del día (Gmail gratuito: unos 100) quedan para los partes.
  if (correosHoy_().n >= AVISO_CORREOS) throw new Error('Hoy el servidor ha enviado muchos correos y guarda los que quedan para los partes. Inténtalo mañana o avisa a la oficina.');
  // Si ya hay un código vigente se reenvía el mismo (así el correo anterior sigue valiendo); los fallos se conservan.
  let previo = null;
  try { previo = JSON.parse(cache.get('c:' + email) || 'null'); } catch (e) { previo = null; }
  const codigo = previo && previo.codigo ? String(previo.codigo) : String(100000 + parseInt(sha256_(Utilities.getUuid()).slice(0, 12), 16) % 900000);
  cache.put('c:' + email, JSON.stringify({ codigo: codigo, fallos: previo && previo.fallos ? previo.fallos : 0 }), SEGUNDOS_CODIGO);
  cache.put(kn, String(n + 1), 3600);
  g.n += 1;
  props_().setProperty('CODIGOS', JSON.stringify(g));   // pedirCodigo_ va con el bloqueo: sin carreras
  enviarCorreo_({
    to: email,
    name: 'Partes LAV',
    subject: 'Tu código para la app Partes LAV: ' + codigo,
    body: 'Tu código para ' + (paraPin ? 'crear un PIN nuevo' : 'registrarte') + ' en la app Partes LAV es: ' + codigo +
      '\n\nCaduca en 30 minutos.\nSi no lo has pedido tú, ignora este correo.',
  });
  return {};
}

function comprobarCodigo_(email, codigo, consumir) {
  const cache = CacheService.getScriptCache();
  const k = 'c:' + email;
  const guardado = cache.get(k);
  if (!guardado) throw new Error('El código ha caducado. Pide uno nuevo.');
  const o = JSON.parse(guardado);
  if (o.codigo !== String(codigo || '').trim()) {
    o.fallos += 1;
    if (o.fallos >= 5) cache.remove(k); else cache.put(k, JSON.stringify(o), SEGUNDOS_CODIGO);
    throw new Error(o.fallos >= 5 ? 'Demasiados intentos. Pide un código nuevo.' : 'El código no es correcto.');
  }
  if (consumir) cache.remove(k);
}

/**
 * Solo comprueba el código. Ya NO devuelve la lista de trabajadores: cualquiera con un Gmail podía
 * pedir un código a su correo y llevarse los nombres de todos. Ahora cada uno escribe el suyo (buscarNombre).
 * `nombres` va vacía para las apps de antes de la 0.18, que la esperan (al abrirse se actualizan solas).
 */
function verificarCodigo_(d) {
  comprobarCodigo_(email_(d.email), d.codigo, false);
  return { nombres: [] };
}

const MAX_BUSQUEDAS_NOMBRE = 15;  // por correo y hora: que no se pueda sacar la lista probando nombres

/** «José  Pérez» → ['jose', 'perez']: sin tildes, mayúsculas ni espacios de más. */
function palabras_(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .split(/[^a-z0-9ñ]+/).filter(Boolean);
}

/**
 * Registro, paso 3: la persona escribe su nombre y al menos un apellido, en cualquier orden. Solo se
 * contesta si encaja exactamente con UNA persona de la lista (palabras enteras): así no se puede
 * sacar la lista probando letras. Devuelve el nombre tal como está en la lista.
 */
function buscarNombre_(d) {
  const email = email_(d.email);
  comprobarCodigo_(email, d.codigo, false);
  const buscadas = palabras_(d.texto);
  if (buscadas.length < 2) throw new Error('Escribe tu nombre y al menos un apellido, por ejemplo: Jose Bordetas.');
  const cache = CacheService.getScriptCache();
  const kb = 'b:' + email;
  const n = Number(cache.get(kb) || 0);
  if (n >= MAX_BUSQUEDAS_NOMBRE) throw new Error('Demasiados intentos. Espera una hora o habla con la oficina.');
  cache.put(kb, String(n + 1), 3600);
  const encajan = tabla_('Trabajadores').filas.map((t) => String(t.Nombre || '')).filter((nombre) => {
    const suyas = palabras_(nombre);
    // Palabra entera; o una inicial suelta (en la lista o escrita) que coincide con la primera letra de la otra:
    // «Jose L Bordetas» y «Jose Luis Bordetas» valen para «Jose Luis Bordetas Puig».
    return nombre && buscadas.every((p) => suyas.some((s) => s === p ||
      (s.length === 1 && p.charAt(0) === s) || (p.length === 1 && s.charAt(0) === p)));
  });
  if (!encajan.length) throw new Error('No te encontramos. Escribe nombre y un apellido (por ejemplo Jose Bordetas) o habla con la oficina.');
  if (encajan.length > 1) throw new Error('Hay más de una persona con ese nombre: añade el otro apellido.');
  const nombre = encajan[0];
  // Solo bloquea una cuenta ACTIVA: si alguien pide antes tu nombre, la oficina recibe las dos solicitudes y elige.
  if (tabla_('Usuarios').filas.some((u) => String(u.Nombre) === nombre && u.Estado === 'activo')) {
    throw new Error('Ese nombre ya tiene una cuenta. Habla con la oficina.');
  }
  return { nombre: nombre };
}

function registrar_(d) {
  const email = email_(d.email);
  const nombre = String(d.nombre || '').trim();
  const pin = String(d.pin || '');
  comprobarPinNuevo_(pin);
  comprobarCodigo_(email, d.codigo, false);
  if (buscarUsuario_(email)) throw new Error('Este correo ya está registrado. Usa «Ya tengo cuenta».');
  if (!tabla_('Trabajadores').filas.some((t) => String(t.Nombre) === nombre)) throw new Error('Elige tu nombre de la lista.');
  if (tabla_('Usuarios').filas.some((u) => String(u.Nombre) === nombre && u.Estado === 'activo')) {
    throw new Error('Ese nombre ya tiene una cuenta. Habla con la oficina.');
  }
  const sal = Utilities.getUuid();
  hoja_('Usuarios').appendRow([email, nombre, 'pendiente', sal, 'h' + firma_(sal + ':' + pin), '0', '0', ahora_(), '']);
  comprobarCodigo_(email, d.codigo, true);
  avisarRegistro_(email, nombre);
  return { token: crearSesion_(email), estado: 'pendiente', nombre: nombre };
}

function avisarRegistro_(email, nombre) {
  const aj = ajustes_();
  const admin = aj.admin || aj.destinatario;
  if (!admin) return;
  const usuarios = tabla_('Usuarios').filas;
  const u = usuarios.find((f) => String(f.Email).toLowerCase() === email);
  const otras = u ? otrasConNombre_(usuarios, u) : [];
  const caduca = caducaNueva_();
  enviarCorreo_({
    to: admin,
    name: 'Partes LAV',
    subject: 'Registro en la app de partes: ' + nombre,
    body: nombre + ' (' + email + ') se ha registrado en la app de partes.\n\n' +
      (otras.length
        ? '⚠ Ya hay otra solicitud con este nombre: ' + otras.map((o) => o.Email + ' (' + o.Estado + ')').join(', ') +
          '. Aprueba solo la buena: al aprobar una, las demás pendientes pasan a rechazadas.\n\n'
        : '') +
      'Para aprobarlo o rechazarlo, abre este enlace (vale ' + DIAS_ENLACE + ' días, hasta el ' + fechaEnlace_(caduca) + '):\n' + urlRevision_(email, caduca) +
      '\n\nHasta que lo apruebes no podrá enviar partes.' +
      '\nPara darlo de baja más adelante, pide un enlace nuevo a quien administra la app.',
  });
}

const DIAS_ENLACE = 30;   // lo que vale el enlace de revisión desde que se crea
const ENLACE_CADUCADO = 'Este enlace ha caducado. Pide uno nuevo a quien administra la app.';

/**
 * Firma del enlace de revisión (desde v21): «caducidad.firma», con la caducidad dentro de lo firmado:
 * si se cambia la fecha a mano, deja de valer. La caducidad es una medianoche: el mismo día sale el mismo enlace.
 */
function firmaRevision_(email, caduca) {
  return caduca + '.' + firma_('revisar:' + email + ':' + caduca);
}

/** Caducidad de un enlace creado ahora: la medianoche (UTC) de dentro de DIAS_ENLACE días. */
function caducaNueva_() {
  return Math.ceil((Date.now() + DIAS_ENLACE * 86400000) / 86400000) * 86400000;
}

function urlRevision_(email, caduca) {
  caduca = caduca || caducaNueva_();
  return ScriptApp.getService().getUrl() + '?accion=revisar&email=' + encodeURIComponent(email) +
    '&firma=' + firmaRevision_(email, caduca);
}

/**
 * 'ok', 'caducado' o 'no-valido'. Los enlaces de antes de la v21 (firma sin fecha) solo sirven
 * mientras la cuenta está pendiente: así los correos de registro ya enviados no se quedan sin valer,
 * pero no sirven para dar de baja ni para reactivar.
 */
function enlaceValido_(email, firma, estado) {
  const f = String(firma || '');
  const m = /^(\d{1,15})\.[0-9a-f]{64}$/.exec(f);
  if (m) {
    if (f !== firmaRevision_(email, m[1])) return 'no-valido';
    return Date.now() < Number(m[1]) ? 'ok' : 'caducado';
  }
  if (f && f === firma_('revisar:' + email)) return estado === 'pendiente' ? 'ok' : 'caducado';
  return 'no-valido';
}

/** «dd/mm/aaaa» en que caduca el enlace; '' en los de antes de la v21. */
function fechaCaducidad_(firma) {
  const m = /^(\d{1,15})\./.exec(String(firma || ''));
  return m ? fechaEnlace_(Number(m[1])) : '';
}

/** Último día en que vale: la caducidad es una medianoche UTC, que en Madrid cae ya de madrugada del día siguiente. */
function fechaEnlace_(caduca) {
  return Utilities.formatDate(new Date(caduca - 3 * 3600000), ZONA, 'dd/MM/yyyy');
}

/** Las demás cuentas, no rechazadas, con el mismo nombre que u. */
function otrasConNombre_(usuarios, u) {
  return usuarios.filter((f) => f._fila !== u._fila && String(f.Nombre) === String(u.Nombre) && f.Estado !== 'rechazado');
}

/**
 * Para dar de baja a alguien o cuando el enlace del correo ha caducado: ejecutarla a mano en el editor
 * («Ejecutar» no pasa argumentos: sin correo saca el enlace de todas las cuentas, con su nombre
 * y estado) y abrir el enlace que sale en el registro de ejecución. Cada enlace vale DIAS_ENLACE días.
 * No devuelve nada: lo que devuelve una función pública le llega a quien la llame desde una página.
 */
function enlaceRevision(email) {
  soloDueno_();
  enlaceRevision_(email);
}

function enlaceRevision_(email) {
  email = String(email || '').trim().toLowerCase();
  if (!email) {
    const lineas = tabla_('Usuarios').filas.map((u) =>
      u.Nombre + ' <' + u.Email + '> · ' + u.Estado + '\n' + urlRevision_(String(u.Email).toLowerCase()));
    Logger.log(lineas.join('\n\n'));
    return lineas.join('\n\n');
  }
  if (!buscarUsuario_(email)) throw new Error('No hay ninguna cuenta con ese correo: ' + email);
  const url = urlRevision_(email);
  Logger.log(url);
  return url;
}

/**
 * Llamada desde la página de revisión (pública: sin guion bajo). Al aprobar a alguien, las demás
 * solicitudes pendientes con su nombre pasan a rechazadas; si ya hay otra cuenta activa con ese
 * nombre, no deja (dos cuentas activas con el mismo nombre firmarían partes por la misma persona).
 */
function revisarRegistro(email, firma, decision) {
  email = String(email || '').toLowerCase();
  // Primero lo que se comprueba sin abrir la hoja; el estado de la cuenta, ya con el bloqueo.
  if (enlaceValido_(email, firma, 'pendiente') === 'no-valido') throw new Error('Enlace no válido.');
  if (decision !== 'activo' && decision !== 'rechazado') throw new Error('Decisión no válida.');
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const t = tabla_('Usuarios');
    const u = t.filas.find((f) => String(f.Email).toLowerCase() === email);
    if (!u) throw new Error('Ese registro no existe.');
    if (enlaceValido_(email, firma, String(u.Estado)) !== 'ok') throw new Error(ENLACE_CADUCADO);
    if (decision === 'activo') {
      const otras = otrasConNombre_(t.filas, u);
      const activa = otras.find((o) => o.Estado === 'activo');
      if (activa) throw new Error('Ya hay una cuenta activa con este nombre (' + activa.Email + '). Dala de baja antes.');
      otras.forEach((o) => escribir_(t, o._fila, { Estado: 'rechazado', Revisado: ahora_() }));
    }
    escribir_(t, u._fila, { Estado: decision, Revisado: ahora_() });
  } finally {
    lock.releaseLock();
  }
  return decision;
}

// ATENCIÓN: la usa también la app del almacén. No cambiar lo que recibe ni lo que devuelve sin avisar
// al compañero (hay una prueba «contrato almacén» en pruebas/pruebas.js que lo vigila).
function estado_(d) {
  const u = usuarioDeSesion_(d.token, false);
  return { estado: String(u.Estado), nombre: String(u.Nombre) };
}

// ATENCIÓN: la usa también la app del almacén. No cambiar lo que recibe ni lo que devuelve sin avisar
// al compañero (hay una prueba «contrato almacén» en pruebas/pruebas.js que lo vigila).
function entrar_(d) {
  const email = email_(d.email);
  const t = tabla_('Usuarios');
  const u = t.filas.find((f) => String(f.Email).toLowerCase() === email);
  if (!u) throw new Error('No hay ninguna cuenta con ese correo. Regístrate primero.');
  if (u.Estado === 'rechazado') throw new Error('Esta cuenta no está activa. Habla con la oficina.');
  const bloqueo = Number(u.BloqueadoHasta || 0);
  if (Date.now() < bloqueo) throw new Error('Demasiados intentos. Espera ' + esperaTexto_(bloqueo - Date.now()) + ' o usa «He olvidado el PIN».');
  if ('h' + firma_(u.Sal + ':' + String(d.pin || '')) !== String(u.PinHash)) {
    const fallos = Number(u.Intentos || 0) + 1;
    escribir_(t, u._fila, { Intentos: String(fallos), BloqueadoHasta: String(fallos >= 5 ? Date.now() + minutosBloqueo_(fallos) * 60000 : 0) });
    throw new Error('PIN incorrecto.');
  }
  escribir_(t, u._fila, { Intentos: '0', BloqueadoHasta: '0' });
  return { token: crearSesion_(email), estado: String(u.Estado), nombre: String(u.Nombre) };
}

/**
 * Bloqueo tras fallar el PIN al entrar: del 5.º al 9.º fallo seguido, 15 min; del 10.º al 14.º, 1 h; desde
 * el 15.º, 1 día. Así son unos 25 intentos el primer día y luego uno al día (antes, 96 cada día). Acertar o
 * «He olvidado el PIN» lo pone a cero. Las sesiones ya abiertas siguen funcionando mientras tanto.
 */
function minutosBloqueo_(fallos) {
  return fallos < 10 ? 15 : fallos < 15 ? 60 : 1440;
}

function esperaTexto_(ms) {
  const min = Math.ceil(ms / 60000);
  if (min <= 90) return min + (min === 1 ? ' minuto' : ' minutos');
  const horas = Math.ceil(min / 60);
  return horas + ' horas';
}

function cambiarPin_(d) {
  const u = usuarioDeSesion_(d.token, false);
  const pin = String(d.pin || '');
  comprobarPinNuevo_(pin);
  escribir_(tabla_('Usuarios'), u._fila, { PinHash: 'h' + firma_(u.Sal + ':' + pin), Intentos: '0', BloqueadoHasta: '0' });
  cerrarOtrasSesiones_(String(u.Email).toLowerCase(), 'h' + sha256_(String(d.token)));   // este móvil sigue dentro
  return {};
}

// ATENCIÓN: la usa también la app del almacén. No cambiar lo que recibe ni lo que devuelve sin avisar
// al compañero (hay una prueba «contrato almacén» en pruebas/pruebas.js que lo vigila).
/** «He olvidado el PIN»: con el código que llega al correo se crea un PIN nuevo y se entra. */
function nuevoPin_(d) {
  const email = email_(d.email);
  const pin = String(d.pin || '');
  comprobarPinNuevo_(pin);
  comprobarCodigo_(email, d.codigo, false);
  const t = tabla_('Usuarios');
  const u = t.filas.find((f) => String(f.Email).toLowerCase() === email);
  if (!u) throw new Error('No hay ninguna cuenta con ese correo. Regístrate primero.');
  if (u.Estado === 'rechazado') throw new Error('Esta cuenta no está activa. Habla con la oficina.');
  escribir_(t, u._fila, { PinHash: 'h' + firma_(u.Sal + ':' + pin), Intentos: '0', BloqueadoHasta: '0' });
  comprobarCodigo_(email, d.codigo, true);
  cerrarOtrasSesiones_(email, '');   // todas: también las de otro móvil del mismo capataz
  return { token: crearSesion_(email), estado: String(u.Estado), nombre: String(u.Nombre) };
}

/**
 * Al cambiar o crear el PIN, las demás sesiones de ese correo dejan de valer: si alguien entró
 * con un PIN adivinado o un móvil prestado, cambiar el PIN lo echa (antes seguía dentro hasta 180
 * días sin uso). `queda` es el TokenHash que se conserva ('' = ninguno). Va con el bloqueo de
 * doPost (pin y nuevoPin no están en SIN_BLOQUEO): quitar una fila mueve las demás.
 */
function cerrarOtrasSesiones_(email, queda) {
  const t = tabla_('Sesiones');
  const borrar = t.filas.filter((s) => s.TokenHash && s.TokenHash !== queda && String(s.Email).toLowerCase() === email);
  borrar.reverse().forEach((s) => t.h.deleteRows(s._fila, 1));   // de abajo arriba: las de encima no se mueven
  return borrar.length;
}

/**
 * PIN nuevo (registro, cambiar PIN y «He olvidado el PIN»): de 4 a 6 cifras y que no sea de los que
 * se prueban primero. Solo al crearlo: los PIN que ya existen siguen valiendo, aunque sean fáciles.
 */
function comprobarPinNuevo_(pin) {
  if (!/^\d{4,6}$/.test(pin)) throw new Error('El PIN tiene que tener de 4 a 6 cifras.');
  if (pinFacil_(pin)) throw new Error('Ese PIN es muy fácil de adivinar (cifras repetidas, seguidas o muy usadas). Elige otro.');
}

// PIN muy usados que no salen por las reglas de pinFacil_ (columna del teclado, fechas…).
const PIN_TIPICOS = { '2580': 1, '0852': 1, '1004': 1, '6969': 1, '147258': 1, '159753': 1, '258036': 1, '696969': 1 };

function pinFacil_(pin) {
  if (/^(\d)\1+$/.test(pin)) return true;                       // 0000, 111111
  if (/^(\d\d)\1+$/.test(pin) || /^(\d{3})\1$/.test(pin)) return true;   // 1212, 121212, 123123
  if (/^(\d)\1(\d)\2(\d)\3$/.test(pin) || /^(\d)\1(\d)\2$/.test(pin)) return true;   // 1122, 112233
  const pasos = [];
  for (let i = 1; i < pin.length; i++) pasos.push((Number(pin[i]) - Number(pin[i - 1]) + 10) % 10);
  if (pasos.every((p) => p === 1) || pasos.every((p) => p === 9)) return true;   // 1234, 7890, 4321, 9876
  if (pin.length === 4 && /^(19[4-9]\d|20[0-3]\d)$/.test(pin)) return true;    // años: 1940-2039
  return Boolean(PIN_TIPICOS[pin]);
}

const SESION_NO_VALIDA = 'Sesión no válida. Vuelve a entrar.';

/**
 * Token de sesión (desde v20): 64 cifras al azar + 64 de firma con la PIMIENTA. Para el móvil y
 * para el almacén sigue siendo un texto opaco. En la hoja solo se guarda su hash, como siempre.
 */
function crearSesion_(email) {
  const azar = sha256_(Utilities.getUuid() + ':' + Utilities.getUuid() + ':' + Date.now());
  const token = azar + firma_('sesion:' + azar);
  hoja_('Sesiones').appendRow(['h' + sha256_(token), email, ahora_(), '']);
  return token;
}

/**
 * ¿Puede ser un token que dio este servidor? Sin bloqueo y sin leer la hoja Sesiones (salvo para
 * rehacer, como mucho cada 6 horas, la lista de tokens antiguos). Si dice que sí, usuarioDeSesion_
 * lo comprueba de verdad en la hoja.
 * Los tokens de antes de la v20 (64 cifras, sin firma) siguen valiendo: ya no se crean, así que su
 * lista solo encoge, y la limpieza de 180 días acabará borrándolos todos.
 */
function tokenPosible_(token) {
  const t = String(token || '');
  if (/^[0-9a-f]{128}$/.test(t)) return t.slice(64) === firma_('sesion:' + t.slice(0, 64));
  if (/^[0-9a-f]{64}$/.test(t)) {
    const lista = sesionesAntiguas_();
    return lista === null || lista.indexOf('|' + sha256_(t).slice(0, 16) + '|') >= 0;
  }
  return false;
}

/** Principio del hash de cada sesión de la hoja, como «|abc…|def…|». null = no cabe en la caché. */
function sesionesAntiguas_() {
  const cache = CacheService.getScriptCache();
  const guardada = cache.get('sesiones-antiguas');
  if (guardada) return guardada;
  const lista = '|' + tabla_('Sesiones').filas
    .map((f) => String(f.TokenHash).slice(1, 17)).filter(Boolean).join('|') + '|';
  try { cache.put('sesiones-antiguas', lista, 21600); } catch (x) { return null; }   // sin caché: se mira la hoja, como antes
  return lista;
}

function usuarioDeSesion_(token, exigirActivo) {
  if (!token) throw new Error(SESION_NO_VALIDA);
  const th = 'h' + sha256_(String(token));
  const sesiones = tabla_('Sesiones');
  const s = sesiones.filas.find((f) => f.TokenHash === th);
  if (!s) throw new Error(SESION_NO_VALIDA);
  const u = buscarUsuario_(String(s.Email).toLowerCase());
  if (!u) throw new Error(SESION_NO_VALIDA);
  if (exigirActivo && u.Estado !== 'activo') {
    throw new Error(u.Estado === 'pendiente'
      ? 'Tu registro aún no está aprobado por la oficina.'
      : 'Tu cuenta no está activa. Habla con la oficina.');
  }
  escribir_(sesiones, s._fila, { UltimoUso: ahora_() });
  return u;
}

/**
 * «Cerrar sesión» en el móvil: la sesión deja de valer también aquí. Si ya no estaba (repetición,
 * limpieza de 180 días), contesta «ok» igual. Va con el bloqueo: quitar una fila mueve las demás.
 */
function salir_(d) {
  const th = 'h' + sha256_(String(d.token || ''));
  const t = tabla_('Sesiones');
  const s = t.filas.find((f) => f.TokenHash === th);
  if (s) t.h.deleteRows(s._fila, 1);
  return {};
}

// ---------- Lista de la oficina ----------

function config_(d) {
  const u = usuarioDeSesion_(d.token, false);
  if (u.Estado === 'rechazado') throw new Error('Tu cuenta no está activa. Habla con la oficina.');
  // Pendiente de aprobar: la lista va vacía (nada de habilitaciones, empresas ni matrículas a quien
  // la oficina aún no conoce). Vacía y no null: las apps de antes de la 0.23.0 leen sus campos.
  // En cuanto la aprueban, la misma petición trae la lista completa.
  if (u.Estado !== 'activo') return { estado: String(u.Estado), nombre: String(u.Nombre), config: configVacia_() };
  const aj = ajustes_();
  const motivos = { infra: [], super: [] };
  tabla_('Motivos').filas.forEach((m) => {
    const tipo = String(m.Tipo).toLowerCase();
    if (motivos[tipo] && m.Motivo) motivos[tipo].push(String(m.Motivo));
  });
  return {
    estado: String(u.Estado),
    nombre: String(u.Nombre),
    ultimos: ultimosNumeros_(u.Email),
    config: {
      formato: 'config-partes-lav',
      version: 1,
      versionServidor: VERSION_SERVIDOR,
      nombre: aj.nombre || 'Lista de la oficina',
      fecha: aj.fecha || '',
      destinatario: aj.destinatario || '',   // para el envío alternativo por Gmail
      cabecera: {
        jefatura: aj.jefatura || '', ambito: aj.ambito || '', empresa: aj.empresa || '',
        lineaInfra: aj.lineaInfra || '', lineaSuper: aj.lineaSuper || '',
      },
      capataces: [],
      trabajadores: tabla_('Trabajadores').filas.filter((t) => t.Nombre).map((t) => ({
        nombre: String(t.Nombre), empresa: String(t.Empresa || ''),
        habilitacion: String(t.Habilitacion || ''), categoria: String(t.Categoria || ''),
      })),
      maquinas: tabla_('Maquinas').filas.filter((v) => v.Descripcion).map((v) => ({
        descripcion: String(v.Descripcion),
      })),
      aparatos: tabla_('Aparatos').filas.filter((a) => a.Nombre).map((a) => ({
        nombre: String(a.Nombre), pkInicio: String(a.PkInicio || ''), pkFin: String(a.PkFin || ''),
      })),
      antiincendios: tabla_('Antiincendios').filas.map((m) => String(m.Medida || '').trim()).filter(Boolean),
      // Parte de maquinaria de vía: sus máquinas y su personal (si la hoja aún no existe, van vacías)
      maquinasVia: tabla_('MaquinasVia').filas.filter((m) => m.Descripcion).map((m) => ({
        descripcion: String(m.Descripcion), uic: String(m.UIC || ''), trabajo: String(m.Trabajo || ''),
        parte: String(m.Parte || 'via').toLowerCase(),   // via, locomotora o dresina: qué parte abre
      })),
      personalMaquinaria: tabla_('PersonalMaquinaria').filas.filter((t) => t.Nombre).map((t) => ({
        nombre: String(t.Nombre), empresa: String(t.Empresa || ''), categoria: String(t.Categoria || ''),
      })),
      vehiculos: tabla_('Vehiculos').filas.filter((v) => v.Descripcion).map((v) => ({
        descripcion: String(v.Descripcion), matricula: String(v.Matricula || ''),
      })),
      motivos: motivos,
      herbicida: herbicida_(aj, u.Email),
      planificador: planificador_(aj, u.Email),
      incidencias: permisosIncidencias_(aj, u.Email),
    },
  };
}

/** La misma forma que la lista de config_, sin ningún dato de la oficina. */
function configVacia_() {
  return {
    formato: 'config-partes-lav', version: 1, versionServidor: VERSION_SERVIDOR,
    nombre: 'Lista de la oficina', fecha: '', destinatario: '',
    cabecera: { jefatura: '', ambito: '', empresa: '', lineaInfra: '', lineaSuper: '' },
    capataces: [], trabajadores: [], maquinas: [], aparatos: [], antiincendios: [],
    maquinasVia: [], personalMaquinaria: [], vehiculos: [], motivos: { infra: [], super: [] },
    herbicida: herbicidaVacio_(),
    planificador: { activa: false, probador: false, visible: false },
    incidencias: { activa: false, probador: false, visible: false, oficina: false },
  };
}

// ---------- Campaña de herbicida (v28) ----------

/**
 * Las tres listas de la campaña: hoja, cabecera y el nombre de cada campo en la app y en cargarLista
 * (mismo orden). La primera columna es la que no puede ir vacía. Para otra campaña (o el desbroce) se
 * carga una lista de casos nueva: la app no da por fijos los casos.
 */
const HERBICIDA_ = {
  casos: {
    hoja: 'CasosHerbicida',
    cab: ['Caso', 'Linea', 'Via', 'PkInicio', 'PkFin', 'Superficie', 'Ubicacion', 'Desbroce'],
    campos: ['caso', 'linea', 'via', 'pkInicio', 'pkFin', 'superficie', 'ubicacion', 'desbroce'],
  },
  productos: { hoja: 'ProductosHerbicida', cab: ['Nombre', 'Dosis'], campos: ['nombre', 'dosis'] },
  maquinas: { hoja: 'MaquinasHerbicida', cab: ['Descripcion'], campos: ['descripcion'] },
};

function herbicidaVacio_() {
  return { activa: false, probador: false, visible: false, casos: [], productos: [], maquinas: [] };
}

/**
 * Lo de la campaña para este usuario. El botón HERBICIDA se ve si la campaña está activa (ajuste
 * herbicidaActiva) o si su correo está en herbicidaProbadores. Las listas solo van a quien ve el
 * botón (así no se cargan los demás móviles), y la lista de probadores nunca sale del servidor.
 */
function herbicida_(aj, email) {
  const o = herbicidaVacio_();
  o.activa = siNo_(aj.herbicidaActiva);
  o.probador = correosValidos_(aj.herbicidaProbadores).split(',').indexOf(String(email || '').toLowerCase()) >= 0;
  o.visible = o.activa || o.probador;
  if (!o.visible) return o;
  Object.keys(HERBICIDA_).forEach((k) => {
    const def = HERBICIDA_[k];
    o[k] = tabla_(def.hoja).filas.filter((f) => String(f[def.cab[0]] || '').trim()).map((f) => {
      const x = {};
      def.campos.forEach((c, i) => { x[c] = String(f[def.cab[i]] == null ? '' : f[def.cab[i]]); });
      return x;
    });
  });
  return o;
}

// ---------- Precarga del planificador del portal (v29) ----------

/**
 * ¿Ve este usuario la precarga del plan? Igual que el herbicida: si planActiva dice «sí» o si su
 * correo está en planProbadores. La lista de probadores nunca sale del servidor.
 */
function planificador_(aj, email) {
  const activa = siNo_(aj.planActiva);
  const probador = correosValidos_(aj.planProbadores).split(',').indexOf(String(email || '').toLowerCase()) >= 0;
  return { activa: activa, probador: probador, visible: activa || probador };
}

const MAX_FECHAS_PLAN = 7;          // lo que admite el portal en una llamada
const SEGUNDOS_CACHE_PLAN = 300;    // la misma petición en 5 minutos no vuelve a ir al portal
const SEGUNDOS_AVISO_PLAN = 3600;   // un fallo del portal se apunta en Errores como mucho una vez por hora y motivo

/**
 * Trabajos planificados en el portal para el capataz y las fechas que pide el móvil
 * ({ fechas: ['aaaa-mm-dd', …], persona? }). Va en dos tramos, como enviar_:
 *  1. Con bloqueo (corto): sesión, ajustes y, si se pide otro capataz, la hoja Usuarios.
 *  2. Sin bloqueo: la llamada al portal. UrlFetchApp no deja poner tiempo máximo; quien corta es la app.
 * `persona`: ver personaPlan_ (la cuenta, u otro capataz con cuenta activa). El portal la busca por ese
 * nombre (el de nuestra lista).
 * Si el portal falla, no está configurado o no conoce a la persona: { trabajos: [], sinPlan: true,
 * motivo } y nunca error, para que el capataz haga el parte a mano como siempre. Solo da error lo que
 * es fallo de la app o de la cuenta (sesión, cuenta no activa, fechas mal).
 */
function planificado_(d) {
  const fechas = fechasPlan_(d.fechas);
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw ocupado_('El servidor está ocupado. Se reintentará.');
  let u, ver, persona;
  try {
    u = usuarioDeSesion_(d.token, true);
    ver = planificador_(ajustes_(), u.Email);
    if (ver.visible) persona = personaPlan_(u, d.persona);
  } finally {
    lock.releaseLock();
  }
  if (!ver.visible) return { visible: false, trabajos: [] };
  const base = { visible: true, persona: persona, fechas: fechas };
  if (!portal_()) return Object.assign(base, { trabajos: [], sinPlan: true, motivo: 'sinPortal' });

  const cache = CacheService.getScriptCache();
  const clave = 'plan:' + sha256_(persona + '|' + fechas.join(','));
  const guardada = cache.get(clave);
  if (guardada) return Object.assign(base, JSON.parse(guardada));

  let r;
  try {
    r = pedirPlan_({ accion: 'plan', fechas: fechas, persona: persona });
  } catch (err) {
    const motivo = err && err.motivo === 'persona' ? 'persona' : 'portal';
    avisoPlan_(motivo, persona + ' ' + fechas.join(',') + ': ' + String((err && err.message) || err));
    return Object.assign(base, { trabajos: [], sinPlan: true, motivo: motivo });
  }
  // Solo se guarda lo que ha ido bien: tras un fallo, la siguiente sincronización vuelve a probar.
  try { cache.put(clave, JSON.stringify(r), SEGUNDOS_CACHE_PLAN); } catch (x) { /* más de 100 KB: no se guarda */ }
  return Object.assign(base, r);
}

/**
 * A quién se le pide el plan: a la cuenta que llama; o, si el móvil manda otro capataz («Cambiar de
 * capataz»), a ese, pero solo si tiene cuenta ACTIVA en la app (un capataz que la oficina aprobó): así no
 * se puede pedir el plan de cualquier trabajador. Se compara sin tildes, mayúsculas ni espacios de más y
 * se devuelve el nombre tal como está en la lista (el que conoce el portal).
 */
function personaPlan_(u, pedida) {
  const clave = palabras_(pedida).join(' ');
  if (!clave || clave === palabras_(u.Nombre).join(' ')) return String(u.Nombre);
  const otro = tabla_('Usuarios').filas.find((x) => x.Estado === 'activo' && palabras_(x.Nombre).join(' ') === clave);
  return otro ? String(otro.Nombre) : String(u.Nombre);
}

/** Fechas que pide el móvil: 1 a MAX_FECHAS_PLAN, «aaaa-mm-dd», sin repetir. Si no, error. */
function fechasPlan_(lista) {
  if (!Array.isArray(lista)) throw new Error('Fechas del plan no válidas.');
  const fechas = [];
  lista.forEach((f) => {
    const s = String(f || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new Error('Fechas del plan no válidas.');
    if (fechas.indexOf(s) < 0) fechas.push(s);
  });
  if (!fechas.length || fechas.length > MAX_FECHAS_PLAN) throw new Error('Fechas del plan no válidas.');
  return fechas;
}

/**
 * Llama al portal y devuelve { trabajos, personaPortal, versionPlan }. Lanza error si no contesta «ok»;
 * el de persona desconocida (404, codigo «persona») lleva err.motivo = 'persona'.
 */
function pedirPlan_(cuerpo) {
  const c = portal_();
  const r = UrlFetchApp.fetch(c.url, {
    method: 'post',
    contentType: 'application/json',
    headers: { 'x-clave': c.clave },
    payload: JSON.stringify(cuerpo),
    muteHttpExceptions: true,
  });
  const texto = r.getContentText();
  let j = null;
  try { j = JSON.parse(texto); } catch (e) { /* no es JSON: se trata como fallo */ }
  if (r.getResponseCode() >= 300 || !j || !j.ok || !Array.isArray(j.trabajos)) {
    const err = new Error('el portal contesta ' + r.getResponseCode() + ': ' + String((j && j.error) || texto).slice(0, 120));
    if (j && j.codigo === 'persona') err.motivo = 'persona';
    throw err;
  }
  return { trabajos: j.trabajos, personaPortal: j.persona || null, versionPlan: j.version == null ? null : j.version };
}

const CAMPOS_PLAN = ['id', 'fecha', 'plan', 'titulo', 'naturaleza', 'linea', 'via', 'vias', 'pkInicio', 'pkFin',
  'aparato', 'sios', 'incidencia', 'personal', 'maquinas'];

/**
 * Para comprobar el portal con casos reales antes de activar el plan: ejecutar desde el editor (solo el
 * dueño). Lee de las propiedades del script PLAN_PRUEBA = [{"persona":"Nombre como en la lista","fechas":["2026-11-23"]}]
 * (los nombres no van en este archivo: el repositorio es público), pide el plan de solo lectura y
 * escribe en el registro de ejecución QUÉ campos trae cada trabajo, sin nombres de personas ni datos
 * personales. Sirve para ver si los campos se llaman como espera la app (linea, pkInicio, pkFin…).
 */
function probarPlanPortal() {
  soloDueno_();
  const casos = JSON.parse(props_().getProperty('PLAN_PRUEBA') || 'null');
  if (!Array.isArray(casos) || !casos.length) throw new Error('Falta la propiedad PLAN_PRUEBA (ver el comentario de esta función).');
  if (!portal_()) throw new Error('El portal no está configurado (PORTAL_URL y PORTAL_CLAVE).');
  casos.forEach((c, i) => {
    const rotulo = 'Caso ' + (i + 1) + ' (' + (c.fechas || []).join(',') + ')';
    try {
      const r = pedirPlan_({ accion: 'plan', fechas: fechasPlan_(c.fechas), persona: String(c.persona || '') });
      const faltan = {};
      const sobran = {};
      let ejemplo = null;
      r.trabajos.forEach((t) => {
        CAMPOS_PLAN.forEach((k) => { if (!(k in t)) faltan[k] = (faltan[k] || 0) + 1; });
        Object.keys(t).forEach((k) => { if (CAMPOS_PLAN.indexOf(k) < 0) sobran[k] = (sobran[k] || 0) + 1; });
        if (!ejemplo && t.linea != null) ejemplo = { plan: t.plan, linea: t.linea, via: t.via, vias: t.vias, pkInicio: t.pkInicio, pkFin: t.pkFin, naturaleza: t.naturaleza };
      });
      Logger.log(rotulo + ': ' + r.trabajos.length + ' trabajo(s), versión ' + r.versionPlan +
        ' · personal: ' + r.trabajos.reduce((n, t) => n + (Array.isArray(t.personal) ? t.personal.length : 0), 0) +
        ' · máquinas: ' + r.trabajos.reduce((n, t) => n + (Array.isArray(t.maquinas) ? t.maquinas.length : 0), 0));
      Logger.log('  campos que NO vienen (nº de trabajos): ' + JSON.stringify(faltan));
      Logger.log('  campos que la app no usa: ' + JSON.stringify(sobran));
      Logger.log('  ejemplo de los campos de ubicación: ' + JSON.stringify(ejemplo));
    } catch (err) {
      Logger.log(rotulo + ': ERROR ' + String((err && err.message) || err) + (err && err.motivo ? ' (' + err.motivo + ')' : ''));
    }
  });
}

/** Apunta un fallo del plan en Errores, como mucho una vez por hora y motivo (cada móvil lo pide al sincronizar). */
function avisoPlan_(motivo, mensaje) {
  const cache = CacheService.getScriptCache();
  const k = 'plan-aviso:' + motivo;
  if (cache.get(k)) return;
  try { cache.put(k, '1', SEGUNDOS_AVISO_PLAN); } catch (x) { /* sin caché: se apunta igual */ }
  apuntarError_('plan', motivo + ' · ' + mensaje);
}

/** «sí», «Sí», «SI», «true», «1»… → true. Cualquier otra cosa (también vacío) → false. */
function siNo_(v) {
  const s = String(v == null ? '' : v).normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
  return s === 'si' || s === 'true' || s === '1';
}

/**
 * Número más alto que este capataz ya ha enviado de cada prefijo ({INF: 12, LOC: 3…}). Con él, un
 * móvil reinstalado sigue la numeración en vez de volver a la 0001 y pisar carpetas en Teams.
 *
 * Se guarda en las propiedades del script («ult:<correo>») y se pone al día en cada envío, para no
 * leer la hoja Envios entera, que no para de crecer. Si no está (la primera vez), se calcula una vez
 * desde Envios. Va una propiedad por capataz para que los envíos de dos capataces a la vez, que van
 * sin bloqueo, no se pisen: los de un mismo móvil salen de uno en uno.
 */
function ultimosNumeros_(email) {
  const e = String(email).toLowerCase();
  const guardado = props_().getProperty('ult:' + e);
  if (guardado) {
    try { return JSON.parse(guardado); } catch (x) { /* ilegible: se vuelve a calcular */ }
  }
  const ultimos = {};
  tabla_('Envios').filas.forEach((f) => {
    const m = /^([A-Z]+)-(\d+)$/.exec(String(f.Ref || ''));
    if (m && String(f.Email).toLowerCase() === e) ultimos[m[1]] = Math.max(ultimos[m[1]] || 0, Number(m[2]));
  });
  props_().setProperty('ult:' + e, JSON.stringify(ultimos));
  return ultimos;
}

/** Tras un envío: sube el número guardado si este es más alto (un rectificativo de uno viejo no lo baja). */
function apuntarUltimo_(email, ref) {
  const m = /^([A-Z]+)-(\d+)$/.exec(String(ref || ''));
  if (!m) return;
  const ultimos = ultimosNumeros_(email);
  if ((ultimos[m[1]] || 0) >= Number(m[2])) return;
  ultimos[m[1]] = Number(m[2]);
  props_().setProperty('ult:' + String(email).toLowerCase(), JSON.stringify(ultimos));
}

/**
 * Sube la lista de la oficina (mismo formato que config-partes-lav.json). Requiere la clave de
 * administración. Solo cambia lo que venga: trabajadores, maquinas, vehiculos, aparatos, antiincendios, motivos, herbicida y, si
 * viene la cabecera, los ajustes que trae (los demás de la hoja Ajustes se conservan).
 */
function cargarLista_(d) {
  const clave = props_().getProperty('CLAVE_ADMIN');
  if (!clave || String(d.clave || '') !== clave) throw new Error('Clave de administración incorrecta.');
  const c = d.config || {};
  if (c.formato !== 'config-partes-lav') throw new Error('No es una lista de Partes LAV.');
  const hecho = {};
  if (Array.isArray(c.trabajadores)) {
    reemplazar_('Trabajadores', c.trabajadores.map((t) => [t.nombre, t.empresa || '', t.habilitacion || '', t.categoria || '']));
    hecho.trabajadores = c.trabajadores.length;
  }
  if (Array.isArray(c.maquinas)) {
    asegurarHoja_('Maquinas', ['Descripcion']);
    reemplazar_('Maquinas', c.maquinas.map((v) => [v.descripcion]));
    hecho.maquinas = c.maquinas.length;
  }
  if (Array.isArray(c.vehiculos)) {
    reemplazar_('Vehiculos', c.vehiculos.map((v) => [v.descripcion, v.matricula || '']));
    hecho.vehiculos = c.vehiculos.length;
  }
  if (Array.isArray(c.aparatos)) {
    asegurarHoja_('Aparatos', ['Nombre', 'PkInicio', 'PkFin']);
    reemplazar_('Aparatos', c.aparatos.map((a) => [a.nombre, a.pkInicio || '', a.pkFin || '']));
    hecho.aparatos = c.aparatos.length;
  }
  if (Array.isArray(c.maquinasVia)) {
    asegurarHoja_('MaquinasVia', ['Descripcion', 'UIC', 'Trabajo', 'Parte']);
    reemplazar_('MaquinasVia', c.maquinasVia.map((m) => [m.descripcion, m.uic || '', m.trabajo || '', m.parte || 'via']));
    hecho.maquinasVia = c.maquinasVia.length;
  }
  if (Array.isArray(c.personalMaquinaria)) {
    asegurarHoja_('PersonalMaquinaria', ['Nombre', 'Empresa', 'Categoria']);
    reemplazar_('PersonalMaquinaria', c.personalMaquinaria.map((t) => [t.nombre, t.empresa || '', t.categoria || '']));
    hecho.personalMaquinaria = c.personalMaquinaria.length;
  }
  if (Array.isArray(c.antiincendios)) {
    asegurarHoja_('Antiincendios', ['Medida']);
    reemplazar_('Antiincendios', c.antiincendios.map((m) => [m]));
    hecho.antiincendios = c.antiincendios.length;
  }
  if (c.motivos) {
    const m = c.motivos;
    reemplazar_('Motivos', [].concat(
      (m.infra || []).map((x) => ['infra', x]),
      (m.super || []).map((x) => ['super', x]),
    ));
    hecho.motivos = true;
  }
  // Campaña de herbicida (v28): { herbicida: { casos, productos, maquinas } }. Solo cambian las listas
  // que vienen; las filas sin su primer campo (el nº de caso, el nombre…) no entran. Los ajustes
  // herbicidaActiva y herbicidaProbadores no van aquí: se cambian a mano en la hoja Ajustes.
  if (c.herbicida && typeof c.herbicida === 'object') {
    hecho.herbicida = {};
    Object.keys(HERBICIDA_).forEach((k) => {
      const lista = c.herbicida[k];
      if (!Array.isArray(lista)) return;
      const def = HERBICIDA_[k];
      const filas = lista
        .map((o) => def.campos.map((campo) => String((o && o[campo]) == null ? '' : o[campo]).trim()))
        .filter((f) => f[0]);
      asegurarHoja_(def.hoja, def.cab);
      reemplazar_(def.hoja, filas);
      hecho.herbicida[k] = filas.length;
    });
  }
  if (c.cabecera) {
    // Solo cambian las claves que trae la lista; las demás filas de Ajustes (las añadidas a mano,
    // como «copia» si la lista no la trae) se quedan como están, en el mismo orden.
    const cab = c.cabecera;
    const nuevos = {
      nombre: c.nombre || '', fecha: c.fecha || '', destinatario: c.destinatario || '', admin: c.admin || c.destinatario || '',
      jefatura: cab.jefatura || '', ambito: cab.ambito || '', empresa: cab.empresa || '',
      lineaInfra: cab.lineaInfra || '', lineaSuper: cab.lineaSuper || '',
    };
    if (c.copia != null) nuevos.copia = c.copia;
    const aj = { ...ajustes_(), ...nuevos };
    reemplazar_('Ajustes', Object.keys(aj).map((k) => [k, aj[k]]));
    hecho.ajustes = true;
  }
  return hecho;
}

function asegurarHoja_(nombre, cabeceras) {
  const libro = libro_();
  return libro.getSheetByName(nombre) || crearHoja_(libro, nombre, cabeceras);
}

// ---------- Incidencias (v30) ----------

// Una incidencia son varias visitas: cada visita es un envío (PDF, Datos_ y Fotos_) como el de un parte, con
// el bloque «incidencia» y el bloque «visita» en su Datos_. Aquí se guarda a qué incidencia pertenece cada
// una y si está abierta o cerrada: este servidor es el único sitio donde vive ese estado.
const CAB_INCIDENCIAS = ['Id', 'Numero', 'Anio', 'Tipo', 'Lugar', 'Fijos', 'Estado', 'EstadoDe', 'EstadoMomento',
  'Pendiente', 'Banda', 'Creada', 'Cambiada', 'Repetida', 'Cambios'];
const CAB_VISITAS = ['Id', 'Incidencia', 'N', 'Rev', 'Email', 'Nombre', 'Recibido', 'Momento', 'Carpeta', 'Datos'];
const CAB_INC_PENDIENTES = ['Recibido', 'Email', 'Nombre', 'Ref', 'Datos'];
const DIAS_CERRADAS = 30;   // las cerradas siguen saliendo en la lista este tiempo
const ID_LARGO = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CARPETA_INCIDENCIA = /^Incidencias\/\d{4}\/[0-9A-Za-z-]{1,15}_[0-9a-f]{4}\/V\d{1,3}_\d{4}-\d{2}-\d{2}_\d{4}_[0-9a-f]{4}$/;

/** ¿Ve este usuario las incidencias, y es de la oficina (puede cerrar y reabrir)? Los correos no salen de aquí. */
function permisosIncidencias_(aj, email) {
  const esta = (lista) => correosValidos_(lista).split(',').indexOf(String(email || '').toLowerCase()) >= 0;
  const activa = siNo_(aj.incidenciasActiva);
  const probador = esta(aj.incidenciasProbadores);
  const visible = activa || probador;
  return { activa: activa, probador: probador, visible: visible, oficina: visible && esta(aj.incidenciasOficina) };
}

/**
 * El Datos_ de una visita, comprobado; null si el envío es un parte normal. Lanza error si está mal: se
 * llama antes de mandar el correo, para que no salga una visita que luego no se pueda apuntar.
 */
function incidenciaDe_(d) {
  const a = (Array.isArray(d.archivos) ? d.archivos : []).find((x) => String((x && x.nombre) || '').indexOf('Datos_') === 0);
  let x = null;
  try { x = JSON.parse(String((a && a.texto) || '')); } catch (e) { return null; }   // lo rechaza comprobarRutas_
  if (!x) return null;
  const enCarpeta = String(x.carpeta || '').indexOf('Incidencias/') === 0;
  if (x.tipo !== 'INCIDENCIA' && !enCarpeta) return null;
  const i = x.incidencia || {};
  const v = x.visita || {};
  const bien = x.tipo === 'INCIDENCIA' && CARPETA_INCIDENCIA.test(String(x.carpeta)) &&
    ID_LARGO.test(String(i.id)) && ID_LARGO.test(String(v.id)) &&
    /^[0-9A-Za-z-]{1,15}$/.test(String(i.numero)) && /^\d{4}$/.test(String(i.anio)) &&
    (i.tipo === 'INFRA' || i.tipo === 'SUPER') && i.fijos && typeof i.fijos === 'object' && JSON.stringify(i.fijos).length <= 5000 &&
    v.n >= 1 && v.n <= 999 && v.rev >= 1 &&
    /^\d{4}-\d{2}-\d{2}$/.test(String(v.fecha)) && /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v.llegada)) &&
    (v.estado === 'cerrada' || (v.estado === 'abierta' && String(v.pendiente || '').trim()));
  if (!bien) throw new Error('La hoja de la incidencia no está completa o tiene un dato que no se admite. Revísala.');
  return { carpeta: String(x.carpeta), ref: String(x.ref || ''), incidencia: i, visita: v };
}

/**
 * Apunta la visita cuando el correo YA ha salido: nunca lanza error (la app reenviaría la visita). Si no
 * puede, la deja en IncidenciasPendientes y se vuelve a probar al pedir la lista y con el resumen diario.
 */
function apuntarIncidencia_(x, u, recibido) {
  const lock = LockService.getScriptLock();
  let error = '';
  let cogido = false;
  try {
    cogido = lock.tryLock(20000);
    if (!cogido) throw new Error('servidor ocupado');
    aplicarVisita_(x, { email: String(u.Email), nombre: String(u.Nombre), recibido: recibido });
  } catch (err) {
    error = String((err && err.message) || err);
  } finally {
    if (cogido) lock.releaseLock();
  }
  if (!error) return;
  try {
    asegurarHoja_('IncidenciasPendientes', CAB_INC_PENDIENTES)
      .appendRow([recibido, String(u.Email), String(u.Nombre), celda_(x.ref), JSON.stringify(x)]);
    apuntarError_('incidencias', x.ref + ': ' + error + ' · queda en IncidenciasPendientes');
  } catch (err) {
    apuntarError_('incidencias', x.ref + ': ' + error + ' · SIN APUNTAR: está en el correo y en Teams');
  }
}

/** Vuelve a probar las visitas pendientes de apuntar. Se llama con el bloqueo cogido. Devuelve cuántas quedan. */
function reintentarIncidencias_() {
  const t = tabla_('IncidenciasPendientes');
  let quedan = 0;
  const hechas = [];
  t.filas.forEach((f) => {
    try {
      aplicarVisita_(JSON.parse(String(f.Datos)), { email: String(f.Email), nombre: String(f.Nombre), recibido: String(f.Recibido) });
      hechas.push(f._fila);
    } catch (err) {
      quedan++;
    }
  });
  hechas.reverse().forEach((fila) => t.h.deleteRows(fila, 1));   // de abajo arriba: quitar una mueve las demás
  return quedan;
}

/**
 * Guarda una visita y pone al día su incidencia. Se puede repetir sin duplicar nada: la visita se busca por
 * su identificador y una revisión igual o más vieja no cambia nada. Se llama con el bloqueo cogido.
 * La fila de la visita se escribe la última: si algo falla antes, al repetirlo se hace entero.
 */
function aplicarVisita_(x, quien) {
  const i = x.incidencia;
  const v = x.visita;
  const ti = tablaSegura_('Incidencias', CAB_INCIDENCIAS);
  const tv = tablaSegura_('VisitasIncidencia', CAB_VISITAS);
  const antes = tv.filas.find((f) => String(f.Id) === v.id);
  if (antes && Number(antes.Rev) >= Number(v.rev)) return;

  // Manda lo último que ha pasado: una visita de antes que llega tarde, o que se corrige, no cambia el estado que
  // dejó otra visita posterior o la oficina. Una fecha del futuro (mal puesta) cuenta como «ahora».
  const ahora = String(quien.recibido).slice(0, 16);
  const suyo = finDeVisita_(v);
  const momento = suyo > ahora ? ahora : suyo;
  const estado = {
    Estado: v.estado, EstadoDe: v.id, EstadoMomento: momento, Cambiada: String(quien.recibido),
    Pendiente: celda_(v.estado === 'abierta' ? String(v.pendiente).slice(0, 1000) : ''),
    Banda: v.estado === 'abierta' && v.banda ? 'sí' : 'no',
  };
  const fijos = {
    Numero: celda_(i.numero), Anio: String(i.anio), Tipo: i.tipo,
    Lugar: celda_(String(i.lugar || '').slice(0, 200)), Fijos: JSON.stringify(i.fijos),
  };
  const fila = ti.filas.find((f) => String(f.Id) === i.id);
  if (!fila) {
    const otra = ti.filas.some((f) => String(f.Numero) === String(i.numero) && String(f.Anio) === String(i.anio));
    const nueva = Object.assign({ Id: i.id, Creada: String(quien.recibido), Repetida: otra && !i.distinta ? 'sí' : 'no', Cambios: '[]' }, fijos, estado);
    ti.h.appendRow(CAB_INCIDENCIAS.map((c) => nueva[c]));
  } else {
    const cambios = {};
    if (String(fila.EstadoDe) === v.id || momento >= String(fila.EstadoMomento)) Object.assign(cambios, estado);
    // Los datos fijos solo se tocan si el capataz los ha corregido: su móvil puede tener una lista vieja.
    if (i.corregida) Object.assign(cambios, fijos, { Cambios: conCambio_(fila, quien, 'Datos corregidos en la visita ' + v.n) });
    escribir_(ti, fila._fila, cambios);
  }

  let datos = JSON.stringify(v);
  if (datos.length > MAX_CELDA) datos = JSON.stringify({ medidas: String(v.medidas || '').slice(0, 5000), recortada: true });
  const filaV = {
    Id: v.id, Incidencia: i.id, N: String(v.n), Rev: String(v.rev), Email: quien.email, Nombre: celda_(quien.nombre),
    Recibido: String(quien.recibido), Momento: momento, Carpeta: x.carpeta, Datos: datos,
  };
  if (antes) escribir_(tv, antes._fila, filaV);
  else tv.h.appendRow(CAB_VISITAS.map((c) => filaV[c]));
}

/** Cuándo acabó la visita: es cuando se dijo cómo quedaba. Sin hora de fin, la de llegada. `fecha` es la de la llegada. */
function finDeVisita_(v) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v.fin))) return v.fecha + 'T' + v.llegada;
  let dia = v.fecha;
  if (v.fin < v.llegada) {   // acaba al día siguiente (a mediodía UTC, para que el cambio de hora no estorbe)
    dia = new Date(new Date(v.fecha + 'T12:00:00Z').getTime() + 86400000).toISOString().slice(0, 10);
  }
  return dia + 'T' + v.fin;
}

/** tabla_ de una hoja que, si no existe, se crea. */
function tablaSegura_(nombre, cabeceras) {
  asegurarHoja_(nombre, cabeceras);
  return tabla_(nombre);
}

/** El historial de la incidencia (JSON) con un cambio más. Se quedan los 50 últimos. */
function conCambio_(fila, quien, que) {
  return JSON.stringify(json_(fila.Cambios, []).concat({ fecha: String(quien.recibido), quien: quien.nombre, que: que }).slice(-50));
}

function json_(texto, siNo) {
  try { return JSON.parse(String(texto)) || siNo; } catch (e) { return siNo; }
}

/**
 * Todas las incidencias con sus visitas en orden. `email`: para marcar las visitas de quien pregunta.
 * shortcut: lee las dos hojas enteras. Va bien con unos miles de visitas; más allá, archivar las cerradas viejas.
 */
function leerIncidencias_(email) {
  const visitas = {};
  tabla_('VisitasIncidencia').filas.forEach((f) => {
    const v = Object.assign({}, json_(f.Datos, {}), {
      id: String(f.Id), n: Number(f.N), rev: Number(f.Rev), nombre: String(f.Nombre), recibido: String(f.Recibido),
      momento: String(f.Momento), carpeta: String(f.Carpeta), mia: String(f.Email).toLowerCase() === String(email || '').toLowerCase(),
    });
    (visitas[String(f.Incidencia)] = visitas[String(f.Incidencia)] || []).push(v);
  });
  return tabla_('Incidencias').filas.filter((f) => f.Id).map((f) => {
    const abierta = String(f.Estado) === 'abierta';
    return {
      id: String(f.Id), numero: String(f.Numero), anio: String(f.Anio), tipo: String(f.Tipo), lugar: String(f.Lugar),
      fijos: json_(f.Fijos, {}), estado: abierta ? 'abierta' : 'cerrada',
      pendiente: abierta ? String(f.Pendiente || '') : '', banda: abierta && siNo_(f.Banda),
      creada: String(f.Creada), cambiada: String(f.Cambiada), repetida: siNo_(f.Repetida), cambios: json_(f.Cambios, []),
      visitas: (visitas[String(f.Id)] || []).sort((a, b) => a.momento.localeCompare(b.momento) || a.n - b.n),
    };
  });
}

/** Para la app: las abiertas y las cerradas hace poco. */
function incidencias_(d) {
  const u = usuarioDeSesion_(d.token, true);
  const permisos = permisosIncidencias_(ajustes_(), u.Email);
  if (!permisos.visible) throw new Error('Las incidencias no están activadas para tu cuenta.');
  reintentarIncidencias_();
  const limite = Date.now() - DIAS_CERRADAS * 86400000;
  return {
    fecha: ahora_(),
    oficina: permisos.oficina,
    incidencias: leerIncidencias_(u.Email).filter((i) => i.estado === 'abierta' || new Date(i.cambiada).getTime() >= limite),
  };
}

/** La oficina cierra o reabre una incidencia sin hacer una visita. Repetirlo no cambia nada. */
function estadoIncidencia_(d) {
  const u = usuarioDeSesion_(d.token, true);
  if (!permisosIncidencias_(ajustes_(), u.Email).oficina) throw new Error('Solo la oficina puede cerrar o reabrir una incidencia.');
  if (d.estado !== 'abierta' && d.estado !== 'cerrada') throw new Error('Estado no válido.');
  const t = tabla_('Incidencias');
  const fila = t.filas.find((f) => String(f.Id) === String(d.id || ''));
  if (!fila || !d.id) throw new Error('Esa incidencia no existe.');
  if (String(fila.Estado) !== d.estado) {
    const quien = { nombre: String(u.Nombre), recibido: ahora_() };
    escribir_(t, fila._fila, {
      Estado: d.estado, EstadoDe: 'oficina', EstadoMomento: quien.recibido.slice(0, 16), Cambiada: quien.recibido,
      Cambios: conCambio_(fila, quien, d.estado === 'cerrada' ? 'Cerrada por la oficina' : 'Reabierta por la oficina'),
    });
  }
  return { estado: d.estado };
}

/** El apartado de incidencias del resumen diario ('' si no hay nada que contar). */
function resumenIncidencias_() {
  if (!hoja_('Incidencias') && !hoja_('IncidenciasPendientes')) return '';
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  let quedan;
  try { quedan = reintentarIncidencias_(); } finally { lock.releaseLock(); }
  const lineas = [];
  const abiertas = leerIncidencias_('').filter((i) => i.estado === 'abierta');
  if (abiertas.length) lineas.push('Incidencias abiertas: ' + abiertas.length);
  abiertas.forEach((i) => {
    const dias = Math.max(0, Math.floor((Date.now() - new Date((i.fijos.fecha || i.creada.slice(0, 10)) + 'T00:00:00').getTime()) / 86400000));
    const veces = {};
    i.visitas.forEach((v) => { veces[v.n] = (veces[v.n] || 0) + 1; });
    const dobles = Object.keys(veces).filter((n) => veces[n] > 1).map((n) => 'la visita ' + n + ' está dos veces');
    lineas.push(['- ' + i.numero + '/' + i.anio, i.tipo, i.lugar, i.visitas.length + (i.visitas.length === 1 ? ' visita' : ' visitas'),
      dias + (dias === 1 ? ' día' : ' días')]
      .concat(i.banda ? ['BANDA'] : [], 'Pendiente: ' + i.pendiente).join(' · ') +
      (i.repetida ? ' · REVISAR: mismo nº que otra' : '') + (dobles.length ? ' · REVISAR: ' + dobles.join(', ') : ''));
  });
  if (quedan) lineas.push('Visitas sin apuntar: ' + quedan + ' · detalle en la hoja «Errores».');
  return lineas.join('\n');
}

// ---------- Envío de partes ----------

/**
 * Va en tres tramos para no tener parado al resto de móviles mientras sale el correo:
 *  1. Con bloqueo (corto): sesión, ¿ya enviado?, ¿otro intento de este mismo parte en curso?, reserva.
 *  2. Sin bloqueo: adjuntos y correo, que es lo lento.
 *  3. Apuntar en Envios (appendRow no depende de números de fila, no necesita bloqueo), mandar al portal
 *     y, lo último, la copia: si Google corta la ejecución, se queda sin salir la copia y nada más.
 * La reserva dura 10 minutos en la caché: si un reintento llega mientras el primero aún está
 * mandando el correo, recibe «ocupado» y la app vuelve a probar más tarde, cuando ya figura en Envios.
 *
 * Para no mandar nunca un parte dos veces, nada más salir el correo se deja la marca «ya enviado»
 * en la caché (6 horas). Así, aunque luego falle el apunte en Envios, el reintento no lo vuelve a
 * mandar. Pasadas esas horas lo encuentra en Envios (buscando solo ese identificador).
 */
function enviar_(d) {
  const envioId = String(d.envioId || '');
  if (!/^[0-9a-f-]{36}$/i.test(envioId)) throw new Error('Envío sin identificador.');
  const cache = CacheService.getScriptCache();
  const reserva = 'e:' + envioId;
  const hecho = 'h:' + envioId;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw ocupado_('El servidor está ocupado. Se reintentará.');
  let u, aj, previo;
  try {
    u = usuarioDeSesion_(d.token, true);
    // Si la app reintenta un envío que ya llegó (p. ej. se cortó la cobertura al recibir
    // la respuesta), no se manda dos veces.
    previo = cache.get(hecho) || recibidoEnEnvios_(envioId);
    if (!previo) {
      if (cache.get(reserva)) throw ocupado_('Este parte se está enviando. Se comprobará en un momento.');
      aj = ajustes_();
      if (!aj.destinatario) throw new Error('Falta el correo de destino en los ajustes del servidor.');
      cache.put(reserva, '1', 600);
    }
  } finally {
    lock.releaseLock();
  }
  if (previo) {
    // Visita de una incidencia: el servidor pudo cortarse tras el correo y antes de apuntarla (repetirlo no duplica).
    let otra = null;
    try { otra = incidenciaDe_(d); } catch (x) { /* ya salió: no se puede dar error */ }
    if (otra) apuntarIncidencia_(otra, u, /^\d{4}-/.test(previo) ? String(previo) : ahora_());
    return { recibido: String(previo), repetido: true };
  }
  let r, incidencia;
  try {
    incidencia = incidenciaDe_(d);
    r = mandarParte_(d, u, aj, hecho);
  } catch (err) {
    cache.remove(reserva);   // el correo no ha salido: se puede volver a intentar ya
    throw err;
  }
  // A partir de aquí el correo YA ha salido: nada puede devolver error, o la app lo reenviaría.
  const fila = [envioId, String(u.Email), String(u.Nombre), celda_(d.ref), celda_(r.asunto), String(r.bytes), r.fecha];
  let apuntado = false;
  for (let i = 0; i < 3 && !apuntado; i++) {
    try {
      if (i) Utilities.sleep(1000 * i);
      hoja_('Envios').appendRow(fila);
      apuntado = true;
    } catch (err) {
      if (i === 2) apuntarError_('envios', String(d.ref || '') + ' (' + envioId + ') no está en Envios: ' + String((err && err.message) || err));
    }
  }
  // Sin apunte, la reserva se alarga 6 horas: otra defensa más, además de la marca «ya enviado».
  if (apuntado) cache.remove(reserva);
  else try { cache.put(reserva, '1', 21600); } catch (x) { /* nada más que hacer */ }
  // Las incidencias no llevan nº de parte y, de momento, no se mandan al portal de la UTE.
  if (incidencia) {
    apuntarIncidencia_(incidencia, u, r.fecha);
    copiarParte_(d, u, aj, r);
    return { recibido: r.fecha };
  }
  // El parte ya ha salido y está apuntado: si esto falla no se puede dar error (la app lo reenviaría).
  // Sin el número guardado, la próxima vez se vuelve a calcular desde Envios.
  try {
    apuntarUltimo_(u.Email, d.ref);
  } catch (err) {
    try { props_().deleteProperty('ult:' + String(u.Email).toLowerCase()); } catch (x) { /* nada más que hacer */ }
    apuntarError_('ultimos', String(d.ref || '') + ': ' + String((err && err.message) || err));
  }
  // Ninguna de las dos da error: el parte ya está en la oficina pase lo que pase con el portal o la copia.
  enviarAlPortal_(d, u, r.fecha);
  copiarParte_(d, u, aj, r);
  return { recibido: r.fecha };
}

/**
 * Fecha de recepción si ese envío ya está en Envios o en su archivo ('' si no). Busca solo ese
 * identificador, sin leer la hoja entera.
 */
function recibidoEnEnvios_(envioId) {
  const hojas = ['Envios', 'EnviosArchivo'];
  for (let i = 0; i < hojas.length; i++) {
    const h = hoja_(hojas[i]);
    const celda = h && h.createTextFinder(envioId).matchEntireCell(true).findNext();
    if (celda) return String(h.getRange(celda.getRow(), 7).getValue() || 'sí');
  }
  return '';
}

function ocupado_(mensaje) {
  const err = new Error(mensaje);
  err.reintentar = true;
  return err;
}

/**
 * Monta los adjuntos y manda el correo del parte. Nada más salir deja en la caché la marca `hecho`
 * («ya enviado»). Devuelve { fecha, asunto, bytes, cuerpo, adjuntos }.
 */
function mandarParte_(d, u, aj, hecho) {
  let asunto = String(d.asunto || '').replace(/[\r\n]+/g, ' ').trim();
  if (asunto.indexOf('PARTE LAV') !== 0) asunto = 'PARTE LAV · ' + asunto;
  const archivos = Array.isArray(d.archivos) ? d.archivos : [];
  if (!archivos.length || archivos.length > MAX_ARCHIVOS) throw new Error('El parte no trae los archivos esperados.');
  let bytes = 0;
  const adjuntos = archivos.map((a) => {
    const nombre = String(a.nombre || 'archivo').replace(/[^\w.\-]/g, '_');
    // Solo los tipos que manda la app, y con el tipo que pone el servidor (no el que diga el móvil):
    // este correo llega a la oficina y Power Automate lo sube a Teams.
    const ext = (/\.([a-z0-9]+)$/i.exec(nombre) || [])[1];
    const tipo = ext && Object.prototype.hasOwnProperty.call(TIPOS_ADJUNTO, ext.toLowerCase()) ? TIPOS_ADJUNTO[ext.toLowerCase()] : '';
    if (!tipo) throw new Error('El parte trae un archivo que no se admite: ' + nombre);
    const blob = a.base64 != null
      ? Utilities.newBlob(Utilities.base64Decode(String(a.base64)), tipo, nombre)
      : Utilities.newBlob(String(a.texto || ''), 'text/plain', nombre);
    bytes += blob.getBytes().length;
    return blob;
  });
  if (bytes > MAX_ADJUNTOS_BYTES) throw new Error('El parte pesa demasiado (' + Math.round(bytes / 1048576) + ' MB). Quita alguna foto.');
  comprobarRutas_(adjuntos);
  const recibido = ahora_();
  const cuerpo = String(d.cuerpo || '') + '\n\nRecibido en el servidor: ' + recibido +
    '\nEnviado por: ' + u.Nombre + ' <' + u.Email + '>';
  // Correo de la oficina: es el que lee Power Automate para guardar en Teams. No cambiar sus adjuntos.
  enviarCorreo_({
    to: aj.destinatario,
    name: 'Partes LAV',
    replyTo: String(u.Email),
    subject: asunto,
    body: cuerpo,
    attachments: adjuntos,
  });
  try { CacheService.getScriptCache().put(hecho, recibido, 21600); } catch (x) { /* sin caché: queda la reserva y Envios */ }
  return { fecha: recibido, asunto: asunto, bytes: bytes, cuerpo: cuerpo, adjuntos: adjuntos };
}

/**
 * Copia (fila «copia» de Ajustes): correo aparte con el PDF y las fotos sueltas en .jpg. `r` es lo que
 * devuelve mandarParte_. El parte ya ha salido: si la copia falla, NO se lanza el error (la app reenviaría
 * el parte y llegaría dos veces a Teams); se apunta en la hoja Errores.
 */
function copiarParte_(d, u, aj, r) {
  try {
    const copia = correosValidos_(aj.copia);
    if (copia) mandarCopia_(d.archivos, r.adjuntos, copia, r.asunto, r.cuerpo, u);
  } catch (err) {
    apuntarError_('copia', String(d.ref || '') + ': ' + String((err && err.message) || err));
  }
}

// Power Automate guarda en SharePoint en '/Documentos compartidos/General/Partes/' + Datos_.carpeta, y cada
// foto con el nombre Fotos_.fotos[].archivo, tal cual (A7). La app siempre los hace con esta forma
// (envio.js: carpetaDestino y los nombres T1_antes_1.jpg, Formato1_1.jpg, …_v2.jpg): nada de '..' ni '/' de más.
// Desde la v28, también la carpeta Herbicida y las fotos con el nº SIOS delante de la fase (T1_385208_antes_1.jpg).
const CARPETA_PARTE = /^\d{4}-\d{2}-\d{2}\/(Infra|Super|Maquinaria|Herbicida)\/[A-Za-z0-9][A-Za-z0-9_-]*$/;
const NOMBRE_FOTO = /^(T\d+(_\d{1,9})?_[a-z]+_\d+|Formato1_\d+)(_v\d+)?\.jpg$/;

/** Comprueba la carpeta del Datos_ y los nombres de foto del Fotos_ antes de que el correo salga. */
function comprobarRutas_(adjuntos) {
  const mal = 'El parte trae una carpeta o un nombre de foto que no se admite. Avisa a la oficina.';
  const leer = (b) => { try { return JSON.parse(b.getDataAsString('UTF-8')); } catch (x) { throw new Error(mal); } };
  adjuntos.forEach((b) => {
    const nombre = b.getName();
    if (nombre.indexOf('Datos_') === 0) {
      const d = leer(b);
      if (!d || typeof d.carpeta !== 'string' || !(CARPETA_PARTE.test(d.carpeta) || CARPETA_INCIDENCIA.test(d.carpeta))) throw new Error(mal);
    } else if (nombre.indexOf('Fotos_') === 0) {
      const f = leer(b);
      if (!f || !Array.isArray(f.fotos)) throw new Error(mal);
      f.fotos.forEach((x) => { if (!x || typeof x.archivo !== 'string' || !NOMBRE_FOTO.test(x.archivo)) throw new Error(mal); });
    }
  });
}

/**
 * Correo para la copia: el PDF y cada foto como .jpg con un nombre que lo dice todo,
 * p. ej. «INF-0012_2026-10-15_T1_SIOS-12345_antes_1.jpg». Sin los .txt técnicos.
 */
function mandarCopia_(archivos, adjuntos, para, asunto, cuerpo, u) {
  const texto = (prefijo) => {
    const a = archivos.find((x) => String(x.nombre || '').indexOf(prefijo) === 0);
    return a && a.texto != null ? String(a.texto) : '';
  };
  let datos = {};
  let fotos = [];
  try { datos = JSON.parse(texto('Datos_') || '{}'); } catch (e) { datos = {}; }
  try { fotos = (JSON.parse(texto('Fotos_') || '{}').fotos) || []; } catch (e) { fotos = []; }
  const base = nombreArchivo_(String(datos.ref || 'PARTE') + (datos.rev > 1 ? '_v' + datos.rev : '') + '_' + String(datos.fecha || ''));
  const trabajos = Array.isArray(datos.trabajos) ? datos.trabajos : [];
  const cuenta = {};
  const jpgs = fotos.map((f) => {
    let nombre;
    if (f.fase === 'formato') {
      cuenta.formato = (cuenta.formato || 0) + 1;
      nombre = 'Formato1_' + cuenta.formato;
    } else {
      const k = 'T' + f.trabajo + '_' + f.fase;
      cuenta[k] = (cuenta[k] || 0) + 1;
      nombre = 'T' + f.trabajo + '_' + refTrabajo_(trabajos[f.trabajo - 1]) + '_' + f.fase + '_' + cuenta[k];
    }
    return Utilities.newBlob(Utilities.base64Decode(String(f.base64 || '')), 'image/jpeg', base + '_' + nombreArchivo_(nombre) + '.jpg');
  });
  const pdf = adjuntos.filter((b) => /\.pdf$/i.test(String(b.getName())));
  const drp = adjuntos.filter((b) => /\.drp$/i.test(String(b.getName())));   // registros de la bateadora, tal cual
  enviarCorreo_({
    to: para,
    name: 'Partes LAV',
    replyTo: String(u.Email),
    subject: asunto,
    body: cuerpo + '\n\nCopia: PDF del parte' + (jpgs.length ? ' y ' + jpgs.length + ' foto(s) sueltas en .jpg.' : ' (sin fotos).') +
      (drp.length ? ' Y ' + drp.length + ' registro(s) DRP.' : ''),
    attachments: pdf.concat(jpgs, drp),
  });
}

/** Referencia del trabajo para el nombre de la foto: SIOS-123, INC-45 o lo que escribió el capataz. */
function refTrabajo_(t) {
  const r = (t && t.referencia) || {};
  if (r.tipo === 'SIOS') return 'SIOS-' + (r.codigo || '');
  if (r.tipo === 'INCIDENCIA') return 'INC-' + (r.codigo || '');
  return String(r.motivo || '').trim().slice(0, 30) || 'SinRef';
}

/** Texto apto para nombre de archivo: sin tildes ni símbolos raros. */
function nombreArchivo_(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9+\-]+/g, '_').replace(/^_+|_+$/g, '') || 'x';
}

/** Apunta un fallo del servidor en la hoja Errores (mismo formato que los de los móviles). */
function apuntarError_(tipo, mensaje) {
  try {
    const cab = ['Recibido', 'Fecha', 'Usuario', 'Version', 'Tipo', 'Mensaje'];
    const h = hoja_('Errores') || crearHoja_(libro_(), 'Errores', cab);
    h.appendRow([ahora_(), ahora_(), 'servidor', '', tipo, celda_(String(mensaje).slice(0, 200))]);
  } catch (e) { /* sin hoja: nada más que hacer */ }
}

// ---------- Portal de la UTE ----------

// La dirección y la clave del portal están en las propiedades del script (PORTAL_URL y PORTAL_CLAVE),
// no aquí: este archivo está en un repositorio público. Sin ellas no se manda nada al portal.
const PORTAL_LOTE = 200;   // partes por envío que admite el portal
const MAX_CELDA = 49000;   // Google admite 50.000 caracteres por celda

/**
 * Manda al portal los datos del parte: el mismo Datos_ que guarda Power Automate (sin fotos), más
 * quién lo envió y cuándo llegó («servidor»). El portal lo guarda por su «id» y, si llega otra vez,
 * lo actualiza. Un rectificativo lleva otro «id» y en «rectificaA.id» el del parte al que sustituye.
 * El parte ya ha salido a la oficina: esto nunca lanza error. Si el portal falla, el parte queda en la
 * hoja PortalPendientes y se reintenta con el resumen diario (o a mano con reintentarPortal).
 */
function enviarAlPortal_(d, u, recibido) {
  const ref = String(d.ref || '');
  try {
    if (!portal_()) return;
    const a = (Array.isArray(d.archivos) ? d.archivos : []).find((x) => String(x.nombre || '').indexOf('Datos_') === 0);
    if (!a || a.texto == null) throw new Error('el parte no trae Datos_');
    const datos = JSON.parse(String(a.texto));
    datos.servidor = { email: String(u.Email), nombre: String(u.Nombre), recibido: recibido, envioId: String(d.envioId) };
    const texto = JSON.stringify(datos);
    try {
      const j = mandarAlPortal_(texto);
      // Servidor de pruebas: el portal no guarda nada; se apunta lo que contesta (avisos y a qué trabajos
      // del plan uniría cada trabajo, plan[].encontrados) para poder comprobarlo.
      if (portalPrueba_()) apuntarError_('portal-prueba', ref + ': ' + JSON.stringify(j));
    } catch (err) {
      const motivo = String((err && err.message) || err);
      if (texto.length > MAX_CELDA) {
        apuntarError_('portal', ref + ': ' + motivo + ' · no cabe en PortalPendientes: mandarlo con los atrasados');
      } else {
        asegurarHoja_('PortalPendientes', ['Recibido', 'Ref', 'Datos']).appendRow([recibido, celda_(ref), texto]);
        apuntarError_('portal', ref + ': ' + motivo + ' · queda en PortalPendientes');
      }
    }
  } catch (err) {
    apuntarError_('portal', ref + ': ' + String((err && err.message) || err));
  }
}

/** { url, clave } del portal, o null si no está configurado. */
function portal_() {
  const p = props_();
  const url = p.getProperty('PORTAL_URL');
  const clave = p.getProperty('PORTAL_CLAVE');
  return url && clave ? { url: url, clave: clave } : null;
}

/**
 * ¿Es el servidor de pruebas? Propiedad del script PORTAL_PRUEBA = «sí» (solo en «Partes LAV - PRUEBAS»;
 * el real no la tiene). Entonces cada parte va al portal con la cabecera x-prueba: 1 y el portal lo
 * procesa, contesta y lo deshace todo: los partes de prueba no quedan en el portal real.
 */
function portalPrueba_() {
  return siNo_(props_().getProperty('PORTAL_PRUEBA'));
}

/** Manda al portal un cuerpo JSON ya en texto y devuelve su respuesta. Lanza error si no contesta «ok». */
function mandarAlPortal_(cuerpo) {
  const c = portal_();
  const cabeceras = { 'x-clave': c.clave };
  if (portalPrueba_()) cabeceras['x-prueba'] = '1';
  const r = UrlFetchApp.fetch(c.url, {
    method: 'post',
    contentType: 'application/json',
    headers: cabeceras,
    payload: cuerpo,
    muteHttpExceptions: true,
  });
  const texto = r.getContentText();
  let j = null;
  try { j = JSON.parse(texto); } catch (e) { /* no es JSON: se trata como fallo */ }
  if (r.getResponseCode() >= 300 || !j || !j.ok) {
    throw new Error('el portal contesta ' + r.getResponseCode() + ': ' + String((j && j.error) || texto).slice(0, 120));
  }
  return j;
}

/**
 * Vuelve a mandar al portal los partes de PortalPendientes, en lotes de PORTAL_LOTE, y quita los que
 * han entrado. Lo llama el resumen diario; también se puede ejecutar a mano. Devuelve cuántos quedan.
 * Los envíos nuevos se apuntan siempre al final, así que se quitan solo las filas de arriba.
 */
function reintentarPortal(e) {
  soloDueno_(e);
  return reintentarPortal_();
}

function reintentarPortal_() {
  const lock = LockService.getScriptLock();
  lock.waitLock(60000);
  try {
    const t = tabla_('PortalPendientes');
    if (!t.h || !t.filas.length || !portal_()) return t.filas.length;
    let hechas = 0;
    while (hechas < t.filas.length) {
      const lote = t.filas.slice(hechas, hechas + PORTAL_LOTE);
      try {
        mandarAlPortal_('{"partes":[' + lote.map((f) => String(f.Datos)).join(',') + ']}');
      } catch (err) {
        apuntarError_('portal', 'reintento: ' + String((err && err.message) || err));
        break;
      }
      hechas += lote.length;
    }
    if (hechas) t.h.deleteRows(2, hechas);
    Logger.log('Mandados al portal: ' + hechas + ' · quedan: ' + (t.filas.length - hechas));
    return t.filas.length - hechas;
  } finally {
    lock.releaseLock();
  }
}

// ---------- Copia de seguridad ----------

const COPIAS_A_GUARDAR = 8;   // semanas
const HORAS_ENTRE_COPIAS = 6;

/**
 * Copia la hoja de datos en la carpeta «Partes LAV · Copias» del Drive de la cuenta y deja solo
 * las últimas COPIAS_A_GUARDAR (las demás van a la papelera, de donde Google las borra a los 30 días).
 * La llama el activador semanal; también se puede ejecutar a mano.
 * Como mucho una cada HORAS_ENTRE_COPIAS: repetida muchas veces seguidas mandaría a la papelera las
 * copias buenas de las semanas anteriores.
 */
function copiaSeguridad(e) {
  soloDueno_(e, 'copiaSeguridad');
  copiaSeguridad_();
}

function copiaSeguridad_() {
  const ultima = Number(props_().getProperty('ULTIMA_COPIA') || 0);
  if (Date.now() - ultima < HORAS_ENTRE_COPIAS * 3600000) {
    Logger.log('Ya hay una copia de hace menos de ' + HORAS_ENTRE_COPIAS + ' horas: no se hace otra.');
    return;
  }
  props_().setProperty('ULTIMA_COPIA', String(Date.now()));
  const original = DriveApp.getFileById(props_().getProperty('HOJA_ID'));
  const carpetas = DriveApp.getFoldersByName('Partes LAV · Copias');
  const carpeta = carpetas.hasNext() ? carpetas.next() : DriveApp.createFolder('Partes LAV · Copias');
  const fecha = Utilities.formatDate(new Date(), ZONA, 'yyyy-MM-dd');
  original.makeCopy('Copia ' + fecha + ' · Partes LAV · Datos', carpeta);
  const copias = [];
  const it = carpeta.getFiles();
  while (it.hasNext()) copias.push(it.next());
  copias.sort((a, b) => b.getDateCreated() - a.getDateCreated());
  copias.slice(COPIAS_A_GUARDAR).forEach((f) => f.setTrashed(true));
  Logger.log('Copia hecha: ' + fecha + ' (' + Math.min(copias.length, COPIAS_A_GUARDAR) + ' guardadas)');
  // Con la copia ya hecha, se archivan los envíos viejos. Si falla, la copia vale igual.
  try {
    Logger.log('Envíos archivados: ' + archivarEnvios_());
  } catch (err) {
    apuntarError_('archivo', String((err && err.message) || err));
  }
}

// ---------- Archivo de envíos ----------

const MESES_ENVIOS = 12;   // en la hoja Envios se quedan solo los envíos de este tiempo

/**
 * Pasa a la hoja «EnviosArchivo» los envíos de hace más de MESES_ENVIOS meses, para que Envios no
 * crezca sin fin. Se ejecuta solo cada lunes, tras la copia de seguridad; también se puede a mano.
 * Antes se aseguran los últimos números de cada capataz, que la primera vez se calculan desde Envios.
 * Las filas viejas están arriba (se apuntan por orden de llegada) y se quitan con deleteRows, sin
 * reescribir la hoja: así no se pierde un envío que se esté apuntando a la vez (eso va sin bloqueo).
 * Devuelve cuántos ha archivado.
 */
function archivarEnvios(e) {
  soloDueno_(e);
  return archivarEnvios_();
}

function archivarEnvios_() {
  const lock = LockService.getScriptLock();
  lock.waitLock(60000);
  try {
    const t = tabla_('Envios');
    if (!t.h || !t.filas.length) return 0;
    const correos = {};
    t.filas.forEach((f) => { if (f.Email) correos[String(f.Email).toLowerCase()] = true; });
    Object.keys(correos).forEach((e) => ultimosNumeros_(e));
    const limite = new Date();
    limite.setMonth(limite.getMonth() - MESES_ENVIOS);
    let n = 0;
    while (n < t.filas.length && new Date(String(t.filas[n].Recibido)).getTime() < limite.getTime()) n++;
    if (!n) return 0;
    const archivo = asegurarHoja_('EnviosArchivo', t.cab);
    const viejas = t.filas.slice(0, n).map((f) => t.cab.map((c) => String(f[c] == null ? '' : f[c])));
    archivo.getRange(archivo.getLastRow() + 1, 1, n, t.cab.length).setValues(viejas);
    t.h.deleteRows(2, n);
    return n;
  } finally {
    lock.releaseLock();
  }
}

/** Se ejecuta una vez a mano: crea el activador que hace la copia cada lunes a las 3 de la madrugada. */
function activarCopiaSemanal() {
  soloDueno_();
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'copiaSeguridad')
    .forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('copiaSeguridad').timeBased().onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(3).create();
}

// ---------- Resumen diario ----------

const HORAS_SIN_MARCA = 25;   // lo que cuenta el resumen la primera vez, cuando no sabe cuándo fue el anterior
const MARGEN_RESUMEN = 3600000;   // un parte se apunta en Envios algo después de su hora de recepción

/**
 * Manda a la oficina la lista de partes recibidos desde el resumen anterior, para que lo que llega
 * por la tarde salga en el siguiente. Solo sabe lo que el servidor ha enviado
 * por correo: no puede saber si Power Automate los ha guardado en Teams.
 * El asunto no lleva «PARTE LAV» a propósito, para que el flujo de Power Automate no lo coja.
 */
function resumenDiario(e) {
  soloDueno_(e, 'resumenDiario');
  resumenDiario_();
}

function resumenDiario_() {
  const aj = ajustes_();
  if (!aj.destinatario) throw new Error('Falta el correo de destino en los ajustes del servidor.');
  const ahora = ahora_();
  const dia = Utilities.formatDate(new Date(), ZONA, 'dd/MM/yyyy');
  const nuevos = enviosNuevos_(ahora);
  const enviados = nuevos.filas.sort((a, b) => String(a.Recibido).localeCompare(String(b.Recibido)));
  const desde = nuevos.anterior
    ? 'desde el último resumen (' + nuevos.anterior.slice(8, 10) + '/' + nuevos.anterior.slice(5, 7) + ' ' + nuevos.anterior.slice(11, 16) + ')'
    : 'en las últimas ' + HORAS_SIN_MARCA + ' horas';
  let cuerpo;
  if (!enviados.length) {
    cuerpo = 'No se ha recibido ningún parte ' + desde + '.';
  } else {
    cuerpo = 'Partes recibidos ' + desde + ': ' + enviados.length;
    let fecha = '';
    enviados.forEach((f) => {
      const r = String(f.Recibido);
      if (r.slice(0, 10) !== fecha) {
        fecha = r.slice(0, 10);
        cuerpo += '\n\n' + fecha.split('-').reverse().join('/');
      }
      cuerpo += '\n' + r.slice(11, 16) + '  ' + String(f.Ref) + '  ' + String(f.Nombre);
    });
    cuerpo += '\n\nComprueba que están en la carpeta de Teams: este resumen solo cuenta lo recibido por el servidor.';
  }
  let deIncidencias;
  try {
    deIncidencias = resumenIncidencias_();
  } catch (err) {
    deIncidencias = 'No se han podido leer las incidencias: ' + ((err && err.message) || err);
  }
  if (deIncidencias) cuerpo += '\n\n' + deIncidencias;
  let limpieza;
  try {
    const n = limpiarSesiones_();
    limpieza = n ? 'Sesiones borradas hoy (sin uso en ' + DIAS_SESION + ' días o de cuentas dadas de baja): ' + n + '.' : '';
  } catch (err) {
    limpieza = 'No se han podido limpiar las sesiones: ' + ((err && err.message) || err);
  }
  if (limpieza) cuerpo += '\n\n' + limpieza;
  const fh = fallosDesde_(nuevos.desde);
  cuerpo += '\n\nFallos de campo ' + desde + ': ' + fh.total +
    (fh.total ? ' (' + Object.keys(fh.porTipo).map((t) => t + ' ' + fh.porTipo[t]).join(', ') +
      '; ' + fh.usuarios + (fh.usuarios === 1 ? ' móvil' : ' móviles') + ') · detalle en la hoja «Errores».' : '.');
  if (portal_()) {
    let pendientes;
    try {
      pendientes = reintentarPortal_();
    } catch (err) {
      pendientes = 'no se ha podido comprobar (' + ((err && err.message) || err) + ')';
    }
    if (pendientes) cuerpo += '\n\nPartes pendientes de mandar al portal de la UTE: ' + pendientes +
      ' · se reintenta cada día con este resumen; detalle en la hoja «Errores».';
  }
  cuerpo += '\n\nCorreos enviados hoy por el servidor (antes de este): ' + correosHoy_().n +
    ' · cuota restante: ' + MailApp.getRemainingDailyQuota() + '.';
  enviarCorreo_({
    to: aj.destinatario,
    name: 'Partes LAV',
    subject: 'Resumen del día · capataces LAV · ' + dia + ' · ' + enviados.length + (enviados.length === 1 ? ' parte' : ' partes'),
    body: cuerpo,
  });
  // Solo si el correo ha salido: si no, el siguiente resumen lo trae todo.
  props_().setProperty('ULTIMO_RESUMEN', JSON.stringify({ fecha: ahora, contados: nuevos.contados }));
}

/**
 * Envíos que aún no han salido en ningún resumen, según la propiedad ULTIMO_RESUMEN = {fecha, contados}:
 * los recibidos desde el resumen anterior y, por si alguno se apuntó mientras se hacía, también los de
 * MARGEN_RESUMEN antes que no estén en `contados` (identificadores que ya salieron). No depende del orden
 * de la hoja ni de que se borren filas. La primera vez, los de las últimas HORAS_SIN_MARCA horas.
 * Devuelve { filas, contados: para la marca de este resumen, anterior: fecha del anterior o '', desde: ms }.
 */
function enviosNuevos_(ahora) {
  let marca = null;
  try { marca = JSON.parse(props_().getProperty('ULTIMO_RESUMEN') || 'null'); } catch (e) { /* ilegible: como la primera vez */ }
  const anterior = String((marca && marca.fecha) || '');
  const desde = new Date(anterior).getTime() || Date.now() - HORAS_SIN_MARCA * 3600000;
  const contados = (marca && marca.contados) || [];
  const recibidosDesde = (ms) => (f) => f.EnvioId && new Date(String(f.Recibido)).getTime() >= ms;
  const filas = tabla_('Envios').filas;
  return {
    filas: filas.filter(recibidosDesde(anterior ? desde - MARGEN_RESUMEN : desde)).filter((f) => contados.indexOf(String(f.EnvioId)) < 0),
    contados: filas.filter(recibidosDesde(new Date(ahora).getTime() - MARGEN_RESUMEN)).map((f) => String(f.EnvioId)),
    anterior: anterior,
    desde: desde,
  };
}

/** Se ejecuta una vez a mano: crea el activador que manda el resumen todos los días a las 16:00. */
function activarResumenDiario() {
  soloDueno_();
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'resumenDiario')
    .forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('resumenDiario').timeBased().everyDays(1).atHour(16).inTimezone(ZONA).create();
}

// ---------- Limpieza de sesiones ----------

const DIAS_SESION = 180;   // sin usar la app en este tiempo, hay que volver a entrar con el PIN

/**
 * Borra las sesiones sin uso en DIAS_SESION días y las de cuentas rechazadas o borradas.
 * Va con bloqueo: al quitar filas cambian los números de fila que usan las demás peticiones.
 * La llama resumenDiario (no necesita activador propio). Devuelve cuántas ha borrado.
 */
function limpiarSesiones_() {
  const lock = LockService.getScriptLock();
  lock.waitLock(60000);
  try {
    const t = tabla_('Sesiones');
    if (!t.h || !t.filas.length) return 0;
    const estados = {};
    tabla_('Usuarios').filas.forEach((u) => { estados[String(u.Email).toLowerCase()] = String(u.Estado); });
    const limite = Date.now() - DIAS_SESION * 86400000;
    const reales = t.filas.filter((s) => s.TokenHash);   // sin contar filas vacías
    const quedan = reales.filter((s) => {
      const estado = estados[String(s.Email).toLowerCase()];
      if (!estado || estado === 'rechazado') return false;
      const uso = new Date(String(s.UltimoUso || s.Creado)).getTime();
      return !(uso < limite);   // fecha ilegible (NaN): se conserva
    });
    const borradas = reales.length - quedan.length;
    if (!borradas) return 0;
    const ancho = t.cab.length;
    t.h.getRange(2, 1, t.filas.length, ancho).clearContent();
    if (quedan.length) {
      t.h.getRange(2, 1, quedan.length, ancho).setValues(quedan.map((s) => t.cab.map((c) => String(s[c] == null ? '' : s[c]))));
    }
    return borradas;
  } finally {
    lock.releaseLock();
  }
}

// ---------- Registro de fallos de campo ----------

const MAX_FALLOS_DIA = 200;     // tope diario para que un móvil con un bucle no llene la hoja
const MAX_FALLOS_LOTE = 20;

/**
 * Guarda en la hoja «Errores» los fallos que manda la app. Sin datos personales: el usuario va
 * como un código corto (no reversible sin la pimienta del servidor), nunca nombre ni correo.
 */
function registrarFallos_(d) {
  const u = usuarioDeSesion_(d.token, false);
  const lista = Array.isArray(d.fallos) ? d.fallos.slice(0, MAX_FALLOS_LOTE) : [];
  const cache = CacheService.getScriptCache();
  const kg = 'f:' + Utilities.formatDate(new Date(), ZONA, 'yyyyMMdd');
  let hoy = Number(cache.get(kg) || 0);
  const usuario = firma_('u:' + String(u.Email).toLowerCase()).slice(0, 8);
  const recibido = ahora_();
  const filas = [];
  lista.forEach((f) => {
    if (hoy >= MAX_FALLOS_DIA) return;
    hoy += 1;
    filas.push([recibido, celda_(String(f.fecha || '').slice(0, 25)), usuario, celda_(String(f.version || '').slice(0, 10)),
      celda_(String(f.tipo || '').slice(0, 20)), celda_(String(f.mensaje || '').slice(0, 200))]);
  });
  if (filas.length) {
    // Si la hoja aún no existe (servidor sin reconfigurar), se crea aquí.
    const h = hoja_('Errores') || crearHoja_(libro_(), 'Errores', ['Recibido', 'Fecha', 'Usuario', 'Version', 'Tipo', 'Mensaje']);
    h.getRange(h.getLastRow() + 1, 1, filas.length, 6).setValues(filas);
    cache.put(kg, String(hoy), 21600);
  }
  return { guardados: filas.length };
}

/** Fallos apuntados desde ese momento (ms), por tipo, para el resumen de las 16:00. */
function fallosDesde_(desde) {
  const h = hoja_('Errores');
  if (!h) return { total: 0, porTipo: {}, usuarios: 0 };
  const filas = tabla_('Errores').filas.filter((f) => new Date(String(f.Recibido)).getTime() >= desde);
  const porTipo = {};
  const usuarios = {};
  filas.forEach((f) => {
    porTipo[f.Tipo] = (porTipo[f.Tipo] || 0) + 1;
    usuarios[f.Usuario] = true;
  });
  return { total: filas.length, porTipo: porTipo, usuarios: Object.keys(usuarios).length };
}

// ---------- Control de correos ----------

const AVISO_CORREOS = 70;   // Gmail gratuito permite unos 100 al día

/** Cuenta los correos del día (propiedad CORREOS = {dia, n, avisado}). */
function correosHoy_() {
  const dia = Utilities.formatDate(new Date(), ZONA, 'yyyy-MM-dd');
  let o = null;
  try { o = JSON.parse(props_().getProperty('CORREOS') || 'null'); } catch (e) { o = null; }
  if (!o || o.dia !== dia) o = { dia: dia, n: 0, avisado: false };
  return o;
}

/**
 * Único punto de envío de correo del servidor: envía, cuenta y avisa una vez al día al llegar a
 * AVISO_CORREOS. Solo da error si no sale el correo pedido: si fallase por contar o avisar, quien
 * llama lo daría por no enviado y la app mandaría el parte otra vez.
 */
function enviarCorreo_(opciones) {
  MailApp.sendEmail(opciones);
  try {
    contarCorreo_(opciones);
  } catch (err) {
    apuntarError_('correo', 'contar o avisar: ' + String((err && err.message) || err));
  }
}

/** Suma el correo a los de hoy y avisa al llegar a AVISO_CORREOS. El aviso no lleva «PARTE LAV» en el asunto. */
function contarCorreo_(opciones) {
  const o = correosHoy_();
  // Google cuenta el límite diario por DESTINATARIO: un parte con copia gasta 2.
  o.n += [opciones.to, opciones.cc, opciones.bcc].join(',').split(',').filter((x) => x.trim()).length || 1;
  const avisar = o.n >= AVISO_CORREOS && !o.avisado;
  if (avisar) o.avisado = true;
  // Se guarda antes de avisar: si el aviso falla, no se vuelve a intentar en cada correo del día.
  props_().setProperty('CORREOS', JSON.stringify(o));
  if (avisar) {
    const aj = ajustes_();
    const para = aj.admin || aj.destinatario;
    if (para) {
      MailApp.sendEmail({
        to: para,
        name: 'Partes LAV',
        subject: 'Aviso: ' + o.n + ' correos enviados hoy desde el servidor de partes',
        body: 'El servidor de partes ha enviado ' + o.n + ' correos hoy (' + o.dia + ').\n' +
          'Cuota restante hoy según Google: ' + MailApp.getRemainingDailyQuota() + '.\n\n' +
          'Si se agota, la app dará error al enviar o registrarse hasta el día siguiente.',
      });
    }
  }
}

// ---------- Utilidades ----------

/** «a@x.com, b@y.com» → solo los correos bien escritos, separados por comas ('' si no hay ninguno). */
function correosValidos_(s) {
  return String(s || '').split(/[,;\s]+/)
    .map((e) => e.trim().toLowerCase())
    .filter((e) => /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(e))
    .join(',');
}

/**
 * Texto que viene del móvil, listo para una celda: si empieza por = + - o @, Sheets lo tomaría por
 * una fórmula al abrir la hoja; con el apóstrofo delante queda como texto.
 */
function celda_(v) {
  const s = String(v == null ? '' : v);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function props_() { return PropertiesService.getScriptProperties(); }

// La hoja se abre una sola vez por petición (abrirla es lo más lento de Google). No se queda vieja:
// Apps Script empieza cada petición y cada activador desde cero, con esta variable vacía.
let libroAbierto_ = null;
function libro_() {
  if (!libroAbierto_) libroAbierto_ = SpreadsheetApp.openById(props_().getProperty('HOJA_ID'));
  return libroAbierto_;
}
function hoja_(nombre) { return libro_().getSheetByName(nombre); }
function ahora_() { return Utilities.formatDate(new Date(), ZONA, "yyyy-MM-dd'T'HH:mm:ssXXX"); }
function hex_(bytes) { return bytes.map((b) => ('0' + (b & 0xff).toString(16)).slice(-2)).join(''); }
function sha256_(s) { return hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8)); }
function firma_(s) { return hex_(Utilities.computeHmacSha256Signature(s, props_().getProperty('PIMIENTA'), Utilities.Charset.UTF_8)); }

function email_(s) {
  const e = String(s || '').trim().toLowerCase();
  // Empieza por letra o número: un correo que empiece por + o - se tomaría por fórmula en la hoja Usuarios.
  if (!/^[a-z0-9][a-z0-9._%+-]*@[a-z0-9.-]+\.[a-z]{2,}$/.test(e)) throw new Error('Ese correo no es válido.');
  return e;
}

/** Lee una hoja como lista de objetos { Columna: valor, _fila: nº de fila }. */
function tabla_(nombre) {
  const h = hoja_(nombre);
  if (!h) return { h: null, cab: [], filas: [] };   // hoja aún sin crear (p. ej. Maquinas)
  const valores = h.getDataRange().getValues();
  const cab = (valores.shift() || []).map(String);
  const filas = valores.map((v, i) => {
    const o = { _fila: i + 2 };
    cab.forEach((c, j) => { o[c] = v[j]; });
    return o;
  });
  return { h: h, cab: cab, filas: filas };
}

function escribir_(tabla, fila, cambios) {
  Object.keys(cambios).forEach((k) => {
    const col = tabla.cab.indexOf(k) + 1;
    if (col) tabla.h.getRange(fila, col).setValue(String(cambios[k]));
  });
}

function reemplazar_(nombre, filas) {
  const h = hoja_(nombre);
  if (h.getLastRow() > 1) h.getRange(2, 1, h.getLastRow() - 1, h.getLastColumn()).clearContent();
  if (filas.length) h.getRange(2, 1, filas.length, filas[0].length).setValues(filas.map((f) => f.map((x) => String(x == null ? '' : x))));
}

function buscarUsuario_(email) {
  return tabla_('Usuarios').filas.find((u) => String(u.Email).toLowerCase() === email);
}

function ajustes_() {
  const o = {};
  tabla_('Ajustes').filas.forEach((f) => { if (f.Clave) o[String(f.Clave)] = String(f.Valor); });
  return o;
}

const PAGINA_REVISION_ = `<!doctype html>
<html><head><meta charset="utf-8">
<style>
  body { font-family: system-ui, sans-serif; max-width: 480px; margin: 24px auto; padding: 0 16px; color: #10141c; }
  button { font: inherit; font-size: 18px; padding: 12px 22px; margin: 8px 8px 0 0; border: 0; border-radius: 10px; color: #fff; cursor: pointer; }
  .si { background: #157a3a; } .no { background: #b42318; }
  .nota { color: #555; font-size: 14px; }
  .aviso { background: #fff4e5; border-left: 4px solid #b54708; padding: 10px 12px; }
</style></head><body>
<h2>Registro en la app de partes</h2>
<p><strong><?= nombre ?></strong><br><?= email ?></p>
<p id="estado">Estado actual: <strong><?= estado === 'rechazado' ? 'de baja / rechazado' : estado ?></strong></p>
<? if (otras.length) { ?>
<p class="aviso">⚠ Hay otra solicitud con este nombre:<br>
<? for (var i = 0; i < otras.length; i++) { ?><?= otras[i] ?><br><? } ?>
Aprueba solo la buena: al aprobar una, las demás pendientes pasan a rechazadas.</p>
<? } ?>
<? if (estado === 'pendiente') { ?>
<button class="si" onclick="decidir(this, 'activo')">Aprobar</button>
<button class="no" onclick="decidir(this, 'rechazado')">Rechazar</button>
<? } else if (estado === 'activo') { ?>
<button class="no" onclick="decidir(this, 'rechazado')">Dar de baja</button>
<p class="nota">Ya no podrá entrar ni enviar partes. Lo que ya envió se queda en la oficina. Se puede volver a activar con este mismo enlace mientras no caduque.</p>
<? } else { ?>
<button class="si" onclick="decidir(this, 'activo')">Volver a activar</button>
<? } ?>
<? if (caduca) { ?><p class="nota">Este enlace vale hasta el <?= caduca ?>.</p><? } ?>
<script>
  // Dos toques para decidir: un toque sin querer no cambia nada. El segundo solo cuenta si llega
  // medio segundo después: un solo toque puede llegar como dos clics seguidos (visto en la v14).
  function decidir(boton, d) {
    var primero = Number(boton.dataset.seguro || 0);
    if (!primero || Date.now() - primero < 500) {
      if (!primero) boton.dataset.seguro = String(Date.now());
      boton.textContent = 'Pulsa otra vez para confirmar';
      return;
    }
    var el = document.getElementById('estado');
    el.textContent = 'Guardando…';
    document.querySelectorAll('button').forEach(function (b) { b.disabled = true; });
    google.script.run
      .withSuccessHandler(function (r) {
        el.innerHTML = 'Hecho: <strong>' + (r === 'activo' ? 'activo (puede entrar y enviar)' : 'de baja / rechazado') + '</strong>.' +
          (r === 'activo' && <?!= JSON.stringify(hayPendientes) ?> ? ' Las otras solicitudes pendientes con este nombre han pasado a rechazadas.' : '');
        document.querySelectorAll('button').forEach(function (b) { b.remove(); });
      })
      .withFailureHandler(function (e) {
        el.textContent = 'Error: ' + e.message;
        document.querySelectorAll('button').forEach(function (b) { b.disabled = false; });
      })
      .revisarRegistro(<?!= JSON.stringify(email) ?>, <?!= JSON.stringify(firma) ?>, d);
  }
</script>
</body></html>`;
