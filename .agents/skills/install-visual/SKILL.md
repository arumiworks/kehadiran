---
name: install-visual
description: Put a reviewed illustration from another agent or the owner into the app. Use when files arrive outside the repo, or when `pnpm visuals` complains.
---

1. Look at the file itself, not only its name. Hold it against the task and the checklist in `visuals/MASTER.md`. If it fails, say what is wrong and leave the task open.
2. Copy it to `visuals/out/<task id>/` under the name in `visuals/AGENTS.md` and write `notes.json`. List only checks you did.
3. After review, copy the winner to `public/illustrations/<id>.png`. Write `public/illustrations/<id>.json` with the prompt that was sent, the tool, the date, the ratio, and the surface that uses it.
4. Run `pnpm visuals:index`, then `pnpm visuals`.
5. Place the image with plain Indonesian alternative text. The image must not be the only carrier of meaning. Address staff as "Anda".
6. Do not install a generated emblem, QR code, student face, student photo, or attendance chart. Do not restore live school data.
