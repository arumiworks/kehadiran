# Changelog images

Render routes (`noindex`, not linked from the menu):

- `/cover/gerbang-pagi`
- `/cover/absensi-rekap-ekspor`
- `/cover/cadangan-pemulihan`
- `/cover/foto-siswa`

Files:

- Scene: `src/web/routes/changelog-cover-page.tsx`
- Notes: `changelog/gerbang-pagi.mdx`, `changelog/absensi-rekap-ekspor.mdx`, `changelog/cadangan-pemulihan.mdx`, `changelog/foto-siswa.mdx`
- Public covers: `public/changelog/gerbang-pagi/cover.png`, `public/changelog/absensi-rekap-ekspor/cover.png`, `public/changelog/cadangan-pemulihan/cover.png`, `public/changelog/foto-siswa/cover.png`

Recapture while the development server is running:

```sh
node .agents/skills/write-changelog/scripts/capture.mjs --url http://127.0.0.1:5173/cover/gerbang-pagi --out out/write-changelog/gerbang-pagi/cover.png --wait 3500
node .agents/skills/write-changelog/scripts/capture.mjs --url http://127.0.0.1:5173/cover/absensi-rekap-ekspor --out out/write-changelog/absensi-rekap-ekspor/cover.png --wait 3500
node .agents/skills/write-changelog/scripts/capture.mjs --url http://127.0.0.1:5173/cover/cadangan-pemulihan --out out/write-changelog/cadangan-pemulihan/cover.png --wait 3500
node .agents/skills/write-changelog/scripts/capture.mjs --url http://127.0.0.1:5173/cover/foto-siswa --out out/write-changelog/foto-siswa/cover.png --wait 3500
```

If port 5173 is taken, use the port Vite actually serves.

Copy the result to `public/changelog/<slug>/cover.png`.

Cover routes work without signing in. They use the current shadcn/studio screens (ABS-33, D-87). Keep the front panel fully inside the 1200×630 frame.

All four `cover.png` files and `public/og-login.png` were recaptured at 2400×1260 with IBM Plex Sans and the transparent PNG square emblem (ABS-25, D-83). Cover routes now render the current shadcn/studio screens.

Cover data is fictional:

- Gerbang pagi: Aisyah Putri Ramadhani, class 7A, NISN 0091234561.
- Attendance and recap: classes 7A and 7B on 4 June 2026. Present 34, Late 5, total arrivals 39, no record 3. Sample staff name: Rina Kusuma, S.Pd.
- Backup and restore: school SMP Negeri 1 Dawe Kudus, admin Rina Kusuma, S.Pd., backup date 31 December 2026 at 22.00. Current counts: 186 students, 14 staff, 6 classes, 4,218 attendance records, 42 photos. Backup counts: 186 students, 14 staff, 6 classes, 4,180 attendance records, 40 photos.
- Student photos: Aisyah Putri Ramadhani, class 7A, NISN 0091234561, plus Bima Adi Nugraha, class 7A, NISN 0091234562. Show initials from `StudentPhoto`. Do not invent a student portrait.

The share card uses the `/og/login` route and the file `public/og-login.png`.
