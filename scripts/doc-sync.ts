export interface DocSyncRule {
  readonly doc: string;
  readonly reason: string;
  readonly match: (filePath: string) => boolean;
}

export interface AffectedDocReport {
  readonly doc: string;
  readonly updatedInDiff: boolean;
  readonly reason: string;
  readonly matchedFiles: readonly string[];
}

export const DOC_SYNC_RULES: readonly DocSyncRule[] = [
  {
    doc: "docs/agent/DECISIONS.md",
    reason: "Full decision archive files changed; keep the in-force index aligned.",
    match: (file) => file.startsWith("docs/agent/decisions/"),
  },
  {
    doc: "docs/spec/roles.md",
    reason: "Roles, capability groups, or auth flow changed.",
    match: (file) =>
      file === "src/shared/domain.ts" ||
      file === "src/worker/lib/auth.ts" ||
      file === "src/worker/routes/auth.ts" ||
      file === "src/worker/routes/me.ts",
  },
  {
    doc: "docs/spec/attendance.md",
    reason: "Scanning, offline queue, daily status engine, or correction rules changed.",
    match: (file) =>
      file === "src/shared/attendance.ts" ||
      file === "src/shared/attendance-status.ts" ||
      file === "src/shared/scan-offline.ts" ||
      file.startsWith("src/worker/lib/attendance-") ||
      file === "src/worker/lib/scan-batch.ts" ||
      file === "src/worker/routes/attendance.ts",
  },
  {
    doc: "docs/spec/calendar.md",
    reason: "School calendar, arrival schedules, overrides, or student active periods changed.",
    match: (file) =>
      file === "src/shared/calendar.ts" ||
      file === "src/shared/schedule.ts" ||
      file.startsWith("src/shared/calendar/") ||
      file === "src/worker/lib/school-schedule.ts" ||
      file === "src/worker/routes/schedule.ts",
  },
  {
    doc: "docs/spec/leaves.md",
    reason: "Leave/Dispensasi rules or private R2 attachment handling changed.",
    match: (file) =>
      file === "src/shared/leaves.ts" ||
      file.startsWith("src/worker/lib/leave-") ||
      file === "src/worker/routes/leaves.ts",
  },
  {
    doc: "docs/spec/reports.md",
    reason: "Reporting, exports, flyer, QR cards, student XLSX import, or photo rules changed.",
    match: (file) =>
      file === "src/shared/reports.ts" ||
      file === "src/shared/exports.ts" ||
      file === "src/shared/dashboard.ts" ||
      file === "src/shared/students.ts" ||
      file === "src/shared/row-numbers.ts" ||
      file === "src/worker/lib/semester-recap.ts" ||
      file === "src/worker/lib/student-history.ts" ||
      file === "src/worker/lib/student-import.ts" ||
      file === "src/worker/lib/student-photo.ts" ||
      file === "src/worker/lib/export-archive.ts" ||
      file === "src/worker/routes/reports.ts" ||
      file === "src/worker/routes/dashboard.ts" ||
      file === "src/worker/routes/exports.ts" ||
      file === "src/worker/routes/students.ts" ||
      file.startsWith("src/web/lib/report-") ||
      file.startsWith("src/web/lib/student-"),
  },
  {
    doc: "docs/spec/public.md",
    reason: "Public page, announcements, subjects, or class schedules changed.",
    match: (file) =>
      file === "src/shared/public-info.ts" ||
      file === "src/worker/lib/public-info-store.ts" ||
      file === "src/worker/routes/public.ts" ||
      file === "src/worker/routes/schedules.ts",
  },
  {
    doc: "docs/spec/notifications.md",
    reason: "WhatsApp notices, Fonnte adapter, outbox, or hold safeguards changed.",
    match: (file) =>
      file === "src/shared/whatsapp.ts" ||
      file === "src/worker/lib/fonnte.ts" ||
      file === "src/worker/lib/whatsapp-store.ts" ||
      file === "src/worker/routes/whatsapp.ts" ||
      file === "src/web/lib/scan-sync.ts",
  },
  {
    doc: "docs/spec/data-model.md",
    reason: "Firestore schema, security rules, logs, or R2 storage layout changed.",
    match: (file) =>
      file === "firestore.rules" ||
      file === "src/shared/schemas.ts" ||
      file === "src/shared/logs.ts" ||
      file === "src/worker/lib/firestore.ts" ||
      file === "src/worker/lib/activity-log.ts" ||
      file === "src/worker/lib/admin-logs.ts" ||
      file === "src/worker/lib/school-data.ts",
  },
  {
    doc: "docs/spec/api.md",
    reason: "Worker entrypoint, routes, crons, env validation, or rate limiting changed.",
    match: (file) =>
      file === "src/worker/index.ts" ||
      file === "src/worker/lib/scheduled.ts" ||
      file === "src/worker/lib/env.ts" ||
      file === "src/worker/lib/rate-limit.ts" ||
      file === "src/worker/routes/admin.ts" ||
      file === "src/worker/routes/assets.ts" ||
      file === "src/worker/routes/classes.ts" ||
      file === "cloudflare.config.ts",
  },
  {
    doc: "docs/spec/backup.md",
    reason: "Backup, snapshot stores, or restore logic changed.",
    match: (file) =>
      file === "src/worker/lib/backup-store.ts" ||
      file === "src/worker/lib/restore-store.ts" ||
      file === "src/worker/routes/backups.ts",
  },
  {
    doc: "DESIGN.md",
    reason: "Staff UI screens, shared components, or styles changed.",
    match: (file) =>
      file.startsWith("src/web/routes/") ||
      file.startsWith("src/web/components/") ||
      file === "src/web/styles.css" ||
      file === "components.json",
  },
  {
    doc: ".impeccable/design.json",
    reason: "DESIGN.md changed; keep Impeccable design tokens aligned.",
    match: (file) => file === "DESIGN.md",
  },
  {
    doc: "visuals/MASTER.md",
    reason: "DESIGN.md changed; keep the visual illustration guide aligned.",
    match: (file) => file === "DESIGN.md",
  },
  {
    doc: "PRODUCT.md",
    reason: "User-facing capabilities, brand assets, or binding decisions changed.",
    match: (file) =>
      file.startsWith("src/web/routes/") ||
      file.startsWith("src/worker/") ||
      file.startsWith("public/brand/") ||
      file === "docs/agent/DECISIONS.md",
  },
  {
    doc: "README.md",
    reason: "Commands, skills, workflows, or top-level docs changed.",
    match: (file) =>
      file === "package.json" ||
      file === "AGENTS.md" ||
      file.startsWith(".agents/skills/") ||
      file.startsWith(".github/workflows/") ||
      file.startsWith("scripts/") ||
      file.startsWith("changelog/"),
  },
  {
    doc: "AGENTS.md",
    reason: "Skills, scripts, or agent workflow docs changed.",
    match: (file) =>
      file === "package.json" ||
      file.startsWith(".agents/skills/") ||
      file === "docs/agent/README.md",
  },
  {
    doc: "docs/deployment.md",
    reason: "CI workflows, actions, Cloudflare config, or deploy scripts changed.",
    match: (file) =>
      file.startsWith(".github/workflows/") ||
      file.startsWith(".github/actions/") ||
      file === ".github/dependabot.yml" ||
      file === "cloudflare.config.ts" ||
      file === "scripts/deploy-cf.mjs" ||
      file === "scripts/sync-cf-secrets.mjs",
  },
  {
    doc: "visuals/INDEX.md",
    reason: "Visual tasks or illustrations changed; regenerate with `pnpm visuals:index`.",
    match: (file) =>
      (file.startsWith("visuals/") && file !== "visuals/INDEX.md") ||
      file.startsWith("public/illustrations/"),
  },
];

function normalizePath(filePath: string): string {
  return filePath.trim().replaceAll("\\", "/").replace(/^\.\//, "");
}

export function findAffectedDocs(changedFiles: readonly string[]): AffectedDocReport[] {
  const normalized = Array.from(
    new Set(changedFiles.map(normalizePath).filter((item) => item.length > 0)),
  ).sort();
  const changedSet = new Set(normalized);

  const reports: AffectedDocReport[] = [];
  for (const rule of DOC_SYNC_RULES) {
    const matchedFiles = normalized.filter((file) => rule.match(file));
    if (matchedFiles.length > 0) {
      reports.push({
        doc: rule.doc,
        updatedInDiff: changedSet.has(rule.doc),
        reason: rule.reason,
        matchedFiles,
      });
    }
  }
  return reports;
}

export function formatAffectedDocsReport(
  changedFiles: readonly string[],
  reports: readonly AffectedDocReport[],
  sourceLabel: string,
): string {
  const lines: string[] = [
    `Doc sync check (${sourceLabel})`,
    `Changed files: ${changedFiles.length}`,
  ];

  if (changedFiles.length === 0) {
    lines.push("No changed files detected.");
    return lines.join("\n");
  }

  const pending = reports.filter((item) => !item.updatedInDiff);
  const updated = reports.filter((item) => item.updatedInDiff);

  lines.push("");
  lines.push(`Documents to review (${pending.length} not yet updated, ${updated.length} updated):`);

  for (const item of reports) {
    const marker = item.updatedInDiff ? "[updated]" : "[review] ";
    lines.push(`  ${marker} ${item.doc} (${item.matchedFiles.length} trigger(s)) — ${item.reason}`);
    const sample = item.matchedFiles.slice(0, 4).join(", ");
    const extra = item.matchedFiles.length > 4 ? ` (+${item.matchedFiles.length - 4} more)` : "";
    lines.push(`            triggers: ${sample}${extra}`);
  }

  if (reports.some((item) => item.doc === "visuals/INDEX.md" && !item.updatedInDiff)) {
    lines.push("");
    lines.push("Next command: run `pnpm visuals:index` then `pnpm visuals`.");
  }

  return lines.join("\n");
}
