import { appendFileSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

export const DEFAULT_ASSET_CANDIDATES = [
  ".cloudflare/output/v1/workers/default/assets/assets",
  "dist/assets",
  "dist",
];

function formatKb(bytes) {
  return `${(bytes / 1024).toFixed(2)} kB`;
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

  return { assetDir, files };
}

export function formatBundleReport(assetDir, files) {
  const totalRaw = files.reduce((sum, item) => sum + item.rawBytes, 0);
  const totalGzip = files.reduce((sum, item) => sum + item.gzipBytes, 0);
  const lines = [
    "## Client bundle assets",
    "",
    `Directory: \`${assetDir}\``,
    "",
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
} = {}) {
  const collected = collectBundleAssets(candidates);
  if (!collected) {
    console.log("No client asset directory found; skipping bundle report.");
    return null;
  }

  const report = formatBundleReport(collected.assetDir, collected.files);
  console.log(report);
  if (summaryPath) {
    appendFileSync(summaryPath, report, "utf8");
  }
  return report;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runBundleReport();
}
