# Plan: emblem and release covers (ABS-24, ABS-25)

## Emblem without a background (ABS-24)

Checked on 27 December 2026: `public/brand/logo-smp-1-dawe-square.jpg` has a black background around the emblem, about 35% of the picture. A JPG cannot be transparent. `public/favicon.png` and `public/apple-touch-icon.png` have the same black background. The black shows in the app header, the browser tab, and on QR cards. The PRIMA landscape logo is already transparent.

1. Ask the user for the original file (CDR, AI, SVG, or PNG). The JPG has compression marks and the emblem touches the edge of the picture.
2. If there is none, remove only the black outside the emblem from the JPG. The dark outline is about 50 out of 255 and the background is 0, so the two can be told apart. Clean the edge so that no dark halo is left on white. Nothing inside the emblem changes, and nothing is redrawn or generated (D-46).
3. Save `public/brand/logo-smp-1-dawe-square.png` with a small even margin. Delete the JPG.
4. Make the favicon from it, transparent. Give the apple-touch icon a white background, because iOS turns transparency black.
5. Update `DEFAULT_SQUARE_LOGO_SRC`, `DESIGN.md`, `PRODUCT.md`, `visuals/MASTER.md`, `.impeccable/design.json`, and the agent documents.

An emblem that Admin uploaded in Pengaturan is used instead of this file. If the school did that with the same picture, Admin has to upload the new PNG once.

Tests: the four corners are transparent, the size is square, and QR cards and the header use the PNG. Look at it on white, on the header, and at 16 px. The user compares it with the real emblem before the merge.

## Covers and share image (ABS-25)

The four covers in `public/changelog/` and `public/og-login.png` still show the look before Carbon. The scenes that draw them are already Carbon, so they only need a new capture. The routes and commands are in [changelog images](../../../../changelog_images.md).

The capture needs a browser that can open a local address. The agent sessions so far had none. Proposal, W-10: a GitHub Actions workflow that a person starts by hand. It builds the app, opens the five routes with their built-in fictional data, and keeps the five PNG files as a download of that run. It has no secret, no school data, and does not deploy. An agent then looks at the files and adds them in a pull request.

Without W-10, someone runs the five commands on a computer with a browser.

Do this after ABS-24, because the scenes show the emblem. The four covers keep their current words. New release notes for these stages get their own cover when they ship.

Check: 2400 × 1260, sharp text, the front panel fully inside the frame, fictional names only, and no black square.
