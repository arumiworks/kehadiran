export interface DocSyncRule {
  readonly doc: string;
  readonly always?: boolean;
  readonly reason: string;
  readonly match?: (filePath: string) => boolean;
}

export interface AffectedDocReport {
  readonly doc: string;
  readonly always: boolean;
  readonly updatedInDiff: boolean;
  readonly reason: string;
  readonly matchedFiles: readonly string[];
}

export const DOC_SYNC_RULES: readonly DocSyncRule[] = [
  {
    doc: "docs/agent/TASKS.md",
    always: true,
    reason:
      "Keep only open/in-progress/blocked tasks here and move completed tasks to docs/agent/archive/TASKS-done.md.",
  },
  {
    doc: "docs/agent/PROGRESS.md",
    always: true,
    reason:
      "Record actual verification results, keep 10 most recent history entries, and archive older notes in docs/agent/archive/PROGRESS-history.md.",
  },
  {
    doc: "docs/agent/CONTEXT.md",
    always: true,
    reason:
      "Keep under 8 KB with current decision range, shipped state, and handoff facts for the next session.",
  },
  {
    doc: "docs/agent/DECISIONS.md",
    reason:
      "Full decision archive files changed; keep the one-line index in docs/agent/DECISIONS.md aligned.",
    match: (file) => file.startsWith("docs/agent/decisions/"),
  },
  {
    doc: "DESIGN.md",
    reason:
      "Staff UI, shadcn/studio styles, or screen tests changed; verify component/test table, styles.css tokens, and copy/layout guidelines.",
    match: (file) =>
      file.startsWith("src/web/routes/") ||
      file.startsWith("src/web/components/") ||
      file.startsWith("src/web/__tests__/") ||
      file === "src/web/styles.css" ||
      file === "components.json",
  },
  {
    doc: "docs/absensi/rancangan.md",
    reason:
      "Worker API, shared domain rules, schema, storage, or stage plans changed; sync feature rules, roles, routes, and data model.",
    match: (file) =>
      file.startsWith("src/worker/") ||
      file.startsWith("src/shared/") ||
      file.startsWith("docs/absensi/plans/") ||
      file === "firestore.rules" ||
      file === "cloudflare.config.ts",
  },
  {
    doc: "docs/absensi/plans/README.md",
    reason:
      "Planned feature files or feature implementation changed; mark completed stages done and move shipped rules into rancangan.md.",
    match: (file) =>
      file.startsWith("docs/absensi/plans/") ||
      file.startsWith("src/worker/") ||
      file.startsWith("src/web/routes/"),
  },
  {
    doc: "PRODUCT.md",
    reason:
      "User-facing capabilities, brand assets, or binding decisions changed; keep capabilities and decision range current.",
    match: (file) =>
      file.startsWith("src/web/routes/") ||
      file.startsWith("src/worker/") ||
      file.startsWith("public/brand/") ||
      file === "docs/agent/DECISIONS.md" ||
      file.startsWith("docs/agent/decisions/"),
  },
  {
    doc: "README.md",
    reason:
      "Commands, skills, workflows, or top-level documentation links changed; update Main commands and Documents.",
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
    reason:
      "Agent skills, rules, or repo commands changed; verify read order, rules, and Commands.",
    match: (file) =>
      file === "package.json" ||
      file.startsWith(".agents/skills/") ||
      file.startsWith("docs/agent/README.md"),
  },
  {
    doc: "docs/agent/README.md",
    reason:
      "Agent workflow, skills, or verification steps changed; keep subagent coordination aligned.",
    match: (file) =>
      file === "AGENTS.md" ||
      file.startsWith(".agents/skills/") ||
      file.startsWith(".github/workflows/"),
  },
  {
    doc: "docs/agent/START-PROMPTS.md",
    reason:
      "Core commands, workflow rules, or visual pipeline changed; keep session prompts current.",
    match: (file) =>
      file === "AGENTS.md" ||
      file === "package.json" ||
      file.startsWith(".agents/skills/") ||
      file.startsWith("visuals/"),
  },
  {
    doc: "docs/deployment.md",
    reason:
      "CI workflows, actions, Cloudflare config, or deploy scripts changed; verify deploy documentation.",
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
    reason:
      "Visual tasks or deliveries changed; regenerate with `pnpm visuals:index` and validate with `pnpm visuals`.",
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
    if (rule.always) {
      reports.push({
        doc: rule.doc,
        always: true,
        updatedInDiff: changedSet.has(rule.doc),
        reason: rule.reason,
        matchedFiles: [],
      });
      continue;
    }

    const matchedFiles = rule.match ? normalized.filter((file) => rule.match?.(file)) : [];
    if (matchedFiles.length > 0) {
      reports.push({
        doc: rule.doc,
        always: false,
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
    const scope = item.always ? "always" : `${item.matchedFiles.length} trigger(s)`;
    lines.push(`  ${marker} ${item.doc} (${scope}) — ${item.reason}`);
    if (item.matchedFiles.length > 0) {
      const sample = item.matchedFiles.slice(0, 4).join(", ");
      const extra = item.matchedFiles.length > 4 ? ` (+${item.matchedFiles.length - 4} more)` : "";
      lines.push(`            triggers: ${sample}${extra}`);
    }
  }

  const needsVisualsIndex = reports.some(
    (item) => item.doc === "visuals/INDEX.md" && !item.updatedInDiff,
  );
  if (needsVisualsIndex) {
    lines.push("");
    lines.push("Next command: run `pnpm visuals:index` then `pnpm visuals`.");
  }

  return lines.join("\n");
}
