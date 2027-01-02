# PRIMA Absensi, SMP 1 Dawe Kudus

Student arrival attendance app using NISN-only QR codes. Duty teachers scan with a laptop or phone camera, or enter NISN manually with a reason when the camera or card is unavailable. One record is stored per student per school day.

Seven staff roles sign in with username/password or an allowed Google account (students have no accounts): Admin, TU, duty teacher, homeroom teacher, counselor (Guru BK), headmaster, and vice headmaster (Wakasek). See [`PRODUCT.md`](PRODUCT.md) and [`docs/spec/`](docs/spec/README.md) for full rules.

The public page (`/publik`) displays school info, announcements, today's per-class aggregate counts, and class schedules with zero student PII. WhatsApp parent notices via Fonnte are built but switched off in production until the owner enables them (`D-126`).

## Tech stack

- **Backend and hosting:** Hono 5 and TypeScript on Cloudflare Workers (`cf` and `@cloudflare/vite-plugin`, single origin), Zod, Hono RPC, `jose`, `date-fns` + `@date-fns/tz`.
- **Database and auth:** Cloud Firestore REST with a service account, plus Firebase Authentication.
- **Storage:** One private Cloudflare R2 bucket (`STORAGE`): `school-assets/`, `exports/`, `imports/`, `students/`, `leave-attachments/`, and `backups/`. QR cards stay browser-only.
- **Frontend:** React 19, Vite 8, TanStack Router/Query/Table, shadcn/studio (`radix-ui`, `lucide-react`, lazy `recharts`), Tailwind CSS v4, React Hook Form, Sonner ([`DESIGN.md`](DESIGN.md)).
- **QR and export:** `barcode-detector` (`zxing-wasm`), `qrcode`, lazy `exceljs`, lazy `fflate`, `jspdf` + `jspdf-autotable`, canvas JPEG.
- **Tooling:** `pnpm` 12, Biome, Vitest, GitHub Actions, Node.js `>=26.0.0`.

Crons (`Asia/Jakarta`): arrival-close, absent-notice check, and WhatsApp dispatch every 5 min `07:00–17:55` (`*/5 0-10 * * *` UTC); daily summary at `17:00` (`0 10 * * *` UTC); monthly backup on the last day at `22:00` (`0 15 28-31 * *` UTC, 1,095-day R2 archive retention; live Firestore records are never auto-deleted per `D-118`).

## Run locally

Use Node.js `>=26.0.0` (or run `bash scripts/agent-setup.sh`) and `pnpm >=12.0.0`. On Windows, clone with `git config core.symlinks true` so `.claude/skills` resolves.

```sh
cp .dev.vars.example .dev.vars
cp .env.example .env.local
# Fill secrets in .dev.vars and Firebase public config in .env.local
pnpm install
pnpm dev
```

## Main commands

- `pnpm dev` — Run Vite and the local Cloudflare Worker.
- `pnpm verify:static` — Lint, typecheck, tests, and visual check (no build).
- `pnpm verify` — Full CI check including `vite build`. Run before pushing.
- `pnpm lint` / `pnpm lint:fix` — Biome lint and format checks/fixes.
- `pnpm typecheck` — Regenerate Cloudflare types and run `tsc --noEmit`.
- `pnpm test` — Run the Vitest suite.
- `pnpm build` — Build client and Worker bundles (`vite build`).
- `pnpm docs:check` — Advisory check of docs affected by current changes.
- `pnpm calendar:pull` — Refresh `src/shared/calendar/kalender.json`.
- `pnpm visuals` / `pnpm visuals:index` — Validate visual tasks and rewrite `visuals/INDEX.md`.
- `pnpm secrets:sync -- --from-dev-vars --dry-run` — Dry-run Worker secret sync.
- `pnpm run cf:deploy` — Build and deploy to Cloudflare Workers.

## GitHub and Cloudflare secrets

`.github/workflows/deploy.yml` wires **10 required secrets** plus optional `FONNTE_API_TOKEN`. The last three S3-style R2 secrets are unused and pending owner deletion (`K8`, `D-128`):

- `CLOUDFLARE_API_TOKEN` — Authenticate `cf deploy` and secret sync in CI.
- `R2_ACCOUNT_ID` — Maps to `CLOUDFLARE_ACCOUNT_ID` for Worker and R2 deploy.
- `R2_BUCKET_NAME` — Production R2 bucket read by `cloudflare.config.ts`.
- `FIREBASE_SERVICE_ACCOUNT_JSON` — Firestore REST service-account credentials.
- `FIREBASE_WEB_API_KEY` — Username/password sign-in via Firebase Identity Toolkit.
- `SESSION_SECRET` — >=32-character secret for session and CSRF signing.
- `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID` — Firebase Web SDK config (`VITE_FIREBASE_PROJECT_ID` also maps to `FIREBASE_PROJECT_ID`).
- `FONNTE_API_TOKEN` (optional) — Fonnte token (`D-106`), synced only when non-empty.
- `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` — Unused; awaiting owner deletion (`K8`, `D-128`, `OWN-05`).

See [Test and deploy](docs/deployment.md) for workflow rules and rollback steps.

## Documents

- [Live specification](docs/spec/README.md) · [Feature plans](docs/plans/README.md) · [Product](PRODUCT.md) · [Design](DESIGN.md)
- [Session context](docs/agent/CONTEXT.md) · [Decisions](docs/agent/DECISIONS.md) · [Tasks](docs/agent/TASKS.md) · [Progress](docs/agent/PROGRESS.md)
- [Agent workflow](docs/agent/README.md) · [Visual pipeline](visuals/README.md) · [Changelog images](docs/changelog_images.md)
- [Archived historical docs](docs/agent/archive/adaptasi/README.md) · [Original design](docs/agent/archive/absensi/rancangan.md)
- Release notes: [Gerbang pagi](changelog/gerbang-pagi.mdx), [Absensi/rekap/ekspor](changelog/absensi-rekap-ekspor.mdx), [Cadangan/pemulihan](changelog/cadangan-pemulihan.mdx), [Foto siswa](changelog/foto-siswa.mdx)
