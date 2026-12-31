# Test and deploy

| Workflow | Runs                                      | Does                                                                                                                                                                                                                                                |
| -------- | ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Test     | On every pull request                     | Classifies paths (`scripts/ci/changed-scope.sh`): runs full `pnpm verify`, built-Worker smoke test (`scripts/ci/smoke-preview.mjs`), and bundle report (`scripts/ci/bundle-report.mjs`) on code/config/visual changes; `docs-lint` on docs-only PRs |
| Deploy   | On push to `main` and `workflow_dispatch` | Single job (`Verify and deploy`) running on **every** push to `main`, including docs-only pushes (D-124): `pnpm verify:static`, `pnpm build`, `pnpm run cf:deploy -- --prebuilt`, and post-deploy health check                                      |

Every merge or push to `main` deploys straight to the school production Worker (`spensada-kehadiran`), including docs-only pushes (D-124, replacing the deploy-skip half of D-90 so a docs-only push can never replace and skip a pending code deploy). The PR `Test` classifier (`scripts/ci/changed-scope.sh`) still runs the light `docs-lint` path on docs-only PRs: a path is treated as docs-only only when it is `docs/*` or `*.md`, after excluding `visuals/`, `public/`, `src/`, `changelog/`, `scripts/`, `.github/`, `.agents/`, `.claude/`, and `.codex/`. Any other path, including root config such as `package.json`, runs full verify, smoke test, and bundle report. Do not auto-merge.

Do **not** edit Worker settings, variables, routes, or bindings in the Cloudflare dashboard: `scripts/deploy-cf.mjs` runs `cf deploy --force`, which overwrites dashboard-only edits from `cloudflare.config.ts`. Manage Worker configuration in Git and secrets via GitHub secrets.

There is no pull-request preview (D-72).

## Dependency updates (Dependabot)

`.github/dependabot.yml` checks `github-actions` and `npm` dependencies weekly (minor and patch updates grouped per ecosystem, max 5 open PRs each, commit prefix `chore(deps)`). All third-party GitHub Actions in `.github/` are pinned to full commit SHAs.

Dependabot pull requests deploy straight to production when merged into `main`, so the owner reviews and merges them deliberately rather than auto-merging.

## Post-deploy health check

After `pnpm run cf:deploy -- --prebuilt` succeeds, Deploy reads the GitHub repository variable `PRODUCTION_URL` (the production base URL without a trailing slash or `/api/health`).

- If `PRODUCTION_URL` is unset or empty, the step prints an `::error::` notice and fails the job.
- If `PRODUCTION_URL` is set, the step retries up to 6 times, 10 seconds apart:
  1. Requests `${PRODUCTION_URL}/api/health` and requires HTTP 200 with JSON `status == "ok"` and `commit == GITHUB_SHA` (injected at build time via Vite `define`).
  2. Requests `${PRODUCTION_URL}/api/auth/setup-status` and requires HTTP 200 with JSON `configured == true`, `passwordAuthReady == true`, and `backendError == null`.
- If all 6 attempts fail, the job fails and points to the rollback steps below.

## Roll back

### 1. Redeploy the previous good commit from `main`

1. Create a revert pull request against `main` (`git revert <bad-commit>`), wait for Test to pass, and merge it. Merging to `main` automatically runs Deploy with the reverted code.
2. If you need to re-run Deploy manually on the current `main` tip (for example after a transient Cloudflare outage), open **Actions -> Deploy to Cloudflare Workers -> Run workflow** (`workflow_dispatch`) on branch `main`.

### 2. Immediate Cloudflare Worker version rollback

If the school needs traffic restored immediately while preparing a revert PR, roll back to a previous Worker version in Cloudflare:

- **Cloudflare dashboard:** open **Workers & Pages -> `spensada-kehadiran` -> Deployments** (or **Version History**) and roll back to the previous known-good version.
- **`cf` CLI:** list recent versions and route 100% of traffic back to a known-good version ID:

  ```sh
  pnpm exec cf workers versions list
  pnpm exec cf workers deployments create \
    --worker spensada-kehadiran \
    --strategy percentage \
    --versions '[{"version_id":"<previous-version-id>","percentage":100}]'
  ```

  Add `--bypass-deployment-checks` if a Worker secret changed between the two versions.

## Secret mappings

In `.github/workflows/deploy.yml`, two Worker environment variables currently read from GitHub secrets with different names:

| Workflow env variable   | Current GitHub secret      | Suggested future rename (owner action)                                                 |
| ----------------------- | -------------------------- | -------------------------------------------------------------------------------------- |
| `CLOUDFLARE_ACCOUNT_ID` | `R2_ACCOUNT_ID`            | Add/rename secret to `CLOUDFLARE_ACCOUNT_ID` and update `deploy.yml` in a follow-up PR |
| `FIREBASE_PROJECT_ID`   | `VITE_FIREBASE_PROJECT_ID` | Keep as shared fallback or add a dedicated `FIREBASE_PROJECT_ID` secret if desired     |

`FONNTE_API_TOKEN` (optional, D-106) is passed through `.github/workflows/deploy.yml`, `scripts/deploy-cf.mjs`, and `scripts/sync-cf-secrets.mjs` only when non-empty. It is intentionally omitted from `cloudflare.config.ts` required bindings so deploys still succeed before the school enables parent WhatsApp notices. Never store `FONNTE_API_TOKEN` in Git, Firestore, or frontend bundles.

Do not rename GitHub secrets inside an automated PR without updating the workflow and verifying the secret exists first.

## Scheduled triggers

Defined in `cloudflare.config.ts`:

| Cron (UTC)       | School time (Asia/Jakarta)     | Action                                                                                                    |
| ---------------- | ------------------------------ | --------------------------------------------------------------------------------------------------------- |
| `*/5 0-10 * * *` | Every 5 min, 07:00–17:55       | Finalize closed arrival windows (`auto_alfa`, leaves, `isFinal`), evaluate `BR-WA-05`, dispatch WA outbox |
| `0 10 * * *`     | Every day at 17:00             | Write `attendanceSummaries/{date}` (ABS-30)                                                               |
| `0 15 28-31 * *` | Last day of the month at 22:00 | Create monthly backup in R2 `backups/`                                                                    |
