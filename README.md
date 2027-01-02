# PRIMA Absensi, SMP 1 Dawe Kudus

A student arrival app based on a QR code that contains only the NISN. The duty teacher scans the QR with a laptop or phone camera, or enters the NISN manually with a reason when the camera or card is unavailable. The system stores one attendance record per student per school day.

Staff sign in with a username and password, or with a Google account that an admin allowed. Students do not use this app. There are seven staff roles: Admin, TU, duty teacher, homeroom teacher, counselor (Guru BK), headmaster, and vice headmaster (Wakasek). After sign-in, Home shows the task for the current role. A duty teacher is sent to Scan QR. Admin and the duty teacher can change today's arrival hours.

A homeroom teacher views and corrects their class records; the counselor and Admin do so for the whole school. They also record and verify Izin, Sakit, and Dispensasi leave with up to 3 private attachments. Students without an arrival or approved leave become Alfa automatically after arrival closes on a school day. TU, the headmaster, and the vice headmaster read the recap. Staff download Excel, PDF, or a JPG flyer according to their permission. Admin manages the school, school years, weekly arrival hours, the school calendar with grade or class holidays, announcements, class schedules, data backups, and restore. TU and admin can upload student photos individually or in bulk by NISN.

The public page (`/publik`) shows school information, announcements, today's per-class counts, and class schedules without any student data. WhatsApp notices to parents through Fonnte are built but switched off in production until the owner enables them (D-126).

## Tech stack

- **Backend and hosting:** Hono 5 and TypeScript on Cloudflare Workers (`cf` and `@cloudflare/vite-plugin`, single origin), Zod validation, Hono RPC, sessions through `jose`, and time zones through `date-fns` plus `@date-fns/tz`.
- **Database and auth:** Cloud Firestore through the REST API and a service account, plus Firebase Authentication.
- **Object storage:** one private Cloudflare R2 bucket bound as `STORAGE`. The Worker serves `school-assets/`, `exports/`, `imports/`, `students/` for uploaded photos, `leave-attachments/` for private leave files, and `backups/` (including deduplicated `backups/photo-store/`). QR cards are not stored.
- **Frontend and UI:** React 19, Vite 8, TanStack Router, TanStack Query, TanStack Table, shadcn/studio (`radix-ui`, `lucide-react`, `class-variance-authority`, `tw-animate-css`, lazy `recharts`), Tailwind CSS v4, React Hook Form, and Sonner. See [DESIGN.md](DESIGN.md).
- **QR and export:** `barcode-detector` (`zxing-wasm`), `qrcode`, lazy `exceljs`, lazy `fflate` for bulk photo `.zip` extraction, `jspdf` plus `jspdf-autotable`, and canvas JPEG.
- **Repository tooling:** `pnpm`, Biome, Vitest, and GitHub Actions. Node.js `>=26.0.0`.

Arrival-close finalization, absent-notice guard evaluation (`BR-WA-05`), and Fonnte WhatsApp outbox dispatch run every 5 minutes from 07:00–17:55 Asia/Jakarta (`*/5 0-10 * * *`). Daily attendance summaries run at 17:00 Asia/Jakarta (`0 10 * * *`). Automatic backup runs on the last day of each month at 22:00 Asia/Jakarta (`0 15 28-31 * *`). Admin can also create a backup immediately. Backups are kept for 1,095 days. Admin can restore a stored backup after a safety backup and by typing the school name.

## Run locally

Use Node.js `>=26.0.0` and `pnpm >=12.0.0`. On Windows, enable symlinks before cloning (`git config core.symlinks true`) so `.claude/skills` resolves to `.agents/skills`.

1. Copy the local configuration examples. Git ignores both copies.

   ```sh
   cp .dev.vars.example .dev.vars
   cp .env.example .env.local
   ```

2. Fill the secrets in `.dev.vars` and the Firebase variables in `.env.local`.
3. Install dependencies and start the development server:

   ```sh
   pnpm install
   pnpm dev
   ```

## Main commands

| Command                                          | Purpose                                                        |
| ------------------------------------------------ | -------------------------------------------------------------- |
| `pnpm dev`                                       | Run Vite and the local Cloudflare Worker                       |
| `pnpm verify:static`                             | Run lint, typecheck, tests, and visual checks (no build)       |
| `pnpm verify`                                    | Run everything the Test check runs, before you push            |
| `pnpm lint`                                      | Run Biome lint and format checks                               |
| `pnpm lint:fix`                                  | Fix Biome lint and format issues                               |
| `pnpm typecheck`                                 | Regenerate Cloudflare types and check TypeScript               |
| `pnpm test`                                      | Run the Vitest suite                                           |
| `pnpm build`                                     | Build the React and Worker bundles (`vite build`)              |
| `pnpm calendar:pull`                             | Refresh `src/shared/calendar/kalender.json` from pinned source |
| `pnpm secrets:sync -- --from-dev-vars --dry-run` | Dry-run secret sync to Cloudflare Workers                      |
| `pnpm run cf:deploy`                             | Build and deploy the Worker and secrets to Cloudflare          |

## GitHub and Cloudflare secrets

These GitHub repository secrets for `arumiworks/kehadiran` are listed below. `.github/workflows/deploy.yml` wires 10 required secrets plus the optional `FONNTE_API_TOKEN`. The three S3-style R2 secrets in the last row are not wired anywhere; the owner is deleting them (K8, `OWN-05` in [Tasks](docs/agent/TASKS.md)), and the row goes away once the owner confirms it:

| Secret                                                                                                   | Location                        | Purpose                                                                                                                |
| -------------------------------------------------------------------------------------------------------- | ------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `CLOUDFLARE_API_TOKEN`                                                                                   | GitHub secret                   | Authenticate `cf deploy` and secret sync in CI                                                                         |
| `R2_ACCOUNT_ID`                                                                                          | GitHub secret                   | Used as `CLOUDFLARE_ACCOUNT_ID` for Worker and R2 deploy                                                               |
| `R2_BUCKET_NAME`                                                                                         | GitHub secret                   | Production R2 bucket name read by `cloudflare.config.ts`                                                               |
| `FIREBASE_SERVICE_ACCOUNT_JSON`                                                                          | GitHub secret and Worker secret | Firestore REST service-account credentials                                                                             |
| `FIREBASE_WEB_API_KEY`                                                                                   | GitHub secret and Worker secret | Username and password sign-in through Firebase Identity Toolkit                                                        |
| `SESSION_SECRET`                                                                                         | GitHub secret and Worker secret | Random secret of at least 32 characters for session and CSRF signing                                                   |
| `FONNTE_API_TOKEN` (optional)                                                                            | GitHub secret and Worker secret | Fonnte WhatsApp API token (D-106); synced only when non-empty and never required to deploy                             |
| `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID` | GitHub secret, Vite build       | Firebase Web SDK config for Sign in with Google. `VITE_FIREBASE_PROJECT_ID` is also the `FIREBASE_PROJECT_ID` fallback |
| `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`                                                | GitHub secret                   | Not used by the deploy; awaiting owner deletion (K8)                                                                   |

[Test and deploy](docs/deployment.md) explains when the checks and the deploy run.

## Documents

- [Attendance design](docs/absensi/rancangan.md)
- [Feature plans](docs/absensi/plans/README.md)
- [Spensada adaptation](docs/adaptasi/README.md)
- [Session context](docs/agent/CONTEXT.md)
- [Decisions](docs/agent/DECISIONS.md)
- [Task list and remaining work](docs/agent/TASKS.md)
- [Progress](docs/agent/PROGRESS.md)
- [Agent workflow](docs/agent/README.md)
- [Product](PRODUCT.md)
- [Design](DESIGN.md)
- [Impeccable skill](.agents/skills/impeccable/SKILL.md)
- [Plain Indonesian UI copy](.agents/skills/bahasa-indonesia-plain/SKILL.md)
- [Screen cleaning (deslop-ui)](.agents/skills/deslop-ui/SKILL.md)
- [Visual pipeline](visuals/README.md)
- [Gerbang pagi release note](changelog/gerbang-pagi.mdx)
- [Attendance, recap, and download release note](changelog/absensi-rekap-ekspor.mdx)
- [Backup and restore release note](changelog/cadangan-pemulihan.mdx)
- [Student photos release note](changelog/foto-siswa.mdx)
- [Changelog images](docs/changelog_images.md)
