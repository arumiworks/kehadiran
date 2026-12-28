# Plan: dashboard (ABS-30)

Beranda shows how attendance is going, with charts from real records (D-79).

## Who sees what

| Role                  | Scope                                                         |
| --------------------- | ------------------------------------------------------------- |
| Headmaster, TU, Admin | Whole school, with a class filter                             |
| Homeroom teacher      | Their own classes, within the assignment period (D-24)        |
| Duty teacher          | Today's arrivals only. Pindai QR stays the main button (D-42) |

The current links to other work stay below the charts. The facts about the late threshold and roles move to a smaller line.

## Content

Each part answers one question. There is no part without a question.

1. **Sudah berapa yang datang hari ini?** One large figure: arrived out of active students, then Terlambat and Belum ada catatan.
2. **Bagaimana tiap kelas hari ini?** One horizontal bar per class, split by status. Selecting a class opens Absensi kelas for it.
3. **Apakah kehadiran membaik?** Percentage that arrived per school day, last 30 school days. Closed days are left out, not drawn as zero.
4. **Kapan siswa datang?** Columns of ten minutes for today, with the late threshold marked.

On a closed day, parts 1, 2, and 4 give way to the name of the day off, and part 3 stays.

Percentage that arrived = (Hadir + Terlambat) ÷ active students on that day. It is written that way under the chart. "Belum ada catatan" is never called Alfa.

Not included: lists of the most absent or most late students. That is personal data and needs its own decision.

## Look

The shipped Beranda charts use lazy Recharts after ABS-33 (D-87). The Carbon chart sentence below is the original stage plan.

- Use `@carbon/charts-react`, the chart library that belongs to Carbon. Version 1.27.28 accepts React 19 and has the Apache 2.0 licence. It is large, because it brings D3, so load it only on Beranda and after the figures.
- Straight lines. A single day still shows its point.
- Attendance colours from `DESIGN.md`. Izin, Sakit, Alfa, and Belum ada catatan need their own colours. Choose them in this stage, test them for colour blindness, and add them to `DESIGN.md`.
- Never colour alone. Every chart has direct labels or a legend with words, and "Lihat sebagai tabel".
- On a phone, one column. Class bars stay readable with 24 classes.

This does not touch the ban on an invented `attendance-chart` illustration. These charts draw records.

## Data

Counting 30 days from single records is about 30 × 700 = 21,000 reads for each visit. So keep one summary per day.

`attendanceSummaries/{date}`: counts per class and status, arrivals per ten minutes, active students per class, and the time it was made.

- A daily job at 17.00 school time writes the summary of the day.
- A missing summary for a past day is made when someone first asks for it.
- A correction, or a change to a day off, makes that day's summary again.
- Today is counted live and kept for 60 seconds.
- The recap reads the same summaries, so the dashboard and the recap always give the same numbers.
- Summaries can be made again from the records, so they are not in the backup. A restore deletes them.

A summary also fixes a flaw in the recap. Today a student who joins in November counts as "Belum ada catatan" for every day in August, because the recap uses the current student list for old days. Days before this stage keep the current list, because no older list exists. For them, leave out days before the student was added.

Route: `GET /api/dashboard?classId=`. The Worker checks the scope, as for the recap.

## Tests

- The dashboard and the recap give equal totals for the same day and class.
- A correction changes both.
- A homeroom teacher cannot read another class.
- A holiday in the middle of the 30 days is not a gap or a zero.
- No records at all: the charts say so in one sentence.
