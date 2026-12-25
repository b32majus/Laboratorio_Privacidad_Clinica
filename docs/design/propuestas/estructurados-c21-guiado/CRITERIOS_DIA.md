# D-025 C2.1 · Criterios de aceptación para revisión humana

**Protocolo propuesto:** KairOS DIA, tamaño M/sensible, fase actual **DISEÑAR**. Base actual C2 React `afb969f` y autoridad visual `DESIGN.md`, V3 SHA `331bcaf4`. Diseño conceptual aceptado por Sil, **criterios concretos pendientes de GO**. El producto real debe conservar V4 como autoridad de clasificación, tratamientos, identidad, fechas y Privacy Gate.

1. Tras leer un Excel/CSV, se ve cuántas columnas requieren intervención y una explicación clara de por qué, sin mostrar valores clínicos en esta vista.
2. La tarea principal es **revisar una columna cada vez**, con dos decisiones diferenciadas: qué contiene (clasificación) y qué debe ocurrir con los datos (acción efectiva permitida).
3. **Confirmar columna y siguiente** solo funciona cuando la combinación es válida conforme al motor V4, nunca por marcar un botón o cambiar un texto visual. Al confirmar se actualiza el progreso, sin autoaceptar otras columnas.
4. **Dejar pendiente y seguir** no modifica clasificación, tratamiento ni estado canónico; volver, corregir o deshacer una elección está permitido, manteniendo trazabilidad de decisión.
5. **Preparada por regla**, **Confirmada por ti** y **Pendiente** son estados distintos. Si una regla V4 ya resuelve una columna, no se atribuye la revisión al humano.
6. Los **roles de fecha** se proponen solo en columnas candidatas; existe una entrada explícita avanzada para una fecha legítima que el detector no reconoció. Nunca asignar fecha a una columna identificadora del paciente. Si llega una combinación contradictoria, bloquear y explicar, no corregir en silencio.
7. La revisión de narrativas («Revisar el texto de las celdas») usa exclusivamente la vía canónica `process-as-text` de V4; no convierte Unknown en Keep ni permite pasar sin el revisor de texto correspondiente.
8. La tabla de columnas permanece como **resumen secundario y navegación**, con filtros y estado accesible; no se duplican motores ni decisiones por fila. Soporte de escritorio y móvil, teclado/foco y mensajes sin depender solo del color.
9. Cuando no haya pendientes de columnas se informa de ello, **pero no de que Safe ya es exportable**: solo lo determina el Privacy Gate con las comprobaciones originales y la separación Safe/Confidential. E2E con XLSX/CSV sintéticos y cabeceras clínicas no reconocidas, fechas contradictorias y revisiones incompletas.

**Estado:** propuesta HTML validada técnicamente como simulación, sin ejecución clínica. No sustituye auditoría DIA ni aceptación humana de React real.
