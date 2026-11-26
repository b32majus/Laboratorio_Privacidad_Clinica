# Guía de Operación

## 1. Flujo operativo recomendado
1. Abrir la aplicación V4: `app-v4/index.html` (o `dist/index.html` tras `npm run build`; despliegue estático en producción).
2. Elegir `Texto clínico` o `Datos estructurados`.
3. Si el caso es sensible (enfermedad rara/cargo público), activar `Modo estricto`.
4. Procesar y revisar resultados manualmente.
5. Exportar salida preparada.
6. Pulsar `Borrar sesion` al terminar.

## 2. Política de privacidad operativa
- Los datos del trabajo y las decisiones de revisión se mantienen en memoria volátil del navegador, no en `sessionStorage` ni en almacenamiento persistente de la aplicación. Recargar, cerrar la pestaña o borrar el trabajo supone perder la revisión.
- No se deben mantener pestañas con datos clínicos abiertas tras finalizar.
- La acción de borrar el trabajo descarta su estado en memoria. No borra los archivos originales, las descargas ya realizadas ni el portapapeles del sistema.
- Mantener revisión humana antes de cualquier intercambio con IA externa.
- El `Modo estricto` reduce riesgo residual pero no sustituye revisión del DPO/comité.

## 3. Límites de uso recomendados
- Texto libre: dividir notas excesivamente largas para revisión más segura.
- Batch documentos: validar tamaño y formato antes del procesamiento.
- Batch estructurado: revisar sugerencias de columna y warnings longitudinales.
- Si se activan reglas estrictas, comprobar legibilidad clínica de la salida final.

## 4. Matriz de navegadores
- Soportado y validado: Chrome, Edge, Firefox (versiones actuales).
- Recomendado para uso clínico: Chrome/Edge con políticas corporativas activas.
- Revalidar tras actualizaciones mayores de navegador.

## 5. Checklist de despliegue GitHub Pages
1. Ejecutar validaciones de CI.
2. Verificar rutas públicas:
   - `index.html`
   - `app-v4/index.html` (entrada canónica V4; las páginas legacy
     `app.html`/`input.html`/`review.html`/`batch.html` fueron retiradas en
     T25 #29 — ver `docs/legacy-retirement/RETIRED_SURFACES.md`)
3. Verificar puentes de compatibilidad:
   - flujo estructurado integrado en la SPA V4
   - revisión batch integrada en la SPA V4
4. Probar botón `Borrar sesion` en flujos de texto y batch.
5. Confirmar exportación PDF/CSV/XLSX.
6. Verificar carga local de `pdf.min.js`, `pdf.worker.min.js`, `mammoth.browser.min.js` y `jszip.min.js`.
7. Verificar carga local de `css/tailwind.generated.css`, `css/local-fonts.css` y tipografías en `fonts/`.

## 6. Incidencias y recuperación
- Si una vista queda sin datos de sesión, volver al flujo desde la entrada canónica V4 (`app-v4/index.html`).
- Si falla lectura de archivo, validar extensión y tamaño.
- Si una exportación falla, consulta el aviso y prueba un formato compatible antes de recargar. Recargar destruye el trabajo en memoria y obliga a repetir la revisión.
