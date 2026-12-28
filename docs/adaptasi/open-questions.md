# Spensada adaptation open questions

Interview W-12 is closed (D-96 through D-100). The questions below stay open. A later document may propose an answer, but the owner decides.

Ask blocking questions before batch 2. Other questions can wait until the matching document batch.

## Blocking before product and role docs

| ID   | Question                                                                                                                                     | Why it blocks                                                                                                                    | Suggested default                                                                                 |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| W-13 | The owner chose Spensada as the target product, and also left some Spensada topics unselected. Which unselected topics belong in the target? | Batch 2 cannot freeze the product boundary.                                                                                      | Document the selected topics first. Keep unselected topics listed here until the owner adds them. |
| W-14 | May students get accounts and a portal?                                                                                                      | Spensada leave requests, student history, and student announcements need a login. D-02 currently says students have no accounts. | Keep D-02 for now. Document staff-entered leave with verification and attachments first.          |
| W-15 | Do new staff roles enter the target: BK, leadership beyond headmaster, or a basic staff role for every teacher?                              | Permission docs cannot stay accurate without this.                                                                               | Keep the five current roles (D-02, D-47) until the owner adds a role.                             |
| W-16 | Should scanning move to a station account per laptop, or stay with the duty teacher?                                                         | Kiosk docs and D-47 disagree.                                                                                                    | Keep duty-teacher scan. Reuse the current local-first scanner.                                    |
| W-17 | If checkout scan is documented, does one school day store arrival and checkout as two events?                                                | D-01 currently stores one arrival record per day.                                                                                | Propose two events on one daily record, and wait for approval before changing D-01.               |

## Needed before business-rule docs

| ID   | Question                                                                                         | Why it matters                                                                                       | Suggested default                                                                           |
| ---- | ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| W-18 | Which WhatsApp gateway may the school use, and who accepts the unofficial-gateway risk?          | R2 notices cannot be specified without a provider.                                                   | Document the outbox and safety rules now. Leave the provider unnamed.                       |
| W-19 | After the arrival session closes, should a missing record become Alfa automatically?             | D-82 currently forbids automatic Alfa. D-97 selected this topic.                                     | Propose automatic Alfa only after session close, and never on a closed day.                 |
| W-20 | If a student with approved Izin, Sakit, or Dispensasi later scans, which status wins?            | Current rule: a later scan overrides an absence with no arrival time. Spensada: approved leave wins. | Propose the Spensada rule, with a staff marker when both exist.                             |
| W-21 | Should Dispensasi count as attendance, as in Spensada, or as a separate non-absence status only? | Recap percent and flyer counts depend on this.                                                       | Count Dispensasi as attendance, and keep it out of absence totals.                          |
| W-22 | Should weekly hours replace the single late threshold, including a close time for arrival scan?  | D-03 stores one threshold. Checkout needs windows.                                                   | Propose weekly hours plus special-day overrides. Keep the current threshold until approval. |
| W-23 | May a holiday apply to one grade or one class?                                                   | Current calendar is school-wide.                                                                     | Propose grade and class holidays, and keep school-wide holidays.                            |
| W-24 | Who may change today's hours: admin only, or duty teacher too?                                   | Spensada lets the duty teacher change today only.                                                    | Admin only, until W-15 is answered.                                                         |

## Can wait until later batches

| ID   | Question                                                                                     | Why it can wait                                     | Suggested default                                                               |
| ---- | -------------------------------------------------------------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------- |
| W-25 | Should emergency mode and the 7-day backdate limit enter the target?                         | Not selected in W-12.                               | Leave out of batch 3 unless the owner adds them.                                |
| W-26 | Should parent WhatsApp numbers, address, and parent name join the student record?            | WhatsApp needs a number. D-30 does not store one.   | Add an optional parent WhatsApp number. Leave address and parent name optional. |
| W-27 | Should public pages show today's aggregate counts, or only announcements and school info?    | Public recap is useful and must hide personal data. | Show counts per class, with no names, NISN, or photos.                          |
| W-28 | Should class schedules be staff-only, or also public?                                        | Spensada shows schedules to staff and students.     | Staff-only until W-14 is answered.                                              |
| W-29 | Keep the 3-year retention rule (D-25), or wait for a school data policy?                     | Spensada waits for a school policy before deleting. | Keep D-25.                                                                      |
| W-30 | Should letter attachments be limited to 3 files, stored in private R2, with staff open logs? | Health data needs a clear rule.                     | Yes, in batch 4, after W-14 and leave-flow docs.                                |
| W-31 | Keep free-text reasons (D-35), or adopt Spensada reason lists?                               | Staff copy and forms depend on this.                | Keep D-35.                                                                      |
| W-32 | Should CSV export be added beside Excel and PDF?                                             | Current exports already cover school use.           | Do not add CSV unless a school process needs it.                                |

## How to close a question

1. Record the owner answer as a new decision.
2. Mark the question closed in this file.
3. Update the [gap map](gap-map.md) label from `OPEN` or `CONFLICT` to the approved outcome.
4. Do not change live attendance rules, roles, QR cards, PDFs, flyers, or Firebase setup until a feature plan names that approved decision.
