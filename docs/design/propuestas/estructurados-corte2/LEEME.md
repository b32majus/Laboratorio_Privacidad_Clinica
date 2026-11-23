# Revisión visual de datos estructurados (Corte 2)

Abre `index.html` desde el navegador (también offline). Pulsa **Explorar ejemplo sintético de 32 columnas**. En la configuración selecciona `ID_PACIENTE_ORIGEN`, cambia el **Prefijo del ID_ESTUDIO** (`PAC` por defecto; prueba `HS1`), activa o desactiva **Visita_Num**, abre las ayudas de **Clasificación** y **Tratamiento**, cambia una clasificación y filtra **Solo pendientes**. El botón **Ver propuesta de Resultado**, colocado **antes de la tabla de 32 filas y también debajo**, abre la vista simulada incluso cuando haya pendientes. El botón superior **Reiniciar muestra** restablece todo.

Esta es una **maqueta interactiva**: no carga documentos, no procesa datos, no exporta ni modifica ningún trabajo real. Solo utiliza encabezados ficticios de columnas y estados simulados. La fuente de verdad para clasificación, identificación longitudinal, Safe/Confidential y bloqueo seguirá siendo el núcleo V4 cuando se implemente en React.

Las capturas dentro de `screenshots/` están hechas con las fuentes locales originales de V3 en el VPS. En una copia ZIP descargada sin esas fuentes, el HTML utilizará las fuentes de respaldo del navegador; **para evaluar fidelidad tipográfica usa las capturas**. No se incluyen ni se redistribuyen archivos de fuentes.

Criterios y diferencias por privacidad: `CONTRATO_C2_D025.md`. Esta propuesta no está aprobada aún por Sil ni modifica PR #141 o producción.
