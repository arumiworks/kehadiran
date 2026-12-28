# Attendance app progress

## Current state

- **AUD-05 (Prune unused skills):** Implemented on stacked branch `chore/prune-unused-skills` over PR #41 (`docs/slim-agent-read-path`) per D-92.
  - Removed 13 owner-approved unused skills from `.agents/skills/` (full list recorded in [D-92](decisions/D-81-D-120.md#d-92) and [TASKS-done](archive/TASKS-done.md)).
  - Kept 9 skills: `bahasa-indonesia-plain`, `deslop-ui`, `deslopify-ui` (D-68), `impeccable`, `install-visual`, `og-image`, `request-visual`, `sync-docs`, and `write-changelog`.
  - Updated `AGENTS.md`, `PRODUCT.md`, `docs/agent/DECISIONS.md` (D-38 updated, D-92 added), `docs/agent/decisions/D-81-D-120.md`, `docs/agent/TASKS.md`, `docs/agent/archive/TASKS-done.md`, and `docs/agent/CONTEXT.md`.
  - Verification: `ls -1 .agents/skills` matches the exact 9-skill list; `rg` confirmed 0 references to any removed skill outside archives; `pnpm verify` passed.
- **Stack & visuals baseline:** Node.js 26.15.1, pnpm 12.31.0, shadcn/studio neutral monochrome React UI (D-87), `pnpm visuals` reports 8 tasks / 7 delivered / all valid (`changelog-cover` priority 3 remains open; `empty-scans` and `og-support` installed).

## History (10 most recent)

Older history and detailed per-milestone logs live in [Progress history archive](archive/PROGRESS-history.md).

1. **AUD-05 (Prune unused skills, D-92):** Removed 13 approved unused skills from `.agents/skills/`, kept 9 skills including `deslopify-ui` (D-68), zero stale references outside archives.
2. **AUD-04 (Slim agent read path, PR #41, D-91):** Indexed `DECISIONS.md`, archived Done tasks (`archive/TASKS-done.md`) and older progress (`archive/PROGRESS-history.md`), cut 4-file total from 160.4 KB to 28.6 KB; CI passed in 37s.
3. **AUD-03 (Docs-only CI/deploy skip, PR #40, D-90):** Added `changes` classifier and `docs-lint` fast path in `test.yml` plus matching push-range skip in `deploy.yml`; CI verified `changes` (4s) + `verify` (34s).
4. **AUD-02 (SHA-pinned actions & Dependabot, PR #39, D-89):** Pinned all `.github/` actions to commit SHAs and added weekly grouped `.github/dependabot.yml`; `grep -R "uses: .*@v" .github` returned 0 hits; CI passed in 34s.
5. **AUD-01 (Single-job Deploy & health check, PR #38, D-88):** Added `.github/actions/setup`, moved `build` to `vite build`, added `verify:static`, consolidated `deploy.yml` with `PRODUCTION_URL` `/api/health` check and rollback docs; CI passed in 39s.
6. **ABS-33 (shadcn/studio full React migration, PR #37, D-87):** Removed Carbon (`@carbon/*`, `sass`, `carbon.scss`), added 21 Radix-backed primitives + lazy Recharts, neutral monochrome light theme; CSS cut from 935 kB to 60.22 kB; `pnpm verify` 35/35 files, 210/210 tests.
7. **ABS-31 (Option C recap flyer & IBM Plex Sans PDF, PR #36, D-86):** Shipped Opsi C (`Matriks Dua Zona`) flyer, closed-day disabling, and embedded static IBM Plex Sans TTF fonts in `report-pdf.ts`; verified in Chrome and `pnpm verify` (210/210).
8. **ABS-25, ABS-28, ABS-30, ABS-32 (PR #35, D-82–D-85):** Recaptured 5 covers at `2400×1260`, local-first IndexedDB QR scan queue + batch sync, daily `attendanceSummaries` cron + dashboard charts, and single/bulk unrecorded absence recording; verified in Chrome and `pnpm verify` (201/201).
9. **ABS-23, ABS-24, ABS-26, ABS-27, ABS-29 (PR #34, D-81):** Shipped `/calendar` + `arumiworks/kalender` import, transparent square emblem PNG, automatic `No.` row numbers, 5-wave scan prefetch + `countQuery`, and NISN bulk photos with deduplicated `backups/photo-store/`; verified in Chrome and `pnpm verify` (156/156).
10. **ABS-22 (Workflow, skills, visuals pipeline, PR #31, D-67–D-72):** Adopted `deslop-ui` (PR #28), `visuals/` pipeline, fake-camera lifecycle tests (`scan-camera.test.tsx`), and Test/Deploy workflows; user confirmed live screens on phone and laptop.
