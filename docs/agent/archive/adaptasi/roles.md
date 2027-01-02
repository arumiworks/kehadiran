# Adaptation roles and permissions

This document defines the 7-role permission matrix for PRIMA Absensi (`D-101` through `D-122`, updated from `D-02`, `D-47`, and `D-48`).

**Current production status (`D-123`, `D-126`):** All seven staff roles and permissions shipped in `ADP-P1` through `ADP-P7` (PRs `#58`–`#64`). WhatsApp settings and hold actions are built and deployed, **but WhatsApp stays switched off in production** (`waEnabled: false`, no `FONNTE_API_TOKEN`) until PR 1, PR 2, and PR 2B are live and the owner switches it on.

## Binding role decisions

| ID    | Decision                                                                                                                                         |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| D-102 | Students keep no accounts and no portal. Staff record and verify leave.                                                                          |
| D-103 | Add counselor teacher (`counselor`) and vice headmaster (`vice_headmaster`). Vice headmaster matches headmaster. No basic role for all teachers. |
| D-104 | Scanning stays with the duty teacher or admin. No station account.                                                                               |
| D-112 | Both Admin and Duty Teacher may override today's arrival hours with a mandatory reason (duty teacher restricted to today only).                  |
| D-113 | Counselor teacher (`Guru BK`) gets school-wide view, recaps, attendance correction, and leave recording/verification; no scan or restore.        |

## Roles

| Role (`code`)                         | Assignment                                           | Summary                                                                                      | Live today                   |
| ------------------------------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------- | ---------------------------- |
| Admin (`admin`)                       | Assigned by admin; first admin uses web setup (D-27) | Full control: accounts, calendar/hours, public pages, WhatsApp, backups, restore, attendance | Yes                          |
| TU (`tu`)                             | Assigned by admin                                    | Student/class data (incl. parent WA/address), photos, XLSX import, attendance view, reports  | Yes                          |
| Duty teacher (`duty_teacher`)         | Assigned by admin                                    | Arrival QR scan, manual NISN entry, today's hours override, WhatsApp absent-hold release     | Yes                          |
| Homeroom teacher (`homeroom_teacher`) | Active class assignment (D-24)                       | Assigned class view, correction, leave/Dispensasi entry & verification, class reports        | Yes                          |
| Counselor teacher (`counselor`)       | Assigned by admin                                    | School-wide view, recaps, attendance correction, leave/Dispensasi entry & verification       | Yes (`ADP-P1`, D-103, D-113) |
| Headmaster (`headmaster`)             | Assigned by admin                                    | School-wide view, recaps, downloads, read-only leave attachment viewing; no correction       | Yes                          |
| Vice headmaster (`vice_headmaster`)   | Assigned by admin                                    | Identical rights to headmaster (D-103)                                                       | Yes (`ADP-P1`, D-103)        |
| Student                               | None                                                 | Carries the NISN QR card; no login                                                           | No account (D-102)           |

Staff may hold several roles simultaneously; effective permissions are the union of their active roles (D-24). A teacher without an assigned role still cannot sign in or read attendance data.

## Permission matrix

`Live` means active in production now. `Live (WA off)` means shipped in `ADP-P7` while WhatsApp stays switched off per `D-126`.

| Action                                                       | Admin         | TU   | Duty teacher     | Homeroom       | Counselor | Headmaster | Vice headmaster |
| ------------------------------------------------------------ | ------------- | ---- | ---------------- | -------------- | --------- | ---------- | --------------- |
| Sign in, sign out                                            | Live          | Live | Live             | Live           | Live      | Live       | Live            |
| Arrival QR scan and manual arrival NISN                      | Live          | —    | Live             | —              | —         | —          | —               |
| Override today's arrival hours (today only, reason required) | Live          | —    | Live (today)     | —              | —         | —          | —               |
| Manage weekly hours, special schedules, and holidays         | Live          | —    | —                | —              | —         | —          | —               |
| View attendance names and conflict markers                   | Live          | Live | Today, own scans | Assigned class | Live      | Live       | Live            |
| Correct attendance records and delete own/scoped corrections | Live          | —    | —                | Assigned class | Live      | —          | —               |
| Record, verify, update, or cancel Izin, Sakit, Dispensasi    | Live          | —    | —                | Assigned class | Live      | —          | —               |
| Bulk Dispensasi                                              | Live          | —    | —                | Assigned class | Live      | —          | —               |
| View / download leave attachments (logged per D-119)         | Live          | —    | —                | Assigned class | Live      | Live (RO)  | Live (RO)       |
| View recaps, student history, and download XLSX/PDF/JPG      | Live          | Live | —                | Assigned class | Live      | Live       | Live            |
| Manage students, classes, photos, and XLSX import            | Live          | Live | —                | —              | —         | —          | —               |
| Manage staff accounts, roles, homeroom assignments           | Live          | —    | —                | —              | —         | —          | —               |
| Manage subjects, class schedules, and public announcements   | Live          | —    | —                | —              | —         | —          | —               |
| Configure Fonnte WhatsApp templates, guards, and outbox      | Live (WA off) | —    | —                | —              | —         | —          | —               |
| Release or cancel held WhatsApp absent notices               | Live (WA off) | —    | Live (WA off)    | —              | —         | —          | —               |
| View activity log and attachment-access log                  | Live          | —    | —                | —              | —         | —          | —               |
| Create backups, download backups, and restore backups        | Live          | —    | —                | —              | —         | —          | —               |

Notes:

- `Live (RO)` on leave attachments for Headmaster and Vice headmaster means read-only viewing/downloading for oversight; every view and download is recorded in the attachment-access log (D-119).
- Duty teachers do not receive attendance correction or leave-verification rights unless they also hold `homeroom_teacher`, `counselor`, or `admin`.
- Counselor teacher (`counselor`) receives school-wide correction and leave rights (including bulk Dispensasi across classes or grades) per D-113, and can view and download school recaps and individual student attendance histories for counseling follow-up.

## Scope rules

| Scope          | Meaning in the live system                                                                |
| -------------- | ----------------------------------------------------------------------------------------- |
| School         | All active and historical students and dates accessible to the role                       |
| Assigned class | Students placed in the class during the homeroom teacher's `classAssignments` period      |
| Today          | Current school date in `Asia/Jakarta` (or configured school time zone)                    |
| Public (0 PII) | School info, active public announcements, class schedules, and today's class-level counts |
| None           | Rejected with HTTP `403` by the Worker                                                    |

Homeroom history rules stay unchanged: a new homeroom teacher sees the full history of their assigned class in the active school year; a former homeroom teacher sees history only within their assignment period and cannot correct or verify leave after the assignment ends (D-24, D-48).

## Scanning

The duty teacher or admin signs in and scans arrival QR codes using the existing local-first scanner (D-47, D-75, D-104, D-105). There is no station account, no kiosk PIN, and no checkout scan.

## Leave without student accounts

Because students do not sign in (D-102):

- Leave and sick requests arrive outside the app (paper letter, parent chat, or phone call).
- Staff (`admin`, `homeroom_teacher` for assigned class, or `counselor` school-wide) enter the leave record, optionally attach up to 3 supporting files, and either approve directly or keep as `pending` until verified.
- Public announcements target public visitors only (no student-only audience). Class schedules are published to both staff screens and public pages (D-117).

## Non-negotiable guardrails

- Never grant TU attendance correction or leave verification rights.
- Never grant headmaster or vice headmaster attendance correction, student-data edit, or restore rights.
- Never grant counselor teacher QR scanning, student master-data editing, or backup/restore rights.
- Never create student accounts or station accounts.
- Keep the live seven-role matrix enforced server-side on every Worker route (`D-103`, `D-113`).
