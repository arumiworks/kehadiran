# Plan: row numbers (ABS-26)

Tables, Excel files, and PDF tables start with a "No." column that fills itself in (D-78).

## Screens

| Table                            | Number                                          |
| -------------------------------- | ----------------------------------------------- |
| Data siswa, Absensi kelas, Rekap | Goes on across pages: page 2 of 25 starts at 26 |
| Akun staf, Cadangan data         | From 1                                          |
| Import preview, photo preview    | From 1                                          |

- The number follows the current filter and sort. It is a position, not an ID.
- The first number on a page is (page − 1) × page size + 1. The screens already know both. Changing the page size already goes back to page 1.
- The column cannot be sorted. It is narrow, aligned right, and uses figures of equal width.
- On a phone, the lists show the number before the name.
- Before and after tables, such as restore, get no number. They compare facts and are not lists.

One shared helper gives the number, so every table counts the same way.

## Excel

- Recap: first column "No.", with the formula `=ROW()-6` and the result stored beside it, so numbers stay right after staff sort or delete rows. The "Jumlah" row has none. The merged title cells grow by one column.
- Student import template: first column "No.", also a formula. The import looks for columns by name and ignores the others, so old templates without it still work. A row that holds only a number counts as empty.

## PDF

Recap, class report, student list, and class list get the column. Check that the student list still fits on A4 with seven other columns.

The flyer gets no numbers.

## Tests

- Page 2 and page 3 start at the right number for 25, 50, and 100 rows.
- The Excel file reads back with the right numbers, and the import accepts a template with and without the column.
- `screens.test.tsx` finds the column in each table.
