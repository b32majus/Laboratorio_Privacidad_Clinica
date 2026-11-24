# D-025 · C2.3 Revisión de pendientes por grupos (prototipo visual)

**Estado: diseño interactivo para revisión de Sil, NO implementación React/V4, NO exportación.**
Fecha: 24/11/2026. Diseño basado en C2.2 aprobado por Sil y tokens/jerarquía V3 de `DESIGN.md`. Se ha reutilizado **sin modificarlo** el mock C2.2: `../estructurados-c22-excepciones/index.html`. El C2.3 de esta carpeta es una copia **extendida** con un único panel nuevo insertado entre la tabla C2.2 y el plan de transformaciones.

## Ruta para Sil

La copia de presentación está servida en el **mismo servidor de vista previa C2.2 del VPS**: `http://127.0.0.1:43551/propuesta-c23/index.html`. En el navegador Windows de Sil, con su túnel local 43552 → VPS 43551: `http://127.0.0.1:43552/propuesta-c23/index.html`. No es una nueva instancia ni requiere cambiar el puerto o el túnel. Sirve archivos estáticos de solo lectura alojados temporalmente bajo `dist/propuesta-c23/` del worktree C2.2 (ignorados por Git). **Su ejecución no toca la aplicación React existente ni los datos de la sesión anterior.**

## Qué diseñamos visualmente

1. **C2.2 intacta** encima (identificación única de paciente, prefijo y Visita_Num, tabla por excepciones, inspector, selección múltiple); **C2.3 debajo** como paso complementario.
2. **Familias candidatas y trazables** por encabezado común, no inferencia clínica: `NAD_*` (100), `NAT_*` (80), y otras 220 sin familia. El prototipo contiene 400 columnas y 120 filas **inventadas**; no procesa el T1 real de 497 columnas/40 filas de Sil. No se usan datos clínicos reales.
3. **Excepciones apartadas automáticamente en la ilustración**: tres por familia (fecha, identificador, texto libre). No se pueden incluir en «Seleccionar candidatas» sin resolverlas; lista y motivo visibles en desplegable. El producto real necesitará además señales por contenido y tipos anómalos que no pueden deducirse del prefijo.
4. La decisión humana de **clase** se hace después de «Seleccionar candidatas», seleccionar categoría y marcar confirmación explícita. Vista previa del **efecto de la matriz V4**: sensible/no sensible → conservar (con advertencia de riesgo); cuasi-identificador → puede seguir pendiente de un tratamiento válido. No se introduce `KEEP` automático ni aprobación en bloque de columnas desconocidas.
5. El ejemplo muestra y mantiene contadores separados: 396 columnas que no son identificadores ya detectados, 174 candidatas de las familias sin excepciones, y 0 clasificadas al inicio. Confirmar NAD sensible pasa a 97 clasificadas y 299 pendientes **solo dentro de la simulación**. Confirmar NAT parcial puede deshacerse sin perder la decisión de NAD. «Otras columnas» no ofrece clasificación general indiscriminada.
6. Una muestra ficticia aparece **solo cuando se pulsa una columna**, se oculta al cambiar de familia; tabla limitada a 12 filas por página y área con scroll interno, no renderiza 400 encabezados simultáneamente. No hay red externa, telemetría, persistencia ni descargas.
7. **Resultado siempre bloqueado** en la maqueta. Separación explícita entre decisiones/transformaciones de V4 y evaluación **aún no implementada** de singularidad y riesgo de reidentificación por combinaciones, fechas, datos raros y texto libre. Clasificar «Sensible» no demuestra anonimización.

## Archivos

- `index.html`: copia extendida del diseño C2.2, con seis excepciones inventadas entre dos familias.
- `panel.html`: sección nueva en HTML, fuente para reinserción si se modifica el mock.
- `c23.css`: estilos de C2.3, sin fuentes nuevas ni imágenes ni dependencias.
- `c23.js`: interacciones **ficticias en memoria**, no autoridad clínica ni V4.
- `qa.cjs`: comprobaciones DOM, seguridad superficial y recorrido de diseño.
- `qa-results.json` y `screenshots/`: evidencia visual y funcional con datos ficticios.

## Comprobaciones completadas

**12 tamaños 320–1440 px PASS**, sin scroll horizontal global ni elementos del panel fuera de viewport. **Tres recorridos completos** (1440/375/320): selección explícita de 97 columnas NAD, confirmación Sensible, cambio de familia, exclusión individual en NAT, confirmación Cuasi de 76, reversión de NAT preservando NAD, ocultación de muestras, gate visualmente bloqueado. Ningún error JS, descarga ni solicitud externa. Vía HTTP servido bajo VPS 43551 en los mismos tres anchos: PASS.

## Próximo paso y fronteras

Sil valida el **diseño visual y funcional del panel**, sin volver a aprobar C2.2. Si lo aprueba, preparar **contrato RED** y encargo **KairOS DIA M sensible, OpenCode directo**, con operación `overrideColumnClass` atómica para grupos, validación contra conflictos reales y pruebas adversariales. **La evaluación de riesgo agregado necesita definición y aprobación propias**; no inventar k-anonymity ni abrir exportación a partir del prototipo. No push, PR, merge, deploy, modificación del motor ni datos reales.
