# RC-B 01 — Intake remediation (F-001 / F-002 / F-003)

Authority: `encargos/RCB-01-INTAKE.md` (GO humano 26/11, base `6010303`), worktree `rcb-intake-remediation-20261126`, rama `work/lab-rcb-intake-remediation-20261126`. Implementador único: Pi. Sin push, sin PR, sin merge, sin deploy. RC-A congelada; OCR local solo POC aparte (fuera de este tramo).

## Specs

S1 (F-001 core). "PDF mixto páginas con y sin texto, así como página con texto digital e imagen con posible contenido, NO produce éxito parcial. Reutilizar PDF.js vendorizado y getOperatorList/OPS; comprobar pintura de imágenes/máscaras/inline/agrupadas; política conservadora de rechazo de imágenes no verificables (incluye logotipos; documentar). Página sin texto con contenido visual no verificable se rechaza. Página auténticamente vacía solo se acepta si ausencia de operaciones de pintura verificable; ante duda, rechazo. No inferir cobertura total de presencia de texto; no prometer integridad semántica universal. Generar PDF sintético propio con pdf-lib: 2 páginas mixtas, texto+imagen misma página, blanco + texto, multipágina digital, escaneado, corrupto. Mantener código pdf-no-text-layer para solo escaneo, nuevo error tipado parcial y propagación single/lote."

S2 (F-001 UI). "UI española: PDF parcial bloqueado, indica página(s) si disponible sin copiar contenido clínico, ofrece usar original con capa de texto completa o convertir localmente; NO invita a OCR remoto. Reutilizar App.tsx presentStartSurfaceRefusal, error de Job y alertas existentes; sin nuevos estilos. Lote muestra error y no exporta ese documento. Un E2E individual y lote con fixture sintético nuevo, demostrar no Job/Ready/export de documento parcial. Preservar no-network, isEvalSupported:false, código de tamaño y extracción válida."

S3 (F-002). "TXT y CSV: un único decodificador compartido byte-first, UTF-8 estricto (BOM admitido), UTF-16 LE/BE solo BOM explícito, rechazar UTF-32/CP1252/no BOM ambigua y bytes inválidos, NUL (UTF16 sin BOM), carácter sustitución U+FFFD como incertidumbre. No adivinar CP1252 ni sustituir caracteres. Test exacto español y códigos clínicos, BOM, byte inválido y archivo válido; ajustar dobles de test text-only a bytes reales, no degradar aserciones. Sin fallback permisivo a Blob.text. Mensaje tipado español explica guardar como UTF-8 localmente; reutilizar flujo de error."

S4 (F-003). "Excel: antes de recorrer worksheetToMatrix, validar coordenadas finitas enteras seguras, no negativas y orden, dimensiones límites Excel, producto de filas x columnas <= 1_000_000 (límite existente de inventario/gate); compartir autoridad si viable sin romper exportaciones. Nada de truncar. Rechazo tipado input-too-large o rango inválido y mensaje útil. Test centinela fake encode_cell no llamado para rango enorme, inválido, máximo+1 y límites; caso válido 497 columnas/pequeño, ausencia/cabecera fechas siguen válidas. No materializar 1M de celdas solo para test del límite si puede probarse predicado puro. No alegar que protege expansión ZIP o lectura de SheetJS: F-009 aún por verificar."

S5 (alcance). "No alterar D026, privacidad, reglas Safe/Confidential, revisión ni otros módulos. Sin nuevas dependencias, OCR, servicios o red. No tocar RC-A ni sus artefactos ni pruebas de auditor. Código/test solo en worktree propio. Solo cambios de intake, errores de dominio/presentación, pruebas y fixture sintético propio si imprescindible. No cambiar criterios de aceptación. Si descubrimiento excede alcance, STOP y documentar."

S6 (verificación y cierre). "Verificar los tests afectados por nombre, typecheck, lint y check:pdfjs/check:external. E2E en puerto exclusivo 43583 (verificar libre y no matar procesos), sin suite completa durante ejecución. Log RED/GREEN, comandos y resultados en ESTADO fuera de repo. Commit local sin push tras verde; no dictamen independiente propio."

## Tasks

| ID | Spec | Route | Commit |
| --- | --- | --- | --- |
| T1 | S1 | inline: shared PDF page-coverage authority (`getOperatorList`/`OPS`), typed partial error, single/batch propagation, pdf-lib synthetic fixtures | C1 |
| T2 | S2 | inline: Spanish presentation for the partial-PDF refusal + individual and batch browser oracles | C2 |
| T3 | S3 | inline: one shared byte-first decoder for TXT/CSV, typed encoding refusal, test doubles to real bytes | C3 |
| T4 | S4 | inline: pre-materialization cell-range budget in the Excel adapter, shared size authority | C4 |
| T5 | S6 | inline: named tests, typecheck, lint, check:pdfjs, check:external, E2E on port 43583 | — |
| T6 | S6 | inline: ESTADO outside the repo, local commit, no push | — |

## Log

L1 (original, verbatim): "Implementa mediante ODD el encargo /srv/kairos-lab/proyectos/laboratorio-privacidad/encargos/RCB-01-INTAKE.md. Eres IMPLEMENTADOR, edita tú, no delegues ni coordines; respeta criterios y rama propia. No push."
