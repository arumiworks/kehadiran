---
name: review-pr
description: >-
  Review a pull request from a different agent session than the author, checking
  RBAC for all 7 roles, zero PII on public routes, old-backup restore, time
  zones, offline scan queue safety, and plain Indonesian copy.
---

# Review pull request (independent session)

Run this skill in a **different agent session** from the author of the pull request. Report concrete file and line findings; do not merge the PR.

## Checklist

1. **Scope and size:** One subject only? Near 800 changed code lines (tests excluded)? Protected rules, QR cards, PDF/flyer output, Firebase setup, and `public/brand/` untouched unless authorized by `docs/plans/`?
2. **Access for all 7 roles:** Check every new or changed API route and screen against `ROLE_CAPABILITY_GROUPS` (`admin`, `headmaster`, `vice_headmaster`, `tu`, `counselor`, `duty_teacher`, `homeroom_teacher`). Verify active vs historical `classAssignments` homeroom scope and CSRF + same-origin on mutations.
3. **No personal data on public routes or flyers:** Confirm `/publik`, `/api/public/*`, `/api/auth/setup-status`, logs, and JPG flyers expose zero student names, NISN, NIS, photos, parent contacts, staff emails, or leave notes. Check plain-text XSS escaping.
4. **Restore of old backups:** If schema, collections, or R2 paths changed, verify hydration defaults for legacy docs, backup/restore parity, pre-flight R2 existence checks, and safety-backup rollback wording. Confirm `D-118` (no auto-delete of live records).
5. **Time zones and subrequests:** Verify `Asia/Jakarta` school clock date boundaries (`YYYY-MM-DD`, never `Math.min` on date strings), `lateCutoff` minute semantics, and Workers Free 50-subrequest budget (`D-126`).
6. **Offline scan queue & WhatsApp safety:** Ensure `/scan` keeps unsent IndexedDB items safely across errors/reloads, isolates colleagues, wipes roster on sign-out, and never blocks scans on Fonnte/outbox failures. Confirm no real Fonnte/WhatsApp call exists in tests or scripts.
7. **Indonesian copy & UI rules:** Staff-facing text uses plain Indonesian (`"Anda"`), Indonesian labels on primitives, 44 px touch targets, single primary button per view/dialog, and no Carbon classes or English defaults.
8. **Evidence honesty:** Confirm `docs:lint` passes and PR claims match actual tests and command outputs.
