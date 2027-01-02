# Master design for staff-tool illustrations

Mandatory. Every picture for PRIMA Absensi follows this file, whoever makes it: an image agent or a coding agent installing a reviewed file. `style.json` holds the same rules in the words that go into prompts. Change both together, in one pull request, and only when the owner asks for a new direction.

This is a staff work tool for SMP Negeri 1 Dawe Kudus. The look is shadcn/studio neutral monochrome as described in [`DESIGN.md`](../DESIGN.md): white and zinc 100 surfaces, zinc 200 borders, IBM Plex Sans on the screens, small 0.5rem corners, and near-black zinc 900 for the one main action (D-87, D-127). An illustration helps one staff job. It is not decoration, and it is not a marketing scene.

Three questions decide whether a visual may ship, in this order:

1. **Is it true?** The objects match the staff job. The image does not invent a feature, a chart, or a school record.
2. **Does it help the job?** Staff can see the empty, denied, holiday, or sign-in state without treating the picture as the only instruction.
3. **Does it fit a work screen?** Light, quiet, and readable next to the neutral shadcn/studio chrome. A picture that shouts is left out.

## 1. One world

Light neutral surfaces. White and zinc 100 grounds. No brand accent colour: the screens are monochrome, so a picture uses soft neutrals and the real colours of real objects. Calm flat illustration with a clear silhouette and little shadow. Quiet framing that can sit on a work screen. Do not use clay, paper-craft toys, 3D, video, Gerbang pagi navy, or glossy stock art.

| Rule     | Value                                                                                                 |
| -------- | ----------------------------------------------------------------------------------------------------- |
| Surfaces | White `#ffffff` or zinc 100 `#f4f4f5`. No dark theme, no purple gradient, no neon, no background grid |
| Accent   | None added. Zinc 900 `#18181b` for the darkest detail. Real objects keep their real colour            |
| Light    | Soft daylight. Gentle contact shadow. No hard glare, no lens flare                                    |
| Frame    | One subject, empty space at the edges, quiet backdrop                                                 |
| Corners  | Small soft corners, matching the 0.5rem shadcn/studio radius. Do not draw rounded marketing cards     |
| Text     | Never inside a picture. The app adds real Indonesian text                                             |
| Motion   | Still. Illustrations do not animate                                                                   |

The 7 delivered images stay in use. They were made under the earlier Carbon guide, and `visuals/out/` keeps their prompts and notes unchanged as a record. New images follow this guide.

## 2. What an image may show

Use places and objects: a desk, a folder, blank sheets, an empty class board, a closed camera, a blank card, a quiet school gate or yard.

Do not draw:

- A student, teacher, or parent face, or a child who can be recognized
- The SMP 1 Dawe emblem, the PRIMA landscape logo, or a look-alike mark
- A QR code, a scannable pattern, an NISN, or attendance numbers
- An app screenshot, a table, a form, or a scan-result card
- A student photo. Uploaded school photos are a staff action, not a model image

`/scan` stays fast. Name, class, and status stay more prominent than any image. A scan-path image is small, and the text remains the main guidance.

## 3. Catalog

Make an image only for a task whose catalog status is Allowed. Other needs use code, official files in `public/brand/`, or a file from the school.

| ID                 | Surface                                | Need                                                  | Ratio  | Status                                                               |
| ------------------ | -------------------------------------- | ----------------------------------------------------- | ------ | -------------------------------------------------------------------- |
| `empty-students`   | `/students` when there are no students | Class folder and blank sheets on a TU desk            | `4:3`  | Allowed                                                              |
| `empty-classes`    | `/students` when there are no classes  | Empty class name board, with no writing               | `4:3`  | Allowed                                                              |
| `empty-scans`      | `/scan` when there are no arrivals     | Student card and morning gate, with no face           | `4:3`  | Allowed, small, text stays primary                                   |
| `camera-denied`    | `/scan` when the camera is denied      | Closed camera and an NISN card beside it              | `1:1`  | Allowed, small                                                       |
| `holiday`          | Scanning on a holiday                  | Quiet school page, with no writing                    | `16:9` | Allowed                                                              |
| `login-scene`      | `/login`                               | One calm school arrival scene                         | `4:3`  | Allowed                                                              |
| `og-support`       | Share card                             | Background or supporting object behind a real UI crop | `16:9` | Allowed as a layer, not a UI replacement                             |
| `changelog-cover`  | Release-note cover                     | Supporting object beside a real UI crop               | `16:9` | Allowed as a layer                                                   |
| `school-mark`      | Navigation, favicon, QR card           | SMP 1 Dawe emblem                                     | —      | Forbidden. Use `public/brand/logo-smp-1-dawe-square.png`             |
| `prima-landscape`  | Sign-in, PDF header, flyer             | PRIMA landscape logo                                  | —      | Forbidden. Use `public/brand/logo-prima-landscape.png`               |
| `student-photo`    | Student data                           | Profile photo                                         | —      | Forbidden for image models. Uploaded school photos are allowed       |
| `qr-code`          | Student card                           | NISN QR code                                          | —      | Forbidden. Created by the `qrcode` library                           |
| `ui-screenshot`    | All work screens                       | Table, form, scan result                              | —      | Forbidden. Build with components                                     |
| `attendance-chart` | Recap                                  | Attendance numbers                                    | —      | Forbidden. Recap uses a table, PDF, and flyer. Do not invent a chart |

Empty states that already exist in code and may receive an image: no students, no classes, no scans today, camera denied, and holiday. Class attendance and recap already work. Show school data, not an illustration that replaces the table.

`og-support` and `changelog-cover` are layers only. Recapture of changelog covers and `og:image` is a separate screen task. Do not treat a generated picture as the cover or the share card.

## 4. Colour

| Name     | Value     | Use                                        |
| -------- | --------- | ------------------------------------------ |
| white    | `#ffffff` | Page and card ground                       |
| zinc-100 | `#f4f4f5` | Quiet backdrop                             |
| zinc-200 | `#e4e4e7` | Soft edge, paper                           |
| zinc-600 | `#52525b` | Quiet line and secondary detail            |
| zinc-900 | `#18181b` | Darkest detail. Never pure black as a fill |

- Real things keep their real colour: paper, wood, foliage, a camera body.
- The screens keep colour for attendance status and errors only. A picture must not show a tick, a cross, a button, or a status colour used as decoration.
- Never let colour carry the meaning alone.

## 5. Privacy, brand, and honesty

- Do not use a real student's name, NISN, photo, or face. Sample data in screenshots stays fictional and is captured from the app, not drawn by a model.
- The only valid square emblem is `public/brand/logo-smp-1-dawe-square.png`, or an Admin upload in R2.
- The only valid PRIMA landscape logo is `public/brand/logo-prima-landscape.png`, or an Admin upload in R2.
- An image must not show a feature that does not exist.
- Model output that contains writing is usually misspelled. Reject an image that contains text.
- Every shipped image has plain Indonesian alternative text. Address staff as "Anda" in interface copy. If the image fails to load, the empty-state sentence still explains the next step.

## 6. Rejected styles

- Purple gradients, neon glow, glass cards, and emoji used as images
- Stock office-people illustration unrelated to a school
- Clay, felt, thick cut paper, 3D toys, or a children's classroom look
- Gerbang pagi navy as the main accent
- A style that conflicts with the light neutral shadcn/studio surfaces, including a return to Carbon blue (D-127)

## 7. Before you deliver

- [ ] Shrink it to 200 pixels wide. Is the subject still clear?
- [ ] Look for letters, numbers, a fake logo, a fake QR, or a face
- [ ] Confirm there is no attendance number and no student data
- [ ] Put it beside the other delivered staff-tool images. Same light, same neutral surfaces, same quiet framing?
- [ ] Would staff understand the empty, denied, holiday, or sign-in state if the picture failed to load? The text must still carry the job

One "no" means make it again, not explain it in the notes.
