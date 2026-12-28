# Adaptation product overview

This is batch 2 of the [Spensada adaptation](README.md). It describes the target product for later documents. It does not change the live app.

Live behavior still follows [`docs/absensi/rancangan.md`](../absensi/rancangan.md) and decisions D-01 through D-95. Target additions wait for owner approval of each proposed replacement (D-98).

## Target

PRIMA Absensi stays the student attendance app for SMP Negeri 1 Dawe Kudus. The target grows the shipped arrival product toward the selected Spensada topics, rewritten for Cloudflare Workers, Hono, Firestore, R2, React, and Firebase Auth (D-96, D-97).

The live app today records arrival only. The documented target adds:

- Checkout scan and arrival or departure time windows
- Automatic Alfa after the arrival session closes
- Dispensasi
- Staff leave and sick flow with verification and attachments
- Weekly hours, special schedules, and holidays per grade or class
- Public pages, announcements, and class schedules
- WhatsApp notices to parents

Students still have no accounts (D-102). Scanning stays with the duty teacher or admin (D-104). The target staff roles are the current five, plus counselor teacher and vice headmaster (D-103). Details are in [roles](roles.md).

## What stays out of this documentation round

Interview W-13 kept these topics open (D-101):

- Emergency mode and the 7-day backdate limit
- A basic staff role for every teacher
- Station accounts per laptop
- Student portal
- OSIS card redesign

Do not write those as target rules until the owner adds them.

## Actors

| Actor              | Target use                                                                           | Account |
| ------------------ | ------------------------------------------------------------------------------------ | ------- |
| Admin              | School setup, staff, calendar, backups, restore, and full attendance control         | Staff   |
| TU                 | Student and class data, photos, import, attendance view, reports                     | Staff   |
| Duty teacher       | Scan arrival, and later checkout if that rule is approved; manual NISN with a reason | Staff   |
| Homeroom teacher   | Assigned class attendance, correction, and staff leave records                       | Staff   |
| Counselor teacher  | School-wide attendance follow-up; exact write rights wait for W-33                   | Staff   |
| Headmaster         | School recap and downloads; no correction                                            | Staff   |
| Vice headmaster    | Same rights as the headmaster (D-103)                                                | Staff   |
| Student            | Carries the NISN QR card; does not sign in                                           | None    |
| Parent or guardian | Receives WhatsApp notices if that topic is later approved                            | None    |
| Public visitor     | Sees public pages with no personal student data                                      | None    |

One staff member may hold several roles (D-24). The Worker still checks every operation.

## Product boundaries that stay

- One school (D-03).
- QR holds only the NISN (D-06).
- Students do not use the app (D-02, D-102).
- Staff sign in with username or an allowed Google email (D-04).
- Staff screens stay shadcn/studio (D-87).
- Official logos, QR cards, report PDFs, and the Option C flyer stay until a later approved plan changes a protected item.
- Development and tests use fictional data only (D-65, D-72).

## Proposed product changes, not yet approved

These are documentation proposals. They are not live rules.

| Topic          | Live rule                                                 | Proposed target                                              | Question                         |
| -------------- | --------------------------------------------------------- | ------------------------------------------------------------ | -------------------------------- |
| Daily record   | One arrival record per student per day (D-01)             | Arrival and checkout as two events on one day                | W-17                             |
| Missing record | Unrecorded never becomes Alfa automatically (D-82)        | Alfa after the arrival session closes, never on a closed day | W-19                             |
| Leave vs scan  | A later scan can override an absence with no arrival time | Approved leave wins, with a staff marker                     | W-20                             |
| Hours          | One late threshold (D-03)                                 | Weekly hours and special-day overrides                       | W-22                             |
| Roles          | Five staff roles (D-02, D-47)                             | Add counselor teacher and vice headmaster                    | D-103; W-33 for counselor writes |

Business-rule documents come in batch 3, after the remaining rule questions are answered or deferred.

## Success for the documented target

The duty teacher can still record the next student quickly, including when the connection drops. Staff can see who has not arrived, and later who has not checked out, without a paper recap. Leave, sick, and Dispensasi records stay traceable. Public pages never show a student name, NISN, or photo. Parents can receive a notice only after the school chooses a WhatsApp path.

## Next document

Read [roles](roles.md). Then answer W-17 and W-33 if you want batch 3 to freeze checkout storage and counselor write rights.
