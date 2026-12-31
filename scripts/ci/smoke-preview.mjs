import { spawn } from "node:child_process";

const PORT = 4178;
const HOST = "127.0.0.1";
const BASE_URL = `http://${HOST}:${PORT}`;
const STARTUP_TIMEOUT_MS = 30_000;
const POLL_INTERVAL_MS = 300;

function stripSecretEnv(sourceEnv) {
  const cleaned = {};
  for (const [key, value] of Object.entries(sourceEnv)) {
    if (
      key.startsWith("FIREBASE_") ||
      key.startsWith("R2_") ||
      key.startsWith("CLOUDFLARE_") ||
      key === "SESSION_SECRET" ||
      key === "FONNTE_API_TOKEN"
    ) {
      continue;
    }
    cleaned[key] = value;
  }
  return cleaned;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function terminateChild(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) {
    return;
  }
  try {
    process.kill(-child.pid, "SIGTERM");
  } catch {
    try {
      child.kill("SIGTERM");
    } catch {
      // Ignore already exited child.
    }
  }
}

async function waitForServer(child, logs) {
  const deadline = Date.now() + STARTUP_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Preview server exited early with code ${child.exitCode}.\n${logs.join("")}`);
    }
    try {
      const response = await fetch(`${BASE_URL}/api/health`, {
        signal: AbortSignal.timeout(2_000),
      });
      if (response.status >= 200 && response.status < 500) {
        return;
      }
    } catch {
      // Retry until ready or timeout.
    }
    await sleep(POLL_INTERVAL_MS);
  }
  throw new Error(
    `Preview server did not become ready within ${STARTUP_TIMEOUT_MS}ms.\n${logs.join("")}`,
  );
}

async function assertHtmlRoute(path) {
  const response = await fetch(`${BASE_URL}${path}`, {
    signal: AbortSignal.timeout(5_000),
  });
  const contentType = response.headers.get("content-type") ?? "";
  const body = await response.text();
  if (response.status !== 200) {
    throw new Error(`Expected HTTP 200 for ${path}, received ${response.status}.`);
  }
  if (!contentType.toLowerCase().includes("text/html")) {
    throw new Error(`Expected text/html for ${path}, received "${contentType}".`);
  }
  if (!/<!doctype html|<html/i.test(body)) {
    throw new Error(`Expected HTML document for ${path}, received unexpected body.`);
  }
}

async function main() {
  const logs = [];
  const child = spawn("pnpm", ["preview", "--port", String(PORT), "--host", HOST, "--strictPort"], {
    env: stripSecretEnv(process.env),
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });

  child.stdout?.on("data", (chunk) => {
    logs.push(chunk.toString("utf8"));
  });
  child.stderr?.on("data", (chunk) => {
    logs.push(chunk.toString("utf8"));
  });

  try {
    await waitForServer(child, logs);

    const healthResponse = await fetch(`${BASE_URL}/api/health`, {
      signal: AbortSignal.timeout(5_000),
    });
    const healthType = healthResponse.headers.get("content-type") ?? "";
    if (healthResponse.status !== 200) {
      throw new Error(`Expected HTTP 200 for /api/health, received ${healthResponse.status}.`);
    }
    if (!healthType.toLowerCase().includes("application/json")) {
      throw new Error(`Expected application/json for /api/health, received "${healthType}".`);
    }
    const healthBody = await healthResponse.json();
    if (healthBody?.runtime !== "cloudflare-workers") {
      throw new Error(`Unexpected /api/health payload: ${JSON.stringify(healthBody)}`);
    }

    await assertHtmlRoute("/login");
    await assertHtmlRoute("/publik");
    console.log(`Smoke test passed on ${BASE_URL} (/api/health JSON, /login HTML, /publik HTML).`);
  } finally {
    terminateChild(child);
    await sleep(300);
    if (child.exitCode === null && child.signalCode === null) {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
        // Ignore already exited child.
      }
    }
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
