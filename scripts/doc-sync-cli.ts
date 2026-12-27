/** pnpm docs:check [--range <git-range> | --last-merge] [--json] */
import { execFileSync } from "node:child_process";
import { findAffectedDocs, formatAffectedDocsReport } from "./doc-sync.ts";

function runGit(args: string[]): string[] {
  const output = execFileSync("git", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return output
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

function tryGit(args: string[]): string[] {
  try {
    return runGit(args);
  } catch {
    return [];
  }
}

function resolveChangedFiles(argv: string[]): { files: string[]; sourceLabel: string } {
  const rangeIndex = argv.indexOf("--range");
  if (rangeIndex !== -1) {
    const range = argv[rangeIndex + 1];
    if (!range) {
      console.error("Missing value after --range (example: --range HEAD~1..HEAD)");
      process.exit(1);
    }
    return {
      files: runGit(["diff", "--name-only", range]),
      sourceLabel: `range ${range}`,
    };
  }

  if (argv.includes("--last-merge")) {
    return {
      files: runGit(["diff", "--name-only", "HEAD~1..HEAD"]),
      sourceLabel: "last commit HEAD~1..HEAD",
    };
  }

  const baseRef = tryGit(["rev-parse", "--verify", "origin/main"]).length
    ? "origin/main"
    : tryGit(["rev-parse", "--verify", "main"]).length
      ? "main"
      : null;

  const committed = baseRef ? tryGit(["diff", "--name-only", `${baseRef}...HEAD`]) : [];
  const unstaged = tryGit(["diff", "--name-only"]);
  const staged = tryGit(["diff", "--name-only", "--cached"]);
  const untracked = tryGit(["ls-files", "--others", "--exclude-standard"]);

  const files = Array.from(new Set([...committed, ...staged, ...unstaged, ...untracked])).sort();
  return {
    files,
    sourceLabel: baseRef ? `${baseRef}...HEAD + working tree` : "working tree",
  };
}

const argv = process.argv.slice(2);
const asJson = argv.includes("--json");
const { files, sourceLabel } = resolveChangedFiles(argv);
const reports = findAffectedDocs(files);

if (asJson) {
  console.log(JSON.stringify({ sourceLabel, changedFiles: files, affectedDocs: reports }, null, 2));
} else {
  console.log(formatAffectedDocsReport(files, reports, sourceLabel));
}
