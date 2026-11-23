# D-025 C2.2 · Diseño por excepciones · Criterios para GO humano

**Situación:** Sil describió T1 con 400 columnas y solo 4 identificadores que quiere tratar; rechaza revisar y confirmar 400 veces. Se sustituye la propuesta C2.1 de revisión guiada por tabla de trabajo **priorizada y en bloque**. Autoridad visual V3 (catálogo `DESIGN.md`), motor V4 intacto, KairOS DIA fase Diseño M sensible.

1. La entrada muestra primero las **columnas prioritarias** (propuestas de identificadores y señales de riesgo), no un listado de 400 pendientes sin contexto. Indicadores: total, transformaciones propuestas, dudas, acciones elegidas. Señales y clasificación deben proceder del motor real, no del nombre ficticio de esta maqueta.
2. Cada encabezado tiene una muestra de sus filas visibles *localmente*, oculta por defecto si puede identificar. Se puede inspeccionar todo el archivo **por páginas/virtualización**, no dibujar miles de filas/columnas a la vez, sin enviarlas a red, logs, analíticas ni almacenamiento accidental.
3. Buscador, filtros (prioritarias, identificadores, revisar riesgo, todas, modificadas), selección múltiple por página y acción masiva **solo entre tratamientos admitidos por V4**; mostrar cuántas columnas quedarán afectadas antes de confirmar cualquier aplicación.
4. Editar el tratamiento de una columna individual no obliga a examinar las otras 399. Cualquier valor desconocido o incompatible permanece pendiente del Privacy Gate y se explica sin convertirlo automáticamente en KEEP.
5. El usuario ve claramente qué columnas se **eliminarán**, cuáles se **seudonimizarán**, cuáles requieren revisión textual y cuáles siguen **sin transformación manual**. «Sin transformación propuesta» nunca significa «seguro», «no sensible», «anónimo» ni aprobación implícita de las 394 restantes.
6. Las decisiones de `ID_ESTUDIO`, `Visita_Num`, fechas, texto libre, clasificación, política y rol del paciente siguen bajo **las autoridades canónicas de V4**. El diseño no puede permitir una columna ID paciente como rol de fecha ni saltarse la revisión de observaciones.
7. Antes de continuar, V4 evalúa el **conjunto**, riesgos combinatorios/cuasi-identificadores, decisiones abiertas y policy; no hay exportación Safe/Confidential si el gate falla. Se informa del bloqueo sin exigir 400 aceptaciones irrelevantes, pero **la viabilidad de pasar con columnas sin acción** requiere diseño y tests de dominio independientes.
8. E2E con CSV/XLSX **sintético** de 400 columnas, identificadores, fechas, diagnósticos poco comunes y texto libre, incluyendo combinaciones reidentificadoras y caso adversarial; pruebas de rendimiento con miles de filas, teclado y móvil 320/375.
9. El diseño se valida por Sil; **ningún cambio de React/dominio/Privacy Gate, push, PR, merge ni deploy** sin GO explícito. Prevalecen KairOS, AGENTS y DESIGN; no se manipula el Excel que Sil utilizó.

## Estado y límites actuales

Mock HTML local `index.html` con 400 columnas/120 filas sintéticas, paginación 50 y 20, QA Chromium 1440/375/320; no procesa archivos, no certifica anonimización. Propuesta C2.1 secuencial `d1ced77` permanece histórica, sin modificar. React real C2 `afb969f` intacto. Sil ha validado la **dirección de trabajo por excepciones**, no estas decisiones de dominio ni el rediseño final.
