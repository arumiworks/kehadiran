import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export interface DocsLintViolation {
  readonly rule: "size" | "link" | "anchor" | "decision" | "phrase" | "task-status";
  readonly file: string;
  readonly message: string;
}

const FIXED_BYTE_LIMITS: readonly (readonly [string, number])[] = [
  ["AGENTS.md", 6000],
  ["docs/agent/CONTEXT.md", 4000],
  ["docs/agent/TASKS.md", 4000],
  ["docs/agent/PROGRESS.md", 3000],
  ["docs/agent/DECISIONS.md", 10000],
  ["README.md", 8000],
];

const COMBINED_READ_PATH_FILES = [
  "AGENTS.md",
  "docs/agent/CONTEXT.md",
  "docs/agent/TASKS.md",
] as const;
const COMBINED_READ_PATH_LIMIT = 14000;

const PROJECT_SKILLS = [
  "sync-docs",
  "ship-slice",
  "review-pr",
  "verify-production",
  "request-visual",
  "install-visual",
  "write-changelog",
  "og-image",
] as const;

const ALLOWED_TASK_STATUSES = new Set(["Ready", "In progress", "Waiting for owner", "Blocked"]);

const FORBIDDEN_PHRASES: readonly (readonly [string, boolean])[] = [
  ["Implemented on branch", false],
  ["feat/", true],
  ["until the owner starts", false],
];

function toPosix(filePath: string): string {
  return filePath.replaceAll("\\", "/");
}

function listMarkdownFilesRecursive(dir: string): string[] {
  if (!existsSync(dir)) {
    return [];
  }
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (
        entry.name === "node_modules" ||
        entry.name === ".git" ||
        entry.name === ".cloudflare" ||
        entry.name === "dist" ||
        entry.name === "coverage"
      ) {
        continue;
      }
      results.push(...listMarkdownFilesRecursive(full));
    } else if (entry.isFile() && entry.name.endsWith(".md")) {
      results.push(full);
    }
  }
  return results;
}

function collectRepoMarkdownFiles(rootDir: string): string[] {
  const files = new Set<string>();
  for (const entry of readdirSync(rootDir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith(".md")) {
      files.add(join(rootDir, entry.name));
    }
  }
  for (const subdir of ["docs", "visuals", ".impeccable", "public/illustrations", ".github"]) {
    for (const file of listMarkdownFilesRecursive(join(rootDir, subdir))) {
      files.add(file);
    }
  }
  for (const skill of PROJECT_SKILLS) {
    const skillPath = join(rootDir, ".agents", "skills", skill, "SKILL.md");
    if (existsSync(skillPath)) {
      files.add(skillPath);
    }
  }
  return Array.from(files).sort();
}

function stripFencedCodeBlocks(markdown: string): string {
  return markdown.replace(/```[\s\S]*?```/g, "");
}

function stripInlineCode(markdown: string): string {
  return markdown.replace(/`[^`\n]+`/g, "");
}

function slugifyHeading(heading: string): string {
  return heading
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_~]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[^\w\s-]/g, "")
    .replace(/\s+/g, "-");
}

function extractAnchors(markdown: string): Set<string> {
  const withoutFences = stripFencedCodeBlocks(markdown);
  const counts = new Map<string, number>();
  const anchors = new Set<string>();

  for (const match of withoutFences.matchAll(/^#{1,6}\s+(.+?)\s*$/gm)) {
    const slug = slugifyHeading(match[1] ?? "");
    const seen = counts.get(slug) ?? 0;
    counts.set(slug, seen + 1);
    anchors.add(seen === 0 ? slug : `${slug}-${seen}`);
  }
  for (const match of withoutFences.matchAll(/id=["']([^"']+)["']/g)) {
    if (match[1]) {
      anchors.add(match[1]);
    }
  }
  return anchors;
}

function checkByteLimits(rootDir: string, violations: DocsLintViolation[]): void {
  for (const [rel, limit] of FIXED_BYTE_LIMITS) {
    const full = join(rootDir, rel);
    if (!existsSync(full)) {
      continue;
    }
    const size = statSync(full).size;
    if (size > limit) {
      violations.push({
        rule: "size",
        file: rel,
        message: `Size ${size} B exceeds limit ${limit} B.`,
      });
    }
  }

  for (const [subdir, limit] of [
    ["docs/plans", 8000],
    ["docs/spec", 12000],
  ] as const) {
    for (const full of listMarkdownFilesRecursive(join(rootDir, subdir))) {
      const size = statSync(full).size;
      if (size > limit) {
        violations.push({
          rule: "size",
          file: toPosix(relative(rootDir, full)),
          message: `Size ${size} B exceeds limit ${limit} B.`,
        });
      }
    }
  }

  let combinedBytes = 0;
  let allPresent = true;
  for (const rel of COMBINED_READ_PATH_FILES) {
    const full = join(rootDir, rel);
    if (!existsSync(full)) {
      allPresent = false;
      continue;
    }
    combinedBytes += statSync(full).size;
  }
  if (allPresent && combinedBytes >= COMBINED_READ_PATH_LIMIT) {
    violations.push({
      rule: "size",
      file: COMBINED_READ_PATH_FILES.join("+"),
      message: `Combined size ${combinedBytes} B must stay under ${COMBINED_READ_PATH_LIMIT} B.`,
    });
  }
}

function checkLinksAndAnchors(
  rootDir: string,
  mdFiles: readonly string[],
  violations: DocsLintViolation[],
): void {
  const anchorCache = new Map<string, Set<string>>();
  const getAnchors = (targetPath: string): Set<string> => {
    const cached = anchorCache.get(targetPath);
    if (cached) {
      return cached;
    }
    const parsed = extractAnchors(readFileSync(targetPath, "utf8"));
    anchorCache.set(targetPath, parsed);
    return parsed;
  };

  for (const full of mdFiles) {
    const rel = toPosix(relative(rootDir, full));
    const cleaned = stripInlineCode(stripFencedCodeBlocks(readFileSync(full, "utf8")));

    for (const match of cleaned.matchAll(/!?\[[^\]]*\]\(([^)]+)\)/g)) {
      const raw = (match[1] ?? "").trim().split(/\s+/)[0] ?? "";
      if (
        raw.length === 0 ||
        raw.startsWith("http://") ||
        raw.startsWith("https://") ||
        raw.startsWith("mailto:") ||
        raw.startsWith("tel:")
      ) {
        continue;
      }

      const hashIndex = raw.indexOf("#");
      const pathPart = hashIndex === -1 ? raw : raw.slice(0, hashIndex);
      const fragment = hashIndex === -1 ? "" : raw.slice(hashIndex + 1);
      const target = pathPart.length > 0 ? resolve(dirname(full), pathPart) : resolve(full);

      if (!existsSync(target)) {
        violations.push({
          rule: "link",
          file: rel,
          message: `Broken relative link: ${raw}`,
        });
        continue;
      }

      if (fragment.length > 0 && extname(target) === ".md") {
        const anchors = getAnchors(target);
        if (!anchors.has(fragment)) {
          violations.push({
            rule: "anchor",
            file: rel,
            message: `Broken anchor: ${raw}`,
          });
        }
      }
    }
  }
}

function checkDecisionsConsistency(rootDir: string, violations: DocsLintViolation[]): void {
  const indexFile = join(rootDir, "docs/agent/DECISIONS.md");
  const decisionsDir = join(rootDir, "docs/agent/decisions");
  if (!existsSync(indexFile) || !existsSync(decisionsDir)) {
    return;
  }

  const indexText = readFileSync(indexFile, "utf8");
  const indexIds = new Set<string>();
  for (const match of indexText.matchAll(/^- \*\*(D-\d+):\*\*/gm)) {
    if (match[1]) {
      indexIds.add(match[1]);
    }
  }

  const archiveStatuses = new Map<string, string>();
  for (const full of listMarkdownFilesRecursive(decisionsDir)) {
    const lines = readFileSync(full, "utf8").split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const heading = (lines[i] ?? "").match(/^## (D-\d+)\s*$/);
      if (!heading?.[1]) {
        continue;
      }
      const id = heading[1];
      let statusLine = "Active";
      for (let j = i + 1; j < Math.min(lines.length, i + 5); j += 1) {
        const trimmed = (lines[j] ?? "").trim();
        if (trimmed.length > 0) {
          if (trimmed.startsWith("Status:")) {
            statusLine = trimmed;
          }
          break;
        }
      }
      archiveStatuses.set(id, statusLine);
    }
  }

  for (const [id, statusLine] of archiveStatuses.entries()) {
    if (!indexIds.has(id) && !/^Status:\s*(Superseded|Updated|Archived)\b/i.test(statusLine)) {
      violations.push({
        rule: "decision",
        file: "docs/agent/DECISIONS.md",
        message: `${id} is missing from the index and not marked Superseded, Updated, or Archived in docs/agent/decisions/.`,
      });
    }
  }

  for (const id of indexIds) {
    const statusLine = archiveStatuses.get(id);
    if (!statusLine) {
      violations.push({
        rule: "decision",
        file: "docs/agent/DECISIONS.md",
        message: `${id} is listed in the index but missing from docs/agent/decisions/.`,
      });
    } else if (/^Status:\s*(Superseded|Archived)\b/i.test(statusLine)) {
      violations.push({
        rule: "decision",
        file: "docs/agent/DECISIONS.md",
        message: `${id} is marked ${statusLine} in docs/agent/decisions/ and should not stay in the active index.`,
      });
    }
  }
}

function checkForbiddenPhrases(
  rootDir: string,
  mdFiles: readonly string[],
  violations: DocsLintViolation[],
): void {
  for (const full of mdFiles) {
    const rel = toPosix(relative(rootDir, full));
    if (
      rel.startsWith("docs/agent/archive/") ||
      rel.startsWith("docs/plans/") ||
      rel.startsWith("docs/agent/decisions/")
    ) {
      continue;
    }
    const text = readFileSync(full, "utf8");
    const lower = text.toLowerCase();
    for (const [phrase, caseSensitive] of FORBIDDEN_PHRASES) {
      const found = caseSensitive ? text.includes(phrase) : lower.includes(phrase.toLowerCase());
      if (found) {
        violations.push({
          rule: "phrase",
          file: rel,
          message: `Forbidden phrase "${phrase}" found outside archives, plans, and decisions.`,
        });
      }
    }
  }
}

function checkTaskStatuses(rootDir: string, violations: DocsLintViolation[]): void {
  const tasksFile = join(rootDir, "docs/agent/TASKS.md");
  if (!existsSync(tasksFile)) {
    return;
  }

  const lines = readFileSync(tasksFile, "utf8").split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = (lines[i] ?? "").trim();

    const bullet = line.match(/^-\s+`?([A-Z][A-Z0-9-]+)`?\s*\|\s*([^|]+?)\s*\|/);
    if (bullet?.[1] && bullet[2]) {
      const status = bullet[2].trim();
      if (!ALLOWED_TASK_STATUSES.has(status)) {
        violations.push({
          rule: "task-status",
          file: "docs/agent/TASKS.md",
          message: `Line ${i + 1}: task ${bullet[1]} has invalid status "${status}".`,
        });
      }
      continue;
    }

    if (line.startsWith("|") && line.endsWith("|")) {
      const cells = line
        .slice(1, -1)
        .split("|")
        .map((cell) => cell.trim());
      if (cells.length >= 3) {
        const first = cells[0] ?? "";
        const status = cells[2] ?? "";
        const isHeaderOrDivider =
          first === "ID" || /^-+$/.test(first) || status === "Status" || /^-+$/.test(status);
        if (!isHeaderOrDivider && first.length > 0 && !ALLOWED_TASK_STATUSES.has(status)) {
          violations.push({
            rule: "task-status",
            file: "docs/agent/TASKS.md",
            message: `Line ${i + 1}: task ${first} has invalid status "${status}".`,
          });
        }
      }
    }
  }
}

export function lintRepositoryDocs(rootDir: string): DocsLintViolation[] {
  const violations: DocsLintViolation[] = [];
  const mdFiles = collectRepoMarkdownFiles(rootDir);

  checkByteLimits(rootDir, violations);
  checkLinksAndAnchors(rootDir, mdFiles, violations);
  checkDecisionsConsistency(rootDir, violations);
  checkForbiddenPhrases(rootDir, mdFiles, violations);
  checkTaskStatuses(rootDir, violations);

  return violations;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const rootDir = process.cwd();
  const violations = lintRepositoryDocs(rootDir);
  if (violations.length > 0) {
    console.error(`docs:lint failed with ${violations.length} violation(s):`);
    for (const item of violations) {
      console.error(`  [${item.rule}] ${item.file}: ${item.message}`);
    }
    process.exitCode = 1;
  } else {
    console.log("docs:lint passed (limits, links, anchors, decisions, phrases, task statuses).");
  }
}
