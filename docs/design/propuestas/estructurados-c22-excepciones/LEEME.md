# C2.2 · Preparación rápida de Excel por excepciones

Abre `index.html` en el navegador desde la carpeta descargada. El HTML contiene **400 nombres de columnas ficticias y 120 filas sintéticas por columna**, sin cargar datos reales ni ejecutar transformaciones. No comunica datos ni ofrece descargas.

**Recorrido recomendado:** la pantalla arranca con «Prioritarias (6)» — cuatro posibles identificadores y dos señales que conviene revisar, no las 400 columnas. Marca los cuatro posibles identificadores, elige «Eliminar» y pulsa «Aplicar». El contador de transformaciones cambia de 0 a 4; también puedes seleccionar una columna individual y elegir Seudonimizar. Usa «Revisar riesgo» para las otras dos, «Todas (400)» para la tabla completa, el buscador y «Modificadas» para comprobar qué marcaste. Selecciona «DNI» y pulsa «Mostrar valores ficticios»; cambia las páginas de muestra con «Más filas» hasta la fila 120. Abre «Plan de transformaciones»: mantiene el **Privacy Gate no autorizado**.

**Qué demuestra:** un T1 con 400 columnas no obliga a 400 clics; las decisiones visibles se concentran en identificadores y excepciones. «Sin propuesta automática» **no equivale a seguro, anónimo ni conservación autorizada**. El conjunto requiere evaluación V4 adicional. Las cabeceras, señales, acciones y ejemplos son diseñados, no inferidos realmente del contenido ni generados por V4.

**Limitación deliberada:** se muestran 20 filas por página y 50 columnas por página para evitar congelar el navegador, incluso cuando el archivo real tenga muchas más filas. Los identificadores se ocultan por defecto y cualquier visualización de datos reales debe hacerse localmente en el producto. La implementación deberá respetar las restricciones de acciones permitidas según la política/clase, no asumir que cualquier combinación del selector ilustrativo es válida.

Estado: propuesta visual pendiente de aceptación de Sil; no integra V4, no modifica React ni autoriza push/PR/merge/deploy. Las fuentes originales no se incluyen en el ZIP; las capturas incorporan el estilo efectivo. Consulta `CRITERIOS_C22.md`.
