---
name: request-visual
description: Write a task for an image agent when a staff screen needs a visual that code cannot draw well. Use before you leave a gap or settle for a weak drawing.
---

1. Read `visuals/MASTER.md`. Decide first whether the visual helps a staff job. If it only decorates, stop.
2. Choose who makes it. Tables, forms, scan results, QR codes, logos, and attendance numbers stay in code or official files. Empty states, the sign-in scene, and allowed share-card layers may become a task.
3. Copy the closest file in `visuals/tasks/`, change the id to the catalog id, and fill in `scene`, `show`, `avoid`, and `alt`. Only Allowed catalog rows may become tasks.
4. `alt` is plain Indonesian, says what is seen, and does not invent student data. Address staff as "Anda" in interface copy around the image.
5. Run `pnpm visuals:index` and `pnpm visuals:prompt <id>`. Read the prompt as if you knew nothing else. Is anything missing?
6. Do not generate a student face, the official emblem, a QR code, or an attendance number.
