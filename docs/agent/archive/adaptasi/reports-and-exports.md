# Adaptation reports, flyer, and XLSX import (ADP-04)

This is part 3 of batch 4 of the [Spensada adaptation](README.md). It defines the reporting matrix, formulas, XLSX/PDF layouts, Option C JPG flyer updates, and student XLSX import extensions (`D-96` through `D-122`).

**Status (D-123):** The reporting phase shipped in production with the other `ADP-P1` through `ADP-P7` phases (PRs #58 to #64). Excel exports, IBM Plex Sans PDFs (`report-pdf.ts`), the Option C JPG flyer (`report-flyer.ts`), and QR cards (`student-qr-cards.ts`) follow this document. Per **D-121**, **CSV export is not added**. Section headings that say "target" describe what the phase added.

## 1. General reporting rules

1. **Single source of truth:** Screen tables, XLSX downloads, PDF downloads, the Option C JPG flyer, and the public aggregate count card all read the same Worker summary/recap calculation (`attendanceSummaries/{date}` + read-time `belum_hadir` -> `alfa` evaluation after `closeScanTime`), guaranteeing identical counts across every output (D-51).
2. **Automatic `No.` column preserved (D-78):** Every screen table, XLSX table (`ROW()-6` on recap, `ROW()-1` on student template), and PDF table keeps its automatic `No.` column. The daily JPG flyer omits `No.`.
3. **Dispensasi and attendance percentage (D-109):**
   - Disjoint daily counts: `Hadir`, `Terlambat`, `Izin`, `Sakit`, `Dispensasi`, `Alfa`, plus temporary `Belum hadir` (shown only when the range includes today before `closeScanTime`).
   - Total absences (`Ketidakhadiran`) = `Sakit + Izin + Alfa`. `Dispensasi` is **never** counted as an absence.
   - `Kehadiran (%)` = `roundHalfUp(((Hadir + Terlambat + Dispensasi) / Hari sekolah) * 100)`. Displays `"—"` when `Hari sekolah === 0`. Total rows compute percentage from summed totals, never from the average of row percentages.
4. **Today-not-final marker:** Any screen, XLSX, PDF, or JPG flyer covering today while `now < closeScanTime` shows the plain Indonesian notice: `"Data hari ini belum final (dibuat pukul JJ.MM WIB)"`.
5. **Closed days & scoped holidays:** Holidays (school-wide, grade-level, or class-level) never add students to `Alfa` or `Belum hadir` and are listed in the report scope note.
6. **Export audit & R2 archive:** Browser-generated XLSX, PDF, and JPG downloads continue archiving to R2 `exports/` via `POST /api/exports` (D-51; failed archive never cancels download), and exports containing student names write an `export_report` entry to `activityLogs`.
7. **Spreadsheet formula-injection safety:** Every text cell in XLSX exports uses explicit string typing with `quotePrefix` protection when text begins with `=`, `+`, `-`, `@`, tab, or carriage return, and NISN/NIS cells are formatted as text (`@`) so leading zeros never drop.

## 2. Target report × format × role matrix

Per **D-121**, formats are strictly **Screen**, **XLSX**, **PDF**, and **JPG flyer** (no CSV).

| ID      | Report                                                                      | Screen  | XLSX | PDF | JPG flyer | Allowed roles & scope                                                                                                                  |
| ------- | --------------------------------------------------------------------------- | ------- | ---- | --- | --------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `LP-01` | **Rekap per kelas** (per-student summary in one class for date or range)    | Yes     | Yes  | Yes | —         | `admin`, `tu`, `headmaster`, `vice_headmaster`, `counselor` (all classes); `homeroom_teacher` (assigned class within assignment dates) |
| `LP-02` | **Rekap semua kelas** (per-class summary grouped by grade + school total)   | Yes     | Yes  | Yes | —         | `admin`, `tu`, `headmaster`, `vice_headmaster`, `counselor`                                                                            |
| `LP-03` | **Rekap rapor semester** (semester Sakit/Izin/Alpa totals for report cards) | Yes     | Yes  | Yes | —         | `admin`, `tu`, `headmaster`, `vice_headmaster`, `counselor` (all classes); `homeroom_teacher` (assigned class)                         |
| `LP-04` | **Daftar presensi kelas harian** (one class, one date)                      | Yes     | Yes  | Yes | —         | `admin`, `tu`, `headmaster`, `vice_headmaster`, `counselor` (all); `homeroom_teacher` (assigned class)                                 |
| `LP-05` | **Riwayat kehadiran siswa** (single-student daily timeline for BK/homeroom) | Yes     | Yes  | Yes | —         | `admin`, `tu`, `headmaster`, `vice_headmaster`, `counselor` (all); `homeroom_teacher` (assigned class)                                 |
| `LP-06` | **Daftar siswa & daftar kelas** (operational lists)                         | Yes     | Yes  | Yes | —         | `admin`, `tu` (full fields incl. parent WA on XLSX only for `admin`/`tu`)                                                              |
| `LP-07` | **Flyer rekap harian** (Option C `Matriks Dua Zona`, 1080×1350 JPG)         | Preview | —    | —   | Yes       | `admin`, `tu`, `headmaster`, `vice_headmaster`, `counselor` (all classes or one class); `homeroom_teacher` (assigned class)            |

## 3. Report column specifications

### `LP-01` — Rekap per kelas (updated)

- **Columns:** `No.`, `NISN`, `NIS`, `Nama`, `L/P`, `Hari sekolah`, `Hadir`, `Terlambat`, `Izin`, `Sakit`, `Dispensasi`, `Alfa`, `Belum hadir` _(only if today is not final)_, `Ketidakhadiran`, `Kehadiran (%)`.
- **Placement rule:** Counts student-days under the class the student was placed in on each date (`D-33`).
- **PDF style:** Keeps ABS-31 white palette (`#0f62fe`, `#161616`, `#525252`, `#e0e0e0`, `#f4f4f4`), embedded IBM Plex Sans TTF fonts, PRIMA landscape logo, right-aligned numeric columns, repeated table headers on multi-page prints, and optional homeroom signature block (name + optional `nip` + `schoolCity`).

### `LP-02` — Rekap semua kelas (updated)

- **Rows:** One row per class in the active school year, grouped by grade (`7`, `8`, `9`) with grade subtotals and a school total row (`Jumlah`, column A blank in XLSX).
- **Columns:** `No.`, `Kelas`, `Tingkat`, `Wali kelas`, `Jumlah siswa`, `Hari-siswa`, `Hadir`, `Terlambat`, `Izin`, `Sakit`, `Dispensasi`, `Alfa`, `Belum hadir` _(if today not final)_, `Ketidakhadiran`, `Kehadiran (%)`.

### `LP-03` — Rekap rapor semester (new)

- **Filter:** Academic year, semester (`Ganjil` or `Genap`), and class. If the semester is still ongoing, the end date caps at today and the file notes `"Semester belum selesai (s.d. [tanggal])"`.
- **Rows:** Students placed in the selected class at the end of the range, sorted by name.
- **Columns:** `No.`, `NISN`, `NIS`, `Nama`, `Sakit`, `Izin`, `Alfa`, `Hari sekolah`, `Dispensasi`, `Kehadiran (%)`, `Keterangan`.
- **Transfer rule (`BR-REK-04`):** Aggregates **all** effective school days of the student across the semester (including days spent in a prior class within the same school), and fills `Keterangan` with `"Pindah dari [kelas lama]"` when applicable.

### `LP-04` — Daftar presensi kelas harian (updated)

- **Columns:** `No.`, `NISN`, `Nama`, `Status`, `Jam masuk`, `Sumber` (`Scan QR` / `Input manual` / `Koreksi` / `Izin` / `Otomatis`), `Keterangan` (standardized reason label + optional note or leave description), `Perlu diperiksa` (shows conflict marker when approved leave and arrival scan coexist, `BR-STS-05`).

### `LP-05` — Riwayat kehadiran siswa (new)

- **Purpose:** Daily attendance timeline for a single student over a date range (used by `counselor` / `homeroom_teacher` for parent consultations).
- **Header:** Student identity (`Nama`, `NISN`, `Kelas saat ini`) and period totals matching `LP-01`.
- **Daily columns:** `No.`, `Tanggal`, `Hari`, `Kelas`, `Status`, `Jam masuk`, `Sumber`, `Izin/Sakit/Dispensasi`, `Koreksi`, `Perlu diperiksa`.

### `LP-07` — Flyer rekap harian (Option C Matriks Dua Zona, updated)

Preserves **D-10** and **D-86** completely:

- **Layout:** `1080×1350` white canvas (auto-expanding above 24 classes; 1-column table up to 16 classes, 2-column grade-grouped matrix above 16 classes), IBM Plex Sans preloaded before Canvas draw, PRIMA landscape logo, weekday date + WIB/WITA/WIT timestamp, JPEG `< 1 MB` (`0.88` -> `0.80` fallback).
- **Counts update:**
  - Hero percentage switches to `(Hadir + Terlambat + Dispensasi) / Hari sekolah` (`D-109`).
  - Status matrix shows `Hadir`, `Terlambat`, `Dispensasi`, `Izin`, `Sakit`, and `Alfa` (plus `"Data hari ini belum final (pukul JJ.MM WIB)"` subtitle and `Belum hadir` count if generated before `closeScanTime`).
  - Per-class table keeps concise numeric columns with **zero student names, zero NISN, and zero student photos**.
- **Closed-day guard:** Disabled with a plain Indonesian reason on school-wide holidays (and for single-class flyer when that class or grade is on holiday).

## 4. Student XLSX import updates (`D-115`)

Extends the shipped TU XLSX import (`D-21`, preserving existing-NISN diff preview and update/skip choice):

| Column header                              | Required      | Format & validation                                                                                                                            |
| ------------------------------------------ | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `No.`                                      | Template only | `ROW()-1` formula in template; ignored on import                                                                                               |
| `NISN`                                     | Yes           | Exact 10 numeric digits, text cell (`@`); warns clearly if 8–9 digits indicate stripped leading zero                                           |
| `NIS`                                      | No            | 1–20 chars (`[A-Za-z0-9./-]`), unique if present                                                                                               |
| `Nama Lengkap`                             | Yes           | 2–100 chars                                                                                                                                    |
| `Kelas` (accepts `Rombel`)                 | Yes           | Matches an existing class in the active school year (case-insensitive)                                                                         |
| `Jenis Kelamin`                            | No            | `L`, `P`, `Laki-laki`, or `Perempuan`                                                                                                          |
| `Tanggal Lahir`                            | No            | Excel date cell or `YYYY-MM-DD` / `DD-MM-YYYY` / `DD/MM/YYYY`, not in the future                                                               |
| `Alamat` (**new, D-115**)                  | No            | Up to 255 chars                                                                                                                                |
| `Nama Orang Tua/Wali` (**new, D-115**)     | No            | 2–100 chars                                                                                                                                    |
| `Nomor WA Orang Tua/Wali` (**new, D-115**) | No            | Strips spaces/hyphens/dots/parentheses; normalizes `08...` -> `628...` and `+62...` -> `62...`; must start with `628` and contain 10–15 digits |

**Import safety limits:**

- XLSX only (no CSV import required; keeps existing `exceljs` path), max **5 MB** file size, max **2,000** data rows per upload, first sheet read only.
- Any cell containing an Excel formula (except template column `No.`) is rejected in the preview with: `"Sel berisi rumus. Salin sebagai nilai, lalu unggah lagi."`
- Existing-NISN diff preview (`D-21`) continues showing field-level differences (including newly added parent WA/name/address fields) so TU can choose update or skip per conflict.
