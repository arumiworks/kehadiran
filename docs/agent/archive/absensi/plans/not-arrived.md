# Plan: students who did not arrive (ABS-32)

This was not asked for. It came up while checking the Alfa rule, and it waits for the user (W-09).

## The gap

A correction works only on an existing record (D-49). A student who is ill has no scan, so there is no record, and the homeroom teacher cannot write Sakit. The only way today is for the duty teacher to enter the student as arrived by hand, and then for the homeroom teacher to correct it. So Izin, Sakit, and Alfa stay near zero in the recap, the dashboard, and the flyer, and absent students stay under "Belum ada catatan".

## Proposal

- In Absensi kelas, a homeroom teacher or Admin can set Izin, Sakit, or Alfa for a student without a record, with the required reason. The access rules of D-48 stay.
- Only on a school day, and not for a future date.
- "Belum ada catatan" still never turns into Alfa by itself.
- If the student is scanned later that day, the arrival wins and the change is kept in the history.
- Optional: mark several students at once after the late threshold.

Data: the same record with source `correction`, no arrival time, and an entry in `changes`. The recap and backup need no change.

If the user says yes, build it before the dashboard, so that the charts have real values for these three statuses.
