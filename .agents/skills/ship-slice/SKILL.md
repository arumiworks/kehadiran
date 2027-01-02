---
name: ship-slice
description: >-
  Implement one PR slice safely: read the plan, write shared contract and tests
  first, preserve legacy data and backup parity, stay under Workers Free
  subrequest limits, update the spec, and open a focused PR.
---

# Ship one feature slice

Use this skill for every coding pull request. Keep one subject per PR and stay near **800 changed code lines** (tests excluded); split larger work into stacked PRs.

## Procedure

1. **Read the plan and spec:** Read the active plan in `docs/plans/` (if changing protected behavior), the relevant `docs/spec/*.md` topic, and the matching `docs/agent/DECISIONS.md` group.
2. **Contract and tests first:** Add or update Zod schemas, types, and pure helpers in `src/shared/` first, with unit tests covering edge cases and legacy documents.
3. **Worker and UI changes:**
   - Keep every hot route and cron invocation within the Workers Free **50 external subrequests** limit (`D-126`); batch reads via `getDocuments` and writes via `commitWrites`.
   - Never import `exceljs` in `src/worker/`.
   - Follow `DESIGN.md`, `deslop-ui`, and `bahasa-indonesia-plain` (`"Anda"`) for staff screens. Use fictional data only.
   - Never call real Fonnte, touch production Firebase/R2, or alter `public/brand/` or QR/PDF/flyer layouts unless the active plan calls for it.
4. **Legacy data and backup parity:**
   - Hydrate missing new fields safely for old Firestore records.
   - Add new collections/fields to `backup-store.ts` and `restore-store.ts` (excluding derived/ephemeral data) and test restoring an old pre-change backup.
5. **Sync docs and verify:** Run the `sync-docs` skill (`pnpm docs:check` advisory, update touched `docs/spec/*.md`, `TASKS.md`, one `PROGRESS.md` line), then run `pnpm verify` and `node scripts/ci/smoke-preview.mjs` when Worker/build config changed.
6. **Open PR:** Fill `.github/pull_request_template.md` honestly (report only checks that actually ran) and wait for GitHub Actions `Test` to pass. Never merge the PR yourself.
