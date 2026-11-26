# RC-C synthetic fixtures (auditor cases)

Byte-identical copies of the synthetic corpus cases used by the independent
RC-B auditor (`encargos/auditoria-independiente-rcb-20261126-400d452/p4.3/corpus/fixtures`).
They are committed here so the E2E oracle does not depend on an external
expediente directory. No real patient data.

| File          | SHA-256                                                            | Auditor case                 |
| ------------- | ------------------------------------------------------------------ | ---------------------------- |
| `C1-T506.txt` | `865530d6d2d8b8a69ab3b8ffa9145d6cfdd09a539e1089fb4515ed09f5c8f93a` | F-020 · CIP autonómico       |
| `C1-T511.txt` | `496e1e95bf8727b8b795497bb8f4741097e9344ccb422be760141bf77dd9f976` | F-034 · pasaporte etiquetado |
| `C1-T512.txt` | `b088dffedf262c8fcdcc1a88bce3b32ade83e7b17f2ec94d496cc1590799bcc4` | F-030 · residuos + pasaporte |

`o03-conflict.csv` and `o03-visits-homonyms.csv` reproduce the D06/O03
synthetic patients of the auditor:

- `o03-conflict.csv`: `NHC 1001` with two incompatible observed names
  (`Ana Ficticia Uno`, `Beto Ficticio Dos`), taken from
  `p4.3/oracle-b/fixtures/o03-otherpatient.xlsx`.
- `o03-visits-homonyms.csv`: the legitimate visits of `NHC 1001`
  (`p4.3/oracle-b/fixtures/o03-visits.xlsx`) plus the same observed name
  under a different `NHC 2002` (homonym, never linked by name).

The D06 oracle only ever compares names as evidence of conflict for one
selected study key; it never associates people by name.
