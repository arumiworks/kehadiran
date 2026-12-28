# Test and deploy

| Workflow | Runs                                       | Does                                |
| -------- | ------------------------------------------ | ----------------------------------- |
| Test     | On every pull request, and before a deploy | `pnpm verify`                       |
| Deploy   | On `main`, after Test                      | Deploys Worker `spensada-kehadiran` |

A merge to `main` deploys to the school. Do not auto-merge.

There is no pull-request preview (D-72).

## Scheduled triggers

Defined in `cloudflare.config.ts`:

| Cron (UTC)       | School time (Asia/Jakarta)     | Action                                      |
| ---------------- | ------------------------------ | ------------------------------------------- |
| `0 10 * * *`     | Every day at 17:00             | Write `attendanceSummaries/{date}` (ABS-30) |
| `0 15 28-31 * *` | Last day of the month at 22:00 | Create monthly backup in R2 `backups/`      |
