import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { lintRepositoryDocs } from "../../../scripts/docs-lint.ts";

const tempDirs: string[] = [];

function createFixture(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "docs-lint-test-"));
  tempDirs.push(dir);

  const defaults: Record<string, string> = {
    "AGENTS.md": "# Agents\n\nSee [Spec](docs/spec/roles.md#staff-roles).\n",
    "README.md": "# Readme\n",
    "docs/agent/CONTEXT.md": "# Context\n",
    "docs/agent/TASKS.md": "# Tasks\n\n- `OWN-01` | Waiting for owner | Confirm setup.\n",
    "docs/agent/PROGRESS.md": "# Progress\n\n- 2027-01-02 | T-1 | Done\n",
    "docs/agent/DECISIONS.md": "# Decisions\n\n## Core\n\n- **D-01:** Keep it simple.\n",
    "docs/agent/decisions/D-01-D-40.md":
      "# Decisions\n\n## D-01\n\nKeep it simple.\n\n## D-02\n\nStatus: Superseded by D-01.\n\nOld text.\n",
    "docs/spec/roles.md": "# Roles\n\n## Staff roles\n\nSeven roles.\n",
    "docs/plans/README.md": "# Plans\n",
  };

  for (const [rel, content] of Object.entries({ ...defaults, ...files })) {
    const full = join(dir, rel);
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, content, "utf8");
  }
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("docs-lint rules", () => {
  it("passes on a clean repository fixture", () => {
    const dir = createFixture({});
    expect(lintRepositoryDocs(dir)).toEqual([]);
  });

  it("fails when a file exceeds its byte limit or combined read path reaches 14 KB", () => {
    const dir = createFixture({
      "docs/agent/CONTEXT.md": "x".repeat(4001),
      "AGENTS.md": "a".repeat(5500),
      "docs/agent/TASKS.md": "t".repeat(5000),
    });
    const violations = lintRepositoryDocs(dir);
    expect(violations.some((v) => v.rule === "size" && v.file === "docs/agent/CONTEXT.md")).toBe(
      true,
    );
    expect(violations.some((v) => v.rule === "size" && v.file.includes("AGENTS.md+"))).toBe(true);
  });

  it("fails on broken relative links and broken heading anchors", () => {
    const dir = createFixture({
      "AGENTS.md":
        "# Agents\n\n[Missing](docs/nope.md) and [BadAnchor](docs/spec/roles.md#missing-section).\n",
    });
    const violations = lintRepositoryDocs(dir);
    expect(violations.some((v) => v.rule === "link" && v.message.includes("docs/nope.md"))).toBe(
      true,
    );
    expect(
      violations.some((v) => v.rule === "anchor" && v.message.includes("#missing-section")),
    ).toBe(true);
  });

  it("fails on unmarked omitted decisions and superseded decisions left in index", () => {
    const dir = createFixture({
      "docs/agent/DECISIONS.md": "# Decisions\n\n- **D-01:** Active.\n- **D-02:** Stale.\n",
      "docs/agent/decisions/D-01-D-40.md":
        "# Decisions\n\n## D-01\n\nKeep.\n\n## D-02\n\nStatus: Superseded by D-01.\n\nOld.\n\n## D-03\n\nUnlisted active text.\n",
    });
    const violations = lintRepositoryDocs(dir);
    expect(violations.some((v) => v.rule === "decision" && v.message.includes("D-03"))).toBe(true);
    expect(violations.some((v) => v.rule === "decision" && v.message.includes("D-02"))).toBe(true);
  });

  it("fails on forbidden phrases outside archives, plans, and decisions", () => {
    const p1 = ["Implemented", "on branch"].join(" ");
    const p2 = ["fe", "at/"].join("");
    const p3 = ["until the", "owner starts"].join(" ");
    const dir = createFixture({
      "docs/spec/roles.md": `# Roles\n\n${p1} ${p2}x ${p3}\n`,
      "docs/agent/archive/old.md": `# Old\n\n${p1} ${p2}old ${p3}\n`,
      "docs/plans/PLAN-1.md": `# Plan\n\n${p3}\n`,
    });
    const violations = lintRepositoryDocs(dir);
    expect(
      violations.filter((v) => v.rule === "phrase" && v.file === "docs/spec/roles.md"),
    ).toHaveLength(3);
    expect(violations.some((v) => v.file.startsWith("docs/agent/archive/"))).toBe(false);
    expect(violations.some((v) => v.file.startsWith("docs/plans/"))).toBe(false);
  });

  it("fails on invalid task statuses in bullet or table rows", () => {
    const dir = createFixture({
      "docs/agent/TASKS.md":
        "# Tasks\n\n- `T-1` | Done | Should be archived.\n\n| ID | Work | Status |\n| --- | --- | --- |\n| T-2 | Old | Pending |\n",
    });
    const violations = lintRepositoryDocs(dir);
    expect(violations.filter((v) => v.rule === "task-status")).toHaveLength(2);
  });
});
