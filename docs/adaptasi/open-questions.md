# Spensada adaptation open questions

Interview W-12 is closed (D-96 through D-100). W-13 through W-16 are closed (D-101 through D-104). The questions below stay open. A later document may propose an answer, but the owner decides.

## Closed in batch 2

| ID   | Answer                                                                                                                                                 |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| W-13 | Document only the topics already selected in D-97. Unselected topics stay open (D-101).                                                                |
| W-14 | Students keep no accounts and no portal. Staff record and verify leave (D-102).                                                                        |
| W-15 | Add counselor teacher and vice headmaster. Vice headmaster has the same rights as headmaster. Do not add a basic staff role for every teacher (D-103). |
| W-16 | Scanning stays with the duty teacher or admin (D-104).                                                                                                 |

## Needed before business-rule docs

| ID   | Question                                                                                           | Why it matters                                                                                       | Suggested default                                                                           |
| ---- | -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| W-17 | If checkout scan is documented, does one school day store arrival and checkout as two events?      | D-01 currently stores one arrival record per day.                                                    | Propose two events on one daily record, and wait for approval before changing D-01.         |
| W-18 | Which WhatsApp gateway may the school use, and who accepts the unofficial-gateway risk?            | Notices cannot be specified without a provider.                                                      | Document the outbox and safety rules now. Leave the provider unnamed.                       |
| W-19 | After the arrival session closes, should a missing record become Alfa automatically?               | D-82 currently forbids automatic Alfa. D-97 selected this topic.                                     | Propose automatic Alfa only after session close, and never on a closed day.                 |
| W-20 | If a student with approved Izin, Sakit, or Dispensasi later scans, which status wins?              | Current rule: a later scan overrides an absence with no arrival time. Spensada: approved leave wins. | Propose the Spensada rule, with a staff marker when both exist.                             |
| W-21 | Should Dispensasi count as attendance, as in Spensada, or as a separate non-absence status only?   | Recap percent and flyer counts depend on this.                                                       | Count Dispensasi as attendance, and keep it out of absence totals.                          |
| W-22 | Should weekly hours replace the single late threshold, including a close time for arrival scan?    | D-03 stores one threshold. Checkout needs windows.                                                   | Propose weekly hours plus special-day overrides. Keep the current threshold until approval. |
| W-23 | May a holiday apply to one grade or one class?                                                     | Current calendar is school-wide.                                                                     | Propose grade and class holidays, and keep school-wide holidays.                            |
| W-24 | Who may change today's hours: admin only, or duty teacher too?                                     | Spensada lets the duty teacher change today only.                                                    | Admin only, unless the owner adds the duty teacher.                                         |
| W-33 | What may a counselor teacher do: view all students only, or also correct records and verify leave? | D-103 added the role and did not grant write rights.                                                 | View all students and recaps; no scan, correction, or restore, until the owner grants more. |

## Can wait until later batches

| ID   | Question                                                                                     | Why it can wait                                     | Suggested default                                                               |
| ---- | -------------------------------------------------------------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------- |
| W-25 | Should emergency mode and the 7-day backdate limit enter the target?                         | Not selected in W-12 or W-13.                       | Leave out of batch 3 unless the owner adds them.                                |
| W-26 | Should parent WhatsApp numbers, address, and parent name join the student record?            | WhatsApp needs a number. D-30 does not store one.   | Add an optional parent WhatsApp number. Leave address and parent name optional. |
| W-27 | Should public pages show today's aggregate counts, or only announcements and school info?    | Public recap is useful and must hide personal data. | Show counts per class, with no names, NISN, or photos.                          |
| W-28 | Should class schedules be staff-only, or also public?                                        | Students have no accounts (D-102).                  | Staff-only, unless the owner opens a public view.                               |
| W-29 | Keep the 3-year retention rule (D-25), or wait for a school data policy?                     | Spensada waits for a school policy before deleting. | Keep D-25.                                                                      |
| W-30 | Should letter attachments be limited to 3 files, stored in private R2, with staff open logs? | Health data needs a clear rule.                     | Yes, in batch 4.                                                                |
| W-31 | Keep free-text reasons (D-35), or adopt Spensada reason lists?                               | Staff copy and forms depend on this.                | Keep D-35.                                                                      |
| W-32 | Should CSV export be added beside Excel and PDF?                                             | Current exports already cover school use.           | Do not add CSV unless a school process needs it.                                |

## How to close a question

1. Record the owner answer as a new decision.
2. Mark the question closed in this file.
3. Update the [gap map](gap-map.md) label from `OPEN` or `CONFLICT` to the approved outcome.
4. Do not change live attendance rules, roles, QR cards, PDFs, flyers, or Firebase setup until a feature plan names that approved decision.
