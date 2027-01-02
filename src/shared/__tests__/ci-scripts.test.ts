import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const REPO_ROOT = resolve(import.meta.dirname, "../../..");
const CLASSIFIER_SCRIPT = join(REPO_ROOT, "scripts/ci/changed-scope.sh");
const DEPLOY_SCRIPT = join(REPO_ROOT, "scripts/deploy-cf.mjs");
const SYNC_SCRIPT = join(REPO_ROOT, "scripts/sync-cf-secrets.mjs");

function classify(paths: string[]): string {
  const result = spawnSync("bash", [CLASSIFIER_SCRIPT, "--stdin"], {
    input: paths.join("\n"),
    encoding: "utf8",
  });
  expect(result.status).toBe(0);
  return result.stdout.trim();
}

function runWithStubPnpm(scriptPath: string, args: string[], stubExitCode: number) {
  const binDir = mkdtempSync(join(tmpdir(), "prima-ci-stub-"));
  const recordPath = join(binDir, "record.json");
  const stubPnpm = join(binDir, "pnpm");

  writeFileSync(
    stubPnpm,
    `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
const flagIdx = args.findIndex((a) => a === "--secrets-file" || a === "--file");
const secretPath = flagIdx >= 0 ? args[flagIdx + 1] : null;
let mode = null;
let existedDuringRun = false;
if (secretPath && fs.existsSync(secretPath)) {
  existedDuringRun = true;
  mode = (fs.statSync(secretPath).mode & 0o777).toString(8);
}
fs.writeFileSync(process.env.STUB_RECORD_PATH, JSON.stringify({ args, secretPath, existedDuringRun, mode }));
process.exit(Number(process.env.STUB_EXIT_CODE || "0"));
`,
    { encoding: "utf8", mode: 0o755 },
  );
  chmodSync(stubPnpm, 0o755);

  try {
    const result = spawnSync(process.execPath, [scriptPath, ...args], {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${binDir}:${process.env.PATH ?? ""}`,
        STUB_RECORD_PATH: recordPath,
        STUB_EXIT_CODE: String(stubExitCode),
        FIREBASE_PROJECT_ID: "stub-project",
        SESSION_SECRET: "stub-session-secret-0123456789abcdef",
      },
    });
    const recorded = JSON.parse(readFileSync(recordPath, "utf8")) as {
      args: string[];
      secretPath: string | null;
      existedDuringRun: boolean;
      mode: string | null;
    };
    return { result, recorded };
  } finally {
    rmSync(binDir, { recursive: true, force: true });
  }
}

describe("CI scripts (PR 1)", () => {
  it("classifies docs-only, mixed, protected, config, and empty path lists accurately", () => {
    expect(classify(["docs/deployment.md", "README.md"])).toBe("code=false");
    expect(classify(["docs/deployment.md", "src/worker/index.ts"])).toBe("code=true");
    expect(classify(["visuals/MASTER.md"])).toBe("code=true");
    expect(classify([".github/workflows/test.yml"])).toBe("code=true");
    expect(classify(["scripts/ci/changed-scope.sh"])).toBe("code=true");
    expect(classify(["package.json"])).toBe("code=true");
    expect(classify(["changelog/001.md"])).toBe("code=true");
    expect(classify([".agents/skills/sync-docs/SKILL.md"])).toBe("code=true");
    expect(classify([])).toBe("code=true");
  });

  it("cleans up temp secrets file and directory in deploy-cf.mjs on exit 0 and exit 1", () => {
    for (const exitCode of [0, 1]) {
      const { result, recorded } = runWithStubPnpm(
        DEPLOY_SCRIPT,
        ["--prebuilt", "--dry-run"],
        exitCode,
      );
      expect(result.status).toBe(exitCode);
      expect(recorded.secretPath).toBeTruthy();
      expect(recorded.existedDuringRun).toBe(true);
      expect(recorded.mode).toBe("600");
      expect(existsSync(recorded.secretPath as string)).toBe(false);
      expect(existsSync(dirname(recorded.secretPath as string))).toBe(false);
    }
  });

  it("cleans up temp secrets file and directory in sync-cf-secrets.mjs on exit 0 and exit 1", () => {
    for (const exitCode of [0, 1]) {
      const { result, recorded } = runWithStubPnpm(SYNC_SCRIPT, ["--dry-run"], exitCode);
      expect(result.status).toBe(exitCode);
      expect(recorded.secretPath).toBeTruthy();
      expect(recorded.existedDuringRun).toBe(true);
      expect(recorded.mode).toBe("600");
      expect(existsSync(recorded.secretPath as string)).toBe(false);
      expect(existsSync(dirname(recorded.secretPath as string))).toBe(false);
    }
  });

  it("enforces the 260 kB gzip entry JS budget in bundle-report.mjs (1 kB = 1000 bytes)", () => {
    const dir = mkdtempSync(join(tmpdir(), "prima-bundle-test-"));
    try {
      const assetsDir = join(dir, "assets");
      const entryHtml = join(dir, "index.html");
      const scriptUrl = new URL("../../../scripts/ci/bundle-report.mjs", import.meta.url).href;
      const runCheck = (budgetBytes: number) =>
        spawnSync(
          process.execPath,
          [
            "--input-type=module",
            "-e",
            `import { mkdirSync, writeFileSync } from "node:fs";
             import { evaluateEntryBudget, runBundleReport } from ${JSON.stringify(scriptUrl)};
             mkdirSync(${JSON.stringify(assetsDir)}, { recursive: true });
             writeFileSync(${JSON.stringify(entryHtml)}, '<script type="module" src="/assets/index-test.js"></script>');
             writeFileSync(${JSON.stringify(join(assetsDir, "index-test.js"))}, "console.log('hello world');");
             const over = evaluateEntryBudget({ name: "index-big.js", rawBytes: 900_000, gzipBytes: 260_001 });
             if (over.ok || !over.message.includes("260.00 kB")) process.exit(2);
             const result = runBundleReport({ candidates: [${JSON.stringify(assetsDir)}], summaryPath: "", budgetBytes: ${budgetBytes} });
             process.exit(result.ok ? 0 : 1);`,
          ],
          { encoding: "utf8" },
        );

      const pass = runCheck(260_000);
      expect(pass.status).toBe(0);
      expect(pass.stdout).toContain("Entry JS budget passed:");
      expect(pass.stdout).toContain("260.00 kB");

      const fail = runCheck(1);
      expect(fail.status).toBe(1);
      expect(fail.stderr).toContain("Entry JS budget exceeded:");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
