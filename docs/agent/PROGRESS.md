# Attendance app progress

## Current state

- **AUD-08 (Alias cleanup, shadcn/studio token discipline rule, secret-mapping docs):** Merged on `main` (PR #45, completing the 8-PR audit remediation series `#38`, `#46`, `#40`–`#45`) per D-95.
  - Confirmed 0 `@web/` imports across `src/` and `scripts/` and confirmed `tests/` directory does not exist.
  - Created `config/aliases.ts` exporting `sharedAliases` (`@`, `@worker`, `@shared`), imported it in `vite.config.ts` and `vitest.config.ts`, removed `"@web/*"` from `tsconfig.json` and added `"config/aliases.ts"` to `include`, and removed `"tests/**/*.test.ts"` from `vitest.config.ts`.
  - Added shadcn/studio token-discipline rule to `DESIGN.md` (adapted from pre-D-87 Carbon audit wording per owner approval, with no code migration in this PR).
  - Documented `CLOUDFLARE_ACCOUNT_ID <- R2_ACCOUNT_ID` and `FIREBASE_PROJECT_ID <- VITE_FIREBASE_PROJECT_ID` secret mappings plus suggested owner renames in `docs/deployment.md` (no GitHub secrets modified).
  - Verification: `pnpm verify` passed (Biome lint, `cf workers types`, `tsc --noEmit`, Vitest **35/35 files, 211/211 tests**, `pnpm visuals`, and `vite build`). Live production `Deploy to Cloudflare Workers` on `main` (`f9f759f`, run `52309974988`) passed in **50s** (down from `4m 13s` before AUD-01).
- **Local scan gate:** A homeroom correction that already has an arrival time stays recorded on the device. Only an absence with no arrival time can still be overridden by a later scan.
- **Backup and restore honesty:** A backup snapshot clears `photoUpdatedAt` when the photo file was not copied. Restore checks those photo files before changing school data, and returns school data from the safety backup if a later step fails.
- **Export archive period:** Homeroom archives of class recap and class-report files use the same assignment dates as the attendance report.
- **Living docs:** The decision index, README, deployment classifier note, changelog image notes, and dashboard plan match the current repo name and shadcn/studio screens.
- **Spensada adaptation batch 1 (ADP-01, D-96 to D-100):** Documentation only. Added `docs/adaptasi/README.md`, `docs/adaptasi/gap-map.md`, and `docs/adaptasi/open-questions.md`. Live attendance rules, roles, QR cards, PDFs, flyers, logos, and Firebase setup are unchanged. Pull request #52. Verification: `pnpm verify` passed (Biome lint, `cf workers types`, `tsc --noEmit`, Vitest **35/35 files, 218/218 tests**, `pnpm visuals`, and `vite build`). Pull request Test check passed (`docs-lint`).
- **Spensada adaptation batch 2 (ADP-02, D-101 to D-104):** Documentation only. Added `docs/adaptasi/product-overview.md` and `docs/adaptasi/roles.md`. Closed W-13 through W-16. Live roles and attendance rules stay unchanged. Verification: `pnpm verify` passed (Biome lint, `cf workers types`, `tsc --noEmit`, Vitest **35/35 files, 218/218 tests**, `pnpm visuals`, and `vite build`).
- **Stack & visuals baseline:** Node.js 26.15.1, pnpm 12.31.0, shadcn/studio neutral monochrome React UI (D-87), `pnpm visuals` reports 8 tasks / 7 delivered / all valid (`changelog-cover` priority 3 remains open; `empty-scans` and `og-support` installed).

## History (10 most recent)

Older history and detailed per-milestone logs live in [Progress history archive](archive/PROGRESS-history.md).

1. **Spensada adaptation batch 2 (ADP-02, D-101 to D-104):** Added the product overview and roles. Closed W-13 through W-16. Live product rules stay unchanged. `pnpm verify` passed (Biome, `cf workers types`, `tsc --noEmit`, Vitest **35/35 files, 218/218 tests**, `pnpm visuals`, `vite build`).
2. **Spensada adaptation batch 1 (ADP-01, D-96 to D-100):** Added the adaptation index, gap map, and open questions. Live product rules stay unchanged. `pnpm verify` passed (Biome, `cf workers types`, `tsc --noEmit`, Vitest **35/35 files, 218/218 tests**, `pnpm visuals`, `vite build`).
3. **Living docs:** Corrected the duplicated decision-index phrases, the README repo name, the docs-only classifier description, the changelog image notes, and the dashboard plan's chart library note. `pnpm verify` passed (Biome, `cf workers types`, `tsc --noEmit`, Vitest **35/35 files, 211/211 tests**, `pnpm visuals`, `vite build`).
4. **Export archive period:** Homeroom class recap and class-report archives now follow assignment dates, including a range that overlaps the assignment. `pnpm verify` passed (Biome, `cf workers types`, `tsc --noEmit`, Vitest **35/35 files, 212/212 tests**, `pnpm visuals`, `vite build`). Merged in PR #50.
5. **Backup and restore honesty:** Snapshot `photoUpdatedAt` is cleared when the photo file was not copied. A missing backup photo cancels restore before school data changes; a failure after writes rolls back to the safety backup. `pnpm verify` passed (Biome, `cf workers types`, `tsc --noEmit`, Vitest **35/35 files, 214/214 tests**, `pnpm visuals`, `vite build`). Merged in PR #49.
6. **Local scan gate:** The device now keeps a homeroom correction that already has an arrival time. Only an absence with no arrival time can be overridden. `pnpm verify` passed (Biome, `cf workers types`, `tsc --noEmit`, Vitest **35/35 files, 214/214 tests**, `pnpm visuals`, `vite build`). Merged in PR #48.
7. **AUD-08 (Alias cleanup, token discipline & secret docs, PR #45, D-95):** Centralized aliases in `config/aliases.ts` (removed `@web` and missing `tests/` glob), added shadcn/studio token-discipline rule to `DESIGN.md`, and documented secret mappings in `docs/deployment.md`; live Deploy passed in 50s.
8. **AUD-07 (Route code splitting & bundle report, PR #44, D-94):** Lazy-loaded non-hot routes with shadcn `Skeleton` fallback (cut `/scan` entry JS from `1,026.52 kB` / `312.40 kB` gzip to `757.07 kB` / `232.74 kB` gzip) and added report-only bundle summary in `test.yml`; CI passed in 37s.
9. **AUD-06 (Claude Code parity & setup script, PR #43, D-93):** Added `CLAUDE.md`, `.claude/skills` symlink, `.claude/settings.json` (`wiring .claude: wired`), `"!.claude"` in `biome.json`, and `scripts/agent-setup.sh`; CI passed in 41s.
10. **AUD-05 (Prune unused skills, PR #42, D-92):** Removed 13 approved unused skills from `.agents/skills/`, kept 9 skills including `deslopify-ui` (D-68), cut client CSS from 60.22 kB to 49.33 kB; CI passed in 38s.
