---
name: verify-production
description: >-
  After a merge to main, verify the deployed production commit matches main
  using read-only health and setup-status checks and report the result.
---

# Verify production after merge

Read-only verification only. Never run `cf:deploy`, `secrets:sync`, restore, or write calls against production. Never trigger or send a WhatsApp message.

## Steps

1. **Get expected commit:** Run `git fetch origin main && git rev-parse origin/main` and record the full SHA on `main`.
2. **Check Deploy workflow:** Inspect the latest push run on `main` via `gh run list --workflow deploy.yml --limit 5` and confirm it succeeded for that SHA.
3. **Compare live commit (read-only):** Using the production base URL (without logging secrets or querying school data), run:
   - `GET <PRODUCTION_URL>/api/health` — confirm HTTP `200`, `status === "ok"`, every value in `checks` is `true`, and `commit` equals `origin/main` SHA.
   - `GET <PRODUCTION_URL>/api/auth/setup-status` — confirm HTTP `200`, `configured === true`, `passwordAuthReady === true`, and `backendError === null`.
4. **Report in English:** State expected `main` SHA, live `commit`, Deploy run link/status, health and setup-status fields, and any mismatch or unreachable check. Never claim live school behavior is fixed beyond what the read-only endpoints prove.
