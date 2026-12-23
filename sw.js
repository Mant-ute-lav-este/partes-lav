// Service worker: guarda la app para que funcione sin cobertura y envía los partes
// pendientes en segundo plano cuando vuelve la señal (Background Sync, Android).
// IMPORTANTE: al publicar cambios, sube VERSION; si no, los móviles seguirán con la copia antigua.
//
// Es un script clásico (sin import) a propósito: los móviles con la app ya instalada lo
// actualizan como script clásico, y un módulo no se podría cargar así. Por eso el envío
// en segundo plano repite aquí la lógica de js/salida.js.

const VERSION = 'v0.36.1';
const CACHE = `partes-lav-${VERSION}`;
const JSPDF = 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/4.2.1/jspdf.umd.min.js';
const ARCHIVOS = [
  './',
  './index.html',
  './css/app.css',
  './js/app.js',
  './js/aspecto.js',
  './js/aspecto-inicio.js',
  './js/campos.js',
  './js/compartidas.js',
  './js/db.js',
  './js/drp.js',
  './js/envio.js',
  './js/envio-incidencia.js',
  './js/espacio.js',
  './js/estado.js',
  './js/eventos.js',
  './js/fallos.js',
  './js/fotos.js',
  './js/incidencias.js',
  './js/modelo.js',
  './js/pdf.js',
  './js/pdf-incidencia.js',
  './js/plan.js',
  './js/salida.js',
  './js/servidor.js',
  './js/util.js',
  './js/validaciones.js',
  './js/vista-acceso.js',
  './js/vista-compartidas.js',
  './js/vista-drp.js',
  './js/vista-envio.js',
  './js/vista-extras.js',
  './js/vista-herbicida.js',
  './js/vista-incidencia.js',
  './js/vista-incidencias.js',
  './js/vista-inicio.js',
  './js/vista-maquinaria.js',
  './js/vista-origen-foto.js',
  './js/vista-parte.js',
  './js/vista-trabajo.js',
  './guia/guia-capataces.pdf',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './ejemplo/config-ejemplo.json',
  JSPDF,
];

// «reload»: que la versión nueva no copie archivos viejos de la caché del navegador
// (GitHub Pages los deja 10 minutos), porque se quedarían guardados como si fueran nuevos.
// Convertidor de fotos HEIC (lo usa js/fotos.js solo cuando hace falta). Se guarda aparte y sin
// bloquear: si en ese momento no se puede descargar, la app se actualiza igual.
const HEIC2ANY = 'https://cdnjs.cloudflare.com/ajax/libs/heic2any/0.0.4/heic2any.min.js';

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE)
    .then((c) => c.addAll(ARCHIVOS.map((u) => new Request(u, { cache: 'reload' })))
      .then(() => c.add(new Request(HEIC2ANY, { cache: 'reload', mode: 'cors' })).catch(() => {})))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k.startsWith('partes-lav-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const destino = new URL(req.url);
  if (req.method === 'POST' && destino.origin === self.location.origin && destino.pathname.endsWith('/compartir')) {
    e.respondWith(recibirCompartidas(req));
    return;
  }
  if (req.method !== 'GET') return;
  const host = new URL(req.url).hostname;
  if (host.endsWith('google.com') || host.endsWith('googleusercontent.com')) return;   // servidor: siempre a la red
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    try {
      return await fetch(req);
    } catch (err) {
      if (req.mode === 'navigate') {
        const portada = await cache.match('./index.html');
        if (portada) return portada;
      }
      throw err;
    }
  })());
});

self.addEventListener('sync', (e) => {
  if (e.tag !== 'partes-salida') return;
  e.waitUntil(procesarSalida().then(async (r) => {
    const clientes = await self.clients.matchAll({ includeUncontrolled: true });
    clientes.forEach((c) => c.postMessage({ tipo: 'salida', ...r }));
    // Si quedan pendientes, el error hace que Chrome lo vuelva a intentar más tarde.
    if (r.pendientes) throw new Error('Quedan partes pendientes de enviar');
  }));
});

// ---------- Fotos compartidas desde otra app ----------
// WhatsApp → Compartir → Partes LAV («share_target» en manifest.webmanifest) llega aquí como un
// formulario. Las fotos se guardan en el móvil (clave «compartidas») y se abre la app, que pregunta
// a qué trabajo y fase van (js/compartidas.js). No toca la cola ni los partes.
// Mismos límites que MAX_COMPARTIDAS y MAX_MB_COMPARTIDA de js/compartidas.js (una prueba lo vigila).
const MAX_COMPARTIDAS = 30;
const MAX_MB_COMPARTIDA = 25;

async function recibirCompartidas(req) {
  let recibidas = 1;   // si ni se puede leer el formulario, al menos una se ha perdido
  let guardadas = 0;
  // Ha llegado algo compartido: este móvil ya tiene «Compartir → Partes LAV». Se apunta la primera vez
  // (misma clave y forma que CLAVE_ACTIVO de js/compartidas.js).
  try {
    const activo = await op('kv', 'readonly', (s) => s.get('compartirActivo'));
    if (!(activo && typeof activo === 'object' && activo.fecha)) {
      await op('kv', 'readwrite', (s) => s.put({ fecha: isoLocal(), via: 'compartir' }, 'compartirActivo'));
    }
  } catch (err) {
    await registrarFallo('compartir', err && err.message);
  }
  try {
    const todas = (await req.formData()).getAll('fotos');
    recibidas = todas.length;
    const nuevas = todas.filter((f) => f instanceof File && f.size > 0 &&
      f.size <= MAX_MB_COMPARTIDA * 1024 * 1024 &&
      (/^image\//.test(f.type) || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name)));
    if (nuevas.length) {
      const previas = await op('kv', 'readonly', (s) => s.get('compartidas'));
      const antes = Array.isArray(previas) ? previas : [];
      const lista = antes.concat(nuevas.map((archivo) => ({ id: crypto.randomUUID(), archivo, llegada: isoLocal() })))
        .slice(0, MAX_COMPARTIDAS);
      await op('kv', 'readwrite', (s) => s.put(lista, 'compartidas'));
      guardadas = lista.length - antes.length;
    }
  } catch (err) {
    await registrarFallo('compartir', err && err.message);
  }
  // Las que no se han guardado se cuentan para que la app lo diga (js/compartidas.js, tomarDescartadas).
  if (recibidas > guardadas) {
    try {
      const n = Number(await op('kv', 'readonly', (s) => s.get('compartidasDescartadas'))) || 0;
      await op('kv', 'readwrite', (s) => s.put(n + recibidas - guardadas, 'compartidasDescartadas'));
    } catch { /* sin almacenamiento: nada que hacer */ }
  }
  // 303: el navegador abre la app con un GET normal (la portada sale de la caché, también sin cobertura).
  return Response.redirect(new URL('./', req.url).href, 303);
}

// ---------- Cola de salida (misma lógica que js/salida.js) ----------

function abrirDB() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('partes-lav', 2);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
      if (!d.objectStoreNames.contains('partes')) d.createObjectStore('partes', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('fotos')) d.createObjectStore('fotos', { keyPath: 'id' }).createIndex('parteId', 'parteId');
      if (!d.objectStoreNames.contains('salida')) d.createObjectStore('salida', { keyPath: 'id' });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

async function op(almacen, modo, fn) {
  const d = await abrirDB();
  return new Promise((res, rej) => {
    const t = d.transaction(almacen, modo);
    let salida;
    const req = fn(t.objectStore(almacen));
    if (req) req.onsuccess = () => { salida = req.result; };
    t.oncomplete = () => res(salida);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  });
}

function isoLocal(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  const off = -d.getTimezoneOffset();
  const a = Math.abs(off);
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}` +
    `${off >= 0 ? '+' : '-'}${p(Math.floor(a / 60))}:${p(a % 60)}`;
}

async function procesarSalida() {
  const perfil = await op('kv', 'readonly', (s) => s.get('perfil'));
  const url = await op('kv', 'readonly', (s) => s.get('servidorUrl'));
  const items = (await op('salida', 'readonly', (s) => s.getAll())) || [];
  if (!perfil || !perfil.token || !url || !items.length) return { enviados: 0, pendientes: items.length };
  let enviados = 0;
  for (const it of items.sort((a, b) => (a.creado || '').localeCompare(b.creado || ''))) {
    let j;
    try {
      j = await llamar(url, JSON.stringify({
        accion: 'enviar', peticion: crypto.randomUUID(), token: perfil.token, envioId: it.id, ...it.datos,
      }));
    } catch {
      break;   // sin cobertura: se reintenta más tarde
    }
    const p = await op('partes', 'readonly', (s) => s.get(it.parteId));
    if (j.ok) {
      if (p) {
        p.envios = (p.envios || []).concat([{ fecha: isoLocal(), recibido: j.recibido }]);
        p.estado = 'enviado';
        p.recibido = j.recibido;
        delete p.errorEnvio;
        await op('partes', 'readwrite', (s) => s.put(p));
      }
      await op('salida', 'readwrite', (s) => s.delete(it.id));
      enviados++;
    } else {
      await registrarFallo('envio', j.error);
      it.error = j.error;
      it.intentos = (it.intentos || 0) + 1;
      await op('salida', 'readwrite', (s) => s.put(it));
      if (p) {
        p.errorEnvio = j.error;
        await op('partes', 'readwrite', (s) => s.put(p));
      }
    }
  }
  const quedan = (await op('salida', 'readonly', (s) => s.getAll())) || [];
  return { enviados, pendientes: quedan.length };
}

// Google a veces pierde la respuesta aunque el parte haya llegado: se repite con el mismo
// identificador de petición y el servidor contesta lo mismo sin mandarlo otra vez.
// Mismos 5 intentos, esperas y tiempo máximo que `api` en js/servidor.js (la prueba «cola: el
// service worker…» avisa si se separan).
async function llamar(url, cuerpo) {
  for (let i = 0; i < 5; i++) {
    if (i) await new Promise((r) => setTimeout(r, Math.min(2000 * i, 5000)));
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 240000);
    try {
      const r = await fetch(url, { method: 'POST', redirect: 'follow', body: cuerpo, signal: ctrl.signal });
      const j = await r.json();
      if (!j.reintentar) return j;
    } catch {
      if (!navigator.onLine) break;   // sin cobertura: se reintenta más tarde
    } finally {
      clearTimeout(t);
    }
  }
  throw new Error('Sin respuesta del servidor');
}

// Apunta el fallo en el móvil como js/fallos.js (mismo texto limpio, sin repetidos, máximo 20);
// la app lo manda a la hoja «Errores» la próxima vez que se abra.
async function registrarFallo(tipo, mensaje) {
  try {
    const m = String(mensaje == null ? '' : mensaje)
      .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '[correo]')
      .replace(/\d{6,}/g, '[nº]')
      .replace(/https?:\/\/\S+/g, '[url]')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 200);
    const guardados = await op('kv', 'readonly', (s) => s.get('fallos'));
    const pendientes = Array.isArray(guardados) ? guardados : [];   // hasta la 0.20.2 podía tener los intentos de PIN
    if (!m || pendientes.some((f) => f.tipo === tipo && f.mensaje === m)) return;
    pendientes.push({ tipo: String(tipo).slice(0, 20), mensaje: m, fecha: new Date().toISOString(), version: VERSION.slice(1) });
    await op('kv', 'readwrite', (s) => s.put(pendientes.slice(-20), 'fallos'));
  } catch { /* sin almacenamiento: nada que hacer */ }
}
