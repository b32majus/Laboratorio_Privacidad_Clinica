# REC-12 · Triaje de impacto D026 sobre R11
Base histórica: `8e1fa978ef1f5589ee2632c9c1fa5a6f0efa9680`. HEAD inspeccionado: `f9ca135511751bbc0150011dfbe023dc9623f611` (código de producción 47668ba). Se incluyen rutas de testigos actualmente en WIP; la revisión deberá congelar las rutas finales.
142 filas conservadas (88 A + 42 B + 12 C); 94 con al menos un archivo citado modificado directamente y 48 sin coincidencia directa. La ausencia de coincidencia NO demuestra ausencia de impacto transitivo ni PASS. No se modifica R11, no se renuevan sus dictámenes por conteo. CSV contiene el objetivo literal, estado histórico, referencias y priorización; todas las filas permanecen pendientes de revalidación semántica.
## Decisiones que requieren especial reconciliación
- GAP-06: D-021 (14/10) ratificó el KEEP de edades numéricas exactas en IA externa. D026 E3/E4 adoptó matriz más restrictiva, con exactitud confirmada solo Estándar y banda en IA externa. La implementación 4439918 interpreta D026 como supersesión de ese permiso previo; registrar la diferencia explícita y ratificar en aceptación humana final (no inventar nueva aprobación específica). `purpose-policy.d026.ts`; `structured-export.test.tsx` Case B conserva el mismo fixture 34/35/41: rechaza ambos botones, cero descargas, Confidential separado; caso positivo verifica bandas 30–39,30–39,40–49 en CSV y celdas XLSX. E4B_BYTES.log: 50/50 focales en E4; pendiente E2E REC04 reconciliado. Case A edad a fecha de visita sigue vinculante.
- C1/C2: D026 §1, §4 y §6 mantienen revisión detallada/avanzada. Acceder al disclosure real no elimina contrato. Comparar teclado, foco, geometría y acceso al inspector en el modo que corresponda, no asumir que la antigua topología es la principal.
- Safe/Confidential: D026 §2/§5 y diseño E1/E3 exigen comprobar artefacto canónico y bloquear originales directos conservados. Los testigos antiguos de KEEP de identificador deben convertirse en un negativo explícito más un positivo tras resolver, con bytes exactos y sin correspondencia en Safe. No suprimir el testigo.
- Entrada CTA y navegación teclado: ninguna supersesión automática de umbrales visuales por mera diferencia de maqueta. Defectos no reconciliables se conservan como hallazgos.
- GAP-01/02/03/04/05/07 y GHP4/GHP8: preservar disposición histórica de R11; verificar alcance vigente. Aceptación humana, cobertura y pruebas de cabeceras del origen real no se infieren por suite local.

## Actualización de cierre 25/11 — código candidato 993498f
Base c0a44ff: global 1829/1829 V4, corpus 28/28 y E2E 118/118. DeepSeek OK acotado. 993498f: 21/21 focales, autorización 6/6, E2E afectado 12/12, TS/lint/format/build RC0. No atribuir suite completa al SHA nuevo.
- ACCEPTED_NONBLOCKING_TARGET_GAP: 1
- CURRENT_SCOPED_EVIDENCE: 106
- FUTURE: 10
- GOVERNANCE_93_NOT_CLOSED: 5
- HISTORICAL_VISUAL_APPROVAL_CURRENT_HUMAN_PENDING: 1
- PARTIAL_DECISION_REQUIRED: 8
- STRUCTURAL_CONTINUITY_SCOPED: 7
- STRUCTURAL_HISTORICAL_CURRENT_CHECK_REQUIRED: 2
- SUPERSEDED: 2
Las 142 filas conservan razones, límites, citas y rectificaciones R11. Las 106 semánticas tienen evidencia vinculada de alcance explícito, no nuevos dictámenes independientes. Ocho PARTIAL siguen pendientes de decisión humana; CI y protección remota se verifican separadamente. GAP06 y GHP4/GHP8 pendientes. Fuente 206/206 y B3 2/2 comprobados. Estado: expediente consolidado, NO GO de cierre contractual/publicación.

### Ratificación humana 25/11
Las ocho filas PARTIAL quedan aceptadas explícitamente con su alcance y deudas (PARTIAL_HUMAN_ACCEPTED_SCOPED). GAP06 ratifica edad exacta confirmada también en IA externa; se preserva alternativa de intervalos y negativos sin confirmación, sin modificar fechas ni identidad. Evidencia de implementación en logs D026_GAP06_AGE_*. Aceptación GHP4/GHP8 y CI/publicación siguen pendientes.
