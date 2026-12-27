import { readFileSync } from "node:fs";

/**
 * Stops the preview when a preview secret is missing, or when it points at production (D-70).
 * With --build, it also checks that the build output is for the preview Worker.
 * It prints secret names only, never their values.
 */
export const PREVIEW_SECRETS = [
  "PREVIEW_R2_BUCKET_NAME",
  "PREVIEW_FIREBASE_PROJECT_ID",
  "PREVIEW_FIREBASE_SERVICE_ACCOUNT_JSON",
  "PREVIEW_FIREBASE_WEB_API_KEY",
  "PREVIEW_FIREBASE_APP_ID",
  "PREVIEW_SESSION_SECRET",
];

const DEPLOY_SECRETS = ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID"];

/** Preview value on the left, the production value it must not equal on the right. */
const MUST_DIFFER = [
  ["PREVIEW_R2_BUCKET_NAME", "PRODUCTION_R2_BUCKET_NAME"],
  ["PREVIEW_FIREBASE_PROJECT_ID", "PRODUCTION_FIREBASE_PROJECT_ID"],
];

const PREVIEW_WORKER = "spensada-kehadiran-preview";

export function findPreviewProblems(env) {
  const read = (name) => env[name]?.trim() ?? "";
  const problems = [...PREVIEW_SECRETS, ...DEPLOY_SECRETS]
    .filter((name) => !read(name))
    .map((name) => `${name} is missing.`);

  for (const [preview, production] of MUST_DIFFER) {
    if (!read(production)) {
      problems.push(`${production} is missing, so ${preview} cannot be compared with it.`);
    } else if (read(preview).toLowerCase() === read(production).toLowerCase()) {
      problems.push(`${preview} is the production value. The preview needs its own.`);
    }
  }

  const account = read("PREVIEW_FIREBASE_SERVICE_ACCOUNT_JSON");
  if (account) {
    try {
      if (JSON.parse(account).project_id !== read("PREVIEW_FIREBASE_PROJECT_ID")) {
        problems.push(
          "PREVIEW_FIREBASE_SERVICE_ACCOUNT_JSON belongs to another project than PREVIEW_FIREBASE_PROJECT_ID.",
        );
      }
    } catch {
      problems.push("PREVIEW_FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON.");
    }
  }

  const session = read("PREVIEW_SESSION_SECRET");
  if (session && session.length < 32) {
    problems.push("PREVIEW_SESSION_SECRET is shorter than 32 characters.");
  }
  return problems;
}

export function findBuildProblems(config, bucketName) {
  const problems = [];
  const text = JSON.stringify(config);
  if (config.name !== PREVIEW_WORKER) {
    problems.push(`The build is for Worker "${config.name}", not "${PREVIEW_WORKER}".`);
  }
  if (!bucketName || !text.includes(JSON.stringify(bucketName))) {
    problems.push("The build does not use the preview R2 bucket.");
  }
  if (config.triggers?.some((trigger) => trigger.type === "scheduled")) {
    problems.push("The build has a scheduled backup. The preview must not have one.");
  }
  return problems;
}

if (import.meta.main) {
  const problems = process.argv.includes("--build")
    ? findBuildProblems(
        JSON.parse(
          readFileSync(".cloudflare/output/v1/workers/default/worker.config.json", "utf8"),
        ),
        process.env.PREVIEW_R2_BUCKET_NAME?.trim(),
      )
    : findPreviewProblems(process.env);

  for (const problem of problems) {
    console.log(`::error title=Preview not deployed::${problem}`);
  }
  if (problems.length > 0) {
    console.log("See docs/deployment.md for the preview secrets.");
    process.exit(1);
  }
}
