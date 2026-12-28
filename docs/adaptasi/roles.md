# Adaptation roles and permissions

This is batch 2 of the [Spensada adaptation](README.md). It records the target roles after interview answers W-13 through W-16. It does not change live permissions.

Live scan, view, correction, and report rights still follow D-02, D-47, and D-48.

## Decisions for this batch

| ID    | Answer                                                                                                                                         |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| D-101 | Document only the topics already selected in D-97. Unselected Spensada topics stay open.                                                       |
| D-102 | Students keep no accounts and no portal. Staff record and verify leave.                                                                        |
| D-103 | Add counselor teacher and vice headmaster. Vice headmaster has the same rights as headmaster. Do not add a basic staff role for every teacher. |
| D-104 | Scanning stays with the duty teacher or admin. No station account.                                                                             |

## Target roles

| Role              | How a person gets it                                 | Target summary                                                                  | Live today              |
| ----------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------- | ----------------------- |
| Admin             | Assigned by admin; first admin uses web setup (D-27) | All staff rights, including accounts, calendar, backups, and restore            | Yes                     |
| TU                | Assigned by admin                                    | Student and class data, photos, import, attendance view, reports; no correction | Yes                     |
| Duty teacher      | Assigned by admin                                    | Scan and manual NISN entry with a reason                                        | Yes                     |
| Homeroom teacher  | Active class assignment (D-24)                       | Assigned class view, correction, and staff leave records                        | Yes                     |
| Counselor teacher | Assigned by admin                                    | School-wide attendance follow-up                                                | No; target only (D-103) |
| Headmaster        | Assigned by admin                                    | School recap and downloads; no correction                                       | Yes                     |
| Vice headmaster   | Assigned by admin                                    | Same rights as headmaster (D-103)                                               | No; target only         |
| Student           | None                                                 | Carries the QR card                                                             | No account (D-102)      |

Staff may hold several roles. Combined rights are the union of those roles (D-24).

The owner did not add Spensada's basic staff role. A teacher with no assigned role still cannot open attendance data.

## Proposed permission matrix

`Live` means the right already exists. `Target` means a documentation proposal. `Open` means the owner still needs to decide.

| Action                                                | Admin         | TU   | Duty teacher     | Homeroom               | Counselor   | Headmaster      | Vice headmaster            |
| ----------------------------------------------------- | ------------- | ---- | ---------------- | ---------------------- | ----------- | --------------- | -------------------------- |
| Sign in, sign out                                     | Live          | Live | Live             | Live                   | Target      | Live            | Target                     |
| Scan and manual arrival                               | Live          | —    | Live             | —                      | —           | —               | —                          |
| View attendance names                                 | Live          | Live | Today, own scans | Assigned class         | Open (W-33) | Live            | Target, same as headmaster |
| Correct a record                                      | Live          | —    | —                | Assigned class         | Open (W-33) | —               | —                          |
| Record Izin, Sakit, or Alfa for an unrecorded student | Live          | —    | —                | Assigned class         | Open (W-33) | —               | —                          |
| Verify staff leave and open attachments               | Target        | —    | —                | Assigned class, target | Open (W-33) | Open, view only | Open, same as headmaster   |
| Recap and downloads                                   | Live          | Live | —                | Assigned class         | Open (W-33) | Live            | Target, same as headmaster |
| Student data, photos, import                          | Live          | Live | —                | —                      | —           | —               | —                          |
| Calendar, settings, staff, backups, restore           | Live          | —    | —                | —                      | —           | —               | —                          |
| Public page management                                | Target, admin | —    | —                | —                      | —           | —               | —                          |
| WhatsApp settings                                     | Target, admin | —    | —                | —                      | —           | —               | —                          |

Counselor write rights stay open because W-15 added the role and did not grant Spensada's correction or leave rights. Until W-33 is answered, later documents must not give the counselor teacher scan, correction, or restore rights.

Vice headmaster matches headmaster: view and download, no correction, no student-data edits, no restore (D-47, D-48, D-103).

## Scope

| Scope          | Meaning in the target docs                                  |
| -------------- | ----------------------------------------------------------- |
| School         | All students and dates the role may see                     |
| Assigned class | Students in the class during the homeroom assignment period |
| Today          | Current school date in the school time zone                 |
| Counts only    | Class totals with no name, NISN, or photo                   |
| None           | Not allowed                                                 |

Homeroom history rules stay as they are: a new homeroom teacher sees the class history in the active school year; a former homeroom teacher cannot correct after the assignment ends (D-24, D-48).

## Scanning

The duty teacher or admin signs in and scans, as today (D-47, D-104). The scanner stays local-first (D-75). Do not add a station account, a kiosk PIN, or a rule that admin cannot scan.

If checkout scan is later approved, the same signed-in duty teacher or admin records it. Storage of arrival and checkout waits for W-17.

## Leave without student accounts

Because students do not sign in (D-102):

- A parent or student request arrives outside the app, for example on paper or chat.
- Staff enter the leave, attach files if needed, and verify it.
- There is no student request queue and no student password slip.
- Public announcements cannot target a student login. Class schedules stay staff-only unless a later decision opens a public view (W-28).

## What later documents must not do

- Do not give TU correction rights.
- Do not give headmaster or vice headmaster correction rights.
- Do not let a counselor teacher restore backups.
- Do not create student or station accounts.
- Do not change the live five-role matrix until a feature plan names the approved replacement.
