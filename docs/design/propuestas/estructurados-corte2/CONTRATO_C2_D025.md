# D-025 · Corte 2: datos estructurados · contrato de propuesta

**Estado 23/11/2026:** PROPUESTA VISUAL NO APROBADA. No modificar todavía el código productivo de V4 ni declarar aceptación humana. Autoridad estética V3 SHA `331bcaf4`; motor/seguridad de V4 RC1 `9694e76`; primera experiencia React D-025 `c95aaff`.

## Fuentes verificadas

- V3: `batch-structured-legacy.html`, `css/batch.css`, `js/batch-structured/`. Secuencia real: carga → configuración → resultado. Selector de paciente, comparativa de columna/muestra/tipo/acción, opción de `Visita_Num`, prefijo y salida con correspondencias separadas.
- V3 capturada: `docs/design/reference-v3/screenshots/estructurados-vacio-1440.png`, `estructurados-configuracion-1440.png` y 375 px en el atlas. Resultado V3 no capturado; **no afirmar** que estaba validado.
- V4: `app-v4/src/structured/StructuredConfigureWorkspace.tsx` y `configuration.ts`, `output-options.ts`, `patient-id.ts`, `transformed-dataset.ts` y `structured-export.test.tsx`. Composición actual: resumen, inspector de columna, autoridad única de paciente, comparativa, opciones de salida; las clases y acciones se devuelven a estado canónico mediante callbacks.
- Norma actual: `/srv/kairos-lab/proyectos/laboratorio-privacidad/DESIGN.md`. Ninguna estética nueva sustituye V3 sin justificación.

## Diseño propuesto — `index.html`

Maqueta offline navegable y **no clínica**, con 32 encabezados ficticios y 19 pendientes simulados. Tres vistas: carga con elección de política, configuración, y ejemplo visual de Resultado Safe/Confidential. Nunca lee archivos ni transforma datos; todas las descargas deshabilitadas. La resolución de pendientes es simulada y NO reproduce todas las reglas de elegibilidad del motor V4.

La visualización conserva tipografías, colores, fondos, paso numerado, paneles y botones de `batch.css` V3. Para incorporar V4, la tabla presenta **Columna / Clasificación / Tratamiento / Estado**, con inspector de la columna seleccionada a la derecha (escritorio) y por encima de la tabla (móvil). Las muestras de celdas y valores de pacientes no se muestran: diferencia obligatoria por privacidad. Estructurado V3 utilizaba selectores dentro de filas; V4 requiere explícitamente un inspector canónico, así que esta solución es **una propuesta pendiente de validación humana**, no una reproducción exacta ya aprobada.

## Criterios de aceptación propuestos para React (DIA/Metis a decidir al iniciar)

1. Entrada con CSV/XLS/XLSX y cuatro políticas **seleccionadas antes del Job**, usando el loader seguro local V4. Errores, hojas múltiples y fila de encabezado se resuelven explícitamente, sin elección arbitraria.
2. Mostrar las 32 columnas del corpus sintético en orden, distinguiendo índice de columna incluso si hay cabeceras duplicadas o vacías, con comparación de **clasificación vigente, tratamiento efectivo, estado/pending**. No mostrar valores de celdas de pacientes.
3. Una sola selección de columna activa/inspector real; controles llaman a los callbacks canónicos V4; filtro de pendientes NO cambia ninguna decisión de dominio ni marca ninguna fila por sí solo.
4. Identificador de paciente único y visible; `ID_ESTUDIO` coherente para filas de una misma persona y `Visita_Num` opcional con validación del prefijo. Ni el inspector ni el diseño crean autoridades paralelas.
5. Unknown requiere decisión y bloqueo de salida; cualquier quasi-ID ambiguo, acción no permitida, rol de fecha o identificador conservado impide declarar salida Safe lista por apariencia o por simplificación del estado. No reintroducir KEEP por defecto de V3.
6. Si existe una columna `process-as-text`, mantener el paso de revisión de celdas que V4 ya exige; de lo contrario, omitirlo sin pantalla vacía. Las cancelaciones y cambios de política invalidan los resultados cuando corresponda.
7. Resultado Safe y Confidential separados, con confirmación restringida para Confidential; exports CSV/XLSX con formato legible y correspondencias nunca en Safe. Las descargas no se habilitan por estado visual, solo por el Privacy Gate canónico.
8. Escritorio 1440×900 y móvil 375×800: inspector localizable antes de desplazarse por 32 filas en móvil, scroll de tabla **interno**, sin scroll horizontal de página ni acciones ocultas; teclado/foco, textos de estado y colores no exclusivos.
9. Test E2E compuesto con **32 columnas, 19 propuestas que requieren decisión**, varias visitas de un mismo paciente, desconocidos, fechas, casos ambiguos y fallo de lectura; usar solo datos sintéticos. Auditoría independiente del cambio y aceptación de Sil antes de integración/publicación.
10. Comparación visual de V3 y React: conservar lo viable con captura lado a lado; cada desviación por V4, privacidad o accesibilidad debe figurar con motivo y aprobación humana. Sin nuevos patrones estéticos arbitrarios.

## Decisiones que aún pertenecen a Sil

- Jerarquía final: tabla V3 dominante + inspector V4; comprobar si se siente más clara que la vista actual R6.
- En móvil: inspector arriba y tabla desplazable; comprobar si basta o requiere navegación tipo pestañas V3/React.
- Distribución final de opciones de ID/visitas y Safe/Confidential; el protocolo técnico no autoriza despliegue con solo aprobar la maqueta.
- La marca Sophilux/SanitarIA queda fuera de este corte; reutilizar encabezado aprobado hasta decisión nueva.

## Estado y evidencias

- Propuesta: `docs/design/propuestas/estructurados-corte2/index.html`.
- Screenshots: `screenshots/config-1440.png`, `config-375.png`, `resultado-1440.png`, `resultado-375.png`.
- Playwright offline de propuesta: 32 filas, 19 pendientes; cambiar clasificación reduce a 18 en la simulación, filtro muestra 18, exportaciones inhabilitadas, 0 excepciones JS, 0 peticiones externas, 0 scroll horizontal a 1440/375.
- **No se han ejecutado tests de integración React en este corte**, puesto que aún es una propuesta HTML aislada.
- Prohibido tocar PR #141, producción, motor V4, enlaces del VPS, sesiones Herdr ajenas o material de pacientes reales sin autorización.
