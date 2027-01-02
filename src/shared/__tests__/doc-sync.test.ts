import { describe, expect, it } from "vitest";
import { findAffectedDocs, formatAffectedDocsReport } from "../../../scripts/doc-sync.ts";

describe("doc-sync affected document detection", () => {
  it("does not emit always-flagged docs and maps worker/shared files to docs/spec topics", () => {
    const reports = findAffectedDocs([
      "src/worker/routes/attendance.ts",
      "src/shared/whatsapp.ts",
      "src/worker/lib/restore-store.ts",
      "src/shared/public-info.ts",
    ]);
    const docs = reports.map((item) => item.doc);

    expect(docs).not.toContain("docs/agent/TASKS.md");
    expect(docs).not.toContain("docs/agent/PROGRESS.md");
    expect(docs).not.toContain("docs/agent/CONTEXT.md");
    expect(docs).toContain("docs/spec/attendance.md");
    expect(docs).toContain("docs/spec/notifications.md");
    expect(docs).toContain("docs/spec/backup.md");
    expect(docs).toContain("docs/spec/public.md");
    expect(docs).toContain("PRODUCT.md");
  });

  it("maps DESIGN.md changes to .impeccable/design.json and visuals/MASTER.md", () => {
    const reports = findAffectedDocs(["DESIGN.md"]);
    const docs = reports.map((item) => item.doc);

    expect(docs).toContain(".impeccable/design.json");
    expect(docs).toContain("visuals/MASTER.md");
  });

  it("maps workflow, skill, and script changes to agent and repo guides", () => {
    const reports = findAffectedDocs([
      ".agents/skills/sync-docs/SKILL.md",
      ".github/workflows/deploy.yml",
      "package.json",
    ]);
    const docs = reports.map((item) => item.doc);

    expect(docs).toContain("AGENTS.md");
    expect(docs).toContain("README.md");
    expect(docs).toContain("docs/deployment.md");
  });

  it("reminds to rebuild visuals/INDEX.md when visuals tasks or illustrations change", () => {
    const changed = ["visuals/tasks/changelog-cover.json"];
    const reports = findAffectedDocs(changed);
    const output = formatAffectedDocsReport(changed, reports, "test");

    expect(reports.some((item) => item.doc === "visuals/INDEX.md")).toBe(true);
    expect(output).toContain("pnpm visuals:index");
  });

  it("maps decisions/ edits to DECISIONS.md and marks updated files", () => {
    const reports = findAffectedDocs([
      "docs/agent/decisions/D-81-D-120.md",
      "docs/agent/DECISIONS.md",
    ]);
    const byDoc = new Map(reports.map((item) => [item.doc, item]));

    expect(byDoc.get("docs/agent/DECISIONS.md")?.updatedInDiff).toBe(true);
  });
});
