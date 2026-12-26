# Roadmap técnico y de producto — Laboratorio de Privacidad Clínica

> **26/12/2026 · [Cierre técnico V4](CIERRE_V4.md)**. Desarrollo funcional congelado. Pendientes actuales en #92 y #93. #30 es una medición de red independiente. Las fases antiguas no son órdenes de desarrollo.

> **HISTÓRICO / SUPERSEDED FOR CURRENT PLANNING (2026-10-04).** Este documento conserva el roadmap de migración V4 de septiembre de 2026 y explica la intención original. No es ya el backlog operativo ni prueba de paridad de producto. La autoridad actual de recuperación es `docs/START_HERE.md` → `docs/RECOVERY_MASTER_PLAN_2026-10.md` → matriz/auditoría de trazabilidad 2026-10.
>
> La frase histórica «mantener legacy ... hasta alcanzar paridad E2E» se interpretó durante T25 como paridad de workflow/seguridad; la auditoría 2026-10 demostró que no equivalía a paridad funcional/visual completa. No reutilizar este roadmap para declarar recuperación cerrada.

## Gate 0 — Auditoría y decisión de producto

**Objetivo:** no refactorizar sobre un modelo de interacción que vayamos a abandonar.

Entregables:
- [x] Auditoría privacidad/seguridad.
- [x] Auditoría funcional/código/arquitectura/performance.
- [x] Auditoría UX/UI, navegación y modelo de aplicación.
- [~] Stack recomendado documentado: Vite + TypeScript + React; pendiente aceptación antes de implementar.
- [~] Hosting/orígenes recomendado: Render Static como target inicial + origen clínico separado; Cloudflare queda sujeto a test de disponibilidad en España/LaLiga.
- [ ] Arquitectura objetivo aprobada.
- [ ] Convertir deuda final en issues ejecutables con criterios de aceptación.

## Fase 0.5 — Product shell y migration scaffold

Después de aceptar arquitectura, antes de mover lógica sensible:

1. Crear app shell SPA.
2. Definir design tokens operativos accesibles.
3. Crear Job model y navegación Input → Configure → Review → Export.
4. Montar PrivacyEngine actual detrás de un adapter sin modificar comportamiento.
5. Preparar Web Worker boundary.
6. Crear deployment preview en Render Static.
7. Ejecutar smoke tests de disponibilidad desde España; Cloudflare solo como experimento comparativo durante ventanas LaLiga.
8. Mantener legacy disponible en paralelo hasta alcanzar paridad E2E.

**Regla:** esta fase no "arregla" recognizers todavía; crea el lugar correcto donde integrar las correcciones de Fase 1.

## Fase 1 — Product integrity / safety baseline

Resolver antes de nuevas features:

1. ReviewSession + finalText canónico.
2. Safe Output / Confidential Audit.
3. Review real obligatorio antes de safe export.
4. Detector y política de AGE.
5. Retirada de claims k-anonymity / differential privacy.
6. Fail closed para truncado y unknown structured columns.
7. Origen clínico sin terceros + CSP + CI network invariant.
8. Eliminar logs de PHI.
9. Batch conserva errores y no falsifica review state.
10. Terminología seudonimización/anonimización coherente.

**Definition of Done**
- Lo mostrado tras revisión es byte-semánticamente la fuente del export.
- Ningún fixture PII aparece en Safe Output salvo decisión explícita de restauración.
- Un documento no puede aparecer revisado sin decisiones completas.
- CI impide recursos externos inesperados.
- No existe claim de una técnica no implementada.

## Fase 2 — Architecture consolidation

1. App shell único.
2. `PrivacyEngine` instanciable.
3. `ProcessingContext`.
4. `RecognizerRegistry`.
5. `OperatorRegistry`.
6. `ReviewSession / ReviewDecision`.
7. Adaptadores de archivos.
8. Servicios de export separados.
9. Eliminar iframes y páginas legacy.
10. Eliminar duplicación de review y lógica de negocio inline en HTML.

**Objetivo**
Una sola cadena de estado:

```
Input → Detection → ReviewSession → Final Output
                         ├→ Safe Export
                         └→ Confidential Audit
```

## Fase 3 — Quality engineering

1. TypeScript o @ts-check.
2. ESLint/Prettier.
3. Unit tests por recognizer/operator.
4. Corpus ground truth.
5. Métricas privacy regression.
6. Playwright E2E.
7. CodeQL.
8. Dependabot/Renovate.
9. Supply-chain manifest/build reproducible.
10. Branch protection + required checks.

## Fase 4 — Structured data hardening

1. Parser CSV consolidado.
2. Column profiling multi-sample.
3. Una sola autoridad patient ID.
4. Policies por columna.
5. Fechas Excel normalizadas.
6. Multi-sheet.
7. Date/age longitudinal correctos.
8. Null preservation.
9. Identifier/Quasi-Identifier/Sensitive taxonomy.
10. Risk summary ARX-lite.

## Fase 5 — Performance and scale

1. Web Worker.
2. Batch en memoria dentro del app shell.
3. Lazy loading.
4. Dictionary indexes.
5. Interval conflict resolution.
6. Benchmarks CPU/memoria.
7. UI virtualizada si el número de detecciones lo exige.

## Fase 6 — Product capability

Orden recomendado:
1. Date shifting consistente.
2. Pseudónimos deterministas.
3. Policy profiles.
4. Low-confidence review queue.
5. Privacy Gate.
6. Diccionarios/recognizers institucionales.
7. Export DOCX/TXT.
8. Correspondence cifrada/HMAC para investigación.

## Fase 7 — Advanced adapters

Solo cuando exista necesidad:
1. OCR local.
2. NER local opcional.
3. FHIR JSON.
4. PDF layout-preserving redaction.
5. DICOM.

## Principio de priorización

No priorizar por "feature visibility". Priorizar por:

```
integridad de salida
> prevención de fugas
> coherencia de estado
> testabilidad
> mantenibilidad
> performance
> nuevas capacidades
```
