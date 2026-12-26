# Laboratorio de Privacidad Clínica · cierre técnico de V4

**26 de diciembre de 2026 · publicada para demostración y aprendizaje.** Alcance funcional congelado. Falta observar [tres recorridos con profesionales](PRUEBA_PROFESIONALES.md). No hay aceptación humana global, autorización para datos de pacientes ni garantía de anonimización.

## Qué está publicado

- [Portada y guía](https://b32majus.github.io/Laboratorio_Privacidad_Clinica/) y [términos](https://b32majus.github.io/Laboratorio_Privacidad_Clinica/terminos.html) en GitHub Pages, raíz de `work/pages-informativa-20261225` en `dd2739e`.
- [Aplicación](https://laboratorio-privacidad-clinica.onrender.com/) en Render Static. Integración en `3.0-main`, publicación de `dist/` según [render.yaml](../render.yaml). La rama predeterminada de GitHub sigue siendo `main`. Elegir explícitamente la base de cada PR. Una fusión en la rama de integración puede activar la publicación automática incluso si solo cambia documentación.
- [#143](https://github.com/b32majus/Laboratorio_Privacidad_Clinica/pull/143) en `d1ca418f` y [#144](https://github.com/b32majus/Laboratorio_Privacidad_Clinica/pull/144) en `31d4d31f0e2c3f2152c50ddee6b33964f0162581`. La segunda incorpora fuentes estándar locales para PDF.js y rechaza el patrón comprobado de glifos ambiguos. Un PDF escaneado, dañado o con texto mal extraído requiere revisión. No hay OCR.

## Evidencia de publicación

La candidata `969091b` y la fusión de #144 compartían árbol. El registro de esa publicación recoge 9/9 controles, 2.517 pruebas de la suite principal, 226 de extremo a extremo y CI y CodeQL correctos tras integrar. Se verificaron 94/94 archivos, 29 controles y navegación desde Pages, al publicar y a los 5 y 15 minutos. En producción se ejecutaron 16 pruebas sintéticas en Chromium y 2 en Firefox. No se repitió el aviso de fuentes.

Registro operativo en el VPS del proyecto, `encargos/pdfjs-143/publicacion/RESULTADO.md` y `SHA256SUMS`. La [CI](../.github/workflows/ci.yml) ejecuta `npm test`. La protección estricta de `3.0-main` exige validación, E2E, análisis JavaScript/TypeScript y Gitleaks.

## Qué queda abierto

| Seguimiento | Decisión y criterio de salida |
| --- | --- |
| [#92](https://github.com/b32majus/Laboratorio_Privacidad_Clinica/issues/92) | Conservar la [matriz R11](evidence/issue92-r11-semantic-20261122/MATRIZ_142_R11.csv) y las [ocho decisiones R12](evidence/issue92-r12-exceptions-20261122/RESOLUCION_8_EXCEPCIONES.md). Contrastar el resultado observado con cada criterio, en especial fricción y comprensión de las salidas. Registrar evidencia, desviaciones y aceptación expresa o corrección concreta. |
| [#93](https://github.com/b32majus/Laboratorio_Privacidad_Clinica/issues/93) | Verificar incorporación de la documentación y resolución de #92 antes de cerrar formalmente la gobernanza. |
| [#30](https://github.com/b32majus/Laboratorio_Privacidad_Clinica/issues/30) | Experimento independiente de disponibilidad desde operadores españoles. La carga puntual de Render no mide el acceso durante restricciones de red. Aplazado. |

## Incidencias y reversión

Interrumpir la sesión ante riesgo de compartir originales, exclusiones silenciosas o identificadores que se habían decidido proteger. Conservar solo pasos reproducibles con ejemplos ficticios. Separar confusión de usuario de defecto reproducible. Escalar un fallo crítico a la responsable de publicación antes de continuar.

El despliegue verificado fue `dep-dcnfrn5ckfvc738stlh0`. La referencia previa era `dep-dcnf6hh4ejuc73b8hstg` (#143). Antes de revertir, comprobar versión activa y elegibilidad del destino. Con autorización, pausar el despliegue automático, restaurar la última versión válida y comprobar cabeceras, rutas, recarga, texto, tabla y lote sintéticos. Verificar la configuración por separado. Conciliar Git antes de reactivar el despliegue. Pages se gestiona de forma independiente.
