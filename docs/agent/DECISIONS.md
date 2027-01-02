# Attendance app decisions

Compact index of binding decisions. Full verbatim text lives in [D-01–D-40](decisions/D-01-D-40.md), [D-41–D-80](decisions/D-41-D-80.md), [D-81–D-120](decisions/D-81-D-120.md), and [D-121–D-160](decisions/D-121-D-160.md). All interview questions W-03 through W-33 are closed (see [open questions archive](../adaptasi/open-questions.md)).

| ID    | Status     | Rule                                                                                                                         | Link                                   |
| ----- | ---------- | ---------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| D-01  | Active     | Duty teacher scans NISN QR on arrival; one record per student per day; threshold separates Present and Late.                 | [Full](decisions/D-01-D-40.md#d-01)    |
| D-02  | Updated    | Five staff roles (Admin, TU, duty teacher, homeroom, headmaster); students have no accounts (updated by D-103, D-113).       | [Full](decisions/D-01-D-40.md#d-02)    |
| D-03  | Superseded | Single-school deployment; Admin sets time zone and late threshold during initial setup (superseded by D-110).                | [Full](decisions/D-01-D-40.md#d-03)    |
| D-04  | Active     | Admin assigns a unique username and allowed staff Google email.                                                              | [Full](decisions/D-01-D-40.md#d-04)    |
| D-05  | Active     | Design and decision log preceded implementation.                                                                             | [Full](decisions/D-01-D-40.md#d-05)    |
| D-06  | Updated    | QR code holds only the NISN (UI stack later updated by D-87).                                                                | [Full](decisions/D-01-D-40.md#d-06)    |
| D-07  | Active     | API uses Hono.js and TypeScript on Cloudflare Workers.                                                                       | [Full](decisions/D-01-D-40.md#d-07)    |
| D-08  | Superseded | Initial repo name `sigrak/spensada-kehadiran` (updated by D-14) and official logos.                                          | [Full](decisions/D-01-D-40.md#d-08)    |
| D-09  | Active     | Browser camera scans NISN on laptop or phone; tables support sort and filter.                                                | [Full](decisions/D-01-D-40.md#d-09)    |
| D-10  | Active     | JPG flyer is a one-day recap with logo, date, counts, and class summary (no names/NISN).                                     | [Full](decisions/D-01-D-40.md#d-10)    |
| D-11  | Active     | PDF downloads follow staff roles (TU operational, headmaster recap, homeroom assigned class).                                | [Full](decisions/D-01-D-40.md#d-11)    |
| D-12  | Active     | Duty teacher can enter NISN manually with reason if camera/card fails; 1/day rule holds.                                     | [Full](decisions/D-01-D-40.md#d-12)    |
| D-13  | Active     | Use existing development Firebase project for local configuration.                                                           | [Full](decisions/D-01-D-40.md#d-13)    |
| D-14  | Active     | Official repo is `akubapakmu/kehadiran` (now `arumiworks/kehadiran`), 1 prod env + local dev.                                | [Full](decisions/D-01-D-40.md#d-14)    |
| D-15  | Active     | Backend stack: Hono, Zod, Hono RPC, Firestore REST + service account, Firebase Auth, and `jose`.                             | [Full](decisions/D-01-D-40.md#d-15)    |
| D-16  | Updated    | Frontend core: React, Vite, TanStack Router/Query/Table, Tailwind CSS v4, RHF, Zod, Sonner (UI updated by D-87).             | [Full](decisions/D-01-D-40.md#d-16)    |
| D-17  | Active     | One private R2 bucket per environment served via Worker (`school-assets/`, `exports/`, `imports/`, `students/`, `backups/`). | [Full](decisions/D-01-D-40.md#d-17)    |
| D-18  | Active     | Single-package repo (`src/web`, `src/worker`, `src/shared`) with date-fns, barcode-detector, qrcode, lazy exceljs, jspdf.    | [Full](decisions/D-01-D-40.md#d-18)    |
| D-19  | Active     | Repository tooling: `pnpm`, Biome, Vitest, and GitHub Actions.                                                               | [Full](decisions/D-01-D-40.md#d-19)    |
| D-20  | Active     | Config examples, Zod env validation in Worker/Vite, and secret-sync script to Cloudflare Workers.                            | [Full](decisions/D-01-D-40.md#d-20)    |
| D-21  | Active     | Excel supports student import (with existing-NISN diff preview) and recap export.                                            | [Full](decisions/D-01-D-40.md#d-21)    |
| D-22  | Active     | Homeroom teacher records Excused/Sick/Absent with required reason; no auto-lock; every change audited.                       | [Full](decisions/D-01-D-40.md#d-22)    |
| D-23  | Active     | Arrival at threshold is Present; after threshold is Late; scanning on holidays is rejected.                                  | [Full](decisions/D-01-D-40.md#d-23)    |
| D-24  | Active     | Staff may hold multiple roles; homeroom visibility follows active/historical `classAssignments`.                             | [Full](decisions/D-01-D-40.md#d-24)    |
| D-25  | Superseded | Firestore Standard in `asia-southeast2`/`1`; retain records >=3 years + R2 (retention superseded by D-118).                  | [Full](decisions/D-01-D-40.md#d-25)    |
| D-26  | Active     | All 13 infrastructure/auth secrets live in GitHub secrets; `cloudflare.config.ts` reads `R2_BUCKET_NAME`.                    | [Full](decisions/D-01-D-40.md#d-26)    |
| D-27  | Active     | First admin created once via `/api/auth/setup-status` and `/api/auth/setup`, locking atomically.                             | [Full](decisions/D-01-D-40.md#d-27)    |
| D-28  | Active     | Public cached `GET /api/assets/school/:filename` and admin `PUT` (<=2 MB).                                                   | [Full](decisions/D-01-D-40.md#d-28)    |
| D-29  | Active     | `GET /api/me` reads active homeroom assignments; staff form can sync optional `homeroomClassName`.                           | [Full](decisions/D-01-D-40.md#d-29)    |
| D-30  | Active     | Student/XLSX schema: NISN, NIS, name, class, sex (`L`/`P`), birth date, active (optional fields added by D-115).             | [Full](decisions/D-01-D-40.md#d-30)    |
| D-31  | Active     | QR cards generated in browser as A4 PDF and PNG/ZIP showing emblem, name, class, NISN, and 10-digit QR.                      | [Full](decisions/D-01-D-40.md#d-31)    |
| D-32  | Active     | Graduated/transferred students are deactivated; permanent delete only when `lastAttendanceDate` is null.                     | [Full](decisions/D-01-D-40.md#d-32)    |
| D-33  | Active     | Classes belong to active school year; older attendance keeps the class recorded at the time.                                 | [Full](decisions/D-01-D-40.md#d-33)    |
| D-34  | Active     | ABS-06 and ABS-07 built in parallel by subagents with exclusive file boundaries.                                             | [Full](decisions/D-01-D-40.md#d-34)    |
| D-35  | Superseded | Manual arrival requires a 3–300 character free-text reason with no quick-choice chips (superseded by D-120).                 | [Full](decisions/D-01-D-40.md#d-35)    |
| D-36  | Active     | Scanner uses Web Audio tones (present/late/rejected) and ignores duplicate NISN for 3 seconds.                               | [Full](decisions/D-01-D-40.md#d-36)    |
| D-37  | Active     | Impeccable design hooks enabled; `impeccable detect --json` runs after UI changes.                                           | [Full](decisions/D-01-D-40.md#d-37)    |
| D-38  | Updated    | 16 skills from `paralect/saas-skills` installed under `.agents/skills/` (pruned to 9 skills by D-92).                        | [Full](decisions/D-01-D-40.md#d-38)    |
| D-39  | Updated    | CI/deploy use Node.js 26; square SMP 1 Dawe emblem is UI/favicon/QR fallback (D-46, D-77).                                   | [Full](decisions/D-01-D-40.md#d-39)    |
| D-40  | Superseded | Supporting illustrations via `.agents/illustration/` (replaced by `visuals/` in D-71).                                       | [Full](decisions/D-01-D-40.md#d-40)    |
| D-41  | Active     | Staff UI copy is plain Indonesian (`bahasa-indonesia-plain`), addressing staff as "Anda".                                    | [Full](decisions/D-41-D-80.md#d-41)    |
| D-42  | Active     | Home prioritizes Scan QR when a multi-role user holds `duty_teacher`.                                                        | [Full](decisions/D-41-D-80.md#d-42)    |
| D-43  | Active     | On duty-teacher phones, student name, class, and status are the largest elements.                                            | [Full](decisions/D-41-D-80.md#d-43)    |
| D-44  | Active     | UI must feel like a school work tool, not a marketing site.                                                                  | [Full](decisions/D-41-D-80.md#d-44)    |
| D-45  | Superseded | Gerbang pagi navy-rail visual world (superseded by D-67, then D-87).                                                         | [Full](decisions/D-41-D-80.md#d-45)    |
| D-46  | Active     | Cropped PRIMA landscape logo at `public/brand/logo-prima-landscape.png` used on sign-in.                                     | [Full](decisions/D-41-D-80.md#d-46)    |
| D-47  | Updated    | Role access matrix for scan/manual, attendance view, and reports (updated by D-103, D-113).                                  | [Full](decisions/D-41-D-80.md#d-47)    |
| D-48  | Updated    | Correction limited to active homeroom teacher for that class plus Admin (counselor added by D-113; see D-103).               | [Full](decisions/D-41-D-80.md#d-48)    |
| D-49  | Superseded | Correction requires 3–300 character free-text reason and applies to existing records (superseded by D-120).                  | [Full](decisions/D-41-D-80.md#d-49)    |
| D-50  | Updated    | Present and Late are disjoint counts; Total arrivals sums them; unrecorded is separate (updated by D-107, D-109).            | [Full](decisions/D-41-D-80.md#d-50)    |
| D-51  | Active     | Browser exports match `GET /api/reports/attendance` for full filtered scope and archive to R2.                               | [Full](decisions/D-41-D-80.md#d-51)    |
| D-52  | Active     | ABS-10 finished with fake Chrome camera, attendance changelog note, and `PRODUCT.md` cleanup.                                | [Full](decisions/D-41-D-80.md#d-52)    |
| D-53  | Updated    | Periodic backup shipped as ABS-14 with 1,095-day retention (schedule updated to monthly by D-55).                            | [Full](decisions/D-41-D-80.md#d-53)    |
| D-54  | Active     | Do not create videos as part of a task unless the user explicitly asks for one.                                              | [Full](decisions/D-41-D-80.md#d-54)    |
| D-55  | Active     | Automatic backup runs on the last day of each month at 22:00 Asia/Jakarta; manual backup stays.                              | [Full](decisions/D-41-D-80.md#d-55)    |
| D-56  | Active     | Deleted archived UI overhaul prompt and condensed old progress log.                                                          | [Full](decisions/D-41-D-80.md#d-56)    |
| D-57  | Active     | Repository docs, commits, PRs, and agent prompts are English; staff UI stays Indonesian.                                     | [Full](decisions/D-41-D-80.md#d-57)    |
| D-58  | Active     | Prioritized backup restore and student photos under `students/` after ABS-19.                                                | [Full](decisions/D-41-D-80.md#d-58)    |
| D-59  | Active     | Restore is admin-only, replaces full Firestore snapshot and student photos after safety backup and school-name check.        | [Full](decisions/D-41-D-80.md#d-59)    |
| D-60  | Active     | R2 `students/` stores uploaded student photos (TU/admin upload); QR cards remain browser-generated.                          | [Full](decisions/D-41-D-80.md#d-60)    |
| D-61  | Active     | User confirmed laptop/phone camera field test worked; ABS-15 closed.                                                         | [Full](decisions/D-41-D-80.md#d-61)    |
| D-62  | Active     | User confirmed printed PDF, JPG flyer, and QR card check worked; ABS-16 closed.                                              | [Full](decisions/D-41-D-80.md#d-62)    |
| D-63  | Active     | Do not restore live school data during agent sessions.                                                                       | [Full](decisions/D-41-D-80.md#d-63)    |
| D-64  | Active     | Upgraded runtime to Node.js 26 and latest direct package versions.                                                           | [Full](decisions/D-41-D-80.md#d-64)    |
| D-65  | Active     | Owner restores live school data themselves; agents never touch live school data.                                             | [Full](decisions/D-41-D-80.md#d-65)    |
| D-66  | Active     | Added backup/restore and student-photo changelog notes and cleaned stale docs.                                               | [Full](decisions/D-41-D-80.md#d-66)    |
| D-67  | Superseded | Carbon white theme for screens (replaced by D-87; flyer D-80/D-86).                                                          | [Full](decisions/D-41-D-80.md#d-67)    |
| D-68  | Active     | Keep `bahasa-indonesia-plain` and `deslopify-ui`; require `deslop-ui` for screen cleaning.                                   | [Full](decisions/D-41-D-80.md#d-68)    |
| D-69  | Active     | Adapt referensiweb agent workflow without Pusat IFP content, clay cast, 3D, or video.                                        | [Full](decisions/D-41-D-80.md#d-69)    |
| D-70  | Dropped    | Pull-request preview Worker/R2/Firebase request (dropped by D-72).                                                           | [Full](decisions/D-41-D-80.md#d-70)    |
| D-71  | Active     | Replaced `.agents/illustration/` with the `visuals/` pipeline (`MASTER.md`, `AGENTS.md`, `pnpm visuals`).                    | [Full](decisions/D-41-D-80.md#d-71)    |
| D-72  | Active     | Dropped pull-request preview; never use production Firebase/R2 or live snapshots in dev/tests.                               | [Full](decisions/D-41-D-80.md#d-72)    |
| D-73  | Active     | Write feature plans in `docs/absensi/plans/` before implementing the next feature round.                                     | [Full](decisions/D-41-D-80.md#d-73)    |
| D-74  | Active     | Import national holidays/joint leave from `kalender`; `/calendar` UI; closed days skip Alfa.                                 | [Full](decisions/D-41-D-80.md#d-74)    |
| D-75  | Active     | Local-first QR scanning with lighter server prefetch, IndexedDB queue, and batch sync.                                       | [Full](decisions/D-41-D-80.md#d-75)    |
| D-76  | Active     | Bulk student photo upload by NISN filename plus deduplicated backup photo storage.                                           | [Full](decisions/D-41-D-80.md#d-76)    |
| D-77  | Active     | Square school emblem must have a transparent background without altering interior artwork.                                   | [Full](decisions/D-41-D-80.md#d-77)    |
| D-78  | Active     | Automatic `No.` row numbers across screen tables, Excel exports, and PDF tables.                                             | [Full](decisions/D-41-D-80.md#d-78)    |
| D-79  | Active     | Beranda dashboard draws real attendance charts lazily; invented `attendance-chart` stays banned.                             | [Full](decisions/D-41-D-80.md#d-79)    |
| D-80  | Active     | Redesign recap flyer look while preserving D-10/D-51 content rules.                                                          | [Full](decisions/D-41-D-80.md#d-80)    |
| D-81  | Active     | Shipped ABS-23, 24, 26, 27, 29 in PR #34; transparent emblem exterior only (W-11).                                           | [Full](decisions/D-81-D-120.md#d-81)   |
| D-82  | Superseded | Active homeroom teachers and Admin may record Izin/Sakit/Alfa for unrecorded students (W-09; superseded by D-107, D-108).    | [Full](decisions/D-81-D-120.md#d-82)   |
| D-83  | Active     | Approved local headless Chrome recapture of 4 covers and `og-login.png` via fictional routes (W-10).                         | [Full](decisions/D-81-D-120.md#d-83)   |
| D-84  | Active     | Generated three fictional-data layout previews for ABS-31 recap flyer before coding.                                         | [Full](decisions/D-81-D-120.md#d-84)   |
| D-85  | Active     | Shipped ABS-25, 28, 30, 32 together in PR #35 via coordinator and 4 parallel subagents.                                      | [Full](decisions/D-81-D-120.md#d-85)   |
| D-86  | Active     | Selected Opsi C (Matriks Dua Zona) recap flyer and white IBM Plex Sans report PDFs in PR #36.                                | [Full](decisions/D-81-D-120.md#d-86)   |
| D-87  | Active     | Removed Carbon completely and migrated staff React screens to shadcn/studio neutral monochrome (PR #37).                     | [Full](decisions/D-81-D-120.md#d-87)   |
| D-88  | Active     | Approved stacked 8-PR audit remediation; PR 1 single-job Deploy, setup action, and health check.                             | [Full](decisions/D-81-D-120.md#d-88)   |
| D-89  | Active     | Pinned all GitHub Actions to full commit SHAs and added weekly grouped Dependabot.                                           | [Full](decisions/D-81-D-120.md#d-89)   |
| D-90  | Updated    | Added docs-only path classifier for PR `Test` fast path (deploy-skip half replaced by D-124).                                | [Full](decisions/D-81-D-120.md#d-90)   |
| D-91  | Active     | Slimmed agent read path: indexed DECISIONS, open-only TASKS, recent PROGRESS, AGENTS single rule source.                     | [Full](decisions/D-81-D-120.md#d-91)   |
| D-92  | Active     | Pruned 13 unused skills from `.agents/skills/`; kept 9 skills including `deslopify-ui` (D-68).                               | [Full](decisions/D-81-D-120.md#d-92)   |
| D-93  | Active     | Added Claude Code parity (`CLAUDE.md`, `.claude/skills`, `.claude/settings.json`) and `scripts/agent-setup.sh`.              | [Full](decisions/D-81-D-120.md#d-93)   |
| D-94  | Active     | Lazy-loaded non-hot routes with shadcn `Skeleton` fallback and added CI client bundle size summary.                          | [Full](decisions/D-81-D-120.md#d-94)   |
| D-95  | Active     | Centralized aliases (`config/aliases.ts`, removed `@web`), added shadcn token rule (`DESIGN.md`), documented secret maps.    | [Full](decisions/D-81-D-120.md#d-95)   |
| D-96  | Active     | Spensada product scope is the target, rewritten for the current Workers stack; docs first, implementation later.             | [Full](decisions/D-81-D-120.md#d-96)   |
| D-97  | Updated    | Selected adaptation topics: automatic Alfa, Dispensasi, leave flow, richer calendar, public pages, WhatsApp (D-105).         | [Full](decisions/D-81-D-120.md#d-97)   |
| D-98  | Active     | Adaptation docs may propose decision replacements; each replacement needs owner approval; live rules stay until then.        | [Full](decisions/D-81-D-120.md#d-98)   |
| D-99  | Active     | Adaptation documents are English; staff UI copy stays Indonesian.                                                            | [Full](decisions/D-81-D-120.md#d-99)   |
| D-100 | Active     | First adaptation batch is the index, gap map, and open questions only.                                                       | [Full](decisions/D-81-D-120.md#d-100)  |
| D-101 | Active     | Document only the Spensada topics already selected in D-97; unselected topics stay open.                                     | [Full](decisions/D-81-D-120.md#d-101)  |
| D-102 | Active     | Students keep no accounts or portal; staff record and verify leave.                                                          | [Full](decisions/D-81-D-120.md#d-102)  |
| D-103 | Active     | Add counselor teacher and vice headmaster; vice headmaster matches headmaster; no basic staff role for every teacher.        | [Full](decisions/D-81-D-120.md#d-103)  |
| D-104 | Active     | Scanning stays with the duty teacher or admin; no station account.                                                           | [Full](decisions/D-81-D-120.md#d-104)  |
| D-105 | Active     | Keep arrival-only attendance (D-01 stays); drop checkout scan and departure windows from adaptation target (W-17).           | [Full](decisions/D-81-D-120.md#d-105)  |
| D-106 | Active     | Use Fonnte (unofficial WhatsApp gateway) via HTTPS outbox; owner accepts risk; token in Worker secrets + safety guards.      | [Full](decisions/D-81-D-120.md#d-106)  |
| D-107 | Active     | Approve automatic Alfa after arrival session closes on effective school days, never on closed days (W-19; replaces D-82).    | [Full](decisions/D-81-D-120.md#d-107)  |
| D-108 | Active     | Approved Izin/Sakit/Dispensasi wins over later arrival scan or correction, with staff conflict marker (W-20).                | [Full](decisions/D-81-D-120.md#d-108)  |
| D-109 | Active     | Add Dispensasi (sixth status, staff-only); counts as attendance in percentage, excluded from absence totals (W-21).          | [Full](decisions/D-81-D-120.md#d-109)  |
| D-110 | Active     | Versioned weekly arrival-hours pattern + special schedules replace single global threshold D-03 (W-22, arrival-only).        | [Full](decisions/D-81-D-120.md#d-110)  |
| D-111 | Active     | Support grade-level and class-level holidays in addition to school-wide holidays (W-23).                                     | [Full](decisions/D-81-D-120.md#d-111)  |
| D-112 | Active     | Admin and Duty Teacher may override today's arrival hours with mandatory reason; duty teacher limited to today (W-24).       | [Full](decisions/D-81-D-120.md#d-112)  |
| D-113 | Active     | Counselor teacher gets school-wide view, recaps, attendance correction, and leave verification; no scan or restore (W-33).   | [Full](decisions/D-81-D-120.md#d-113)  |
| D-114 | Active     | Keep emergency mode and 7-day backdate limit out of adaptation target; keep D-22 no auto-lock (W-25).                        | [Full](decisions/D-81-D-120.md#d-114)  |
| D-115 | Active     | Add optional `parentWhatsapp`, `parentName`, and `address` fields to student master data and XLSX import (W-26).             | [Full](decisions/D-81-D-120.md#d-115)  |
| D-116 | Active     | Public pages show school info, announcements, and today's aggregate counts per class with zero student PII (W-27).           | [Full](decisions/D-81-D-120.md#d-116)  |
| D-117 | Active     | Class schedules are visible on both staff screens and public pages as read-only info with no student PII (W-28).             | [Full](decisions/D-81-D-120.md#d-117)  |
| D-118 | Active     | Do not auto-delete school/attendance records until a written school data policy exists (W-29; replaces D-25 deletion).       | [Full](decisions/D-81-D-120.md#d-118)  |
| D-119 | Active     | Leave attachments: up to 3 files (JPG/PNG/WebP/PDF, <=10 MB) in private R2 with append-only staff open/download log (W-30).  | [Full](decisions/D-81-D-120.md#d-119)  |
| D-120 | Active     | Adopt standardized Spensada reason lists + optional note (mandatory 5–255 chars for "Lainnya") for manual/correction (W-31). | [Full](decisions/D-81-D-120.md#d-120)  |
| D-121 | Active     | Do not add CSV export; keep Excel (XLSX), PDF, and daily Option C JPG flyer (W-32).                                          | [Full](decisions/D-121-D-160.md#d-121) |
| D-122 | Updated    | Complete ADP-03, ADP-04, and ADP-05 docs before implementation (updated by D-123: all phases opened and shipped).            | [Full](decisions/D-121-D-160.md#d-122) |
| D-123 | Active     | Owner opened and shipped ADP-P1 to ADP-P7 between 29 and 31 December 2026 (PRs #58 to #64; WhatsApp off per D-126).          | [Full](decisions/D-121-D-160.md#d-123) |
| D-124 | Active     | Every push to `main` runs a full deploy, including docs-only pushes (replaces deploy half of D-90; K2).                      | [Full](decisions/D-121-D-160.md#d-124) |
| D-125 | Active     | Standing rule: no ruleset on `main` and repo visibility is settled; never check, propose, or ask about either (K1).          | [Full](decisions/D-121-D-160.md#d-125) |
| D-126 | Active     | Keep ADP-P7 WhatsApp off until PR 1, PR 2, and PR 2B are live (K3); size jobs for Workers Free 50-subrequest cap (K9).       | [Full](decisions/D-121-D-160.md#d-126) |
| D-127 | Active     | Visual guides follow the shadcn/studio look in `DESIGN.md`, not Carbon; keep the 7 delivered images (K6, guide half).        | [Full](decisions/D-121-D-160.md#d-127) |
| D-128 | Active     | Owner deletes unused GitHub R2 secrets (`R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`); agents never touch (K8). | [Full](decisions/D-121-D-160.md#d-128) |
