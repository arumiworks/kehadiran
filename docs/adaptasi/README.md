# Spensada adaptation

This folder records how [PRIMA Absensi](../absensi/rancangan.md) can grow toward the product described in [`arumiforge/spensada` `docs/`](https://github.com/arumiforge/spensada/tree/main/docs), rewritten for the current Workers stack.

Read this file first. Then read the [gap map](gap-map.md) and [open questions](open-questions.md). Binding answers live in [Decisions](../agent/DECISIONS.md) (D-96 through D-100). Remaining documentation work lives in [Tasks](../agent/TASKS.md).

## Status labels

| Label      | Meaning                                                                                                             |
| ---------- | ------------------------------------------------------------------------------------------------------------------- |
| `SHIPPED`  | Already in this repository. Keep it unless a later approved decision replaces it.                                   |
| `TARGET`   | Selected on 29 December 2026 for later documentation. Not approved for code yet.                                    |
| `OPEN`     | Needed by the target product, but not selected in the first feature question. Ask before writing it as a rule.      |
| `SKIP`     | Do not copy. The current stack, hosting, or protected brand already covers the need.                                |
| `CONFLICT` | A Spensada rule disagrees with an active decision. Propose a replacement; do not apply it until the owner approves. |

## What this round decided

On 29 December 2026 the owner answered interview W-12:

- Treat the Spensada product scope as the target, rewritten for Workers (D-96).
- Document these topics first: checkout scan and time windows, automatic Alfa, Dispensasi, leave and sick flow with verification and attachments, weekly hours and richer calendar, public pages with announcements and class schedules, and WhatsApp notices (D-97).
- Current decisions stay in force for the live app. Adaptation documents may propose replacements, and the owner approves each replacement one by one (D-98).
- Adaptation documents are English (D-99).
- This batch is only the index, gap map, and open questions (D-100).

Implementation stays closed until the agreed documents are complete.

## Source documents

Source snapshot: `arumiforge/spensada` `main`, `docs/` as read on 28 December 2026.

| Source                                | Use here                                                       |
| ------------------------------------- | -------------------------------------------------------------- |
| `00-project-overview.md`              | Product goals, actors, release split, glossary                 |
| `01-product-requirements.md`          | Functional and non-functional needs                            |
| `02-user-roles-and-permissions.md`    | Roles and permission matrix                                    |
| `03-user-flow.md`                     | Daily and admin flows                                          |
| `04-feature-specification.md`         | Feature specs and acceptance criteria                          |
| `05-business-rules.md`                | Calendar, hours, scan, daily status, leave                     |
| `06-database-design.md`               | Relational model; rewrite as Firestore documents later         |
| `07-system-architecture.md`           | Skip hosting and CI4; keep product mechanisms that still apply |
| `08-ui-ux-design-system.md`           | Skip Bootstrap and Plus Jakarta Sans for staff screens         |
| `09-page-and-route-specification.md`  | Page inventory for later route docs                            |
| `10-api-specification.md`             | Kiosk sync ideas; rewrite as Hono routes later                 |
| `11-validation-and-error-handling.md` | Field rules and messages, later                                |
| `12-security.md`                      | Threats, sessions, uploads, personal data                      |
| `13-reporting-import-export.md`       | Report matrix, import, flyer numbers                           |
| `14-development-roadmap.md`           | Phase order, after product docs                                |
| `15-implementation-phases.md`         | Step lists, after product docs                                 |
| `08-contoh-tampilan.html`             | Visual sample only; do not copy Bootstrap layout               |

Do not copy Spensada source text into staff screens. Staff copy stays plain Indonesian (D-41).

## Document plan

Write one batch per session. Do not start code in these batches.

| Batch | Task   | Documents                                                              | Status            |
| ----- | ------ | ---------------------------------------------------------------------- | ----------------- |
| 1     | ADP-01 | This index, [gap map](gap-map.md), [open questions](open-questions.md) | This pull request |
| 2     | ADP-02 | Product overview and roles                                             | Waiting           |
| 3     | ADP-03 | Business rules for selected topics                                     | Waiting           |
| 4     | ADP-04 | Data model, Worker API, security, reports                              | Waiting           |
| 5     | ADP-05 | Feature plans and implementation phases                                | Waiting           |

Later batches may add files in this folder. Shipped attendance rules stay in [`docs/absensi/rancangan.md`](../absensi/rancangan.md) until the owner approves a replacement.

## Stack that stays

Keep the current runtime: Cloudflare Workers, Hono, TypeScript, React, Vite, Cloud Firestore REST, Firebase Auth, private R2, `jose`, Biome, Vitest, and GitHub Actions. Keep shadcn/studio staff screens (D-87), official logos, QR cards, report PDFs, and the Option C flyer until a later approved plan changes a protected item.

## Next session

1. Read [Session context](../agent/CONTEXT.md).
2. Answer the blocking items in [open questions](open-questions.md), starting with W-13.
3. Then write batch 2: product overview and roles.
