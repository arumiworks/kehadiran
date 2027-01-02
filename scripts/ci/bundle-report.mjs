import { appendFileSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

export const DEFAULT_ASSET_CANDIDATES = [
  ".cloudflare/output/v1/workers/default/assets/assets",
  "dist/assets",
  "dist",
];

// Budget uses decimal kB (1 kB = 1000 bytes).
export const ENTRY_GZIP_BUDGET_BYTES = 260_000;

function formatKb(bytes) {
  return `${(bytes / 1000).toFixed(2)} kB`;
}

function findEntryScriptName(assetDir, files) {
  const indexCandidates = [join(dirname(assetDir), "index.html"), join(assetDir, "index.html")];
  for (const htmlPath of indexCandidates) {
    if (!existsSync(htmlPath)) {
      continue;
    }
    const html = readFileSync(htmlPath, "utf8");
    const match = html.match(/<script[^>]*type=["']module["'][^>]*src=["']([^"']+\.js)["']/i);
    if (match?.[1]) {
      const baseName = match[1].split("/").pop();
      if (baseName && files.some((item) => item.name === baseName)) {
        return baseName;
      }
    }
  }
  return files.find((item) => /^index-.*\.js$/.test(item.name))?.name ?? null;
}

export function collectBundleAssets(candidates = DEFAULT_ASSET_CANDIDATES) {
  const assetDir = candidates.find((dir) => existsSync(dir));
  if (!assetDir) {
    return null;
  }

  const files = readdirSync(assetDir)
    .filter((name) => name.endsWith(".js") || name.endsWith(".css"))
    .map((name) => {
      const raw = readFileSync(join(assetDir, name));
      const gzip = gzipSync(raw);
      return { name, rawBytes: raw.length, gzipBytes: gzip.length };
    })
    .sort((a, b) => b.gzipBytes - a.gzipBytes);

  const entryName = findEntryScriptName(assetDir, files);
  const entry = entryName ? (files.find((item) => item.name === entryName) ?? null) : null;

  return { assetDir, files, entry };
}

export function evaluateEntryBudget(entry, budgetBytes = ENTRY_GZIP_BUDGET_BYTES) {
  if (!entry) {
    return { ok: true, budgetBytes, entry: null, message: "No entry JS chunk detected." };
  }
  const ok = entry.gzipBytes <= budgetBytes;
  const message = ok
    ? `Entry JS budget passed: ${entry.name} is ${formatKb(entry.gzipBytes)} gzip (limit ${formatKb(budgetBytes)}).`
    : `Entry JS budget exceeded: ${entry.name} is ${formatKb(entry.gzipBytes)} gzip (limit ${formatKb(budgetBytes)}).`;
  return { ok, budgetBytes, entry, message };
}

export function formatBundleReport(assetDir, files, budgetResult = null) {
  const totalRaw = files.reduce((sum, item) => sum + item.rawBytes, 0);
  const totalGzip = files.reduce((sum, item) => sum + item.gzipBytes, 0);
  const lines = [
    "## Client bundle assets",
    "",
    `Directory: \`${assetDir}\``,
    "",
    ...(budgetResult ? [`${budgetResult.message}`, ""] : []),
    "| Asset | Raw | Gzip |",
    "| --- | ---: | ---: |",
    ...files.map(
      (item) => `| \`${item.name}\` | ${formatKb(item.rawBytes)} | ${formatKb(item.gzipBytes)} |`,
    ),
    `| **Total (${files.length} files)** | **${formatKb(totalRaw)}** | **${formatKb(totalGzip)}** |`,
    "",
  ];
  return lines.join("\n");
}

export function runBundleReport({
  candidates = DEFAULT_ASSET_CANDIDATES,
  summaryPath = process.env.GITHUB_STEP_SUMMARY,
  budgetBytes = ENTRY_GZIP_BUDGET_BYTES,
} = {}) {
  const collected = collectBundleAssets(candidates);
  if (!collected) {
    console.log("No client asset directory found; skipping bundle report.");
    return { report: null, ok: true, entry: null };
  }

  const budgetResult = evaluateEntryBudget(collected.entry, budgetBytes);
  const report = formatBundleReport(collected.assetDir, collected.files, budgetResult);
  console.log(report);
  if (summaryPath) {
    appendFileSync(summaryPath, report, "utf8");
  }
  if (!budgetResult.ok) {
    console.error(budgetResult.message);
    return { report, ok: false, entry: collected.entry };
  }
  return { report, ok: true, entry: collected.entry };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = runBundleReport();
  if (!result.ok) {
    process.exitCode = 1;
  }
}
