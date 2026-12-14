# Producción

Detalle del módulo: cómo funciona, qué migración hizo cada cosa y las trampas conocidas. Las reglas
generales del proyecto (migraciones, seguridad, flujo de trabajo) están en `CLAUDE.md`. Al cambiar este módulo,
actualizar este archivo.

## Ruta de Producción

Cada mueble padre liberado tiene una **ruta**: pasos en orden que se pueden repetir (Armado → Barniz →
Armado). La sugerida es Armado → Superficie Sólida → Barniz → Electrificación (S.S. y Electrificación solo
si el mueble o sus componentes las llevan); se crea con la primera asignación o al guardar la ruta
(`guardar_ruta_produccion`, bloqueo optimista por versión, una versión por mueble). Migración `ruta_produccion`,
lógica sin base en `src/lib/produccion/ruta.ts` y `flujo-mueble.ts`.

**Ruta del mueble completo** (migración `ruta_por_mueble_completo`, 5 nov 2026; reemplaza lo de rutas por
parte de abajo para lo nuevo): el mueble **se asigna completo** aunque tenga despiece y su ruta es la única;
las partes ya no llevan ruta ni se asignan (una parte nueva nace con `ruta_guardada_en` y sin pasos). La
ruta se elige **en el carrito** ("Cambiar ruta" en cada mueble): por liberar se guarda en el aparato
(`useRutasCarrito`, `carrito-navegador.ts`) y `/api/produccion/items/liberar` la guarda al liberar
(`pasosConIds`); ya liberado se guarda directo. Sin elegir, la sugerida. El panel solo asigna pasos del
mueble y muestra el despiece como consulta con el **icono y color de cada material**
(`src/app/produccion/material-parte.tsx`, que también usa el editor del despiece). Los muebles que ya
trabajaban por partes (con asignaciones de partes vigentes) conservan su tabla: lo de sus partes solo se
consulta y entrega, sin "+" (`partesConRuta`). Lo que sigue describe ese modelo anterior.

**Rutas por parte** (migración `rutas_por_parte`, 26 oct 2026): la ruta del mueble es **solo del mueble
completo** y cada parte del despiece tiene **la suya** (`pasos_ruta_produccion.parte_id`: null = mueble). Son
independientes: agregar un paso al mueble no aparece en sus partes ni al revés (la Tabla: Armado → Barniz;
el herraje: Armado). Primero van las partes y después el mueble: lo listo para su primer paso es lo que
alcanza la parte más atrasada en el último paso de su ruta (`muebles_por_partes`; `partesCompletas`). Un
mueble con partes nace con su ruta **vacía**; lo que se le hace ya armado lo agrega Producción. **No hay
proceso Ensamble**: ensamblar es un Armado del mueble completo (la migración `ensamble_produccion`, del mismo
día, quedó reemplazada). Una parte que nunca guardó su ruta (`partes_despiece.ruta_guardada_en` null) usa la
sugerida y la base la crea al asignar o guardar (`asegurar_ruta_produccion`; `rutasDelFlujo` en pantalla).
Cada ruta se edita aparte con "Ruta" al abrir el mueble en el panel (`editar-ruta.tsx`, `p_parte_id`).
`procesos_omitidos` y `guardar_procesos_parte` ya no se usan. En los recibos, la idea acordada (aún no hecha)
es que el Armado con solo el modelo es el del mueble completo (el ensamble) y con componente, la parte.

- Cada asignación es de un paso (`asignaciones_produccion.paso_id`) y el tope es **por paso** (la cantidad
  del mueble), no por proceso. El retrabajo no cuenta y hereda el paso (`trg_paso_de_retrabajo`).
- Asignar más de lo que el paso anterior entregó y verificó **no se bloquea**: se avisa y la asignación
  queda `adelantada`.
- Un paso con asignaciones vigentes no se quita, y dos pasos con asignaciones no cambian de orden entre sí
  (`puedeMover`; la base también lo rechaza); los quitados quedan con `retirado_en`.
- Un paso no está terminado mientras Calidad tenga piezas rechazadas de sus lotes sin reasignar
  (`rechazado_por_reasignar` del resumen). Con un proceso repetido, el resumen y los lotes de Calidad dicen
  qué vez es (`vez_paso` de `veces_proceso`; en pantalla "Armado 2" con `etiquetaProceso`). La línea de
  tiempo de Planeación cuenta un proceso hasta terminar todas sus pasadas (migración
  `correcciones_ruta_produccion`).
- Un proceso que la ruta repite **se cobra cada vez**: en Estimaciones lo esperado de un mueble padre en
  Armado/Acabados es cantidad del PM × (pasos de armado/barniz de la ruta del mueble + los de la parte que más
  veces lo lleva) (mínimo 1; `veces_proceso_ruta`, migraciones `recibos_procesos_repetidos` y `rutas_por_parte`). Componentes y Electrificación siguen 1×. Lo usan el control al
  guardar el renglón, el campo Modelo de la captura y "PM contra cobrado" (`cantidad_pm_acabados/armado`).

## Líneas Madera y Metal

Migración `20261210141535_lineas_madera_metal` (aplicada en la base el 2026-12-10, antes de fusionar, para probar Metal).

- **Catálogo de procesos** (`procesos_produccion`): cada proceso es de una línea. Los 4 de siempre (Armado,
  Superficie Sólida, Barniz, Electrificación) son de Madera con `es_base`; los de Metal se dan de alta desde la app
  en la pestaña **Procesos** de Producción (`/produccion/procesos`, con apartados Madera y Metal; la dirección vieja `/produccion/equipos/procesos` redirige ahí; RPC `guardar_proceso_produccion`), no en el código. Uno que ya se usó (ruta, asignación, equipo o despiece) no se borra: se desactiva. Uno que nunca se usó se puede eliminar (RPC `eliminar_proceso_produccion`, migración `20261210150205`; la auditoría usa el `id` del proceso desde `20261210143707`).
  En el código, `src/lib/produccion/procesos.ts` guarda el catálogo (servidor: `catalogoDeLaPeticion`; navegador:
  `<CatalogoProcesos>` en los layouts de Producción, Calidad, Planeación y en `/q`). Sin la tabla quedan los 4 de base.
- **Usuarios**: `perfiles.linea_produccion` (madera/metal) la llevan el administrador y el trabajador de Producción
  (se elige en Administración → Usuarios). El desarrollador no tiene línea y ve las dos.
- **Equipos**: `equipos_produccion.linea`; un equipo solo hace procesos de su línea (trigger).
- **Ruta en dos carriles**: la ruta del mueble es una lista, pero cada paso es de la línea de su proceso. El paso
  anterior de un paso es el anterior **de su misma línea** (Metal no espera a Barniz). La revisión final espera el
  último paso de cada línea. Se guarda Madera primero y Metal después.
- **Ruta sugerida**: Madera como siempre, salvo un mueble solo METAL (si ya hay procesos de Metal); METAL e HÍBRIDO
  agregan los procesos activos de Metal.
- **Quién ve qué**: inicio, panel, carrito, asignaciones del PM, QR, equipos y exportar Excel muestran solo la línea
  del usuario (`filtrarFlujoPorLinea`, `llevaLinea`). El de Metal ve además "Madera: completada / en proceso". Madera
  no ve nada de Metal. **La lectura en la base sigue siendo `is_staff()`**: el filtro de lo que se ve está en la app;
  lo que se **escribe** (asignar, entregar, rutas, equipos, procesos) lo revisa la base con `puede_operar_linea`.
- **Guardar la ruta**: `guardar_ruta_produccion` recibe `p_linea`; un usuario con línea solo reemplaza la suya y la
  otra se conserva (la primera vez que alguien con línea guarda la ruta, la otra línea arranca con su ruta sugerida: migración `20261210151546_ruta_siembra_otra_linea`). Máximo 12 pasos por línea.
- **Agregar pasos de Metal desde Madera**: un mueble de Madera a veces necesita sobre la marcha un proceso de Metal. El
  desarrollador y los **administradores de Madera** (Rubén) lo agregan en "Agregar a Metal" del editor de ruta (mueble ya
  liberado; se guarda después de su Madera). `agregar_pasos_metal_produccion` solo AGREGA al final del carril de Metal
  (`puede_agregar_pasos_metal`); quitar, mover y asignar sigue siendo del área de Metal, y Metal no agrega pasos de Madera
  (migración `20261214143343_agregar_pasos_otra_linea`).
- **Crear sobre la marcha**: al asignar, si no hay equipos del proceso (o falta uno), "Crear equipo aquí" lo da de alta
  con ese proceso y su línea y lo deja elegido (`asignaciones/crear-equipo-rapido.tsx`, en el modal de un mueble y en
  el de varios). En el editor de ruta, "+ Nuevo proceso de Madera/Metal" lo crea en el catálogo y lo agrega como paso.
  Lo demás (encargado, más procesos, orden, desactivar) se ajusta en Equipos y Procesos; la base decide quién puede.
- **Cobro**: los procesos de Metal no se cobran (ver `docs/modulos/estimaciones.md`).
- Para deshacer la migración, la lista está comentada al final de su archivo.

## Inicio de Producción

`/produccion` es el panel de inicio del área (la lista de O.T./PM pasó a `/produccion/pedidos`):
**muebles recientes** (un recuadro por modelo, esté en uno o en varios PM, con anillos concéntricos por estado,
sus O.T. de tres en tres y el nombre que abre el panel de asignación), lo que tiene cada equipo en taller y las O.T. con
pendientes (4 a la vista, "Ver más" despliega el resto); lo más reciente primero (las O.T., por su último movimiento, como los muebles; los muebles recientes, los 30 con el
último movimiento: subida del PM, liberación, asignación o entrega). Cuenta
muebles padre vigentes: los liberados con el estado del panel de asignación (`cargarMueblesDePanel`) y los por liberar.
Lógica en `src/lib/produccion/inicio.ts`, lectura en `inicio-db.ts`.

**Fila de cada O.T. con pendientes** (13 nov 2026): cuenta igual que el tablero, cada mueble en una sola cosa: *por liberar*;
*por asignar* (espera equipo o tiene piezas sin equipo en su paso); *por entregar* (tiene alguna asignación en el taller, la
misma lista de la columna del tablero: `conEnTaller`); *en Calidad*; y *en espera* (en proceso sin nada de lo anterior, por
ejemplo los muebles que van por partes del despiece con todo entregado, que se asignan en el panel y no salen en el tablero).
Antes "por entregar" era todo mueble en proceso y no cuadraba con las tarjetas del tablero.

**Volumen (medido el 13 nov 2026, `npm run db:volumen`, solo lectura):** el inicio lee el flujo de TODOS los muebles
liberados cada vez que se abre o se actualiza, y eso crece en línea recta: con la clave de servicio, 1000 muebles
tardan ~2.7 s (91 peticiones) y 2000, ~4.5 s (181); con la sesión de una persona (RLS) algo más. Las lecturas por
tandas (`flujo-db.ts`, `rutas-db.ts`, `partes-db.ts`) piden de a pocas a la vez (`enParalelo`, `TANDAS_SIMULTANEAS`
en `tandas.ts`) para no saturar la base. Las tandas son de 100 muebles (`MUEBLES_POR_TANDA`) y cada una se pide
con paginación (`leerEnTandas`): la base corta cada respuesta en 1000 filas sin avisar, así que una tanda grande
sin paginar perdería filas en silencio (antes eran de 25 por eso: 171 peticiones y ~4.3 s con 1000 muebles). Quien
agregue otra lectura por muebles debe usar `leerEnTandas` con un orden estable (desempate por `id`). Hacia la pantalla
viajan ~1.5 KB por tarjeta del tablero (1000 muebles ≈ 0.5 MB; 3000 ≈ 1.6 MB) y el inicio se vuelve a leer cada
minuto por pestaña. Si el inicio pasa de unos 2000 muebles liberados, lo siguiente es no leer el
flujo de lo terminado, o que la base calcule el estado de cada mueble (hoy se calcula en `flujo-mueble.ts`).

**Tablero** (única vista del inicio desde el 9 nov 2026: la lista se quitó "por el momento" y `?vista=lista` ya no hace nada; esa lista —`lista-modelos.tsx`, `bitacora-taller.tsx`, `cambiar-vista.tsx` y el carrusel— se borró el 13 nov 2026 y se recupera del historial de Git): **una sección
por O.T.** (la de movimiento más reciente primero, "Sin O.T." al final; cuando hay más de tres solo la primera empieza abierta, todas se
pliegan; el título abre la pantalla de la O.T. y trae cuántas hay en cada columna), cada una con **columnas que salen del
estado, no se arrastran** (`renglonesDeTablero` en `control-taller.ts`, `columnaDeRenglon` en `tablero.ts`): **"Por entregar"**
(asignaciones que siguen en taller, con lo que falta entregar) y **"Por asignar"** (todo mueble liberado en estado por asignar, tenga o
no un proceso ya entregado, **y el asignado a medias**: el paso en que va aún tiene piezas sin equipo; es el mismo "Por asignar" de la
leyenda de colores). Su tarjeta dice cuánto falta: "13 PZA" si no se ha asignado nada o "Faltan 8 de 13 PZA · Armado" si ya se asignó una
parte (`faltaPorAsignar` de `inicio.ts`, el mismo tope por paso de `crear_asignacion_produccion`; `esPorAsignar` en `control-taller.ts`).
Un mueble que va por partes del despiece no entra por esta vía. Lo que sigue por liberar no sale: se
libera antes, desde el carrito. Una **tercera columna, "En Calidad"**, junta los muebles con piezas que ya
entregó Producción y esperan la revisión final de Calidad ("3 de 13 PZA en revisión"; vista
`revision_final_muebles`, columna `pendientes`, que lee `en-calidad-db.ts` y `conEnCalidad` de `inicio.ts` anota
en cada mueble). Solo informa, sin botón, y no sale si no hay nada (ni la tira ni su punto violeta en el encabezado
de la O.T.); un mueble puede salir a la vez en Por asignar y en Calidad con piezas distintas. Un enlace a
Calidad no se pone a propósito: quien es de Producción no abre esas pantallas. Si la lectura falla, la columna
no sale y el inicio sigue (aviso en la consola del servidor). Con la revisión final apagada (`ajustes_flujo`) no
sale nada: Calidad evaluaría entonces por entrega y no por mueble. Cada tarjeta lleva miniatura que se amplía con el visor de siempre (`ImagenAmpliable`), nombre que
abre el panel, **los mismos anillos concéntricos de la lista** (`AnillosConcentricos`: cuántos muebles de su modelo hay por
liberar, por asignar, en taller y terminados; `conteosPorModelo` sale de `modelosRecientes`, y la leyenda de colores de arriba
de la página) y el PM que abre su pedido. En "Por asignar" va el botón **Asignar**, que abre
`/produccion/panel?ids=<mueble>` (el panel con ese mueble ya abierto). En "Por entregar" va el botón **Entregar** (solo quien
edita Producción; sin palomita ni tache en la tarjeta) y, **al tocar cualquier parte del texto de la tarjeta** (nombre, equipo,
PM, "5 de 13 PZA" y su barra; ahí el nombre y el PM ya no son enlaces) se abre la **vista previa
flotante** (`vista-previa-mueble.tsx`, una ventana sobre la página con el fondo difuminado, Esc o tocar fuera la cierra): imagen del
mueble, nombre, anillos de su modelo, avance, la ruta como línea de puntos con el % de cada proceso (`procesosDeMueble` de `inicio.ts`,
el mismo avance de las columnas del panel), la **Bitácora** (solo la palomita y el tache de la asignación, `MarcaSeleccionable`;
sin tira de datos ni historial a la vista: el registro de cada cambio lo sigue escribiendo el trigger de la base) y, debajo, un
menú: panel de asignación y pedido (por eso la tarjeta ya no los enlaza).
**Entregar** abre una ventana mínima (`entregar-mueble.tsx`): % antes y después con barra, cantidad con − / +, "Entregar todo",
folio de la hoja y fecha (hoy, con "Cambiar fecha"). Registra por la misma ruta que "Registrar entrega" del panel
(`POST /api/produccion/entregas`, con cola sin conexión), así que al guardar la tarjeta y el panel se actualizan (`router.refresh`).
Si la entrega del mueble se hace **por partes** del despiece (`partesParaEntrega`; `entregaPorPartes` de `MuebleInicio` →
`porPartes` de la tarjeta), la ventana ofrece además el enlace al panel de asignación con ese mueble (`hrefPanel`) para entregar por partes.
**Lo urgente va primero**: cada tarjeta lleva un
chip de plazo según la fecha de entrega de su PM ("Atrasada 3 d", "Vence hoy", "Vence en 2 d"; `plazoDeTarjeta`, `plazosDePedidos`; sin
fecha de entrega no hay chip), las tarjetas se ordenan por urgencia y después por lo más reciente (`reciente`), las O.T. con algo
atrasado van primero y su encabezado dice cuántas ("2 atrasadas"). Por omisión el tablero muestra las 30 tarjetas que más importan
(`MAX_TARJETAS_RECIENTES`: lo urgente y luego lo reciente; el botón "Todos" muestra el resto). **El PM siempre se ve corto** (`pmCorto`,
`src/lib/compartido/pm-corto.ts`): solo "PM009-26" o, si hay SDC, solo "SDC-1"; el nombre completo queda en el `title`. 8 tarjetas
por columna y "Ver todas". No cubre un mueble por partes ni uno cuyo paso sigue en proceso con todo asignado y sin
asignación en taller (casos raros): esos se ven en el panel. **Se actualiza sola** (`actualizar-solo.tsx`): vuelve a leer cada minuto con la pestaña a la vista y al regresar a ella; no lo hace sin
conexión ni con una ventana abierta, y muestra "Actualizado hh:mm". Arriba, si hay **rechazos de Calidad por reasignar**
(`contarRechazosPorReasignar`: lotes y revisión final, el mismo criterio de Rechazos), sale un aviso que lleva a `/produccion/rechazos`.
Una asignación con tache en la Bitácora lleva en la tarjeta "✕ No está" (solo aviso). La leyenda de colores llama "Por entregar" a lo que antes decía "En taller". Lógica en `src/lib/produccion/tablero.ts`, pantalla en
`tablero-marcas.tsx`.

**Bitácora de taller** (nov 2026; esta lista del inicio está **quitada**, ver Tablero): se llamaba "Bitácora de producción" (8 a la vista y
"Ver más"): lo más reciente primero (sin encabezados por día), con la hora (`dias.ts`) y de qué fue el último
movimiento de cada modelo (PM subido, liberado, asignado, entrega; `tipoReciente`). Un renglón por modelo con sus anillos, sus O.T. y, al lado, quién lo tiene: equipo, cuántos
(pendiente de lo asignado), O.T./PM, **palomita o tache que elige quien asigna (Producción)** y "Asignar" (abre
`/produccion/panel` filtrado por ese PM; "Liberar" y el pedido si el mueble sigue por liberar). **Todos los
muebles llevan marca**: los asignados, una por asignación, y los que aún no tienen equipo ("Sin equipo · Por
asignar"), una por mueble. Se guarda en `marcas_taller_produccion` (migraciones `marcas_taller_produccion` y
`marcas_por_mueble`; una fila marca una asignación o un mueble, nunca las dos; sin fila = sin marcar; la ven
todos los internos, la eligen quienes son de Producción; `POST /api/produccion/marcas` con `asignacionId` o
`itemId`, `marca-seleccionable.tsx`) y es solo informativa: no cambia estados ni cobros.

**Control de la bitácora** (migración `historial_marcas_taller`): cada marca puede llevar una **nota** (el
motivo, hasta 300 caracteres; al poner el tache se abre la ventana, se puede omitir) y cada cambio queda en
`historial_marcas_taller_produccion`, que escribe solo un trigger (nadie lo edita desde la app, sin llaves
foráneas: sobrevive a que se borre el mueble o la asignación, y guarda copia del modelo, PM, O.T., equipo y
nombre de quien lo hizo). La ventana de cada marca (`marca-seleccionable.tsx`) muestra sus últimos cambios
(`GET /api/produccion/marcas/historial`). La pantalla **Bitácora de taller** (`/produccion/bitacora`, con lista de
control, historial, Excel e imprimir) se **quitó el 9 nov 2026** junto con su ruta de exportar y su lectura
(`control-taller-db.ts`, `bitacora-excel.ts`): se recupera del historial de Git. Lógica que sigue en el repo en
`control-taller.ts` y `historial-marcas.ts`.
**Los motivos están apagados por ahora** (`MOTIVOS_ACTIVOS = false` en `historial-marcas.ts`): no se piden ni se
muestran en pantalla ni en el Excel; la columna, el trigger y la ruta siguen listas, y para volver a verlos
basta ponerlo en `true`. Lo entregado en los últimos 14 días también sale (`DIAS_BITACORA`). Las asignaciones
de modelos que no están entre los 30 recientes salen abajo, por equipo; "O.T. con
pendientes" va al final. Lógica en `src/lib/produccion/bitacora.ts`, lectura en `bitacora-db.ts`.

## Carrito y panel de asignación

Llevar muebles a los equipos de maquila sigue un solo camino; el pedido y la O.T. ya no traen botones de
"Asignar a equipos" ni de liberar:

- **Carrito**: en el pedido se marcan muebles o componentes (o se usa el botón de carrito de cada fila) y se
  mandan al carrito. Vive en el aparato (`localStorage`, `src/lib/produccion/carrito-navegador.ts`; lógica pura
  con pruebas en `carrito.ts`) y junta ítems de cualquier PM u O.T. `/produccion/carrito` los agrupa por
  O.T. → PM con su estado real (`/api/produccion/carrito`, `carrito-db.ts`).
- El pedido de Producción **solo muestra muebles padre**; sus componentes viajan con el mueble al carrito
  (se liberan con él) y ahí tampoco salen como filas (`filasCarrito`).
- **Despiece en el carrito**: un mueble con componentes muestra si le falta o ya tiene su despiece y lo abre
  al tocar su fila, que despliega sus componentes como el mismo editor (`despiece-en-linea.tsx`, datos de `GET /api/produccion/despiece`,
  carga en `src/lib/produccion/despiece-db.ts`, que comparte la página del despiece). Al guardar se pliega.
  **Sin despiece no se libera** un mueble con componentes (botones del carrito y `/api/produccion/items/liberar`,
  que también usa Planeación). En el panel ya no se hace: solo "Editar despiece" si hace falta (o "Falta
  despiece" para los viejos). Cada parte del despiece se pinta del color de su material (`tipoMaterial`).
- **Despiece por modelo** (`copiarDespieceAlModelo`, al guardar en `POST /api/produccion/despiece`): se copia a
  los demás muebles vigentes del mismo modelo, de cualquier O.T./PM, **con los mismos componentes**
  (`firmaComponentes`: descripción + cantidad por mueble) que no tienen despiece o siguen con la copia anterior
  sin cambios. Uno editado a mano o con otros componentes no se toca. Cada copia pasa por
  `guardar_despiece_produccion`; el aviso al guardar dice a cuántos llegó.
- **Liberar** se hace desde el carrito (por PM o todo). Lo liberado sale del carrito y se abre el panel de
  asignación con esos muebles (`/produccion/panel?ids=…`, máximo `MAX_IDS_PANEL`). Lo asignado desde el
  carrito (muebles que ya estaban liberados) también sale.
- **Panel de asignación** (menú de Producción, `/produccion/panel`; simplificado el 5 nov 2026): todos los
  muebles liberados en **una lista plana** con una cabecera delgada por PM (PM, O.T., proyecto), sin niveles
  que abrir. Cada mueble va en una línea (`FilaMueble` de `pedidos/[id]/asignaciones/flujo-muebles.tsx`, que
  comparte la pantalla de asignaciones del PM): miniatura y nombre, la ruta en anillos y a la derecha **un solo
  botón** con lo que sigue ("Asignar Barniz", "Hacer despiece") o en qué va. Al abrirlo: primero las
  asignaciones por paso (las que siguen en taller, abiertas con su "Registrar entrega"), y al pie el despiece
  resumido por material (se despliega), "Cambiar ruta" y "Editar despiece". Filtros: selector de
  Activos / Por asignar / En proceso / Terminados (`estado`, por omisión Activos, también al llegar de liberar)
  y un buscador que filtra al escribir (`q`: PM, O.T., modelo, descripción, proyecto, cliente;
  `buscador-panel.tsx`); `ot` se sigue aceptando en la dirección. Lógica pura en
  `src/lib/produccion/panel.ts`, lectura en `panel-db.ts` (primero una fila liviana por mueble, `listarLiberadosDePanel`, para filtrar por O.T. y búsqueda; el flujo solo se carga de lo que queda). Se pintan 40 muebles y "Ver más" suma otros 40 (`?n=`); lo recién liberado abre por `?ids=` o, si son más de 100, por `?lote=<liberado_en>`, que devuelve `/api/produccion/items/liberar`. `flujo-db.ts` (`cargarFlujoMuebles`) arma el flujo
  y lo comparten el panel y el carrito.
- La pantalla de asignaciones de un PM (`/produccion/pedidos/<id>/asignaciones`) sigue existiendo (la usan el
  QR y el tablero), pero ya no se llega a ella desde el pedido ni la O.T.

## Despiece por partes (fases 1 y 2)

Un mueble se puede asignar **por partes de su despiece** (migración `despiece_por_partes`): cada línea del
despiece es una parte con id fijo (`partes_despiece`; la línea lleva `id` en `despieces_produccion.lineas`)
y una asignación es de una parte (`asignaciones_produccion.parte_id`) o del mueble completo (null).

- Una asignación de una parte va en **piezas de esa parte** (migración `partes_en_piezas_y_ruta_por_parte`):
  la Tabla, 3 por mueble × 13 muebles = 39 piezas; se pueden asignar 20. Sus entregas y lotes también van en
  piezas y la asignación lleva la unidad de la parte. Tope por paso de una parte = piezas por mueble ×
  cantidad del mueble. Lo del mueble completo (muebles sin componentes o asignaciones viejas) sigue en
  muebles y cuenta para todas sus partes × sus piezas por mueble.
- **Cada parte tiene su ruta** (ver "Rutas por parte" arriba): una asignación de una parte va en un paso de su
  ruta y la del mueble completo, en uno de la del mueble (la base rechaza cruzarlas). El paso anterior de una
  parte (para "listo"/adelantada) es el anterior de su ruta; el primero del mueble, lo que alcanzan sus partes.
- **Revisión final**: sin pasos del mueble, cuenta lo que alcanza la parte más atrasada en su último paso;
  con pasos, lo del último paso del mueble (`piezas_listas_revision_final`). Lo rechazado puede regresar a un
  paso de una parte: sigue el resto de su ruta en sus piezas (muebles × piezas por mueble) y después la del
  mueble (`siguiente_paso_revision_final`, columnas `siguiente_parte*` de `rechazos_revision_final`).
- **Cobro** (`verificado_produccion_variante`, `aprobado_calidad_variante`): un paso del mueble cuenta lo suyo;
  los de las partes se juntan por proceso y vez (`vez_paso_ruta`) y cuentan la parte más atrasada entre las
  que llevan ese proceso esa vez (`cobertura_partes_vez`). Si un mueble se reparte entre planta y maquilador,
  lo liberado para cobrar queda en 0 hasta la fase 3 (cobro por partes).
- Asignar: al abrir el mueble en el panel sale la **tabla del despiece**: una fila por parte y una del
  "Mueble completo", una columna por proceso (`columnasMueble`; "—" si esa ruta no lo lleva), con lo
  entregado de cada paso, su "+" y el botón "Ruta" de cada fila. En la fila del mueble, con despiece, hay
  **un anillo por proceso** (`avanceColumna`: las partes que lo llevan, ponderadas por su %, y el mueble
  completo si también lo lleva). El mueble completo de un mueble con partes **no lleva Barniz** hasta
  demostrar lo contrario (solo pantalla: `editar-ruta.tsx` no lo ofrece; uno que ya lo tenga lo conserva). `AsignarForm` pregunta
  "¿Qué se asigna?" (una parte o el mueble completo) y luego el paso de esa ruta; una parte va en piezas
  (`crear_asignacion_produccion` con `p_parte_id`; `crear_asignaciones_por_partes` ya no se usa). La parte sale en `etiquetaProceso`
  ("Armado · Base de metal") y `textoAvanceAsignacion` da "5/39 PZA" con la unidad de la parte.
- **Bloqueo** (`guardar_despiece_produccion`): una parte con asignaciones vigentes no se quita ni baja su
  cantidad por mueble; agregar partes o subir cantidades sí. Al volver a la sugerencia, la parte se
  reconoce por su componente del PM. El retrabajo hereda la parte (`trg_paso_de_retrabajo`).
- **El despiece se usa para asignar** (migración `despiece_porcentaje_obligatorio`): un mueble con
  componentes vigentes en el PM no se asigna sin despiece guardado (`requiere_despiece`; en el panel sale
  "Hacer despiece" en lugar del "+"); los muebles sin componentes se asignan completos. Con despiece, el
  mueble completo se asigna solo en los pasos de su propia ruta. Cada parte vale un
  **% del mueble** en partes iguales (`partes_despiece.porcentaje`): no se captura, el editor lo calcula
  solo al guardar (`repartirPorcentajes`); la base acepta un % por línea que sume 100. Solo es visual (los
  anillos por proceso): el cobro y la revisión final siguen contando un mueble cuando todas sus partes.
- **Encuadre** (`encuadreMueble` en `flujo-mueble.ts`, solo pantalla): muebles completos = lo que alcanza la
  parte más atrasada, con lo entregado en el último paso de la ruta de cada parte (piezas ÷ piezas por mueble,
  hacia abajo). También da, por parte, sus piezas terminadas, los muebles que alcanza y lo que le falta
  para llegar a la más adelantada (20 tablas de 3 = 6 muebles → al herraje le faltan 6). En pantalla solo
  sale "0/23 completos" junto a la cantidad del mueble en el panel; el resto queda como lógica.
- **Dividir y entregar por partes** (migración `entrega_por_partes`, 5 nov 2026): en el editor, "Dividir en partes"
  separa una línea ("Puerta con marco" → Puerta y Marco; `sugerirPartes`/`dividirLinea` en `despiece.ts`; las
  nuevas no se ligan al componente del PM y no se divide una ya asignada). El mueble sigue asignándose completo con
  una sola ruta, pero **la entrega** de un mueble con despiece puede ser "Por partes" (`registrar-entrega.tsx`,
  `partes` en `POST /api/produccion/entregas`): `registrar_entrega_partes` guarda las piezas por parte
  (`entregas_partes_produccion`) y, cuando la parte más atrasada alcanza para más muebles que los ya entregados,
  registra sola la entrega del mueble completo (`registrar_entrega_produccion`) por la diferencia; Calidad y cobro
  siguen contando muebles. No aplica a asignaciones de una parte ni a muebles de antes con ruta por parte
  (`partesParaEntrega`, `src/lib/produccion/entregas-partes.ts`). Anular esa entrega del mueble no devuelve las piezas.
  **Procesos por parte** (migración `procesos_por_parte`, aplicada el 5 nov 2026): cada línea del
  despiece dice por qué procesos NO pasa (`partes_despiece.procesos_omitidos`, `procesos_omitidos` en la línea; vacío =
  todos, lo normal; "Pasa por" en el editor, nunca todos omitidos; muestra los procesos de Madera y de Metal a todos, en dos grupos, porque un mueble puede llevar las dos). La entrega por partes de una asignación (que es
  de un proceso) solo ofrece las partes que llevan ese proceso y los muebles completos se cuentan con ellas: el Barniz
  de la puerta no espera al marco si el marco no lleva Barniz.
  **Asignar por partes** (migración `asignar_por_partes`, aplicada el 5 nov 2026; interruptor por mueble,
  `rutas_produccion.por_partes`): por omisión el mueble se asigna completo con una sola ruta. En un mueble con
  despiece, "Asignar por partes" (pie del detalle, `asignar-por-partes.tsx`, `activar_asignacion_por_partes`) retira la
  ruta del mueble (sin asignaciones completas vigentes) y da a cada parte la suya: los procesos de la ruta del mueble
  menos los que omite ("Pasa por"). Entonces cada parte se asigna y entrega en sus piezas (`crear_asignacion_produccion`
  con `p_parte_id`, el "+" de la tabla y "Asignar partes"), y el mueble cuenta completo cuando la parte más atrasada
  termina su último paso (lo de "Despiece por partes" de arriba). "Volver al mueble completo" solo si ninguna parte tiene
  asignaciones vigentes. Sin la migración aplicada la lectura sigue (`leerRutas` tolera que falte la columna) y todo va
  por mueble completo. Con el interruptor encendido no aplica la entrega parcial por partes de arriba: sus partes tienen
  asignaciones propias.
- **Calidad revisa las partes y se cobran** (migraciones `calidad_revisa_partes` y `cobro_por_partes`, 6 nov
  2026): cada renglón de piezas de una entrega por partes es una entrega que Calidad aprueba o no (vista
  `lotes_partes_calidad`, `evaluar_entrega_parte_calidad`; en pantalla, `conLotesDePartes` de
  `src/lib/calidad/lotes-partes-db.ts` las junta con los lotes). La entrega del mueble que la base junta con
  esas piezas (`entregas_produccion.desde_partes`) no se evalúa directo: la aprueba
  `aprobar_mueble_desde_partes` cuando la parte más atrasada alcanza en piezas aprobadas. Lo no aprobado de
  una parte se vuelve a entregar en la misma asignación. Cobro: `aprobado_calidad_variante` da una fila por
  parte del despiece propio (lo aprobado de sus piezas o el mueble × piezas por mueble) y el tope de Calidad ya
  no exime a las partes. En "Rechazos de Calidad" sale "Partes por volver a entregar" (`partes-rechazadas.ts`).
- **Procesos en anillos** (pedido de Calidad, solo pantalla): un mueble con entregas se ve como su ruta en
  anillos, igual que en el panel de Producción (Armado → Barniz → …): cada anillo se llena con lo aprobado contra la
  cantidad del mueble (verde), lo por revisar (ámbar, con su número) y lo que está en retrabajo (rosa); al tocarlo
  salen sus folios (el historial). Debajo, un "Revisar Armado: 1 PZA del …" por entrega pendiente; el asistente dice
  "Revisar Armado" y muestra la ruta con ese proceso marcado. Ya no se suman piezas de procesos distintos. Lógica en
  `src/lib/calidad/pista-procesos.ts`, pantalla en `src/app/calidad/pista-procesos.tsx`.
