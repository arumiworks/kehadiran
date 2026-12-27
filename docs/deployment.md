# Test, preview, and deploy

| Workflow | Runs                                                                  | Does                                                                                      |
| -------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Test     | On every pull request, and before a deploy                            | `pnpm verify`                                                                             |
| Preview  | On pull requests from this repository that change more than documents | Deploys Worker `spensada-kehadiran-preview` and prints its address as a notice in the run |
| Deploy   | On `main`, after Test                                                 | Deploys Worker `spensada-kehadiran`                                                       |

A merge to `main` deploys to the school. Do not auto-merge.

## Preview

The preview uses fictional data only (D-70). It has its own Firebase project, its own R2 bucket, and no scheduled backup. `scripts/check-preview.mjs` stops the run when a secret is missing, or when the preview project or bucket is the production one. There is no fallback to production.

All pull requests share one preview Worker, so it shows the last one that ran.

### Set it up once

The repository owner does this. Never put a value in chat, an issue, or a commit.

1. Create a new Firebase project for the preview. Turn on Firestore and sign-in with email and password. Sign-in with Google is optional. Publish `firestore.rules` there.
2. Create a new private R2 bucket in the same Cloudflare account.
3. In GitHub, open Settings, Secrets and variables, Actions, and add these repository secrets.

| Secret                                  | Value                                                                              |
| --------------------------------------- | ---------------------------------------------------------------------------------- |
| `PREVIEW_R2_BUCKET_NAME`                | Name of the new bucket                                                             |
| `PREVIEW_FIREBASE_PROJECT_ID`           | Project ID of the new Firebase project                                             |
| `PREVIEW_FIREBASE_SERVICE_ACCOUNT_JSON` | Service account key of that project, as JSON on one line                           |
| `PREVIEW_FIREBASE_WEB_API_KEY`          | Web API key of that project                                                        |
| `PREVIEW_FIREBASE_APP_ID`               | Web app ID of that project                                                         |
| `PREVIEW_SESSION_SECRET`                | New random text of at least 32 characters, for example from `openssl rand -hex 32` |

`CLOUDFLARE_API_TOKEN` and `R2_ACCOUNT_ID` are the ones that Deploy already uses. The token must be allowed to edit Workers and R2 for the whole account, not only the production Worker.

4. Run Preview again. Open the address in the notice straight away and create the first admin with an invented name, because anyone with the address can do it until then.
5. Add a class and import invented students. Never import or restore a school backup there.

For sign-in with Google, add the preview address to the authorized domains of the preview Firebase project.
