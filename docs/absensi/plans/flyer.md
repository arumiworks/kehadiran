# Plan: recap flyer (ABS-31)

The daily JPG looks calm and official, and can be read on a phone in a chat (D-80).

## Today

`src/web/lib/report-flyer.ts` draws a dark blue band, seven bordered boxes, two notes, and one long text line per class. All figures have the same weight, so nothing stands out. The class lines are hard to compare. It still has the look from before Carbon.

## What stays

One date, one class or all classes. Totals per status and a summary per class, equal to the recap. School logo and date. No student name and no NISN (D-10). JPG, made in the browser, with the same access and archive (D-51).

## New layout

1080 wide. 1350 tall for one class. Taller only when the class table needs it.

1. **Top:** PRIMA landscape logo on white, and the date on the right.
2. **Main figure:** the percentage that arrived, very large, with "312 dari 330 siswa datang" beside it. It is the only large thing on the page.
3. **Bar:** one bar over the full width, split by status, with a word and a number for each part.
4. **Classes:** a real table: Kelas, Hadir, Terlambat, Izin, Sakit, Alfa, Belum ada catatan. Thin lines between rows, figures aligned right. More than 16 classes use two columns of classes, so that 24 classes still fit in 4:5.
5. **Foot:** school name, and when the flyer was made.

White background, IBM Plex Sans, one blue, and the attendance colours. No boxes in boxes, no shadow, no gradient, and no slogan. Load the font before drawing, so the first flyer does not fall back to another font.

"Belum ada catatan" keeps its own column. On a closed day the flyer button is off and says why.

## Steps

1. Make two or three layouts as pictures with fictional numbers. The user picks one before any code.
2. Build it, with the text in `buildFlyerCopy` as now, so tests can read it.
3. Bring the recap PDF to the same colours and font. Its content does not change.

## Tests

- Totals equal the recap for the same filter.
- No name and no NISN in the text.
- 1, 12, 24, and 33 classes: nothing is cut off or overlaps.
- Zero arrivals, and all arrived.
- The JPG stays below 1 MB. Look at it at the width of a phone.
