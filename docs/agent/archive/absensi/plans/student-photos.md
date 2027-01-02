# Plan: bulk student photos (ABS-29)

TU picks a folder of photos whose file names are NISN. Each photo goes to the student with that NISN (D-76).

## Today

One photo at a time from the student form: PNG, JPEG, or WebP, up to 2 MB (D-60). Phone photos are often larger, so most of them would be refused.

## Rules

- The name without its ending must be exactly the 10 digits of the NISN, such as `0091234561.jpg`. Leading zeros count.
- Accept many files, a folder, or one ZIP. `fflate` is already in the project for ZIP files.
- Make each photo smaller in the browser: at most 600 × 800, JPEG, about 100 KB. Turn it upright first. This also removes hidden data such as the place where the photo was taken.
- Do not crop. A photo that is not portrait is still accepted.
- Roles stay TU and Admin.

## Flow

1. In Data siswa, "Unggah foto sekaligus".
2. Choose files. The browser reads the names and asks the server which NISN exist. No photo is sent yet.
3. A preview lists every file with its result: ready, replaces a photo, NISN not found, name is not an NISN, file type not supported, or two files for one NISN. Each ready row shows the small photo beside the student's name and class, so a wrong name can be spotted.
4. TU can untick a row. "Unggah 214 foto" starts.
5. Three uploads at a time, with progress. A failed photo is tried again twice.
6. The summary gives the counts and a list of what was left out, which TU can download as Excel.

Closing the page stops the upload. Photos already sent stay. Doing the same folder again is safe.

## API

- `POST /api/students/photos/match` takes up to 200 NISN and returns the student ID, name, class, and whether a photo exists. It writes nothing.
- Each upload uses the existing `PUT /api/students/:id/photo`. The server checks the content again.

## Backup must change with it

Every backup copies every photo one by one, with a read and a write each. The [Worker limit for calls to Cloudflare's own services](https://developers.cloudflare.com/workers/platform/limits/) is 1,000 in one run on the free plan and 10,000 on the paid plan. With 700 photos a backup needs about 1,400, so on the free plan it would stop working, and restore makes a safety backup first. Which plan the school uses was not checked.

So before bulk upload ships:

- store photos in a backup once per version, not once per backup: keep them under a name that includes `photoUpdatedAt`, and let the backup list the names;
- copy only new photos;
- keep reading old backups that hold their own copies;
- remove a stored photo only when no kept backup lists it.

If this proves too large, ship it as its own pull request first.

## Tests

- Names: 9, 10, and 11 digits, letters, spaces, upper-case endings, and a ZIP with folders.
- `.jpg` and `.png` for the same NISN.
- An 8 MB phone photo ends below 2 MB and upright.
- 700 fictional photos: backup, then restore preview counts.
- `homeroom_teacher` is refused.

Test photos are drawn shapes with initials, never a generated face (D-60).

Done when 700 files can be chosen at once, every file has a clear result, and a backup after it succeeds.
