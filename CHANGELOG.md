# Historial de versiones

La versión que ve el capataz está en Ajustes («Versión de la app»). Al publicar hay que subirla en `sw.js` y en `js/app.js` (lo hace `publicar.ps1`).

## Servidor v31 · 2026-12-23
- **Un parte no se repite porque falle el aviso de los 70 correos.** Contar los correos del día o avisar ya no puede dar por fallido un envío que sí ha salido: se apunta en Errores (tipo `correo`). El aviso se intenta una sola vez al día.
- La marca «ya enviado» se pone nada más salir el correo de la oficina, y la copia va lo último, tras apuntar el parte y mandarlo al portal: si Google corta la ejecución, el parte no se repite.
- **Resumen diario desde el resumen anterior**, no solo lo de hoy: lo que llega después de las 16:00 sale en el siguiente, agrupado por día y una sola vez. Los fallos de campo, igual. Propiedad nueva del script `ULTIMO_RESUMEN`.
- Las respuestas a la app y a la app del almacén no cambian. 251 pruebas.

## 0.36.1 · 2026-12-23 (no perder cambios, no enviar dos veces, volver a entrar)
- **Guardar:** si el móvil no puede guardar (sin espacio, base de datos cortada), se avisa y la cabecera dice «⚠ Sin guardar» hasta que vaya bien. Al salir del parte sin haber podido guardar, pregunta antes de perder lo último; un parte cuyo cierre no se guarda sigue en borrador. Con varias fotos, el parte se guarda tras cada una.
- Si el móvil corta la conexión con la base de datos (iPhone en segundo plano), la app abre otra y repite la operación una vez.
- **Un parte, un envío:** dos toques en «Enviar» no meten el parte dos veces en la cola, y si ya estaba en ella o ya había llegado, no se manda otro. El botón dice «Enviando…». Dos toques al crear un parte hacen un solo borrador.
- **Una sola corrección por revisión:** «Corregir» sigue con la corrección ya empezada, si la hay. Si el parte ya tiene una revisión posterior, la copia sale de la última, avisando. Nunca se repite un número de revisión. Si no caben las fotos, avisa y no deja restos.
- **Volver a entrar:** si la sesión ya no vale (PIN cambiado en otro móvil o 180 días sin uso), sale un aviso con «Volver a entrar». Basta el PIN: los partes en cola salen con su mismo identificador, sin perder nada.
- El `Datos_`, el esquema de los partes y la base de datos del móvil no cambian. Servidor sin cambios. 242 pruebas.

## 0.36.0 · 2026-12-22 (incidencias en la app, ocultas)
- Botón **INCIDENCIAS** en Inicio, lista de abiertas y cerradas, ficha con las visitas y hoja INFRA/SUPER de cada visita. Solo sale si el servidor manda `config.incidencias.visible` (v30); con el servidor de ahora no aparece nada.
- La hoja es un parte más del móvil (tipo `INCIDENCIA`): usa las mismas fotos, borradores, cola y copia. Se puede empezar sin número; para enviar hacen falta el número y una foto de antes y otra de después. «Enviar» la cierra y la manda de una vez, sin opción de Gmail.
- Continuar otra visita, consultar lo anterior, corregir una visita propia, corregir los datos fijos, aviso de número repetido, y cerrar o reabrir (oficina).
- Esquema de los partes del móvil a 7 (los demás tipos no cambian). Clave nueva en `kv`: `incidencias`.
- PDF de la visita (`js/pdf-incidencia.js`): A4 vertical como la hoja de papel, INFRA y SUPER, con las dos firmas vacías. Detrás, las fotos (dos por fila) y cada impreso en una hoja entera. Lo largo sigue en otra hoja, con la cabecera repetida.
- `pdf.js`: exporta sus funciones de dibujo y `nuevaPagina` admite una cabecera; los PDF de los partes no cambian.
- El contrato del Datos_ (`pruebas/contrato-datos.json`, `docs/DATOS-PARTE.md`) incluye las incidencias; los demás tipos, igual.
- Pruebas: `?solo=texto` y `?parte=1/3` en pruebas.html (`-Solo` y `-Parte` en pruebas.ps1).

## Servidor v30 · 2026-12-22 (desplegado)
- **Incidencias, lado del servidor.** Para los capataces no cambia nada: empieza apagado.
- Una incidencia son varias visitas. Cada visita se manda con `enviar`, como un parte (mismo correo «PARTE LAV»), con los bloques `incidencia` y `visita` en su Datos_. El servidor guarda a qué incidencia pertenece y si está abierta o cerrada (hojas nuevas `Incidencias`, `VisitasIncidencia` e `IncidenciasPendientes`).
- Manda lo último que pasó (cuenta la hora de fin de cada visita): una visita vieja que llega tarde, o que se corrige, no reabre lo que cerró una visita posterior o la oficina.
- Si el correo sale pero no se puede apuntar la visita, queda en `IncidenciasPendientes` y se vuelve a probar al pedir la lista y con el resumen diario. El móvil nunca la reenvía por eso.
- Acciones nuevas **`incidencias`** (abiertas y cerradas de los últimos 30 días, con sus visitas) y **`estadoIncidencia`** (cerrar y reabrir, solo oficina).
- Carpeta nueva admitida: `Incidencias/2026/<nº>_<id>/V<n>_<fecha>_<hora>_<id>`. Las de los partes, igual que antes.
- No se mandan al portal de la UTE de momento, ni cuentan como número de parte.
- Resumen diario: abiertas con sus días y lo pendiente; avisa de números repetidos y de dos visitas con el mismo nº.
- Ajustes nuevos **incidenciasActiva**, **incidenciasProbadores** e **incidenciasOficina**; `configurar()` los añade apagados. `config` trae `incidencias: { activa, probador, visible, oficina }`.

## 0.35.0 · 2026-12-15 (iPhone: aviso de Safari y vuelta al parte tras el PIN)
- iPhone abierto en Safari (no desde el icono): aviso en bienvenida, PIN e Inicio para instalar la app, y no deja empezar partes nuevos (solo terminar y enviar los que haya). Safari guarda sus partes aparte del icono y el iPhone borra los datos de una web sin uso en 7 días; caso real: un capataz con partes repartidos entre Safari y el icono.
- Si el móvil recarga la app con un borrador abierto (iPhone al volver de la cámara), tras el PIN se vuelve a ese parte y trabajo en vez de a Inicio (kv `dondeEstaba`, máx. 2 h; `volverA` en modelo.js).

## 0.34.0 · 2026-12-10 (partes que pesan demasiado y causa real de las fotos que fallan)
- Repaso de la hoja Errores del 10/11 al 10/12: 31 de 54 errores eran «El parte pesa demasiado» (un mismo parte de 28 MB reintentado desde el 25/10) y 21 «formato no compatible» en fotos de galería.
- **Las fotos se reducen solas si el parte no cabe en el correo.** Al preparar el envío se mide el parte como lo mide el servidor (PDF + Datos_ + Fotos_ + DRP); si pasa de 22 MB (el servidor corta en 24) se vuelve a hacer con las fotos más pequeñas, desde las originales, hasta 3 veces y nunca por debajo del 40 % del lado (el sello debe leerse). El correo lleva «AVISO: fotos reducidas (lado al N %)…». Si ni así cabe, dice que se corrija el parte quitando fotos.
- **Partes ya atascados en la cola por peso** (enviados con 0.33.0 o antes): al abrir el parte, la app prepara de nuevo el envío con las fotos reducidas, cambia lo que lleva su entrada de la cola (mismo envioId) y lo manda. `rechazadoPorPeso` y `rehacerEntradaPesada` en `js/salida.js` (sw.js no cambia).
- El aviso de peso al cerrar ya no dice «puede que no llegue»: dice que se reducirán las fotos y cuántas quitar para evitarlo.
- **Fotos que no se pueden abrir:** la hoja Errores guarda ahora la causa técnica (motivo, tipo y tamaño, primeros bytes del archivo, error de los dos decodificadores y navegador/Android/webview) en lugar del texto que ve el capataz. Lo que ve el capataz no cambia.
- Servidor sin cambios. 190 pruebas.

## 0.33.0 · 2026-12-04 (hora y lugar de la avería)
- «Máquina averiada» pide además la **hora de la avería** (hh:mm) y **dónde se ha averiado** (texto libre: PK, estación, base…). Los cuatro datos (fecha, hora, lugar y motivo) son obligatorios para cerrar.
- PDF: «MÁQUINA AVERIADA · 03/12/2026 a las 03:15», con el lugar y el motivo debajo. Correo: «MÁQUINA AVERIADA el 03/12/2026 a las 03:15 en PK 322+500: motivo.».
- Datos_: `averia` pasa a `{ si, fecha, hora, lugar, motivo }` (campos nuevos; la `version` sigue en 1). Los partes enviados con la 0.32.0 no los llevan.
- Esquema de los partes del móvil a 6: `migrarParte` añade `hora` y `lugar` vacíos a la avería de los borradores de MAQUINARIA, sin tocar lo ya escrito (un borrador con la avería marcada pedirá hora y lugar al cerrarlo). Servidor sin cambios.

## 0.32.0 · 2026-11-30 (casilla «Máquina averiada» en MAQUINARIA)
- En los partes de maquinaria de vía, locomotora y dresina, dentro del apartado de la máquina, hay una casilla **«Máquina averiada»**. Al marcarla pide la **fecha de la avería** (sale puesta la del parte y se puede cambiar) y el **motivo** (texto libre); los dos son obligatorios para cerrar. Se puede marcar con trabajos hechos o junto con «Jornada sin trabajos».
- PDF: franja roja debajo de la cabecera, «MÁQUINA AVERIADA · Fecha de la avería: … / Motivo: …». Correo: el asunto acaba en « · AVERIADA» (sigue empezando por «PARTE LAV») y el texto lleva «MÁQUINA AVERIADA (fecha): motivo.». En la lista de Inicio, «Averiada» en rojo.
- Datos_: campo nuevo `averia` `{ si, fecha, motivo }` en los partes de MAQUINARIA (`docs/DATOS-PARTE.md`); la `version` sigue en 1. Si se marca y luego se desmarca, no viaja lo escrito.
- Esquema de los partes del móvil a 5: `migrarParte` pone `averia` sin marcar a los borradores de MAQUINARIA. Los demás tipos no cambian; cerrados y enviados no se tocan. Servidor sin cambios.

## 0.31.0 · 2026-11-30 (precarga del planificador, oculta: nadie la ve hasta poner `planActiva` o `planProbadores`)
- Para los capataces no cambia nada a la vista. Sí cambia para todos: los borradores pasan al esquema 4 y cada trabajo de INFRA y SUPER lleva `plan: []` en el Datos_ (el portal lo acepta; vacío = cruce de siempre).
- Prueba de extremo a extremo con el servidor de pruebas y el portal real en modo prueba (30/11): el trabajo cargado del plan se une a su id en el portal. Arreglado lo que salió: tras el primer «Entrar» con correo y PIN no se bajaba el plan hasta volver a abrir la app.
- **Precarga del planificador, datos** (`DISEÑO\PLAN-PLANIFICADOR.md`, paso 2). Cada trabajo de INFRA y SUPER lleva `plan` (lista de ids del planificador del portal; `[]` = hecho a mano). Va en el Datos_ (`docs/DATOS-PARTE.md`); la `version` del Datos_ sigue en 1 (es un campo nuevo).
- Esquema de los partes del móvil a 4: `migrarParte` pone `plan: []` a los trabajos de INFRA y SUPER de los borradores que no lo tienen. HERBICIDA y MAQUINARIA no cambian. Cerrados y enviados, como siempre, no se tocan.
- El trabajo nuevo en blanco sale de `trabajoNuevo` (`js/modelo.js`) en vez de estar escrito en `vista-trabajo.js`. «Copiar del trabajo anterior» no copia el plan.
- **Descarga del plan** (paso 3), módulo nuevo `js/plan.js` (también en la caché de `sw.js`). Tras cada sincronización con lista descargada, y **después** de la cola de envío, la app pide `planificado` para ayer, hoy y mañana con el capataz del móvil, sin esperar la respuesta: 15 s como mucho, un solo intento, sin avisos si falla. Lo guarda en la clave `planDia` de kv: `{ persona, descargado, dias: { 'aaaa-mm-dd': [trabajos] } }`. Los días pedidos se reemplazan enteros; se tiran los anteriores a ayer y los de otra persona. Si el portal no da plan o no hay red, se queda lo que había; si la cuenta deja de verlo (`planificador.visible`), se borra.
- **Hoja «Añadir trabajo» con lo planificado** (paso 4; flujo pedido por Ricardo el 18/11). En INFRA y SUPER, si al capataz le quedan trabajos del plan para el día del parte, «+ Añadir trabajo» (y «Sí, añadir otro trabajo») abre una hoja con los que **quedan** (primero los de su tipo: SUPER = FSP05, INFRA = FSP06): se elige uno y «Añadir y rellenar», o «Empezar en blanco (a mano)». Sin nada pendiente, la ficha en blanco como siempre. La tarjeta Trabajos avisa «Tienes N trabajos planificados por añadir».
- Al rellenar (`cargarDelPlan`, `js/plan.js`): `plan: [id]`; referencia SIOS (o INCIDENCIA) si la trae; línea; vía (en INFRA solo si es una; si no, aviso); aparato con el nombre de nuestra lista (comparando sin espacios); PK si son válidos; motivo si la naturaleza está en nuestra lista (si no, aviso); descripción = título del plan. El **personal** y las **máquinas** se suman a los del parte sin repetir: personas por `lista`/nombre/corto contra la lista de la oficina (las que no están, «añadidas», con su empresa y sin habilitación); máquinas por matrícula/UIC dentro de la descripción de nuestra lista (las que no están, escritas a mano). Los avisos salen arriba de la ficha del trabajo.
- No se ofrecen: trabajos ya puestos en este parte o en otro INFRA/SUPER del mismo día del móvil; el plan de otro capataz (si se usó «Cambiar de capataz»); partes cerrados o con «Jornada sin trabajos».
- Acciones nuevas: `plan-anadir` y `plan-blanco` (tocan el parte), `cerrar-hoja-plan` (no lo toca).
- **Ficha del trabajo del plan** (paso 5): marca «Planificado · 172» en la ficha y en la lista de trabajos. En lugar de «Eliminar este trabajo»: **«No se hizo…»** (lo deja como «No realizado» y pide el motivo; acción `plan-no-hecho`) y «Lo he añadido por error: quitarlo» (con aviso; vuelve a la lista de planificados). Los trabajos a mano, igual que siempre.
- **Revisión de código (paso 6), arreglos:** quitar un trabajo del plan «por error» quita también las personas y máquinas que trajo y que no necesita otro trabajo del plan del parte (las dice en el aviso; sin el plan en el móvil, avisa de revisarlo); si el capataz ya contestó «No» a la maquinaria, cargar del plan no se lo cambia (avisa); se busca en el catálogo con los «otros» del capataz y en las máquinas de `equiposCfg`, y las personas de fuera quedan en «otros»; el capataz del plan se compara sin mayúsculas ni espacios de más (`mismoNombre`); la hoja se cierra sola si ya no hay nada que ofrecer (no deja la pantalla sin poder desplazarse); los ids usados en otros partes se calculan una vez al entrar en el parte, no en cada paso parte↔trabajo.
- PDF: debajo de la referencia, «Plan 172, 173» (`textoPlan`, `js/pdf.js`). Correo: `[plan 172, 173]` detrás de la referencia. Los trabajos a mano y los partes antiguos salen igual que antes.

## Servidor v29 · 2026-11-18 (desplegado en el real el 2026-11-30, con `planActiva = no` y `planProbadores` vacío)
- **Precarga del planificador del portal, lado del servidor** (`DISEÑO\PLAN-PLANIFICADOR.md`, paso 1). Para los capataces no cambia nada hasta que la app lo use y se active.
- Acción nueva **`planificado`** (con sesión, cuenta activa): `{ fechas: ['aaaa-mm-dd', …] (1 a 7), persona? }` → `{ visible, persona, fechas, trabajos, personaPortal, versionPlan }`. Llama al portal con `{ accion: 'plan', fechas, persona }` (misma `PORTAL_URL`/`PORTAL_CLAVE` que los partes). `persona` = la cuenta; o el capataz que manda el móvil («Cambiar de capataz») **solo si tiene cuenta activa** en la app (revisión de código: antes valía cualquiera de Trabajadores), comparando sin tildes, mayúsculas ni espacios de más.
- La llamada al portal va **sin el bloqueo** del servidor (como el correo de `enviar`): un portal lento no frena los partes de nadie. La misma persona y fechas se guardan 5 min en la caché.
- **Nunca error al capataz por el portal:** si falla, no está configurado o no conoce a la persona (404 `codigo: persona`), contesta `ok` con `trabajos: []`, `sinPlan: true` y `motivo` (`portal`, `persona`, `sinPortal`). Se apunta en Errores (tipo `plan`) como mucho una vez por hora y motivo. Los fallos no se guardan en la caché.
- **Servidor de pruebas sin ensuciar el portal:** propiedad del script **`PORTAL_PRUEBA`** = `sí` (solo en «Partes LAV - PRUEBAS»; el real no la tiene). Con ella, cada parte (y cada lote de reintento) va al portal con la cabecera `x-prueba: 1`: el portal lo procesa, contesta y lo deshace todo. La respuesta (avisos y `plan[].encontrados`) se apunta en Errores con tipo `portal-prueba` para comprobar a qué trabajos del plan se une cada trabajo. Sin la propiedad, todo igual que antes.
- Función nueva del dueño **`probarPlanPortal`** (solo desde el editor): lee la propiedad `PLAN_PRUEBA` (`[{"persona":"…","fechas":["aaaa-mm-dd"]}]`, los nombres no van en el repositorio), pide el plan de solo lectura y escribe en el registro qué campos trae cada trabajo y cuáles faltan, sin nombres ni datos personales. Para comprobar con casos reales (los de Juan) antes de activar.
- Ajustes nuevos **planActiva** (`sí`/`no`) y **planProbadores** (correos), como los del herbicida; `configurar()` los añade apagados. `config` trae `planificador: { activa, probador, visible }`; si no es visible, `planificado` no llama al portal.

## 0.30.1 · 2026-11-12
- Parte INFRA: vuelve «Jornada nocturna», igual que en SUPER. Si el parte se abre entre las 00:00 y las 07:00, sale con la fecha de ayer y la casilla marcada (un parte de noche se había contado en el día siguiente). La guía de instalación la enseña también en INFRA.

## 0.30.0 · 2026-11-12 (parte HERBICIDA, oculto: solo para los probadores)
- **Tipo de parte nuevo, HERBICIDA** (referencia `HER-`, campaña de 2º riego), plan en `DISEÑO\PLAN-HERBICIDA.md`. El botón solo sale si el servidor (v28+) dice que la campaña está activa o que el correo está en `herbicidaProbadores`; para los demás capataces no cambia nada.
- Parte como el papel: personal (el capataz es el aplicador «Cualificado», los demás «Básicos»), ocupaciones de vía o «Hoy no se ha ocupado la vía», mochila / máquina, hasta 3 productos con su dosis, caldo gastado y confirmación de cantidades reales; la app calcula producto total, producto por hectárea y caldo por hectárea.
- **Casos SIOS en una lista**, como la maqueta: un solo buscador (con 3 cifras ya propone casos de la lista de la campaña y cada toque añade uno) y, en cada caso, fotos de antes y después con cámara o galería, medio y «¿Solo una parte?». «Más datos» abre la ficha del caso; un nº que no está en la lista se añade a mano.
- Fotos a 1024 px y calidad 0,75, con el nº SIOS en el nombre (`T1_<SIOS>_antes_1.jpg`) y carpeta `AAAA-MM-DD/Herbicida/…`. Correo con «PARTE LAV» en el asunto, como siempre.
- **PDF** en A4 vertical, calcado del parte de papel, con los casos en una sola columna (nº, línea, SIOS, PK, medio, m², zona) y la superficie total; **sin anexo de fotos** («N fotos en la carpeta del parte»). Los PDF de los demás tipos no cambian.
- Esquema de los partes del móvil a 3 (`migrarParte`). Probado en móvil real con la copia de pruebas (servidor de pruebas v28, casos inventados).

## 0.29.1 · 2026-11-11 (quita las indicaciones sobre el álbum de WhatsApp)
- Se quita el texto «Colecciones → WhatsApp» (el nombre del álbum cambia según el móvil) y la hoja «Elige las fotos» de los móviles donde «Compartir» aún no está activo: allí 🖼️ Galería vuelve a abrir el selector directamente, como antes de la 0.29.0. La hoja «¿De dónde es la foto?» solo sale en Android con la app instalada y «Compartir» activo. Lo demás no cambia.

## 0.29.0 · 2026-11-11 (fotos de WhatsApp directas a su sitio)
- **Fase 3 · 5 minutos sin PIN** (`privado/PLAN-TANDA2.md`). Al abrir «Fotos de WhatsApp» el móvil guarda a dónde van (clave `paseWhatsapp` de `kv`: parte, trabajo y fase, o el formato de SUPER) durante 5 minutos. Al compartir, la app se recarga: si hay fotos esperando y el pase vale, **entra sin PIN**, abre ese trabajo, pone las fotos en su fase con su sello y vuelve a la pantalla de pasos con «✓ Añadida. Comparte la siguiente o pulsa Hecho». Cada foto renueva los 5 minutos.
- El pase se acaba con «Hecho», «Atrás», «Bloquear», «Cerrar sesión», a los 5 minutos sin fotos, si el parte ya no es borrador o el trabajo/fase ya no existe, y si alguna foto no ha cabido (formato lleno). Nunca salta un PIN bloqueado por intentos; si el reloj del móvil va hacia atrás o el pase dura más de 5 minutos, no vale. Sin pase, todo como antes: PIN y «¿De qué trabajo son?».
- En la pantalla de pasos, tocar fuera de la hoja ya no la cierra (se perdería el pase sin querer).
- `js/app.js`: antes de pedir el PIN prueba `entrarConPase` (`js/vista-compartidas.js`). Pruebas nuevas: cuándo vale el pase, entrada sin PIN, 5 casos en que pide PIN sin tocar nada, parte cerrado, formato lleno, crear/quitar el pase con los botones y el **arranque real de la app** con y sin pase. 163 pruebas; revisión de código hecha (6 avisos, arreglados).

### Fase 2 (va en la misma 0.29.0)
- Tanda 2 de «fotos desde WhatsApp», fase 2 (`privado/PLAN-TANDA2.md`). Al tocar **🖼️ Galería** (fotos de un trabajo, telefonemas y formato de SUPER) sale una hoja nueva, `js/vista-origen-foto.js`, que depende del móvil:
  - **Android con la app instalada y «Compartir» ya activo:** «¿De dónde es la foto?» con **Fotos del móvil** y **Fotos de WhatsApp**. WhatsApp enseña 4 pasos (abre WhatsApp → mantén pulsada la foto y ⋮ → Compartir → desliza hasta Partes LAV), «Irán a: Trabajo 2 · Después» y el escape «Fotos del móvil → Colecciones → WhatsApp» para muchas fotos (Compartir va de una en una). No hay botón «Abrir WhatsApp»: ninguno de los 4 enlaces probados lo abría.
  - **Android instalada, «Compartir» aún sin activar:** solo «Fotos del móvil», con «Las fotos de WhatsApp están en Colecciones → WhatsApp» y el aviso «El envío directo desde WhatsApp se activará solo: deja una noche el móvil cargando con WiFi».
  - **Navegador, iPhone u ordenador:** nada cambia (se abre el selector como siempre).
- `estado.compartirActivo` se lee al arrancar; reglas en `modoOrigen` (`js/compartidas.js`). Acciones nuevas: `origen-foto-movil` (toca el parte), `origen-foto-whatsapp`, `-volver`, `-cerrar` (libres).
- Pruebas: qué ve cada móvil, las pantallas de las dos caras (trabajo, telefonema y formato) y el recorrido de toques; 157 en total. La prueba «ningún botón ni campo cambia un parte enviado» espera a que pase un guardado diferido de la prueba anterior (fallaba al azar) y, si falla, dice qué campo cambió.

## 0.28.0 · 2026-11-10 (por dentro: saber qué móviles tienen «Compartir» activo)
- Primer paso de la tanda 2 de «fotos desde WhatsApp» (`privado/PLAN-TANDA2.md`, fase 1). Para los capataces no cambia nada a la vista.
- El móvil apunta, la primera vez que lo nota, que ya tiene «Compartir → Partes LAV» (clave `compartirActivo` de `kv`: `{ fecha, via }`): cuando llega algo compartido (`sw.js`) o cuando la app instalada arranca con la marca `?i=2`.
- `manifest.webmanifest`: `id` fijo `/partes-lav/` (el mismo que Chrome ya le daba, para que no la tome por otra app) y `start_url` `./?i=2`. La marca llega con la misma renovación de Chrome que activa «Compartir». Probado antes en un móvil real con una copia aparte: un solo icono, datos conservados.
- Sin cobertura la app abre igual con la marca (`sw.js` ya buscaba en la caché sin mirar lo que va tras el `?`; ahora una prueba lo vigila).
- Pruebas nuevas: manifest (id, start_url), apertura sin cobertura con `?i=2`, la marca solo cuenta instalada, se guarda la primera vez, y `sw.js` lo apunta al recibir.

## Servidor v28 · 2026-11-11 (desplegado; lleva dentro la v27, que no llegó a desplegarse)
- En «Gestionar implementaciones» sale como **Versión 27** (Google numera sus versiones seguidas y la v27 nunca se desplegó). La página del servidor dice v28.
- Desplegado como «Nueva versión» de la implementación de siempre; `configurar()` ejecutado; 338 casos cargados en CasosHerbicida.
- **Campaña de herbicida, lado del servidor** (`DISEÑO\PLAN-HERBICIDA.md`, paso 1). Para los capataces no cambia nada hasta que la app lo use y se active.
- Hojas nuevas **CasosHerbicida** (Caso, Linea, Via, PkInicio, PkFin, Superficie, Ubicacion, Desbroce), **ProductosHerbicida** (Nombre, Dosis) y **MaquinasHerbicida** (Descripcion). Las dos últimas, vacías: el hueco queda listo para cuando lleguen las listas.
- Ajustes nuevos en la hoja Ajustes: **herbicidaActiva** (`sí`/`no`) y **herbicidaProbadores** (correos separados por coma). `configurar()` los añade si faltan, con la campaña apagada, y crea las hojas.
- `config` trae `herbicida: { activa, probador, visible, casos, productos, maquinas }`. `visible` = campaña activa o correo en la lista de probadores. Las listas solo van a quien ve el botón; la lista de probadores no sale nunca del servidor. Una cuenta pendiente lo recibe todo vacío.
- `cargarLista` acepta `herbicida: { casos, productos, maquinas }`: solo cambia las listas que trae y descarta las filas sin su primer campo.
- Comprobación de rutas (A7): admite la carpeta `AAAA-MM-DD/Herbicida/…` y las fotos con el nº SIOS delante de la fase (`T1_385208_antes_1.jpg`).

### De la v27 (va en la misma v28)
- Al subir la lista de la oficina con cabecera (`cargarLista`), la hoja Ajustes ya no se vacía entera: solo cambian las claves que trae la lista (nombre, fecha, destinatario, admin, jefatura, ámbito, empresa, líneas y, si viene, `copia`). Cualquier otra fila añadida a mano en Ajustes se conserva. Antes solo se salvaba `copia`, con un parche.
- Prueba nueva: subir la lista conserva un ajuste que no conoce, cambia `copia` solo si la lista la trae (también a vacía), una lista sin cabecera no toca Ajustes y con la clave mal no cambia nada.
- Para los capataces, la oficina y la app del almacén no cambia nada.

## 0.27.1 · 2026-11-04 (por dentro: solo se toca un borrador)
- La regla «un parte cerrado, en cola o enviado ya no se cambia» se comprueba en un solo sitio de `js/eventos.js` (`ACCIONES_BORRADOR` y una comprobación al principio de cada evento), en vez de repetida a mano en unos 20 sitios. Antes, más de 20 botones (quitar persona, equipos, vagones, tajos, trabajos, fotos, «Cerrar parte», «Borrar»…) no la comprobaban; no fallaba porque solo salen en borradores, pero un botón nuevo podía olvidarla.
- «Borrar» ya no borra nunca un parte que no sea borrador (los cerrados se quitan con «Descartar», que avisa).
- Pruebas nuevas: todos los botones y campos sobre un parte enviado de los 5 tipos (no cambia nada) y sobre un borrador (sí cambia); y toda acción de `onClick` tiene que estar apuntada como «toca el parte» o «no lo toca».
- Para los capataces no cambia nada.

## 0.27.0 · 2026-11-04 (por dentro: partes guardados por versiones antiguas)
- Los borradores guardados por versiones antiguas de la app se ponen al día en un solo sitio (`migrarParte`, en `js/modelo.js`) cada vez que se leen del móvil, no solo al abrir la pantalla del parte. Así cualquier pantalla nueva los recibe completos. También se pone al día la revisión nueva al «Corregir» un parte antiguo. Todo en memoria, sin reescribir ni borrar nada de lo guardado.
- Los partes cerrados y enviados no se tocan: su PDF y su `Datos_` salen igual que siempre.
- Cada parte nuevo lleva `esquema: 2`, solo para el móvil: no va en el `Datos_` y el contrato del `Datos_` no cambia (sigue en `version: 1`).
- Pruebas nuevas con «partes fósiles» (`pruebas/fosiles.js`), con la forma que guardaba cada versión desde la 0.5.0, en los 5 tipos de parte: inicio, parte, trabajos, envío, PDF, `Datos_`, validar, «Repetir el parte anterior» y «Corregir».
- Para los capataces no cambia nada.

## Servidor v26 · 2026-11-04 (desplegado; seguridad menor)
- Antes de mandar un parte a la oficina, el servidor comprueba la carpeta del `Datos_` (`AAAA-MM-DD/Infra|Super|Maquinaria/REF_Nombre`) y el nombre de cada foto del `Fotos_` (`T1_antes_1.jpg`, `Formato1_1.jpg`, `…_v2.jpg`). Power Automate los usa tal cual para guardar en SharePoint: así nadie puede guardar fuera de su carpeta con `../`. Si no cuadran, el parte no sale y el móvil ve «El parte trae una carpeta o un nombre de foto que no se admite. Avisa a la oficina.»
- Los partes que hace la app siempre cumplen la regla (probado con los 5 tipos, rectificaciones, tildes y jornadas sin trabajos). Para los capataces no cambia nada.

## Servidor v25 · 2026-11-04 (desplegado; seguridad menor)
- El tope de 40 códigos al día va en las propiedades del script (`CODIGOS`), no en la caché: la caché de Google puede borrar entradas si se llena, y con ello el tope. Antes, además, se reiniciaba a las 6 horas.
- **Los últimos correos del día son para los partes:** a partir de 70 correos en el día (Gmail gratuito admite unos 100) ya no se mandan códigos de registro ni de «He olvidado el PIN».
- Las respuestas de error de las peticiones sin sesión (`login` con un correo inventado, por ejemplo) ya no se guardan en la caché, para que no se pueda llenar a base de peticiones inventadas.
- Para los capataces no cambia nada, salvo que un día con más de 70 correos quien se registre tendrá que esperar al día siguiente.

## Servidor v24 · 2026-11-04 (desplegado; seguridad menor)
- El código de 6 cifras del correo sale de un azar seguro (`Utilities.getUuid`), no de `Math.random()`.
- Las peticiones sin sesión (`codigo`, `verificar`, `buscarNombre`, `registro`, `login`, `nuevoPin`) con un correo o un PIN mal formados se contestan antes de coger el bloqueo y sin abrir la hoja: una ráfaga de peticiones inventadas ya no deja «ocupado» a los demás móviles. Los errores son los mismos de siempre; un PIN de forma imposible en `login` («PIN incorrecto.») ya no cuenta como fallo.
- Para los capataces y la app del almacén no cambia nada.

## 0.26.1 · 2026-11-04 (sin publicar; va con el servidor v23, pero funciona también con la v22)
- Al crear o cambiar el PIN, la app avisa al momento si es muy fácil de adivinar (0000, 1234, 1212, un año…), con la misma regla que el servidor v23. Los PIN que ya existen siguen valiendo.
- «Cambiar PIN»: si el servidor no acepta el PIN nuevo, ahora se ve el motivo. Antes siempre decía «hace falta cobertura».

## Servidor v23 · 2026-11-04 (desplegado; seguridad)
- **Cambiar el PIN echa a las demás sesiones de esa cuenta**: si alguien entró con un PIN adivinado o un móvil prestado, deja de estar dentro (antes seguía hasta 180 días sin uso). El móvil que cambia el PIN sigue dentro.
- **«He olvidado el PIN» cierra todas las sesiones de esa cuenta** y abre solo la nueva. Si el capataz tiene la app en dos móviles (o la del almacén con la misma cuenta), en el otro le saldrá «Sesión no válida. Vuelve a entrar.» y tendrá que entrar otra vez; los partes en cola no se pierden.
- **No deja crear PIN fáciles** (al registrarse, al cambiarlo y en «He olvidado el PIN»): cifras repetidas (0000), seguidas (1234, 4321), parejas (1212, 1122), años (1940-2039) y unos pocos típicos (2580…). Sigue siendo de 4 a 6 cifras. **Los PIN que ya existen siguen valiendo**: no se obliga a nadie a cambiarlo.
- **El bloqueo por PIN mal crece**: 15 min del 5.º al 9.º fallo seguido, 1 hora del 10.º al 14.º y 1 día desde el 15.º (antes, siempre 15 min: unos 96 intentos al día). Acertar o «He olvidado el PIN» lo quita. Solo afecta a entrar en un móvil nuevo: las sesiones abiertas siguen funcionando. El aviso dice «Espera N minutos/horas o usa «He olvidado el PIN»».
- Lo que devuelven `login`, `estado` y `nuevoPin` no cambia (app del almacén); `nuevoPin` y `registro` pueden dar un error nuevo («Ese PIN es muy fácil de adivinar…»): avisar al compañero del almacén.

## Servidor v22 · 2026-11-03 (desplegado; seguridad)
- **Las funciones de mantenimiento solo se ejecutan desde el editor o desde sus activadores** (`configurar`, `enlaceRevision`, `copiaSeguridad`, `archivarEnvios`, `reintentarPortal`, `resumenDiario`, `activarCopiaSemanal`, `activarResumenDiario`). Una prueba vigila que no aparezca ninguna función pública nueva sin esa comprobación.
- `enlaceRevision` ya no devuelve los enlaces: salen solo en el registro de ejecución del editor, como antes.
- Como mucho una copia de seguridad cada 6 horas.
- Pide un permiso nuevo a Google (ver quién ejecuta la función): al pegarlo, ejecutar una vez `enlaceRevision` en el editor y aceptar **antes** de publicar la nueva versión.
- Para los capataces y la app del almacén no cambia nada.

## 0.26.0 · 2026-11-03
- **Fotos desde WhatsApp, primera parte.** «Partes LAV» aparece en la lista de **Compartir** de WhatsApp (y de otras apps), solo para fotos. Al compartir, la app se abre (con el PIN, como siempre) y pregunta **«¿De qué trabajo son?»** (borradores INFRA y SUPER; si solo hay uno, no pregunta) y **«¿Dónde van?»** (Antes, Durante, Después y, en SUPER con vía, los telefonemas). Se añaden igual que desde 🖼️ Galería: mismo sello y mismo aviso a la oficina si no traen fecha original. Hasta 30 fotos a la vez, de hasta 25 MB cada una.
- Si no se colocan en ese momento, en Inicio sale «Tienes N fotos compartidas esperando · Colocarlas». También se pueden descartar (siguen en WhatsApp).
- Android tarda de unas horas a un par de días en poner «Partes LAV» en la lista de Compartir tras actualizar (reinstalar la app lo hace al momento, pero solo conviene sin borradores ni partes pendientes: se pueden perder). El botón de Galería no cambia todavía (eso irá en la segunda parte).
- Al irse a otra app, el parte abierto se guarda al instante (antes esperaba medio segundo).

## 0.25.0 · 2026-11-03
- **Política de seguridad (CSP) en `index.html`**: segunda barrera contra código inyectado. Solo se ejecuta código de la propia app y de `cdnjs.cloudflare.com` (jsPDF y heic2any); solo se habla con el servidor de Google; nada de estilos ni scripts en línea. `unsafe-eval` queda permitido solo por heic2any (conversión de fotos HEIC). Para el capataz no cambia nada.
- El script del aspecto (tema y letra) pasa de `index.html` a `js/aspecto-inicio.js`, igual de rápido (sin parpadeo).

## 0.24.0 · 2026-11-03 (necesita el servidor v21)
- **Cerrar sesión anula también la sesión en el servidor** (acción `salir`): quien copiara el token del móvil ya no puede usarlo. Sin cobertura se apunta en el móvil (`sesionesPorCerrar`) y se manda al abrir la app o al volver la señal. Para el capataz no cambia nada.

## Servidor v21 · 2026-11-03 (seguridad; cambia el enlace de aprobación)
- **El enlace de aprobación caduca a los 30 días.** El correo de registro dice hasta qué día vale y la página de revisión también. Ya no sirve «guardar el correo» para dar de baja más adelante: quien administra la app saca un enlace nuevo con `enlaceRevision` en el editor (vale otros 30 días). La fecha va dentro de la firma: cambiarla a mano invalida el enlace.
- Los enlaces de antes de la v21 siguen sirviendo solo para aprobar o rechazar una cuenta **pendiente**; para dar de baja o reactivar hay que sacar uno nuevo.
- **Nombre de un compañero:** una solicitud pendiente ya no impide que otro se registre con ese nombre. La oficina recibe las dos (el correo y la página avisan «Ya hay otra solicitud con este nombre») y, al aprobar una, las demás pendientes pasan a rechazadas. No se puede tener dos cuentas activas con el mismo nombre: hay que dar de baja la otra antes.
- Acción nueva **`salir`**: al cerrar sesión en el móvil, la sesión deja de valer también en el servidor. `login`, `estado` y `nuevoPin` no cambian (app del almacén).

## Servidor v20 · 2026-11-03 (desplegado; seguridad)
- **Cuenta pendiente de aprobar: la lista de la oficina llega vacía** (misma forma, sin trabajadores, máquinas, vehículos, aparatos, motivos ni cabecera). En cuanto la oficina la aprueba, la misma petición trae la lista completa.
- **Sesiones con firma**: los tokens nuevos tienen 128 caracteres (64 al azar + 64 de firma). Un token que no puede ser bueno se rechaza antes de esperar turno y sin leer la hoja Sesiones. Los tokens de antes (64 caracteres) siguen valiendo: nadie tiene que volver a entrar.
- **Adjuntos**: solo `.pdf`, `.txt`, `.json`, `.jpg`/`.jpeg` y `.drp`; el tipo lo pone el servidor según la extensión.
- Los textos que vienen del móvil y empiezan por `=`, `+`, `-` o `@` se guardan en la hoja como texto, no como fórmula (Errores, Envios, PortalPendientes).
- Solo se aceptan las acciones propias del servidor, y una petición que no se puede leer responde «Petición no válida.».

## 0.23.0 · 2026-11-03
- **Registro pendiente de aprobar: no se pueden empezar partes.** En vez de INFRA / SUPER / MAQUINARIA sale el aviso «La oficina aún no ha aprobado tu registro» con «Comprobar ahora». Los partes que ya hubiera siguen a la vista y salen solos al aprobarlo.
- Mientras está pendiente, al volver a la app comprueba sola si ya la han aprobado; entonces baja la lista y salen los botones. «Comprobar ahora» y «Actualizar la lista» dicen si aún no está aprobada.
- Guía de instalación y guía de capataces al día con este cambio.

## 0.22.2 · 2026-11-02
- Foto del telefonema: la de entrada y la de salida van una debajo de otra (con Cámara y Galería lado a lado ya no cabían en dos columnas y la de salida se salía de la pantalla).

## 0.22.1 · 2026-11-02
- La foto del telefonema de entrada y de salida (SUPER) admite también **🖼️ Galería**, además de 📷 Cámara (p. ej. si el telefonema llega como captura). Lleva el sello amarillo «GALERÍA» y, si no trae fecha original, el aviso a la oficina como las demás fotos de galería.

## Servidor v19 · 2026-11-02 (desplegado; registro más ágil)
- El código por correo vale **30 minutos** (antes 10). Se pueden pedir 5 por hora (antes 3); si el anterior aún vale, se reenvía el mismo.
- Buscar el nombre al registrarse: una inicial suelta encaja con la palabra entera en los dos sentidos («Jose L Bordetas» ↔ «Jose Luis Bordetas Puig»). Escribir una sola palabra ya no gasta intentos; máximo 15 búsquedas por hora (antes 10). Mensajes con un ejemplo.

## 0.22.0 · 2026-10-28
- **Foto del telefonema en SUPER.** En «Vía y horario», debajo de los números de telefonema, «Foto telefonema de entrada» y «Foto telefonema de salida» con 📷 Cámara (sin galería). Obligatorias si se ocupa la vía, también con «No se han podido hacer fotos»; no se piden con «No se ocupa la vía» ni «No realizado». INFRA no cambia.
- Van en `t.fotos` con fase `telentrada` / `telsalida` y llegan como `T1_telentrada_1.jpg`, `T1_telsalida_1.jpg`. No salen en el anexo del PDF. Servidor y Power Automate sin cambios.
- «Copiar … telefonema … del trabajo anterior» copia el número, no la foto.

## 0.21.1 · 2026-10-27
- **Desvío / AD en el tajo de maquinaria con desplegable**, el mismo de los aparatos de SUPER: lista de la oficina agrupada por estación y «Aparatos de dilatación», «Otro (escribirlo)», varios por tajo con «+ Añadir otro desvío». Al elegirlos se rellenan los PK del tajo (con varios, del más bajo al más alto; se pueden cambiar). Sin lista de la oficina sigue la caja de texto.
- El dato sigue en `desvio` (texto, varios separados por comas): Datos_, PDF y partes antiguos no cambian. Las filas de la pantalla (`filasDesvio`) no viajan en el Datos_.

## 0.21.0 · 2026-10-27 (necesita el servidor v18)
- **Registros DRP en el parte de bateadora.** Apartado opcional «Registros DRP» entre Observaciones y Personal: «📎 Añadir archivos DRP» deja elegir los `.drp` bajados de la máquina (hasta 6 y 10 MB en total). Cada uno sale con su tamaño y, si el nombre es del tipo `495+940 al 495+840 via2 reg1.drp`, con vía y PK. Se quitan con la ✕. Rechaza lo que no es `.drp`, vacíos y repetidos, y dice por qué.
- Sale si alguna máquina del parte es bateadora (por el nombre o por el trabajo «Bateo»). Si se cambia la máquina con DRP ya añadidos, siguen a la vista con un aviso para poder quitarlos.
- Se guardan en el móvil con el parte (sin cobertura también), se copian al Corregir y se quitan con «Jornada sin trabajos».
- Van en el correo de la oficina como adjuntos `.drp` aparte, tal cual salen de la máquina, con el nombre limpio (`495_940_al_495_840_via2_reg1.drp`; `_v2` en una corrección). `Datos_` los apunta en `drp[]` y `archivos.drp[]` solo si hay alguno. El cuerpo del correo dice cuántos van.
- Por «Gmail (emergencia)» no van: solo los 3 adjuntos de siempre, y el correo y la app avisan de mandarlos aparte.

## Servidor v18 · 2026-10-27 (sin desplegar; va con la app que adjunta registros DRP)
- **Registros DRP de la bateadora**: admite hasta 12 archivos por parte (antes 6): los 3 de siempre y hasta 6 `.drp`. Van en el correo de la oficina detrás del PDF, Datos y Fotos, sin tocar sus bytes (llegan en base64). Su nombre se limpia como el del resto (`495+940 al 495+840 via2 reg1.drp` → `495_940_al_495_840_via2_reg1.drp`).
- La copia (fila `copia` de Ajustes) también lleva los DRP.
- Un servidor v17 rechaza un parte con DRP («no trae los archivos esperados»): desplegar este antes de publicar la app.

## 0.20.4 · 2026-10-27
- **Menú: versión del servidor.** Junto a la versión de la app sale «· Servidor: v17» (la que dice el servidor al descargar la lista). Sirve para comprobar de un vistazo qué servidor está en marcha. Sale en cuanto la app vuelva a descargar la lista (al abrirla con cobertura).

## Servidor v17 · 2026-10-27 (desplegado; la app lo enseña desde su próxima versión)
- **El servidor dice qué versión es**: constante `VERSION_SERVIDOR` en `Code.gs`. Va en la lista que pide la app (`config.versionServidor`) y en la página de la URL del servidor («… · v17»). Tras desplegar se comprueba con curl a la URL, sin token. Una prueba exige que coincida con la última «Servidor vN» de este archivo.
- La app (a partir de la próxima versión) la enseña en el Menú: «Versión de la app: … · Servidor: v17».
- Comentarios en `login`, `estado` y `nuevoPin`: los usa también la app del almacén. No cambia lo que hacen.

## Sin versión nueva (2026-10-27): contrato del Datos_ y pruebas de recorrido
- Nuevo `docs/DATOS-PARTE.md`: qué lleva el Datos_ y qué significa cada campo; cuándo se sube `version`. El Datos_ ya llevaba `formato: "parte-lav"` y `version: 1`; no cambia.
- Pruebas nuevas (la app no cambia): forma del Datos_ de los 5 tipos fijada en `pruebas/contrato-datos.json`, y recorridos con toques reales (cerrar y enviar los 5 tipos, parte incompleto, Corregir, Descartar).

## 0.20.3 · 2026-10-27
- **Arreglo: bloqueo del PIN y avisos de errores.** Los intentos de PIN mal puestos y los errores pendientes de mandar a la oficina se guardaban en el móvil con el mismo nombre y se pisaban: con errores guardados el bloqueo a los 5 intentos no funcionaba, al acertar el PIN se perdían los errores sin mandar, y con un intento fallido apuntado no se guardaban errores nuevos. Ahora los intentos van en `intentosPin`. Si un móvil trae el valor antiguo, se ignora y se sobrescribe con el primer error nuevo (el contador de PIN empieza de cero una vez).
- Pruebas nuevas: la base de datos de `sw.js` igual que la de `db.js`, textos con trampa en las pantallas, contrato con la app del almacén, PIN mal 5 veces con errores pendientes.

## Servidor v16 · 2026-10-27 (la app no cambia)
- **Envío al portal de la UTE**: al llegar un parte a la oficina, el servidor manda también al portal (Supabase) el mismo `Datos_` que guarda Power Automate, sin fotos, más `servidor` (correo y nombre de quien lo envía, hora de recepción e `envioId`). Un reintento de la app no lo manda dos veces. Un rectificativo lleva otro `id` y, en `rectificaA.id`, el del parte al que sustituye.
- La dirección y la clave del portal van en las propiedades del script `PORTAL_URL` y `PORTAL_CLAVE`, no en el código (el repositorio es público). Sin ellas no se manda nada.
- Si el portal falla, el parte llega igual a la oficina: queda en la hoja `PortalPendientes` y en `Errores` (tipo `portal`). El resumen diario de las 16:00 los reintenta en lotes de 200 y avisa si quedan; también se puede ejecutar `reintentarPortal` a mano.
- Pide un permiso nuevo en Apps Script («Conectarse a un servicio externo»), ya aceptado.
- Los partes enviados por «Gmail (emergencia)» no pasan por el servidor y no llegan al portal.

## 0.20.2 · 2026-10-27
- **Descartar un parte sin enviar**: en un parte cerrado o en cola, abajo, «¿No hay que enviarlo?» → «Descartar este parte». Pide confirmación y quita del móvil el parte, sus fotos y su envío pendiente: no llega a la oficina. Si justo había llegado (el envío en segundo plano), no lo descarta y lo dice. Los enviados no se pueden descartar. Antes, un parte cerrado de prueba o repetido se quedaba para siempre en «Pendientes de enviar» y no dejaba cerrar sesión.

## 0.20.1 · 2026-10-27
- Guía rápida de capataces al día: «Jornada sin trabajos» (también en maquinaria) y Menú → Aspecto (tema y letra). La letra de la guía baja a 10 pt para que siga cabiendo en una página.

## 0.20.0 · 2026-10-27
- **Aspecto** (Menú → Aspecto): **Tema** (Automático, Claro u Oscuro) y **Letra** (Normal o Grande, un 20 % más grande en toda la app). Se aplica al tocar, se guarda en cada móvil (localStorage, `js/aspecto.js`) y se recuerda al reabrir; un script de `index.html` lo pone antes de pintar para que no parpadee en claro. «Automático» sigue al móvil como hasta ahora. El texto base de la hoja de estilos pasa de 17 px fijos a `1.0625rem` para que la letra grande llegue a todo.
- **Jornada sin trabajos** (todos los partes): en «Jornada» hay una casilla nueva, «Jornada sin trabajos (no se ha podido trabajar: lluvia, avería…)». Al marcarla pide el motivo (lluvia / meteorología, avería de maquinaria o vehículos, sin corte de vía / sin autorización, falta de material, falta de personal, u «Otro» escrito) y esconde trabajos, maquinaria, vehículos, medidas antiincendios y formato 1. Siguen siendo obligatorios la fecha y el personal. No se preguntan horas extra.
- El PDF lleva una sola sección, «JORNADA SIN TRABAJOS: No se ha podido trabajar: <motivo>» en rojo (más las observaciones). El asunto del correo acaba en «· SIN TRABAJOS» y el cuerpo dice «JORNADA SIN TRABAJOS: <motivo>»; sigue empezando por «PARTE LAV», así que el flujo de Power Automate lo recoge igual. Los datos llevan `sinTrabajos`, `motivoSinTrabajos` y `sinTrabajosOtro`. En Inicio sale «Jornada sin trabajos» en vez de «N trabajo(s)».
- Si ya había trabajos apuntados y se marca la casilla, al cerrar pregunta y los quita (con sus fotos).
- **También en maquinaria** (vía, locomotora y dresina), pensado para averías: piden solo fecha, máquina y motivo (más los nombres del personal que se haya puesto). No piden horario, EVB, viaje, tajos/trabajos, vagones, combustible, km ni nº de acta, ni puestos obligatorios. El PDF saca la máquina, el motivo en rojo y el personal.
- Con la casilla marcada, los datos que viajan (`Datos_`) llevan vacíos trabajos, tajos, realizados, vagones y formato 1, aunque se hubieran apuntado antes.

## Servidor v15 · 2026-10-27 (la app no cambia)
- Arreglo de la v14: un solo toque llegaba como dos clics y daba de baja sin confirmar. Ahora el segundo toque solo cuenta si llega medio segundo después del primero. Probado en la página real con una cuenta de prueba (baja y vuelta a activar).
- `enlaceRevision` sin correo (así la ejecuta el botón «Ejecutar» del editor) saca el enlace de todas las cuentas. Ojo: desde el editor el enlace sale con `/dev` en vez de `/exec` y solo se abre con la sesión de la cuenta de la UTE abierta; la firma es la misma, así que se puede cambiar `…/dev?` por la URL `…/exec?` de la app.

## Servidor v14 · 2026-10-27 (la app no cambia)
- **Bajas de usuarios**: el enlace firmado del correo de registro sirve también después. Con la cuenta activa enseña «Dar de baja» (pasa a «rechazado»: ya no puede entrar, recibir la lista ni enviar partes; lo enviado se queda) y, si está de baja, «Volver a activar». Cada decisión pide dos toques.
- Si el correo del registro ya no está: en el editor de Apps Script elegir la función `enlaceRevision` y pulsar «Ejecutar». En el registro de ejecución sale cada cuenta con su nombre, estado y enlace.
- El correo de registro dice que se guarde, porque sirve para la baja.

## 0.19.2 · 2026-10-27
- **Envío en segundo plano igual que el de la app**: el service worker (`sw.js`) hacía 3 intentos sin tiempo máximo y no apuntaba los fallos; ahora hace los mismos 5 intentos, con las mismas esperas (2, 4, 5 y 5 s) y 240 s máximo por intento, y apunta los rechazos del servidor para la hoja «Errores». Una prueba nueva carga el `sw.js` real y avisa si se separa de `js/salida.js`.
- Pruebas del servidor nuevas: PIN erróneo (bloqueo a los 5 fallos) y parte de más de 24 MB.

## 0.19.1 · 2026-10-27
- Guía rápida de capataces al día: botón «Enviar por Gmail (emergencia)», registro por nombre y apellidos (ya no se elige de una lista) y fotos borradas a los 30 días. «No realizado» y «No se han podido hacer fotos» ya estaban.

## 0.19.0 · 2026-10-27
- **«Enviar por Gmail (emergencia)»**: si un parte lleva más de 12 horas en la cola sin llegar a la oficina, la pantalla del parte lo avisa y ofrece ese botón. Al usarlo, el parte sale de la cola (para que no llegue dos veces cuando vuelva el servidor) y queda como «Enviado por Gmail» (`porGmail`). Antes de quitarlo de la cola, la app mira si ya ha llegado mientras tanto.
- Campo nuevo en el parte: `enCola` (fecha en que entró en la cola). Los partes que ya estaban en la cola antes de esta versión no la tienen y no muestran el botón (siguen con el enlace pequeño de Gmail).

## 0.18.2 · 2026-10-27
- **Fotos de partes antiguos fuera del móvil**: al abrir la app se borran las fotos de los partes enviados hace más de 30 días (la oficina ya las tiene). El parte se queda con todos sus datos, para repetirlo o rectificarlo, y se marca con `fotosBorradas` (fecha). Nunca se tocan borradores, partes cerrados ni nada que esté en la cola de envío; si la fecha del envío no se entiende, tampoco.
- En un parte así, la pantalla dice cuándo se borraron las fotos y «Ver el PDF» lo saca sin el anexo de fotos. Sin servidor (envío por Gmail) ya no se ofrece volver a mandarlo.
- «Corregir el parte» copia las fotos que sigan en el móvil y quita las borradas: la app pide fotos nuevas al cerrarlo, con un aviso al abrir la corrección.
- **Espacio usado en el Menú**: «Espacio usado: X MB». Si quedan menos de 300 MB, sale en rojo con «Queda poco sitio».

## 0.18.1 · 2026-10-27
- **Aviso de peso al cerrar el parte**: se calcula lo que pesará el correo (las fotos viajan dos veces en base64 más el PDF, unas 2,4 veces su peso). Por encima de 20 MB (Gmail admite 25) sale un aviso con «quita unas N fotos»: Cancelar vuelve al parte; Aceptar lo cierra igualmente. Si no se puede medir, el parte se cierra como siempre.
- **Anexo del PDF más ligero**: las fotos del anexo pasan de 1100 px y calidad 0,72 a 900 px y 0,65. Las fotos originales del Fotos_ y las del formato de protección de la vía (SUPER) no cambian.

## 0.18.0 · 2026-10-26 (con el servidor versión 13)
- **Registro sin la lista de trabajadores**: en el paso «¿Quién eres?» ya no sale la lista para elegir. Se escribe el nombre y al menos un apellido («Tu nombre y apellidos» → «Buscarme») y el servidor busca a esa persona (da igual el orden, las tildes y las mayúsculas). En el paso del PIN sale el nombre encontrado con «Si no eres tú, pulsa «Atrás»». Antes, cualquiera con un Gmail podía ver los nombres de todos.
- Servidor v13 (sin cambios para el capataz): abre la hoja de Google una sola vez por petición; los últimos números de cada capataz se guardan aparte en vez de leer la hoja Envios entera; un parte ya enviado no se puede mandar dos veces aunque falle su apunte en Envios; los envíos de más de 12 meses pasan solos cada lunes a la hoja «EnviosArchivo». La copia a ivandesvios la manda ahora Power Automate desde Outlook (el servidor gasta 1 correo por parte en vez de 2).
- Necesita el servidor versión 13: con el 12 el paso «Buscarme» da «Acción desconocida».

## 0.17.1 · 2026-10-26
- Los aparatos de dilatación se llaman ahora por el viaducto, el estribo y el PK («Sobre Río Magro E1 · 322+013») y siguen saliendo juntos en el grupo «Aparatos de dilatación».
- Lista de la oficina (servidor): 17 aparatos de dilatación con esos nombres (el del distribuidor Sur A-7 queda uno solo, con el PK 384+684); 86 aparatos en total.

## 0.17.0 · 2026-10-26
- **Varios aparatos en un mismo trabajo** (INFRA y SUPER): debajo del desplegable «Aparato» sale «+ Añadir otro aparato», y cada aparato lleva una ✕ para quitarlo (también «Otro (escribirlo)» en cada uno). Con uno, los PK se rellenan como siempre; con varios, del PK más bajo al más alto de todos (se pueden cambiar).
- Se guardan como texto («S2 MIN 2, S1 MIN 2»), así los partes de antes se abren igual y el Datos_ no cambia de formato. En el PDF, la columna APARATO pone uno por línea.
- Campo nuevo en el trabajo: `filasAparato` (las filas mientras se edita, también las vacías y las escritas a mano). Lo que vale es `aparato`.

## 0.16.4 · 2026-10-26
- **Aparatos de dilatación**: los aparatos cuyo nombre empieza por «AD» (p. ej. «AD V2 287+641») salen en el desplegable en su propio grupo, «Aparatos de dilatación», en vez de agruparse por el segundo trozo del nombre. Al elegir uno se rellenan solos los PK, como con los desvíos.
- Lista de la oficina (servidor, 2026-10-26): 18 aparatos de dilatación de la vía 2, Madrid-Valencia, del 287+641 al 393+818 (el del distribuidor Sur A-7 va con los dos nombres, 384+684 y 384+868, por una errata del listado en papel). Los PK de todos los aparatos se guardan como «km+mmm».

## 0.16.3 · 2026-10-21
- **Vías 1 a 5 también en maquinaria**: el tajo de maquinaria de vía y el trabajo de locomotora/dresina, que solo tenían Vía 1 y Vía 2, ahora ofrecen las cinco (se pueden marcar varias). El aviso de «falta la vía» dice «elige al menos una vía».

## 0.16.2 · 2026-10-21
- **Varias vías en un mismo trabajo** (SUPER, tajo de maquinaria de vía y trabajo de locomotora/dresina): la vía pasa de botones «elegir una» a casillas que se pueden marcar varias. Se guardan como texto ordenado («1, 2»), así los partes de antes se abren igual y el PDF y el correo lo escriben tal cual. INFRA sigue con una sola vía. La columna VÍA del PDF es algo más ancha en SUPER y en la tabla de tajos.
- Arreglo: en el parte de dresina, el aviso de máquina sin escribir decía «Escribe qué locomotora es»; ahora dice «Escribe qué dresina es». La locomotora no cambia.

## 0.16.1 · 2026-10-19
- **Papelera en los borradores**: cada borrador de la lista de inicio lleva una papelera a la derecha para borrarlo sin abrirlo (pide confirmación y borra también sus fotos). Solo en borradores: los cerrados, en cola y enviados no la llevan.

## 0.16.0 · 2026-10-19
- **Numeración tras reinstalar**: al descargar la lista de la oficina, el servidor dice el número más alto que ese capataz ya ha enviado de cada tipo (INF, SUP, MAQ, LOC, DRE) y el móvil sigue desde ahí. Antes, al reinstalar la app, volvía a la 0001 y podía pisar carpetas en Teams. Necesita el servidor versión 12; con el anterior la app funciona igual que antes.
- **Cerrar sesión con partes sin enviar**: ya no se deja (sale «Tienes N partes sin enviar. Envíalos antes de cerrar sesión.»), porque saldrían con la cuenta del siguiente que entre. Si hay borradores, avisa de que quien entre después los verá.

## 0.15.0 · 2026-10-16
- **EVB (entrega de vía bloqueada)** en los partes de maquinaria de vía y de dresina: pregunta obligatoria en «Jornada», «¿Va en entrega de vía bloqueada (EVB)?» Sí / No, una por parte.
- Puestos obligatorios según la EVB (en «Personal» salen marcados como OBLIGATORIO). Vía: con EVB, Encargado de trabajo y OMI; sin EVB, Maquinista tipo A. Dresina: con EVB, «ET / al amparo de» (el encargado) y OMI; sin EVB, Maquinista. El Piloto y los operarios, siempre opcionales. La locomotora no cambia: sin pregunta y con el maquinista obligatorio.
- La dresina tiene dos puestos nuevos: **Piloto** (opcional) y **OMI**. Orden: Maquinista · ET / al amparo de · Piloto · OMI · Operario/s.
- PDF: «EVB SÍ / NO» en la cabecera de vía y de dresina; el personal de la dresina incluye Piloto y OMI.
- Arreglo: en locomotora y dresina los avisos decían «Maquinista tipo A»; ahora dicen «Maquinista» (en vía sigue «Maquinista tipo A»).
- Campo nuevo en el parte: `evb` (true/false; sin contestar = vacío). Los partes enviados no cambian; los borradores antiguos de vía o dresina piden contestar la EVB al cerrar.

## 0.14.0 · 2026-10-16
- **Repetir el parte anterior** (INFRA y SUPER): al crear un parte, si hay uno anterior del mismo tipo, sale «¿Empezar igual que el último parte?» con casillas (todas marcadas) para copiar el personal, la maquinaria, los vehículos y las medidas antiincendios (también «Otras»). «No, empezar en blanco» lo crea como siempre; tocar fuera cancela sin gastar número.
- No se copian los trabajos, las horas extra, las fotos, el formato 1 ni las observaciones; la fecha y la jornada nocturna salen como en cualquier parte nuevo. Las medidas que ya no estén en la lista de la oficina no se copian.
- El parte copiado muestra arriba «Copiado del REF (fecha). Revisa quién ha venido hoy y los equipos.». Sigue el botón «Copiar el personal del último parte».
- Sin campos nuevos en los partes guardados. Maquinaria de vía, locomotora y dresina, sin cambios (más adelante).

## 0.13.1 · 2026-10-16
- **Guía rápida (PDF)**: explica «No realizado» (con su motivo, sin horas de vía, PK ni fotos) y la casilla «No se han podido hacer fotos» (con motivo; sale en rojo para la oficina).

## 0.13.0 · 2026-10-16
- **Trabajo no realizado** (INFRA y SUPER): «¿Trabajo finalizado?» tiene tres botones: Sí / No, sin terminar / No realizado. Con «No realizado» hay que elegir por qué (lluvia, sin corte de vía, falta de material, falta de personal o maquinaria, u otro escrito), y ya no se piden horas de vía, PK ni fotos. Se siguen pidiendo la referencia, la línea y el motivo de actuación. En el PDF, ¿FIN? pone «NO REALIZADO» y el motivo va en la descripción; en el correo, «[NO REALIZADO: motivo]».
- **No se han podido hacer fotos**: casilla en las fotos de cada trabajo, con motivo obligatorio (prohibido fotografiar, móvil sin batería o sin cámara, sin luz, u otro escrito). Permite cerrar el parte sin esas fotos, pero sale **en rojo** en el PDF y como aviso en el correo para la oficina.
- La columna ¿FIN? del PDF de INFRA/SUPER es algo más ancha (la descripción, algo más estrecha).
- Campos nuevos en cada trabajo: `noRealizado`, `motivoNoRealizado`, `sinFotos`, `motivoSinFotos` (y `noRealizadoOtro`, `sinFotosOtro`). Los partes anteriores se leen como siempre.

## 0.12.0 · 2026-10-16
- **Orden interno, sin cambios para el capataz**: `js/app.js` (unas 2750 líneas) se reparte en módulos por tema (estado, validaciones, modelo, campos, una vista por pantalla y eventos). Las pantallas, los textos y el formato de los partes guardados son los mismos.
- **Pruebas automáticas**: de 31 a 50. Se prueban las validaciones de los 5 tipos de parte con sus textos exactos, se pintan todas las pantallas y se crea un parte nuevo de cada tipo.

## Servidor · 2026-10-15
- **Copia de cada parte** a otros correos: fila `copia` en la pestaña Ajustes de la hoja (uno o varios correos separados por comas; se ignoran los mal escritos). Se cambia editando la hoja, sin tocar la app.
  - La copia es un **correo aparte** con el PDF y las **fotos sueltas en .jpg** con nombre completo (p. ej. `INF-0012_2026-10-15_T1_SIOS-12345_antes_1.jpg`). El correo de la oficina, el que lee Power Automate, no cambia.
  - Si la copia falla, el parte se da por enviado igualmente y el fallo se apunta en la hoja Errores (tipo «copia»).
- El contador de correos diarios cuenta **destinatarios** (como Google): un parte con una copia gasta 2 de los ~100 diarios.
- Desplegado como versión nueva de la implementación de siempre (la URL no cambia).

## 0.11.3 · 2026-10-14
- **Guía rápida** para capataces (1 página, PDF) en el Menú, con el permiso de cámara de Chrome, las fotos HEIC y qué hacer si algo falla. Queda guardada en el móvil y se abre sin cobertura.

## 0.11.2 · 2026-10-14
- **Registro de fallos de campo**: los errores de la app, las fotos que no se pueden usar y los envíos rechazados se mandan solos a la hoja «Errores» del servidor (sin nombre ni correo; se tachan correos, números largos y enlaces). Sin cobertura se guardan en el móvil (hasta 20) y salen después.
- Servidor desplegado como **versión 9** (la 8 se creó sin el código nuevo):
  - Cuenta los correos del día y avisa una vez al llegar a 70 (límite de Gmail gratuito ~100).
  - Envío de partes sin bloquear al resto de móviles mientras sale el correo; los reintentos no duplican correos.
  - Limpieza diaria de sesiones (180 días sin uso o cuentas dadas de baja).
  - El resumen de las 16:00 añade fallos del día, sesiones borradas y correos enviados.
  - Incluye las listas MaquinasVia (con columna Parte) y PersonalMaquinaria (aún vacías en la hoja).

## 0.11.1 · 2026-10-14
- **Fotos HEIC** (el formato de cámara de muchos móviles): si el navegador no puede abrirlas, la app las convierte a JPG en el propio móvil y se usan como cualquier otra foto. También se lee su fecha original. El convertidor (heic2any) se descarga solo cuando hace falta y queda guardado para funcionar sin cobertura.

## 0.11.0 · 2026-10-08
- **MAQUINARIA: primero se elige la máquina** y según cuál se abre su parte. Solo una máquina por parte.
  - Bateadora, Perfiladora o Estabilizador → parte de maquinaria de vía (el de la 0.10.0, ahora con una sola máquina). Referencias MAQ-.
  - Locomotora → **parte de trabajos con locomotora** (LOC-): nº de acta, salida y apartado, vagones (tolva o plataforma, últimos 4 dígitos del UIC, m³; aviso si una tolva pasa de 35 m³), procedencia del balasto, trabajo realizado (vía, PK, horas, trabajo, m³), combustible, kilómetros, observaciones, personal (maquinista, responsable de trabajos, operarios) y horas extra. De momento la locomotora se escribe a mano: la lista llegará más adelante.
  - Dresina → **parte de trabajos con dresina** (DRE-): UIC de la plataforma, telefonemas de entrada y de salida, y el resto como el de locomotora sin vagones (personal: maquinista, ET / al amparo de, operarios).
  - La semana se calcula sola a partir de la fecha. Todos se guardan en la carpeta Maquinaria de Teams.
- Servidor (`Code.gs`, pendiente de desplegar): la lista «MaquinasVia» lleva la columna «Parte» (via, locomotora o dresina).

## 0.10.0 · 2026-10-08
- Nuevo **parte de MAQUINARIA** de vía (tercer botón en la portada, para todos). Referencias MAQ-0001…
  - Jornada (fecha y horario), máquinas con sus horas (de momento Bateadora, Perfiladora y Estabilizador; se pueden poner varias o escribir otra), viaje (horas y lugares de salida y llegada).
  - Tajos sin límite: horas de llegada, inicio, fin y salida, vía 1 o 2, PK inicio y final, desvío/AD opcional; Nivelado, Alineado, Estabilizado, Registro y Perfilado con Sí/No obligatorio y sus detalles obligatorios cuando es Sí (método; Lev./Rip. máx. y PK si es calculado; ¿programada?; antes/después/ambos; cepillado).
  - Observaciones, personal por puesto (encargado, maquinista tipo A, piloto, OMI, operarios; pueden quedar vacíos) y horas extra como en INFRA y SUPER.
  - PDF sencillo y completo (el aspecto del papel llegará en la siguiente versión). Se guarda en Teams en `Partes/AAAA-MM-DD/Maquinaria/MAQ-0001_…` sin cambiar el flujo.
- Servidor (`Code.gs`, pendiente de desplegar): listas «MaquinasVia» y «PersonalMaquinaria» de la hoja. Mientras no estén, la app usa las tres máquinas de siempre y la lista general de trabajadores.

## 0.9.8 · 2026-10-08
- Parte SUPER: apartado opcional «Adjuntar formato 1» después de las medidas antiincendios. Foto de cámara o de galería (hasta 6, de una hoja cada una) con el impreso de cómo se protege la vía. Se guardan a 2400 px, con sello «FORMATO 1».
- PDF: «ANEXO FORMATO 1» después del anexo fotográfico, con el mismo diseño (dos fotos por página). Teams: archivos `Formato1_1.jpg`… en la carpeta del parte. Si falta la fecha original, se avisa a la oficina como en las demás fotos. El nombre «Formato 1» está en `js/util.js` (`FORMATO1`).

## 0.9.7 · 2026-10-08
- Aviso para la oficina (no para el operario) cuando una foto de galería no trae su fecha original y se usa la fecha del archivo: línea «N sin fecha original» en la tabla de trabajos del PDF, pie en rojo «SIN FECHA ORIGINAL» en el anexo y línea de AVISO en el texto del correo. El dato `fuenteFecha` (exif, captura o archivo) ya iba en los datos de cada foto.

## 0.9.6 · 2026-10-08
- Las casillas RREE y POI salen una al lado de la otra.

## 0.9.5 · 2026-10-08
- Las casillas RREE/POI del trabajo se llaman «Tipo de trabajo».

## 0.9.4 · 2026-10-08
- Parte INFRA: se quita «Jornada nocturna» y la fecha automática de madrugada (SUPER sigue igual).
- Parte INFRA: en cada trabajo, casillas opcionales RREE o POI (solo una o ninguna), para los trabajos de coste directo que se facturan aparte. Salen en una columna nueva del PDF entre REFERENCIA y Nº PIDAME (guion si no se marca ninguna), en los datos del parte y en el texto del correo.

## 0.9.3 · 2026-10-07
- Fotos de la galería: el aviso dice la causa real (formato no compatible, HEIC, foto vacía, demasiado grande o sin espacio) y el nombre de la foto, en vez de culpar siempre al formato.

## 0.9.2 · 2026-10-07
- Aviso en la portada: «Tienes N partes sin enviar» con botón «Enviar ahora» (o «Abrir» si el parte está cerrado pero sin pulsar Enviar).

## 0.9.1 · 2026-10-06
- Telefonema de entrada y de salida: dos números.

## 0.9.0 · 2026-10-06
- Aparatos con desplegable agrupado por estación; rellena solos los PK de inicio y fin.
- «Sin referencia»: se escribe la referencia (campo obligatorio) y el botón sigue diciendo «Sin referencia».

## 0.8.7 · 2026-10-06
- Horas con el teclado numérico en vez del reloj.

## 0.8.6 · 2026-10-05
- La app se actualiza sola; si se está editando un parte, avisa con «Hay una versión nueva».

## 0.8.5 · 2026-10-05
- Motivo de la actuación obligatorio; descripción opcional.

## 0.8.4 · 2026-10-05
- Motivo de la actuación con desplegable vertical y opción «Otro».

## 0.8.3 · 2026-10-05
- Hora de inicio y de fin en los trabajos que no ocupan la vía.

## 0.8.2 · 2026-10-05
- Botón «Guardar y salir» junto a «Cerrar parte».

## 0.8.1 · 2026-10-04
- Más reintentos con aviso «Intento N de 5» cuando Google tarda.

## 0.8.0 · 2026-10-04
- Horas extra por persona al cerrar el parte (normales, nocturnas o festivas; motivo opcional).

## 0.7.0 · 2026-10-04
- Medidas antiincendios con casillas, más de una a la vez y «Otras».

## 0.6.1 · 2026-10-04
- Línea 040 o 038 también en los partes de Super.

## 0.6.0 · 2026-10-03
- Maquinaria y vehículos por separado, línea y vía con botones, PK en km + m y aparato.

## 0.5.0 · 2026-10-03
- Varios trabajos por parte, con la interfaz más clara.

## 0.4.0 · 2026-10-02
- La app usa el servidor y el registro es obligatorio.

## 0.3.x · 2026-10-02
- Registro con Gmail y envío automático por el servidor (0.3.0).
- Service worker clásico para que se actualicen los móviles ya instalados (0.3.1).

## 0.2.x · 2026-10-02
- Anexo fotográfico en el PDF y maquinaria obligatoria (0.2.0).
- Opción «Cambiar de capataz» (0.2.1).

## 0.1.0 · 2026-10-02
- Primera versión.

---

## Servidor (Apps Script)

Las versiones del servidor se numeran en Google («Gestionar implementaciones»); la URL no cambia.

- **v7** · 2026-10-08 · resumen diario de partes recibidos (todos los días a las 16:00, al correo de destino de los ajustes).
- **v6** · 2026-10-07 · copia de seguridad semanal de la hoja (lunes 3:00, carpeta «Partes LAV · Copias», 8 copias).
- **v5** · 2026-10-06 · aparatos con PK.
- Versiones anteriores (v1–v4): ver el historial de implementaciones en Apps Script.
