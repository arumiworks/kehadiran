# Attendance app progress

## Current state

- **AUD-07 (Route-level code splitting & CI bundle report):** Implemented on stacked branch `perf/route-code-splitting-bundle-report` over PR #43 (`chore/claude-code-support`) per D-94.
  - Updated `src/web/router.tsx`: kept `LoginPage`, `HomePage`, and `ScanPage` eager; lazily loaded `AdminPage`, `ReportsPage`, `StudentsPage`, `AttendancePage`, `CalendarPage`, `OgLoginPage`, and the four changelog cover routes via `React.lazy` + `Suspense` using shadcn/studio `Skeleton` as fallback.
  - Measured `/scan` initial JS entry chunk (`index-*.js`): dropped from `1,026.52 kB` (`312.40 kB` gzip) to `757.07 kB` (`232.74 kB` gzip) — `-269.45 kB` raw (`-26.2%`) / `-79.66 kB` gzip (`-25.5%`).
  - Added report-only `Report client bundle sizes` step in `.github/workflows/test.yml` listing built client `.js` and `.css` raw/gzip sizes into `$GITHUB_STEP_SUMMARY`.
  - Verification: `pnpm verify` passed (Biome lint, `cf workers types`, `tsc --noEmit`, Vitest **35/35 files, 211/211 tests**, `pnpm visuals`, and `vite build`).
- **Stack & visuals baseline:** Node.js 26.15.1, pnpm 12.31.0, shadcn/studio neutral monochrome React UI (D-87), `pnpm visuals` reports 8 tasks / 7 delivered / all valid (`changelog-cover` priority 3 remains open; `empty-scans` and `og-support` installed).

## History (10 most recent)

Older history and detailed per-milestone logs live in [Progress history archive](archive/PROGRESS-history.md).

1. **AUD-07 (Route code splitting & bundle report, D-94):** Lazy-loaded non-hot routes with shadcn `Skeleton` fallback (cut `/scan` entry JS from `1,026.52 kB` / `312.40 kB` gzip to `757.07 kB` / `232.74 kB` gzip) and added report-only bundle summary in `test.yml`.
2. **AUD-06 (Claude Code parity & setup script, PR #43, D-93):** Added `CLAUDE.md`, `.claude/skills` symlink, `.claude/settings.json` (`wiring .claude: wired`), `"!.claude"` in `biome.json`, and `scripts/agent-setup.sh`; CI passed in 41s.
3. **AUD-05 (Prune unused skills, PR #42, D-92):** Removed 13 approved unused skills from `.agents/skills/`, kept 9 skills including `deslopify-ui` (D-68), cut client CSS from 60.22 kB to 49.33 kB; CI passed in 38s.
4. **AUD-04 (Slim agent read path, PR #41, D-91):** Indexed `DECISIONS.md`, archived Done tasks (`archive/TASKS-done.md`) and older progress (`archive/PROGRESS-history.md`), cut 4-file total from 160.4 KB to 28.6 KB; CI passed in 37s.
5. **AUD-03 (Docs-only CI/deploy skip, PR #40, D-90):** Added `changes` classifier and `docs-lint` fast path in `test.yml` plus matching push-range skip in `deploy.yml`; CI verified `changes` (4s) + `verify` (34s).
6. **AUD-02 (SHA-pinned actions & Dependabot, PR #39, D-89):** Pinned all `.github/` actions to commit SHAs and added weekly grouped `.github/dependabot.yml`; `grep -R "uses: .*@v" .github` returned 0 hits; CI passed in 34s.
7. **AUD-01 (Single-job Deploy & health check, PR #38, D-88):** Added `.github/actions/setup`, moved `build` to `vite build`, added `verify:static`, consolidated `deploy.yml` with `PRODUCTION_URL` `/api/health` check and rollback docs; CI passed in 39s.
8. **ABS-33 (shadcn/studio full React migration, PR #37, D-87):** Removed Carbon (`@carbon/*`, `sass`, `carbon.scss`), added 21 Radix-backed primitives + lazy Recharts, neutral monochrome light theme; CSS cut from 935 kB to 60.22 kB; `pnpm verify` 35/35 files, 210/210 tests.
9. **ABS-31 (Option C recap flyer & IBM Plex Sans PDF, PR #36, D-86):** Shipped Opsi C (`Matriks Dua Zona`) flyer, closed-day disabling, and embedded static IBM Plex Sans TTF fonts in `report-pdf.ts`; verified in Chrome and `pnpm verify` (210/210).
10. **ABS-25, ABS-28, ABS-30, ABS-32 (PR #35, D-82–D-85):** Recaptured 5 covers at `2400×1260`, local-first IndexedDB QR scan queue + batch sync, daily `attendanceSummaries` cron + dashboard charts, and single/bulk unrecorded absence recording; verified in Chrome and `pnpm verify` (201/201).
