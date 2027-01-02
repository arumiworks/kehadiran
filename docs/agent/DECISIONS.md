# Decisions in force

In-force decisions by topic. Full verbatim texts (plus superseded/archived ones) live in `docs/agent/decisions/`.

## Product and roles

- **D-01:** NISN QR arrival scan; 1/day/student; threshold splits Present/Late.
- **D-02:** Staff roles, no student accounts (updated by D-103, D-113 to 7 roles).
- **D-04:** Admin sets unique username and allowed Google email.
- **D-09:** Browser camera scans NISN; tables sort and filter.
- **D-12:** Manual NISN entry with reason if camera/card fails; 1/day holds.
- **D-24:** Multi-role staff; homeroom scope follows `classAssignments`.
- **D-27:** First admin created once via setup endpoints, locking atomically.
- **D-29:** `/api/me` reads active homeroom assignments; staff form syncs class.
- **D-30:** Student/XLSX fields (optional contact/address added by D-115).
- **D-32:** Deactivate transferred/graduated students; delete only with null `lastAttendanceDate`.
- **D-33:** Classes follow active school year; old entries keep recorded class.
- **D-42:** Home prioritizes Scan QR for multi-role `duty_teacher`.
- **D-47:** Role access matrix (updated by D-103, D-113).
- **D-48:** Correction scope: active homeroom + Admin (counselor added by D-113).
- **D-102:** No student accounts/portal; staff record and verify leaves.
- **D-103:** Add `counselor` (Guru BK) and `vice_headmaster` (= headmaster RO); no basic teacher role.
- **D-104:** Scanning stays with duty teacher or admin; no station account.
- **D-113:** Counselor: school-wide view, recaps, corrections, leave verify; no scan/restore.
- **D-115:** Optional `parentWhatsapp`, `parentName`, `address` on students and XLSX import.

## Attendance, calendar, and leaves

- **D-22:** Homeroom records absences with reason; no auto-lock; audited.
- **D-23:** On threshold = Present; after = Late; holiday scan rejected.
- **D-36:** Web Audio scan tones; 3 s duplicate NISN debounce.
- **D-50:** Disjoint status counts (updated by D-107, D-109 to 6 statuses + Dispensasi).
- **D-74:** Import holidays from `kalender`; `/calendar`; closed days skip Alfa.
- **D-75:** Local-first QR scan, light prefetch, IndexedDB queue, batch sync.
- **D-105:** Arrival-only stays (D-01); checkout scan and departure windows dropped.
- **D-107:** Auto-Alfa after close on effective school days only (replaces D-82).
- **D-108:** Approved leave beats later scan/correction with staff conflict marker.
- **D-109:** `Dispensasi` (6th status) counts as attendance %, excluded from absences.
- **D-110:** Versioned weekly arrival hours + special schedules (replaces D-03).
- **D-111:** Grade/class holidays coexist with school-wide holidays.
- **D-112:** Admin/duty teacher override today's arrival hours with reason (duty: today only).
- **D-114:** No emergency mode or 7-day backdate lock; keep D-22.
- **D-119:** Leave files: <=3 (JPG/PNG/WebP/PDF, <=10 MB) in private R2 with open/download log.
- **D-120:** Standardized reason lists + note (5–255 for "Lainnya") (replaces D-35, D-49).

## Reports, exports, and public page

- **D-10:** JPG flyer: 1-day recap, logo, date, counts, class summary (no names/NISN).
- **D-11:** PDF exports follow role scope (TU ops, leadership/BK recap, homeroom class).
- **D-21:** Excel student import (diff preview) and recap export.
- **D-31:** Browser-generated A4 PDF and PNG/ZIP QR cards (emblem, name, class, NISN, QR).
- **D-51:** Exports match `/api/reports/attendance` for full filter scope and archive to R2.
- **D-78:** Automatic `No.` row numbers on tables, Excel, and PDFs.
- **D-79:** Beranda draws real charts lazily; invented `attendance-chart` banned.
- **D-86:** Opsi C (Matriks Dua Zona) flyer and white IBM Plex Sans PDFs.
- **D-116:** `/publik`: school info, announcements, today's class counts, zero PII.
- **D-117:** Read-only class schedules on staff screens and `/publik`, zero PII.
- **D-121:** No CSV export; keep XLSX, PDF, and Option C JPG flyer.

## Notifications

- **D-106:** Fonnte WhatsApp via HTTPS outbox; owner accepts risk; secret + guards.
- **D-126:** Keep WhatsApp off until PR 1/2/2B live (K3); Workers Free 50-call cap (K9).

## Architecture, storage, and backups

- **D-06:** QR holds only NISN (UI stack updated by D-87).
- **D-07:** Hono.js + TypeScript API on Cloudflare Workers.
- **D-14:** Repo `arumiworks/kehadiran` (ex `akubapakmu/kehadiran`), 1 prod + local dev.
- **D-15:** Hono, Zod, Hono RPC, Firestore REST, Firebase Auth, `jose`.
- **D-16:** React, Vite, TanStack, Tailwind v4, RHF, Zod, Sonner (UI updated by D-87).
- **D-17:** One private R2 bucket via Worker (`school-assets`, `exports`, `imports`, `students`, `leave-attachments`, `backups`).
- **D-18:** Single-package repo (`src/{web,worker,shared}`), date-fns, barcode-detector, qrcode, lazy exceljs, jspdf.
- **D-19:** `pnpm`, Biome, Vitest, GitHub Actions.
- **D-20:** Config examples, Zod env checks, secret-sync script.
- **D-28:** Public cached `GET /api/assets/school/:filename`; admin `PUT` <=2 MB.
- **D-39:** Node.js 26 CI/deploy; square SMP 1 Dawe emblem fallback.
- **D-53:** Periodic backup, 1,095-day R2 archive retention (monthly via D-55).
- **D-55:** Auto-backup last day of month 22:00 WIB; manual backup stays.
- **D-59:** Admin-only restore after safety backup and school-name check.
- **D-60:** R2 `students/` holds uploaded photos; QR cards stay browser-made.
- **D-76:** Bulk photo upload by NISN + deduplicated backup photo store.
- **D-118:** No auto-delete of live records until written policy (replaces D-25 deletion).

## Design, copy, and visuals

- **D-37:** Impeccable hooks; `impeccable detect --json` after UI changes.
- **D-41:** Staff copy in plain Indonesian (`bahasa-indonesia-plain`), `"Anda"`.
- **D-43:** Duty-teacher phone: student name, class, status are largest.
- **D-44:** School work tool look, not marketing.
- **D-46:** PRIMA landscape logo on sign-in (`public/brand/logo-prima-landscape.png`).
- **D-54:** No videos unless owner asks.
- **D-68:** Keep `bahasa-indonesia-plain` and `deslopify-ui`; require `deslop-ui`.
- **D-69:** Adapt referensiweb workflow; no Pusat IFP, clay cast, 3D, or video.
- **D-71:** `visuals/` pipeline replaces `.agents/illustration/`.
- **D-77:** Transparent square emblem without altering interior art.
- **D-87:** Carbon removed; shadcn/studio neutral monochrome (icons updated by D-131).
- **D-95:** `config/aliases.ts`, token discipline in `DESIGN.md`, secret map docs.
- **D-127:** Visual guides follow `DESIGN.md` shadcn/studio look; keep 7 images (K6).
- **D-131:** Hugeicons Pro (stroke rounded) in `src/web/components/icons/` replaces `lucide-react` (updates D-87; K6).

## Operations, safety, and workflow

- **D-57:** Repo docs, commits, PRs, prompts in English; UI copy in Indonesian.
- **D-65:** Owner restores live school data; agents never touch live data.
- **D-72:** No PR preview; never use prod Firebase/R2 or live snapshots in dev/tests.
- **D-73:** Write feature plans before building (folder moved to `docs/plans/` by D-129).
- **D-89:** SHA-pinned GitHub Actions; weekly grouped Dependabot.
- **D-90:** PR `Test` docs-only fast path (deploy-skip half replaced by D-124).
- **D-92:** Keep 9 skills incl. `deslopify-ui`; prune unused skills.
- **D-93:** Claude Code parity (`CLAUDE.md`, `.claude/`) + `scripts/agent-setup.sh`.
- **D-94:** Lazy non-hot routes with Skeleton fallback + bundle report.
- **D-98:** Spec/decision replacements need owner approval.
- **D-99:** Adaptation/spec docs in English; staff copy in Indonesian.
- **D-123:** ADP-P1–P7 opened and shipped 29–31 Dec 2026 (WA off per D-126).
- **D-124:** Every push to `main` deploys, incl. docs-only (replaces D-90 deploy half; K2).
- **D-125:** Standing rule: no `main` ruleset; repo visibility settled (K1).
- **D-128:** Owner deletes 3 unused GitHub R2 secrets; agents never touch (K8).
- **D-129:** Shipped `adaptasi`/`rancangan.md` merged into `docs/spec/` and archived (K4).
- **D-130:** Byte-budgeted one-home docs, 10-line `PROGRESS.md`, in-force `DECISIONS.md` (K5).
