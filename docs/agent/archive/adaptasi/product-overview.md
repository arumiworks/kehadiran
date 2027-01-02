# Adaptation product overview

This document describes the [Spensada adaptation](README.md) product scope incorporated into PRIMA Absensi after all interview questions (`W-12` through `W-33`) closed in decisions `D-96` through `D-122`.

**Current production status (`D-123`, `D-126`):** All seven implementation phases (`ADP-P1` through `ADP-P7`) are shipped and merged to production (PRs `#58`–`#64`). WhatsApp parent notifications (`ADP-P7`) are built and deployed but **switched off in production** (`waEnabled: false`, no `FONNTE_API_TOKEN`) until PR 1, PR 2, and PR 2B are live and the owner switches them on.

## Shipped scope

PRIMA Absensi stays the arrival attendance app for SMP Negeri 1 Dawe Kudus, built on Cloudflare Workers, Hono, Firestore, private R2, React 19 (shadcn/studio), and Firebase Auth (D-96, D-97, D-105).

On top of the original arrival product, `ADP-P1` through `ADP-P7` added:

- **Versioned weekly arrival hours, special schedules, today overrides, and grade/class holidays** (D-110, D-111, D-112)
- **Automatic Alfa** after the arrival session closes on effective school days, never on closed days (D-107)
- **Dispensasi** as the sixth daily status, counted as attendance and excluded from absences (D-109)
- **Approved leave priority** over later scans/corrections, with a staff conflict marker (D-108)
- **Staff leave, sick, and Dispensasi workflow** with date ranges, bulk Dispensasi, verification states, and up to 3 private R2 attachments with append-only open/download logging (D-102, D-119)
- **Standardized reason lists** plus optional notes for manual arrival and corrections (D-120)
- **Two new staff roles**: counselor teacher (`Guru BK`, school-wide view/recap/correction/leave verification) and vice headmaster (`Wakasek`, matching headmaster) (D-103, D-113)
- **Parent WhatsApp notices via Fonnte (switched off until owner enables, D-126)** (HTTPS outbox, token in Worker secrets, delay/sync/50%-floor/offline-scanner safeguards for absent notices) backed by optional parent WhatsApp/name/address student fields (D-106, D-115)
- **Public pages** (no login) with school info, public announcements, today's per-class aggregate counts (zero PII), and read-only class schedules (D-116, D-117)
- **No-auto-delete retention rule** for school/attendance records until a written school policy exists (D-118)

## What stays out of scope

The owner explicitly excluded these Spensada features (`D-101`, `D-102`, `D-103`, `D-104`, `D-105`, `D-114`, `D-121`):

- Checkout scan, departure time windows, early-leave events, and no-checkout alerts (D-105)
- Emergency roll-call mode and the 7-day backdate limit (D-114; no-auto-lock D-22 stays)
- Student accounts, student portal, and student password slips (D-102)
- Basic staff role for every teacher (D-103)
- Dedicated station/kiosk accounts per laptop (D-104)
- OSIS card layout redesign and admin-defined extra student attributes (D-101)
- CSV export (D-121; keep XLSX, PDF, and Option C JPG flyer)

## Actors

| Actor              | Use                                                                                                      | Account |
| ------------------ | -------------------------------------------------------------------------------------------------------- | ------- |
| Admin              | School setup, staff, calendar/hours, public content, WhatsApp settings, backups, restore, full control   | Staff   |
| TU                 | Student and class data (incl. optional parent WA/name/address), photos, import, attendance view, reports | Staff   |
| Duty teacher       | Scan arrival, manual NISN with standardized reason, override today's arrival hours, WA hold release      | Staff   |
| Homeroom teacher   | Assigned class attendance, correction, staff leave/Dispensasi recording & verification, class reports    | Staff   |
| Counselor teacher  | School-wide attendance view, recaps, attendance correction, and leave recording & verification (D-113)   | Staff   |
| Headmaster         | School recap, downloads, and read-only leave attachment viewing; no correction                           | Staff   |
| Vice headmaster    | Same rights as headmaster (D-103)                                                                        | Staff   |
| Student            | Carries the NISN QR card; does not sign in (D-102)                                                       | None    |
| Parent or guardian | Receives Fonnte WhatsApp notices once enabled and phone number is stored (D-106, D-115, D-126)           | None    |
| Public visitor     | Views public info, announcements, today's aggregate class counts, and class schedules (zero PII)         | None    |

One staff member may hold several roles (D-24). The Worker checks every operation.

## Product boundaries that stay

- One school (`D-03` arrival-threshold rule replaced by `D-110`), arrival-only daily record (D-01, D-105).
- QR holds only the 10-digit NISN (D-06).
- Students do not use the app (D-02, D-102).
- Staff sign in with username or an allowed Google email (D-04).
- Staff screens stay shadcn/studio neutral monochrome with plain Indonesian copy addressing staff as "Anda" (D-41, D-87).
- Official logos, QR cards, report PDFs, and the Option C JPG flyer stay intact (D-86, D-87, D-121).
- Development and tests use fictional data only (D-65, D-72).

## Rule replacements (shipped in `ADP-P1`–`ADP-P7`)

These owner-approved replacements (`D-105`–`D-121`) are now live in production (`D-123`; WhatsApp remains switched off per `D-126`):

| Topic          | Prior rule (`D-01`–`D-95`)                             | Shipped rule                                                                      | Decision     |
| -------------- | ------------------------------------------------------ | --------------------------------------------------------------------------------- | ------------ |
| Daily record   | One arrival record per student per day (D-01)          | Unchanged — arrival-only stays (checkout dropped)                                 | D-105        |
| Automatic Alfa | Unrecorded never becomes Alfa automatically (D-82)     | Automatic Alfa after arrival session closes on effective school days              | D-107        |
| Leave vs scan  | Later scan overrides an absence with no arrival time   | Approved Izin/Sakit/Dispensasi wins over scan/correction, with staff marker       | D-108        |
| Dispensasi     | Five statuses + unrecorded (D-50)                      | Add sixth status `Dispensasi`; counts as attendance, excluded from absence totals | D-109        |
| Arrival hours  | Single global late threshold (D-03)                    | Versioned weekly arrival hours + special schedules + today override (Admin/Duty)  | D-110, D-112 |
| Holiday scope  | School-wide closed days (D-74)                         | School-wide, grade-level (7/8/9), and class-level holidays                        | D-111        |
| Roles          | Five staff roles (D-02, D-47, D-48)                    | Add counselor teacher (school-wide view/correct/verify) and vice headmaster       | D-103, D-113 |
| Student fields | NISN, NIS, name, class, sex, birth date, active (D-30) | Add optional `parentWhatsapp`, `parentName`, and `address`                        | D-115        |
| Data retention | Retain records >=3 years (D-25)                        | Do not auto-delete school/attendance records until a written school policy exists | D-118        |
| Reasons        | Required free text 3–300 chars, no chips (D-35, D-49)  | Standardized Spensada reason list + optional note (mandatory 5–255 for "Lainnya") | D-120        |

## Next documents

Read [roles](roles.md), [business-rules](business-rules.md), [data-model-and-api](data-model-and-api.md), [security-and-privacy](security-and-privacy.md), [reports-and-exports](reports-and-exports.md), and [implementation-plan](implementation-plan.md).
