# Guía de operación · V4

## 1. Sesión de demostración

1. Abrir la [aplicación](https://laboratorio-privacidad-clinica.onrender.com/) con los [casos de prueba](docs/PRUEBA_PROFESIONALES.md). Usar solo datos ficticios.
2. Elegir texto, documentos o datos estructurados. Comprobar el número de entradas y los avisos de lectura.
3. Revisar propuestas y decisiones pendientes. Comprobar qué queda visible y qué elementos se excluyen antes de descargar.
4. Distinguir el resultado preparado del informe confidencial. No enviar archivos a terceros ni a servicios de IA durante la prueba.
5. Borrar el trabajo, limpiar el portapapeles y eliminar las descargas de la sesión.

## 2. Política de privacidad operativa
- Los datos del trabajo y las decisiones de revisión se mantienen en memoria volátil del navegador, no en `sessionStorage` ni en almacenamiento persistente de la aplicación. Recargar, cerrar la pestaña o borrar el trabajo supone perder la revisión.
- No se deben mantener pestañas con datos clínicos abiertas tras finalizar.
- La acción de borrar el trabajo descarta su estado en memoria. No borra los archivos originales, las descargas ya realizadas ni el portapapeles del sistema.
- Mantener revisión humana antes de cualquier intercambio con IA externa.
- El `Modo estricto` reduce riesgo residual pero no sustituye revisión del DPO/comité.

## 3. Límites y recuperación

Sin OCR. Si falla la lectura, revisar formato, tamaño y existencia de texto extraíble. Ante un fallo de exportación, consultar el aviso antes de recargar. Si hay originales inesperados o pérdidas silenciosas, detener la prueba.

## 4. Publicación

Seguir el [registro de publicación y reversión](docs/CIERRE_V4.md). Comprobar por separado la portada, guía y términos en Pages y la aplicación en Render. Probar acceso directo, recarga y los tres recorridos sintéticos. Registrar versión, navegador, incidencias y resultado. En la última publicación se hicieron pruebas de producción en Chromium y Firefox.
