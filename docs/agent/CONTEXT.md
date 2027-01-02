# Session context

System map, invariants, and known pitfalls. Live behavior: [`docs/spec/`](../spec/README.md). Decisions: [`DECISIONS.md`](DECISIONS.md). Open work: [`TASKS.md`](TASKS.md).

## System map

- **Product:** PRIMA Absensi for SMP Negeri 1 Dawe Kudus (arrival-only QR attendance, 7 staff roles, no student accounts).
- **Stack:** React 19 + Vite 8 + TanStack Router/Query/Table + Tailwind v4 + shadcn/studio (`radix-ui`, `lucide-react`, lazy `recharts`), Hono 5 on Cloudflare Workers (`cf` + `@cloudflare/vite-plugin`), Zod + Hono RPC, `jose`, Firestore REST, Firebase Auth, private R2 (`STORAGE`), Node 26, `pnpm` 12, Biome, Vitest.
- **Paths:**
  - `src/shared/` — domain constants, Zod schemas, pure calculators (`attendance-status.ts`, `schedule.ts`, `leaves.ts`, `reports.ts`, `public-info.ts`, `whatsapp.ts`).
  - `src/worker/` — Hono routes (`routes/*.ts`), Firestore/R2/Auth/cron stores (`lib/*.ts`), `scheduled.ts`.
  - `src/web/` — router (`router.tsx`), screens (`routes/*.tsx`), primitives (`components/ui/`), scan queue (`lib/scan-{offline,sync}.ts`), exporters (`report-{xlsx,pdf,flyer}.ts`, `student-{xlsx,qr-cards,bulk-photos}.ts`).
  - `config/aliases.ts` — shared `@`, `@worker`, `@shared` aliases.
- **Crons (UTC, `Asia/Jakarta`):** `*/5 0-10 * * *` (arrival-close finalizer, WA absent check, WA dispatch), `0 10 * * *` (daily summary + 90-day backfill), `0 15 28-31 * *` (monthly backup).
- **UI system:** shadcn/studio neutral monochrome light theme (`DESIGN.md` + `deslop-ui` win over Impeccable); visual guides in `visuals/MASTER.md` and `.impeccable/`.

## Invariants

- **Protected behavior:** Do not change attendance rules, roles, QR cards, PDF/flyer output, Firebase setup, or `public/brand/` unless written in an active plan in `docs/plans/`.
- **Live-data safety:** Never touch production Firebase, R2, live snapshots, or GitHub secrets. The owner restores live data and deletes unused secrets (`D-65`, `D-72`, `D-128`).
- **WhatsApp safety:** Never call the real Fonnte API or send any WhatsApp message (`D-126`).
- **Language:** Repo docs, commits, and PR text in English; staff UI in plain Indonesian addressing staff as `"Anda"` (`D-41`, `D-57`, `D-68`). Fictional data only.
- **Boundaries:** Keep `deslopify-ui` installed; no Carbon (`D-87`), no unrequested videos (`D-54`), no CSV export (`D-121`).
- **Zero PII public/flyer:** `/publik`, `/api/public/*`, and JPG flyers never expose student names, NISN, NIS, photos, parent contacts, or staff emails (`D-10`, `D-116`, `D-117`).
- **Retention:** Never auto-delete live Firestore records (`D-118`).
- **Deploy:** Every push to `main` runs `cf deploy --force` (`D-124`); never edit Worker settings in the dashboard. Do not check, propose, or ask about `main` ruleset or repo visibility (`D-125`).

## Known pitfalls

- **Workers Free 50-subrequest cap (`D-126`):** Use `FirestoreClient.getDocuments` (`batchGet`, max 500) and batched `:commit` writes; avoid per-student/day REST loops.
- **Browser-only `exceljs`:** Never import `exceljs` in `src/worker/`.
- **Date strings:** `Math.min` returns `NaN` on `YYYY-MM-DD`; use lexicographical ternaries.
- **Legacy backups/schemas:** Keep hydration defaults and restore parity with pre-change backups.
- **Temp secret cleanup:** `scripts/deploy-cf.mjs` and `scripts/sync-cf-secrets.mjs` must delete temp dirs in `finally` using `process.exitCode`.
- **Node version:** Run `bash scripts/agent-setup.sh` if Node 26 is missing.
