# Attendance app progress

## Current state

- **AUD-04 (Slim agent read path):** Implemented on stacked branch `docs/slim-agent-read-path` over PR #40 (`chore/ci-docs-only-skip`) per D-91.
  - Indexed `docs/agent/DECISIONS.md` (one line per decision) and moved full verbatim decision text into `docs/agent/decisions/D-01-D-40.md`, `D-41-D-80.md`, and `D-81-D-120.md`.
  - Slimmed `docs/agent/TASKS.md` to open tasks only and archived all 37 completed tasks verbatim into `docs/agent/archive/TASKS-done.md`.
  - Moved older progress notes and early history into `docs/agent/archive/PROGRESS-history.md`, keeping current state and the 10 most recent history entries here.
  - Kept `docs/agent/CONTEXT.md` under 8 KB as the sole mandatory read; made `AGENTS.md` the single source of rules and slimmed `docs/agent/README.md`, `docs/agent/START-PROMPTS.md`, and `.agents/skills/sync-docs/SKILL.md`.
  - Updated `scripts/doc-sync.ts` and `src/shared/__tests__/doc-sync.test.ts` so archives are never `"always"` docs and decision archive edits trigger `DECISIONS.md` and `PRODUCT.md`.
  - Verification: automated lossless check verified 0 decision/task text lost; `wc -c` confirmed `AGENTS.md + CONTEXT.md + DECISIONS.md + TASKS.md` is well under 30 KB and `CONTEXT.md` is under 8 KB; `pnpm verify` passed.
- **Stack & visuals baseline:** Node.js 26.15.1, pnpm 12.31.0, shadcn/studio neutral monochrome React UI (D-87), `pnpm visuals` reports 8 tasks / 7 delivered / all valid (`changelog-cover` priority 3 remains open; `empty-scans` and `og-support` installed).

## History (10 most recent)

Older history and detailed per-milestone logs live in [Progress history archive](archive/PROGRESS-history.md).

1. **AUD-04 (Slim agent read path, D-91):** Indexed `DECISIONS.md`, archived Done tasks (`archive/TASKS-done.md`) and older progress (`archive/PROGRESS-history.md`), centralized rules in `AGENTS.md`, and updated `scripts/doc-sync.ts`.
2. **AUD-03 (Docs-only CI/deploy skip, PR #40, D-90):** Added `changes` classifier and `docs-lint` fast path in `test.yml` plus matching push-range skip in `deploy.yml`; CI verified `changes` (4s) + `verify` (34s).
3. **AUD-02 (SHA-pinned actions & Dependabot, PR #39, D-89):** Pinned all `.github/` actions to commit SHAs and added weekly grouped `.github/dependabot.yml`; `grep -R "uses: .*@v" .github` returned 0 hits; CI passed in 34s.
4. **AUD-01 (Single-job Deploy & health check, PR #38, D-88):** Added `.github/actions/setup`, moved `build` to `vite build`, added `verify:static`, consolidated `deploy.yml` with `PRODUCTION_URL` `/api/health` check and rollback docs; CI passed in 39s.
5. **ABS-33 (shadcn/studio full React migration, PR #37, D-87):** Removed Carbon (`@carbon/*`, `sass`, `carbon.scss`), added 21 Radix-backed primitives + lazy Recharts, neutral monochrome light theme; CSS cut from 935 kB to 60.22 kB; `pnpm verify` 35/35 files, 210/210 tests.
6. **ABS-31 (Option C recap flyer & IBM Plex Sans PDF, PR #36, D-86):** Shipped Opsi C (`Matriks Dua Zona`) flyer, closed-day disabling, and embedded static IBM Plex Sans TTF fonts in `report-pdf.ts`; verified in Chrome and `pnpm verify` (210/210).
7. **ABS-25, ABS-28, ABS-30, ABS-32 (PR #35, D-82–D-85):** Recaptured 5 covers at `2400×1260`, local-first IndexedDB QR scan queue + batch sync, daily `attendanceSummaries` cron + dashboard charts, and single/bulk unrecorded absence recording; verified in Chrome and `pnpm verify` (201/201).
8. **ABS-23, ABS-24, ABS-26, ABS-27, ABS-29 (PR #34, D-81):** Shipped `/calendar` + `arumiworks/kalender` import, transparent square emblem PNG, automatic `No.` row numbers, 5-wave scan prefetch + `countQuery`, and NISN bulk photos with deduplicated `backups/photo-store/`; verified in Chrome and `pnpm verify` (156/156).
9. **ABS-22 (Workflow, skills, visuals pipeline, PR #31, D-67–D-72):** Adopted `deslop-ui` (PR #28), `visuals/` pipeline, fake-camera lifecycle tests (`scan-camera.test.tsx`), and Test/Deploy workflows; user confirmed live screens on phone and laptop.
10. **ABS-20 & ABS-21 (Changelog notes & doc cleanup, D-66):** Added `changelog/cadangan-pemulihan.mdx` and `changelog/foto-siswa.mdx` with `2400×1260` fictional covers and synced stale restore/decision-range docs; `pnpm verify` 18/18 files, 104/104 tests.
