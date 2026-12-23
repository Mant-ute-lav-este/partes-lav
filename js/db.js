// Almacenamiento local en el móvil (IndexedDB): partes, fotos y ajustes.
// Nada sale del móvil hasta que el capataz envía el parte.

import { migrarParte } from './modelo.js';

const NOMBRE = 'partes-lav';
const VERSION = 2;   // 2: cola de salida
let dbp = null;
const olvidar = () => { dbp = null; };

function abrir() {
  if (!dbp) {
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open(NOMBRE, VERSION);
      r.onupgradeneeded = () => {
        const d = r.result;
        if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
        if (!d.objectStoreNames.contains('partes')) d.createObjectStore('partes', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('fotos')) {
          d.createObjectStore('fotos', { keyPath: 'id' }).createIndex('parteId', 'parteId');
        }
        if (!d.objectStoreNames.contains('salida')) d.createObjectStore('salida', { keyPath: 'id' });
      };
      r.onsuccess = () => {
        // El iPhone puede cortar la conexión con la app en segundo plano: se olvida y la siguiente vez se abre otra.
        r.result.onclose = olvidar;
        res(r.result);
      };
      r.onerror = () => rej(r.error);
    });
    dbp.catch(olvidar);   // si no se ha podido abrir, que se pueda volver a intentar sin recargar la app
  }
  return dbp;
}

/** Una operación. Si la conexión estaba cortada, se abre otra y se repite una sola vez (repetirla da lo mismo). */
async function tx(almacen, modo, fn) {
  try {
    return await operacion(almacen, modo, fn);
  } catch (e) {
    if (!e || !['InvalidStateError', 'UnknownError'].includes(e.name)) throw e;
    olvidar();
    return operacion(almacen, modo, fn);
  }
}

async function operacion(almacen, modo, fn) {
  const d = await abrir();
  return new Promise((res, rej) => {
    const t = d.transaction(almacen, modo);
    let salida;
    const req = fn(t.objectStore(almacen));
    if (req) req.onsuccess = () => { salida = req.result; };
    t.oncomplete = () => res(salida);
    t.onerror = (ev) => rej((ev.target && ev.target.error) || t.error);   // t.error aún está vacío: la causa la trae la petición
    t.onabort = () => rej(t.error || new Error('Transacción cancelada'));
  });
}

export const kvGet = (k) => tx('kv', 'readonly', (s) => s.get(k));
export const kvSet = (k, v) => tx('kv', 'readwrite', (s) => s.put(v, k));

// Los partes salen siempre puestos al día (borradores de versiones antiguas, ver modelo.js).
// Solo en memoria: lo guardado no se reescribe hasta que la app lo guarda por su cuenta.
export const getParte = async (id) => migrarParte(await tx('partes', 'readonly', (s) => s.get(id)));
export const putParte = (p) => tx('partes', 'readwrite', (s) => s.put(p));
export const listarPartes = async () => ((await tx('partes', 'readonly', (s) => s.getAll())) || []).map(migrarParte);
export const borrarParte = (id) => tx('partes', 'readwrite', (s) => s.delete(id));

export const getFoto = (id) => tx('fotos', 'readonly', (s) => s.get(id));
export const putFoto = (f) => tx('fotos', 'readwrite', (s) => s.put(f));
export const borrarFoto = (id) => tx('fotos', 'readwrite', (s) => s.delete(id));
export const fotosDeParte = (parteId) => tx('fotos', 'readonly', (s) => s.index('parteId').getAll(parteId));

export const putSalida = (it) => tx('salida', 'readwrite', (s) => s.put(it));
export const listarSalida = () => tx('salida', 'readonly', (s) => s.getAll());
export const borrarSalida = (id) => tx('salida', 'readwrite', (s) => s.delete(id));
