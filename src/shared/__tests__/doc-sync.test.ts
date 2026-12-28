import { describe, expect, it } from "vitest";
import { findAffectedDocs, formatAffectedDocsReport } from "../../../scripts/doc-sync.ts";

describe("doc-sync affected document detection", () => {
  it("always flags core agent docs and marks updated ones", () => {
    const reports = findAffectedDocs(["src/web/styles.css", "docs/agent/PROGRESS.md"]);
    const byDoc = new Map(reports.map((item) => [item.doc, item]));

    expect(byDoc.get("docs/agent/TASKS.md")?.updatedInDiff).toBe(false);
    expect(byDoc.get("docs/agent/PROGRESS.md")?.updatedInDiff).toBe(true);
    expect(byDoc.get("docs/agent/CONTEXT.md")?.updatedInDiff).toBe(false);
    expect(byDoc.get("DESIGN.md")?.matchedFiles).toEqual(["src/web/styles.css"]);
  });

  it("maps Worker, shared, and plan changes to rancangan, plans, and PRODUCT", () => {
    const reports = findAffectedDocs([
      "src/worker/routes/attendance.ts",
      "docs/absensi/plans/school-calendar.md",
    ]);
    const docs = reports.map((item) => item.doc);

    expect(docs).toContain("docs/absensi/rancangan.md");
    expect(docs).toContain("docs/absensi/plans/README.md");
    expect(docs).toContain("PRODUCT.md");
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
    expect(docs).toContain("docs/agent/README.md");
    expect(docs).toContain("docs/agent/START-PROMPTS.md");
    expect(docs).toContain("docs/deployment.md");
  });

  it("reminds to rebuild visuals/INDEX.md when visuals tasks or illustrations change", () => {
    const changed = ["visuals/tasks/changelog-cover.json"];
    const reports = findAffectedDocs(changed);
    const output = formatAffectedDocsReport(changed, reports, "test");

    expect(reports.some((item) => item.doc === "visuals/INDEX.md")).toBe(true);
    expect(output).toContain("pnpm visuals:index");
  });

  it("never marks archives as always docs and maps decisions/ edits to DECISIONS.md and PRODUCT.md", () => {
    const reports = findAffectedDocs(["docs/agent/decisions/D-81-D-120.md"]);
    const alwaysDocs = reports.filter((item) => item.always).map((item) => item.doc);
    const allDocs = reports.map((item) => item.doc);

    expect(alwaysDocs.some((doc) => doc.includes("/archive/") || doc.includes("/decisions/"))).toBe(
      false,
    );
    expect(allDocs).toContain("docs/agent/DECISIONS.md");
    expect(allDocs).toContain("PRODUCT.md");
  });
});
