# Canonical repository governance (T25 #29)

Status: **CURRENT**

## 1. Canonical branch

- The canonical V4 integration and Render deployment branch is **`3.0-main`**.
- Current accepted V4 checkpoint at the 2026-10-04 recovery audit: `3.0-main@6fb5eb1fb867e022acc68dd2be39b16bd531f27a` (UX-CLOSEOUT-01 / PR #64 merged). Current product/recovery authority is indexed by `docs/START_HERE.md`; C-084 remains the execution-runtime authority.
- GitHub's repository **default branch is still `main`** as of 2026-10-03. Do not infer the V4 execution base from the GitHub default; `main` is not the canonical V4 integration/deploy authority.
- Changing the GitHub default branch, renaming branches or deleting remote branches is a REMOTE, human-owned action (see §4). The `3.0-main` name is historical; the product generation is V4.

## 2. Version alignment (GOV-003)

| Surface | Value |
|---|---|
| Product generation / user-facing version | **v4.0** (`README.md`) |
| `package.json` `version` | **4.0.0** |
| Runtime (`PrivacyProcessor.getVersion()`) | `4.0.0-modular` (already 4.0.0) |
| Specs | `docs/specs/SPEC_V4_*.md` (accepted V4 authority) |

Historical version narratives (v1/v3) in `README.md` are preserved as
history, clearly separated from the current v4.0 section.

## 3. Required checks / CI gates (documented authority)

Enforced in-repo (`.github/workflows/ci.yml`) and locally via `npm test`:

1. `check:links` — no broken local HTML references;
2. `check:storage` + `check:storage:selftest` — no sessionStorage/localStorage in production sources, with planted-violation falsation wired into CI;
3. `check:external` (+ self-test) — zero unexpected external runtime
   resources on the clinical origin;
4. `check:vendor` — vendored lib/fonts byte integrity (sha256 manifest);
5. `check:pdfjs` (+ self-test) — `isEvalSupported: false` guard
   (CVE-2024-4367);
6. `check:smoke` — end-to-end anonymization smoke;
7. `check:positioning` — no unsupported claims on every user-visible
   surface;
8. `test:domain` — ReviewSession contract tests;
9. `test:privacy-eval` + `check:privacy-eval` — ground-truth precision/
   recall gates (100/100 thresholds enforced);
10. `test:benchmarks` + `bench:engine:selftest` — benchmark corpus
    determinism and coverage gate (T22);
11. `check:headers:selftest` + `check:preview:selftest` — deployment
    header/config oracle self-tests (T24);
12. `test:v4` — V4 vitest unit/integration suite (do not pin a stale test-count claim here);
13. `test:e2e` — Playwright critical contracts against the production
    build; `test:e2e:preview` — the same under the deployed headers;
14. `typecheck:v4`, `lint:v4`, `format:check:v4`;
15. CodeQL (`.github/workflows/codeql.yml`).

## 4. Remote governance · 2026-12-26

GOV-002 verified on `3.0-main`. Strict branch protection requires four contexts, validation (`validate`), end-to-end (`e2e`), JavaScript/TypeScript analysis and Gitleaks. Section 3 describes the broader validation contract. GitHub still defaults to `main`. Always target `3.0-main` explicitly for V4. See [release record](../CIERRE_V4.md).
