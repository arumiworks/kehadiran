# Attendance app progress

## Current state

- **AUD-06 (Claude Code support & agent setup script):** Implemented on stacked branch `chore/claude-code-support` over PR #42 (`chore/prune-unused-skills`) per D-93.
  - Added `CLAUDE.md` (`@AGENTS.md` + pointer to `.agents/skills`), relative symlink `.claude/skills -> ../.agents/skills`, and Windows symlink note (`git config core.symlinks true`) in `README.md`.
  - Added `.claude/settings.json` with Impeccable `SessionStart`, `PostToolUse` (`Edit|Write|MultiEdit`, timeout 5s), and `Stop` (timeout 30s) hooks matching Impeccable's Claude Code format.
  - Added `"!.claude"` to `biome.json` `files.includes` after confirming Biome followed the `.claude/skills` symlink.
  - Extracted `.agents/environment.json`'s one-line install command into `scripts/agent-setup.sh` (`set -euo pipefail`, commented steps, idempotent `~/.bashrc` PATH edit) and updated `.agents/environment.json` to run `bash scripts/agent-setup.sh`.
  - Verification: `impeccable hooks status` reported `wiring .claude: wired` and `wiring .agents: wired`; `ls -1 .claude/skills/` listed all 9 repo skills; `bash scripts/agent-setup.sh` succeeded twice in a row (86 ms and 61 ms); `pnpm verify` passed.
- **Stack & visuals baseline:** Node.js 26.15.1, pnpm 12.31.0, shadcn/studio neutral monochrome React UI (D-87), `pnpm visuals` reports 8 tasks / 7 delivered / all valid (`changelog-cover` priority 3 remains open; `empty-scans` and `og-support` installed).

## History (10 most recent)

Older history and detailed per-milestone logs live in [Progress history archive](archive/PROGRESS-history.md).

1. **AUD-06 (Claude Code parity & setup script, D-93):** Added `CLAUDE.md`, `.claude/skills` symlink, `.claude/settings.json` (`wiring .claude: wired`), `"!.claude"` in `biome.json`, and `scripts/agent-setup.sh` (idempotent across consecutive runs).
2. **AUD-05 (Prune unused skills, PR #42, D-92):** Removed 13 approved unused skills from `.agents/skills/`, kept 9 skills including `deslopify-ui` (D-68), cut client CSS from 60.22 kB to 49.33 kB; CI passed in 38s.
3. **AUD-04 (Slim agent read path, PR #41, D-91):** Indexed `DECISIONS.md`, archived Done tasks (`archive/TASKS-done.md`) and older progress (`archive/PROGRESS-history.md`), cut 4-file total from 160.4 KB to 28.6 KB; CI passed in 37s.
4. **AUD-03 (Docs-only CI/deploy skip, PR #40, D-90):** Added `changes` classifier and `docs-lint` fast path in `test.yml` plus matching push-range skip in `deploy.yml`; CI verified `changes` (4s) + `verify` (34s).
5. **AUD-02 (SHA-pinned actions & Dependabot, PR #39, D-89):** Pinned all `.github/` actions to commit SHAs and added weekly grouped `.github/dependabot.yml`; `grep -R "uses: .*@v" .github` returned 0 hits; CI passed in 34s.
6. **AUD-01 (Single-job Deploy & health check, PR #38, D-88):** Added `.github/actions/setup`, moved `build` to `vite build`, added `verify:static`, consolidated `deploy.yml` with `PRODUCTION_URL` `/api/health` check and rollback docs; CI passed in 39s.
7. **ABS-33 (shadcn/studio full React migration, PR #37, D-87):** Removed Carbon (`@carbon/*`, `sass`, `carbon.scss`), added 21 Radix-backed primitives + lazy Recharts, neutral monochrome light theme; CSS cut from 935 kB to 60.22 kB; `pnpm verify` 35/35 files, 210/210 tests.
8. **ABS-31 (Option C recap flyer & IBM Plex Sans PDF, PR #36, D-86):** Shipped Opsi C (`Matriks Dua Zona`) flyer, closed-day disabling, and embedded static IBM Plex Sans TTF fonts in `report-pdf.ts`; verified in Chrome and `pnpm verify` (210/210).
9. **ABS-25, ABS-28, ABS-30, ABS-32 (PR #35, D-82–D-85):** Recaptured 5 covers at `2400×1260`, local-first IndexedDB QR scan queue + batch sync, daily `attendanceSummaries` cron + dashboard charts, and single/bulk unrecorded absence recording; verified in Chrome and `pnpm verify` (201/201).
10. **ABS-23, ABS-24, ABS-26, ABS-27, ABS-29 (PR #34, D-81):** Shipped `/calendar` + `arumiworks/kalender` import, transparent square emblem PNG, automatic `No.` row numbers, 5-wave scan prefetch + `countQuery`, and NISN bulk photos with deduplicated `backups/photo-store/`; verified in Chrome and `pnpm verify` (156/156).
