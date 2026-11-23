# D-025 C2.1 · Revisión guiada de columnas

Abre `index.html` en un navegador desde la carpeta descomprimida. Es una **propuesta visual e interactiva**, no el React clínico ni una versión de producción. No abre archivos, no procesa datos ni permite exportar. Sus **nueve nombres de columnas y estados son totalmente ficticios**.

## Cómo probarla
Empieza en SEXO. El botón «Confirmar columna y siguiente» aparece deshabilitado; pulsa «Dejar pendiente y seguir» para llegar a FECHA_VISITA. Allí puedes elegir «Cuasi-identificador» y «Fecha de visita»: la acción de fecha se muestra como derivada y permite avanzar. En HLA_B27 prueba «Sensible» y una acción permitida, sin confundir la clasificación con la seguridad global. En OBSERVACIONES prueba «Revisar el texto de las celdas» sin forzar una clasificación dudosa. Usa «Anterior» y la «Tabla resumen» para reabrir columnas.

La cabecera ID_PACIENTE aparece solo como **Preparada por regla**, no como revisada por ti, y no ofrece rol de fecha. El resto conserva estados distintos: Pendiente / Confirmada por ti / Preparada por regla. Solo tras confirmar las siete pendientes aparece la pantalla «Todas las columnas revisadas». **Eso no habilita Safe**, que en React dependerá del Privacy Gate real.

Las capturas `screenshots/` incorporan las fuentes locales de V3. El HTML en el ZIP puede utilizar fuentes de reserva porque los archivos de tipografía no se redistribuyen. Para evaluar fidelidad tipográfica utiliza las capturas.

## Qué está aprobado y qué no
Sil aprobó **la dirección de diseño guiado** con «creo que sí», no los detalles funcionales de esta maqueta. **No existe GO para implementar C2.1 en React, alterar `configuration.ts`, publicar, hacer PR ni desplegar**. El trabajo C2 React anterior `afb969f` y los puertos Herdr 43547/43549 están intactos. Criterios candidatos en `CRITERIOS_DIA.md`.
