# Spensada adaptation

This folder records the specification used to grow [PRIMA Absensi](../absensi/rancangan.md) toward the selected product scope of [`arumiforge/spensada` `docs/`](https://github.com/arumiforge/spensada/tree/main/docs), rewritten for the current Cloudflare Workers stack (`D-96` through `D-126`).

**Status:** All 5 documentation batches (`ADP-01` through `ADP-05`), all owner interviews (`W-12` through `W-33`), and **all seven implementation phases (`ADP-P1` through `ADP-P7`)** are **complete and merged to production** (PRs `#58`–`#64`, opened between 29 and 31 December 2026 per `D-123`).

WhatsApp parent notifications (`ADP-P7`) are built and deployed, **but remain switched off in production** (`waEnabled: false` and no `FONNTE_API_TOKEN`) until PR 1, PR 2, and PR 2B are live and the owner switches them on (`D-126`).

## Status labels

| Label      | Meaning                                                                                                     |
| ---------- | ----------------------------------------------------------------------------------------------------------- |
| `SHIPPED`  | In this repository and active in production.                                                                |
| `APPROVED` | Approved by owner decisions `D-96`–`D-122` and shipped across `ADP-P1`–`ADP-P7` (WhatsApp off per `D-126`). |
| `SKIP`     | Explicitly excluded from the adaptation target (stack mismatch, protected brand, or owner exclusion).       |

## Finalized scope summary (`D-96` through `D-122`)

- **Stays arrival-only:** Keep one arrival record per student per school day (`D-01`, `D-105`). Checkout scan, departure windows, early-leave events, and no-checkout alerts are dropped.
- **Richer calendar & arrival hours:** Versioned weekly arrival-hours pattern (open, start, late tolerance, close), school-wide special schedules (e.g., Ramadan), grade/class holidays (`D-110`, `D-111`), and today-only arrival-hours override by Admin or Duty Teacher (`D-112`).
- **Daily status & leave workflow:** Automatic Alfa after arrival close on effective school days (`D-107`), sixth status `Dispensasi` counted as attendance and excluded from absences (`D-109`), approved leave winning over later scans with a staff conflict marker (`D-108`), staff-entered leave/Dispensasi verification with up to 3 private R2 attachments and append-only open logging (`D-102`, `D-119`), and standardized Spensada reason lists (`D-120`).
- **Seven staff roles:** Current five roles plus `counselor` (school-wide view, recaps, attendance correction, and leave recording/verification; no scan or restore, `D-113`) and `vice_headmaster` (same rights as headmaster, `D-103`). Students keep no accounts (`D-102`); scanning stays with duty teacher or admin (`D-104`).
- **WhatsApp via Fonnte (switched off until owner enables):** Asynchronous HTTPS outbox using Fonnte (`FONNTE_API_TOKEN` in Worker secrets; owner accepts unofficial-gateway risk) with optional `parentWhatsapp`/`parentName`/`address` student fields and delay/sync/50%-floor safeguards for absent notices (`D-106`, `D-115`, `D-126`).
- **Public pages & schedules:** Unauthenticated pages for school info, announcements, today's per-class aggregate counts, and read-only class schedules with strictly zero student PII (`D-116`, `D-117`).
- **Retention & exports:** No automatic deletion of school/attendance records until a written school policy exists (`D-118`); keep Excel (XLSX), PDF, and Option C JPG flyer with no CSV export (`D-121`). Emergency mode and 7-day backdate lock stay out of scope (`D-114`).

## Document set

| Batch | Task   | Documents                                                                                                                                          | Status                                      |
| ----- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| 1     | ADP-01 | This index, [gap map](gap-map.md), [open questions](open-questions.md)                                                                             | Complete (PR #52, updated with D-105–D-122) |
| 2     | ADP-02 | [Product overview](product-overview.md), [roles](roles.md)                                                                                         | Complete (PR #53, updated with D-105–D-122) |
| 3     | ADP-03 | [Business rules](business-rules.md)                                                                                                                | Complete                                    |
| 4     | ADP-04 | [Data model and Worker API](data-model-and-api.md), [security and privacy](security-and-privacy.md), [reports and exports](reports-and-exports.md) | Complete                                    |
| 5     | ADP-05 | [Feature plans and implementation phases](implementation-plan.md)                                                                                  | Complete (`ADP-P1`–`ADP-P7` shipped)        |

## Source snapshot

Adapted from `arumiforge/spensada` `main` (`docs/00`–`15`, read 28–29 December 2026) and rewritten for Cloudflare Workers, Hono 5, TypeScript, React 19, Vite 8, shadcn/studio (`D-87`), Cloud Firestore REST, Firebase Auth, private R2, `jose`, Biome, Vitest, and GitHub Actions. Staff UI copy stays plain Indonesian (`bahasa-indonesia-plain`, `D-41`).

## Next step

All seven implementation phases are in production. Complete the owner setup steps tracked in [Tasks](../agent/TASKS.md) (`OWN-01` through `OWN-05`) before enabling WhatsApp notifications (`ADP-P7`).
