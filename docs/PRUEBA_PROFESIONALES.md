# Prueba con profesionales · REC-12

Usar la [versión publicada](CIERRE_V4.md) e identificar el commit servido. El [guion de noviembre](evidence/issue92-r11-semantic-20261122/ACEPTACION_HUMANA_GHP.md) conserva la referencia histórica a RC1. Este protocolo comprueba la versión actual. **Pendiente de ejecución humana.**

## Preparación

Propuesta inicial de 5 a 10 personas con distinta soltura digital y experiencia con tablas. Sesión individual voluntaria. Pedir permiso para anotar acciones de forma anónima. No grabar. Facilitar solo el paquete de participante, nunca el solucionario. Abrir la aplicación sin trabajo previo y usar exclusivamente los ejemplos ficticios. Nadie envía archivos, ni siquiera a una IA. Interrumpir si aparecen datos reales.

Primero observar en silencio. Preguntar «¿Qué intentarías ahora?» antes de dar una pista. Registrar la primera ayuda y distinguir resolución autónoma, asistida, bloqueo y tarea sin observar. Una demostración posterior no cuenta como éxito autónomo.

## Tres recorridos

1. **Texto, G-HP4/5/6/7/10.** Seis párrafos, referencia de 24 detecciones en cuatro familias. Desde crear el trabajo hasta ver el resultado contar acciones, transiciones y ayudas. Observar aceptar, modificar, conservar temporalmente un identificador ficticio, revertirlo y marcar manualmente una expresión. Verificar que persisten las demás decisiones. Comparar con `e2e/review-productivity.spec.ts`.
2. **Tabla, G-HP1/3/4/5/7.** Tres visitas, dos personas, 32 columnas. Identificar las filas vinculadas por NHC, distinguir episodio y paciente, justificar qué conservar y revisar los textos libres. Anotar pendientes reales. Repetir selección, corrección y navegación en escritorio y a 375 px. La prueba automatizada `e2e/rec12-r6-structured-mobile.spec.ts` usa otra fila y espera 21 pendientes. Si hay menos de 19, usar la tabla de control de ese test para observar densidad y registrar ambos resultados por separado.
3. **Lote, G-HP4/6/8/9/10.** Observar el estado bloqueado y el preparado. Preguntar «¿Qué falta? ¿Qué elegirías para compartir y qué guardarías aparte? ¿Por qué?». Pedir respuesta antes de explicar las etiquetas. De 12 entradas hay diez TXT legibles, un PDF dañado y otro sin texto extraíble. Comprobar el recuento y la exclusión explícita, ausencia de DNI en el resultado protegido y contenido del ZIP y del consolidado. Identificar originales o correspondencias en la salida confidencial, cancelar su confirmación. Referencias en `e2e/rec87-batch-result.spec.ts` y `e2e/rec05-result.spec.ts`.

## Registro y decisión

Por sesión anotar código, fecha, versión, observador codificado, dispositivo, navegador, experiencia, tarea, resultado, acciones, transiciones, ayudas, dudas y recuperación. Borrar cada trabajo y eliminar copias, descargas y contenido del portapapeles al terminar.

Detener ante riesgo de divulgación o pérdida silenciosa. Registrar por separado error técnico reproducible y confusión. Un solo caso de confusión entre salidas impide dar por demostrada la comprensión autónoma hasta revisarlo. Documentar tareas no observadas. No imponer umbrales de clics ni tiempos. Presentar en #92 solo totales por tarea, situaciones recurrentes, riesgo y decisión motivada. Mantener #93 abierto hasta resolver #92 e integrar la documentación. No publicar fichas individuales.
