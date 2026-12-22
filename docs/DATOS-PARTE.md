# Datos_.txt · contrato de los datos del parte

`Datos_<fecha>_<tipo>_<ref>_<capataz>.txt` es el parte tal como lo guarda la app, en JSON, más unos campos que añade al enviar. Lo leen:

- **Power Automate** (solo `carpeta`, para saber dónde guardar).
- **El portal de la UTE** (Supabase): el servidor le manda este mismo JSON, sin fotos, más `servidor{email, nombre, recibido, envioId}`.
- **El Excel histórico** (fase 6.1) y el «cerebro» de la empresa, que leerán **todos** los campos.

Por eso los nombres de los campos son un contrato: no se renombran ni se quitan sin avisar.

## Versión

- `formato`: `"parte-lav"`; en las visitas de incidencia, `"incidencia-lav"` (ver «INCIDENCIA»).
- `version`: número entero, hoy `1`. Se **sube** cuando se quita o renombra un campo, o cambia su significado. Añadir campos nuevos **no** sube la versión: quien lee tiene que ignorar los campos que no conoce. Quien lea `version` mayor de la que conoce, debe avisar en lugar de rellenar a ciegas.
- Una versión más de la app (0.20.x) **no** cambia `version`; esa es solo del formato de los datos. La versión de la app va en `app.version`.
- En el móvil, el parte lleva además `esquema` (desde la 0.27.0), el número que usa `migrarParte` (`js/modelo.js`) para poner al día los borradores antiguos. Es solo del móvil: `envio.js` lo quita y **no** sale en el Datos_.

## La prueba que lo vigila

`pruebas/contrato-datos.json` guarda la forma (campos y tipos, sin valores) del Datos_ de los partes de ejemplo (INFRA, SUPER, maquinaria de vía, locomotora, dresina y HERBICIDA) y de una visita de incidencia de INFRA y otra de SUPER. La prueba «contrato: la forma del Datos_…» falla si un cambio añade, quita o cambia el tipo de un campo.

Si falla, hay que decidir:

1. **Era un error** → corregir el código.
2. **Es a propósito** → (a) avisar a Juan (portal) y a quien lea el Excel; (b) apuntarlo en este archivo y en el `CHANGELOG`; (c) si se quita o renombra algo, subir `version` (en `vista-inicio.js`, `crearParte`); y si cambia lo que se guarda en el móvil, subir `ESQUEMA` y escribir su paso en `migrarParte` (`js/modelo.js`), con su fósil en `pruebas/fosiles.js`; (d) copiar `privado/herramientas/salida/contrato-datos-actual.json` (lo deja la prueba al fallar) sobre `pruebas/contrato-datos.json`.

Limitación: la prueba solo ve los campos que tienen los partes de `pruebas/ejemplos.js`. Los campos que solo aparecen en casos concretos (abajo, «Campos opcionales») no están vigilados: si se añade uno, añadirlo también a un ejemplo.

## Campos comunes (todos los tipos)

| Campo | Significado |
|---|---|
| `formato`, `version` | Ver arriba. |
| `id` | Identificador único del parte (uuid). Una revisión (rectificativo) tiene `id` nuevo. |
| `ref` | Referencia: `INF-0001`, `SUP-0001`, `MAQ-0001`, `LOC-0001`, `DRE-0001`, `HER-0001`. |
| `rev` | Revisión: 1 la original, 2+ los rectificativos. |
| `rectificaA` | `null`, o `{ id, rev, cierre }` del parte al que sustituye. |
| `tipo` | `INFRA`, `SUPER`, `MAQUINARIA` o `HERBICIDA`. En maquinaria, `subtipo`: `via`, `locomotora` o `dresina`. |
| `fecha` | Fecha de la jornada, `AAAA-MM-DD`. Es la que manda para la carpeta, no la de llegada. |
| `nocturna` | Jornada nocturna (solo tiene sentido en SUPER y maquinaria). |
| `capataz` | Quién rellena el parte. |
| `personal[]` | `nombre`, `empresa`, `habilitacion`, `categoria`, `otro` (true si no estaba en la lista de la oficina). En maquinaria, además `puesto`. |
| `usaVehiculos`, `vehiculos[]` | `descripcion`, `matricula`, `otro`. |
| `usaExtras`, `extras[]` | Horas extra: `nombre`, `horas` (número), `tipo`, `motivo`. |
| `medidas[]`, `medidasOtrasSi`, `medidasOtras`, `antiincendios` | Medidas antiincendios marcadas; `antiincendios` es el texto que sale en el PDF. |
| `observaciones` | Texto libre. |
| `estado` | `cerrado` en el Datos_ (la app lo manda al cerrar). |
| `creado`, `modificado`, `cierre` | Fechas con zona horaria. |
| `app.version` | Versión de la app que lo generó. |

Los añade el envío: `carpeta` (ruta en SharePoint), `archivos{pdf, datos, fotos[]}` (nombres de archivo), `preparado` (cuándo se preparó). `envios` se quita.

## INFRA y SUPER

- `trabajos[]`: `id`, `referencia{tipo, codigo, motivo}` (tipo: `SIOS`, `INCIDENCIA`, `SIN_REF`…), `tipoCoste` (RREE/POI/vacío), `pidame` (= nº de acta), `linea`, `via` (texto, `"1, 2"` si son varias en SUPER), `aparato` (texto; varios separados por coma), `pkInicio`, `pkFin` (`km+mmm`), `metrosLineales`, `sinVia`, `telefonema{numero, salida}`, `entradaVia`, `salidaVia`, `horaInicio`, `horaFin` (si no se ocupa la vía), `motivoActuacion`, `descripcion`, `finalizado`, `fotos[]`, `plan[]`.
- `trabajos[].plan[]` (desde la app 0.31.0): ids del **planificador del portal** (textos, p. ej. `["172","173"]`) a los que corresponde el trabajo, cuando el capataz lo ha cargado del plan. El portal une el trabajo directamente a esos ids. `[]` = trabajo añadido a mano: el portal lo cruza como siempre. `referencia` no cambia. Los partes de versiones anteriores no lo traen (igual que `[]`). Acordado con Juan el 18/11/2026 (cambio B).
- `trabajos[].fotos[]`: `id`, `fase` (`antes`/`durante`/`despues`), `archivo` (nombre del `.jpg` en `Fotos_`), `fechaFoto`, `fuenteFecha` (`exif`/`captura`/`archivo`), `origen`, `ancho`, `alto`, `etiqueta`, `anadida`. Las imágenes **no** van en el Datos_; van en `Fotos_`.
- SUPER: `usaMaquinaria`, `maquinas[]` (`descripcion`, `otro`) y `formato1[]` (fotos del formato de protección, con la misma forma que las fotos de trabajo).

## MAQUINARIA

- Vía: `evb`, `horaInicio`, `horaFin`, `maquinasVia[]` (`descripcion`, `uic`, `trabajo`, `horas`, `otro`), `viaje{horaSalida, lugarSalida, horaLlegada, lugarLlegada}`, `tajos[]` (`id`, `llegada`, `inicio`, `fin`, `salida`, `via`, `pkInicio`, `pkFin`, `desvio`, y los bloques `nivelado`, `alineado`, `estabilizado`, `registro`, `perfilado`, cada uno con `si` y sus datos).
- Locomotora y dresina: `acta`, `maquina{descripcion, uic, otro}`, `salida{hora, lugar}`, `apartado{hora, lugar}`, `realizados[]` (`id`, `via`, `pkInicio`, `pkFin`, `horaInicio`, `horaFin`, `trabajo`, `m3`), `combustible{salida, llegada}`, `km{salida, llegada}`. Locomotora: `vagones[]` (`tipo`, `uic`, `m3`) y `procedencia`. Dresina: `evb`, `uicPlataforma` y `telefonemas{entrada{numero, hora}, salida{numero, hora}}`.

## HERBICIDA (campaña de riego de herbicida; desde la app que lo trae, con el servidor v28)

Carpeta `AAAA-MM-DD/Herbicida/HER-0001_<capataz>`. El capataz es el aplicador cualificado; el resto del personal, básicos autorizados (no hay campo: se deduce de `capataz`). Lleva `usaMaquinaria`, `maquinas`, `usaVehiculos`, `vehiculos` (vacíos) por compatibilidad con INFRA.

- Ocupaciones de vía: `sinOcupacion` (true = «Hoy no se ha ocupado la vía»; entonces valen `horaInicio` y `horaFin` del parte y `ocupaciones` no cuenta) y `ocupaciones[]` (`id`, `acta`, `telefonema`, `entrada`, `salida`, `linea`, `via`, `pkInicio`, `pkFin`, `terminada`).
- Medio: `usaMochila`, `usaMaquina`, `maquinaHer{descripcion, otro}` (máquina de la lista de la oficina, o escrita a mano con `otro`).
- Producto y caldo: `productos[]` (hasta 3: `nombre`, `dosis` en ml por litro de caldo como texto, `otro`), `caldo` (litros gastados en todo el parte, texto) y `confirmaCantidades` (el aplicador confirma que son las reales).
- `trabajos[]` = **casos SIOS**: `id`, `referencia{tipo: "SIOS", codigo, motivo}`, `linea`, `via`, `pkInicio`, `pkFin`, `superficie` (m² del caso), `ubicacion`, `desbroce` (de la lista de la campaña), `deLista` (los datos vinieron de la lista), `medio` (`mochila`/`maquina`/`ambas`; solo se rellena si el parte marca los dos medios: si no, el medio es el del parte), `parcial` y `m2Hechos` («¿Solo una parte?»), `sinFotos`, `motivoSinFotos`, `fotos[]` (fases `antes` y `despues`).
- Fotos: `archivo` lleva el nº SIOS delante de la fase, `T1_385208_antes_1.jpg` (si el número no son 1-9 cifras, `T1_antes_1.jpg`). Van a 1024 px con calidad 0,75 (las de los otros partes, a 1600 px), para que 35 casos quepan en un correo.
- **No van en el Datos_ los cálculos** (m² regados, ha, caldo por hectárea, producto total y por hectárea): se calculan así (`calculosHerbicida`, `js/modelo.js`):
  m² del caso = `m2Hechos` si `parcial`, si no `superficie`; ha = suma de m² / 10 000; caldo/ha = `caldo` / ha; producto total (L) = `caldo` × `dosis` / 1000; producto/ha = total / ha. Los números se escriben con coma o punto decimal.
- El PDF no lleva anexo de fotos: dice «N fotos en la carpeta del parte».

## INCIDENCIA (sin publicar; con el servidor v30)

Cada **visita** a una incidencia es un envío. `formato: "incidencia-lav"`, `tipo: "INCIDENCIA"`. El portal **no** la recibe todavía. De los campos comunes solo lleva `id`, `ref` (`INC-3001-V1`), `rev`, `rectificaA` (solo `{ rev }`), `fecha` (la de llegada), `capataz`, `personal`, `creado`, `cierre`, `app`, `carpeta`, `archivos` y `preparado`.

Carpeta `Incidencias/<año>/<nº>_<4 del id>/V<n>_<fecha>_<hora de llegada>_<4 del id de la visita>`. Una corrección va a la misma carpeta que su visita.

- `incidencia`: `id` (el bueno: Adif puede repetir número), `numero`, `anio`, `tipo` (`INFRA`/`SUPER`), `lugar` (texto ya montado) y `fijos`. Solo si toca: `corregida: true` (se corrigieron los datos fijos) y `distinta: true` (mismo número que otra, pero no es la misma).
- `incidencia.fijos`: `avisa` (`crc`/`otro`), `avisaOtro`, `fecha`, `hora`, `clases` (casillas marcadas, `{ cerramiento: true }`). INFRA: `tramo`, `via`, `pkInicio`, `pkFin`, `claseTxt`; clases `cerramiento`, `sonicas`, `antivandalicas`, `animales`, `otros`. SUPER: `estacion`, `aparato` (o un PK); clases `ocupacion`, `comprobacion`.
- `visita`: `id`, `n`, `rev`, `fecha`, `ru`, `comunicacion`, `llegada`, `fin`, `personal[]` (nombres), `externos`, `medidas`, `obs`, `queda`, `solucion`, `vehiculo` (`coche`, `auxiliar`), `fotos{antes, durante, despues}` (cuántas), `impresos[]` (nombres), `estado` (`abierta`/`cerrada`), `pendiente`, `banda`. Si `fin` es menor que `llegada`, acaba al día siguiente.
  - INFRA: `material` (cantidad escrita libre; `X` si solo se marcó: `colocada`, `cosida`, `espino`, `galvanizado`, `tensor`, `poste`, `candado`) y `puntos[]` (`pk`, `via`, `txt`).
  - SUPER: `inicio`, `temp`, `clima`, `sinAveria`, `causa`, `noComprueba` (`menos`, `mas`), `accionamientos` (`{ "3": true }`), `elemento`, `otras`.
- `trabajos[]`: uno solo, para las fotos. `fotos[]` como en los partes; los impresos en papel llevan `fase: "impreso"`, `impreso` (`Sondeo`, `Inspección de desvío`, `Comprobaciones` o `Telefonema`) y archivo `T1_impreso_1.jpg`.
- Las casillas sin marcar no aparecen, y los minutos de espera y de trabajo no van: se calculan con las horas.
- La prueba del contrato solo ve las casillas marcadas en `hojaIncidencia` (`pruebas/ejemplos.js`).

## Campos opcionales (solo aparecen en casos concretos; no vigilados por la prueba)

- Jornada sin trabajos: `sinTrabajos` (true), `motivoSinTrabajos`, `sinTrabajosOtro`. En ese caso `trabajos`, `formato1`, `tajos`, `realizados`, `vagones` y `drp` viajan vacíos.
- Máquina averiada (MAQUINARIA de vía, locomotora y dresina; desde la 0.32.0): `averia` `{ si, fecha, hora, lugar, motivo }`. `si` true = la máquina está averiada, con la fecha (`aaaa-mm-dd`) y la hora (`hh:mm`) de la avería, dónde se ha averiado (texto libre) y el motivo escrito. Sin marcar, todo vacío y `si: false`. Los partes de maquinaria de antes de la 0.32.0 no lo llevan; los de la 0.32.0 no llevan `hora` ni `lugar`. Puede ir junto con `sinTrabajos`. El asunto del correo acaba en « · AVERIADA».
- Registros DRP (maquinaria de vía con bateadora; desde la versión de la app que los adjunta, con el servidor v18): `drp[]` (`id`, `nombre` original, `tam` en bytes, `anadido`, `archivo` con el que va adjunto, ya limpio como lo deja el servidor: `495_940_al_495_840_via2_reg1.drp`) y `archivos.drp[]` con esos nombres. Solo aparecen si se ha añadido alguno; los archivos van como adjuntos `.drp` aparte, tal cual salen de la máquina.
- Trabajo no realizado: `noRealizado`, `motivoNoRealizado`, `noRealizadoOtro` dentro del trabajo. Trabajo sin fotos: `sinFotos`, `motivoSinFotos`, `sinFotosOtro`.
- Revisión: `rectificaA` con datos; `rev` mayor que 1.
- Envío por Gmail de emergencia: `porGmail`, `enCola` (los apunta la app en el móvil; pueden aparecer si se envía así).
- `fotosBorradas`: fecha en que el móvil quitó las fotos (a los 30 días de enviado).

Los textos de horas y PK se guardan como texto (`"08:00"`, `"481+045"`); las horas extra, como número.
