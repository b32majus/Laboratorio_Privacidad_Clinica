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

## Ajuste de propuesta por feedback de Sil (23/11/2026; aún sin GO de React)

La revisión humana detectó cuatro ambigüedades reales de la **maqueta**: el prefijo PAC parecía pertenecer a la numeración de visitas; parecía editable pero estaba deshabilitado; faltaba comprender las clases y los tratamientos; y «Ver Resultado» quedaba debajo de una tabla de 32 filas, aunque la vista simulada sí existía. Se corrigen **solo en la maqueta**:

1. **Vinculación del paciente:** texto exacto «Columna que identifica al paciente en el archivo original». La selección es explícita; ninguna cabecera se elige automáticamente. Sin selección no se puede generar una secuencia por paciente.
2. **Identificador de estudio generado:** texto «Prefijo del ID_ESTUDIO», entrada realmente editable con el comportamiento definido en V4 `structured/output-options.ts`: defecto `PAC`; blanco = `PAC`; letras/dígitos y primera letra alfabética, máximo 10 caracteres; fallo visible para inválidos. Ejemplos `PAC_001`, `PAC_002`. La misma persona conserva el mismo ID **dentro de ese trabajo**, no entre trabajos.
3. **Numeración por fila del mismo paciente:** texto «Añadir columna Visita_Num» con `checkbox` habilitado solo cuando hay identificador de paciente; `1,2,3...` siguen **orden de filas**, no cronología inferida a partir de fechas. Ejemplo `PAC_001 · Visita 1`, `PAC_001 · Visita 2`, `PAC_002 · Visita 1`. El ejemplo se actualiza si Sil cambia prefijo o marca/desmarca visitas.
4. **Inspector contextual:** «Clasificación de la columna» y «Tratamiento de la columna» con microayuda por valor elegido y detalles desplegables `¿Qué significa cada clasificación?` y `¿Qué hace cada tratamiento?`. Incluyen identificador, cuasi-identificador, sensible, no sensible, desconocido; eliminar, seudonimizar, conservar, procesar como texto y pendiente; acciones derivadas de ID de estudio y fechas solo como explicaciones de V4. La demostración deshabilita escoger Conservar cuando es desconocido o identificador y presenta el bloqueo derivado como tal. Estas ayudas no sustituyen la lista real de acciones permitidas de V4.
5. **Resultado accesible:** CTA «Ver propuesta de Resultado» al principio del bloque de configuración y después de la tabla. Siempre muestra una **previsualización**, incluso si hay pendientes, con Safe/Confidential visualmente separados y todas las descargas inhabilitadas. No equivale a superar el Privacy Gate ni a que exista un archivo procesado.
6. **Ejemplos prudentes:** las columnas clínicas que aparecen sin pendientes en este ejemplo ficticio se muestran como Sensibles, no como «No sensible» por automatismo del prototipo. Son estados ilustrativos, **no clasificación ni dictamen de riesgo del motor V4**.

## Ajuste de claridad C2 tras segundo feedback de Sil

- **ID_ESTUDIO no es una acción seleccionable:** se retira `Generar ID_ESTUDIO (derivado de V4)` del `select` de tratamiento. Al seleccionar la columna identificadora, se ve en el inspector un dato **derivado, de solo lectura**, con explicación de su origen. La autoridad canónica sigue en `patient-id.ts` + `study-id.ts`.
- **Procesar como texto es lenguaje técnico interno:** la interfaz de propuesta dice **«Revisar el texto de las celdas»**. La ayuda concreta que una columna `COMENTARIOS` o `OBSERVACIONES` puede contener nombres y fechas dentro del texto narrativo y debe pasar por revisión explícita antes de Safe. La maqueta ofrece esta vía solo para nombres de columnas narrativas ficticias; **no autoriza limitar los tratamientos reales por nombre de columna** en React: los permisos los decide `configuration.ts`/V4.
- **Resultado independiente por fallo repetido de acceso humano:** además de los enlaces en carga/configuración/paso 3 se incluye **`resultado.html`** en el paquete, abierto directamente por `file://` sin depender de JavaScript o del estado de carga. Los enlaces de vuelta permiten reabrir Configuración. Safe y Confidential son vistas ficticias sin descargas habilitadas; **el ejemplo PAC es estático** en la página independiente, no es la ejecución real de prefijos seleccionados.
- **Estado:** Sil considera bien el resto de la maqueta; no significa GO formal para implementación React, privacidad o publicación. Esta corrección es solo propuesta de diseño.
- QA Playwright 1440/375: enlace Resultado desde Cargar, paso 3 y botones superior/inferior, archivo independiente abierto sin entrar en Configuración, navegación inversa, ausencia de `option[value=study-id]`, texto libre contextual, tratamiento bloqueado para desconocidos, 32 columnas/19 pendientes, sin red/JS/overflow y descargas deshabilitadas.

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
- Capturas Playwright: `screenshots/carga-*`, `config-*`, `ayudas-*`, `resultado-*`, tanto a 1440 como a 375 px (8 PNG en total).
- QA offline `qa.cjs` / `qa-resultado.json`: 32 filas, 19 pendientes; dos cambios explícitos en el recorrido nuevo reducen a 17; filtro 17; prefijo editable (`HS1`→`HS1_001`) con validación y fallback; Visita_Num sólo con ID de paciente; ayuda contextual accesible; tratamiento ID_ESTUDIO solo lectura fuera del desplegable; texto narrativo explicado; Resultado autónomo probado desde Inicio, Configuración y acceso directo, incluso con pendientes; todas las exportaciones inhabilitadas, 0 JS/red/scroll horizontal a 1440/375.
- **No se han ejecutado tests de integración React en este corte**, puesto que aún es una propuesta HTML aislada.
- Prohibido tocar PR #141, producción, motor V4, enlaces del VPS, sesiones Herdr ajenas o material de pacientes reales sin autorización.
