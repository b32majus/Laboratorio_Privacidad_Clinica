# Revisión visual de datos estructurados (Corte 2)

Abre `index.html` desde el navegador (también offline). Pulsa **Explorar ejemplo sintético de 32 columnas**. En la configuración selecciona `ID_PACIENTE_ORIGEN`, cambia el **Prefijo del ID_ESTUDIO** (`PAC` por defecto; prueba `HS1`), activa o desactiva **Visita_Num**, abre las ayudas de **Clasificación** y **Tratamiento**, cambia una clasificación y filtra **Solo pendientes**. El enlace **Abrir la vista de Resultado**, colocado **antes de la tabla y también debajo**, abre el archivo independiente `resultado.html`, incluso cuando haya pendientes. También puedes **abrir directamente `resultado.html` desde la carpeta descomprimida**, sin entrar antes en la configuración. El enlace vuelve a `index.html#config` para revisar columnas. Es una muestra estática con códigos ficticios `PAC_001` / `PAC_002`, no un resultado procesado de tus cambios. El botón superior **Reiniciar muestra** restablece todo.

Esta es una **maqueta interactiva**: no carga documentos, no procesa datos, no exporta ni modifica ningún trabajo real. Solo utiliza encabezados ficticios de columnas y estados simulados. La fuente de verdad para clasificación, identificación longitudinal, Safe/Confidential y bloqueo seguirá siendo el núcleo V4 cuando se implemente en React.

En el inspector, **ID_ESTUDIO no aparece como opción de tratamiento**: si se escoge la columna identificadora, se presenta únicamente como resultado derivado y no como acción elegible. **Revisar el texto de las celdas** explica la vía que utiliza V4 para comentarios u observaciones; se ilustra solo en columnas narrativas, y la clasificación real sigue siendo responsabilidad de V4.

Las capturas dentro de `screenshots/` están hechas con las fuentes locales originales de V3 en el VPS. En una copia ZIP descargada sin esas fuentes, el HTML utilizará las fuentes de respaldo del navegador; **para evaluar fidelidad tipográfica usa las capturas**. No se incluyen ni se redistribuyen archivos de fuentes.

Criterios y diferencias por privacidad: `CONTRATO_C2_D025.md`. Esta propuesta no está aprobada aún por Sil ni modifica PR #141 o producción.
