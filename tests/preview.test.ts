import { describe, expect, it } from "vitest";
import { findBuildProblems, findPreviewProblems } from "../scripts/check-preview.mjs";

const GOOD = {
  PREVIEW_R2_BUCKET_NAME: "contoh-pratinjau",
  PREVIEW_FIREBASE_PROJECT_ID: "contoh-pratinjau",
  PREVIEW_FIREBASE_SERVICE_ACCOUNT_JSON: '{"project_id":"contoh-pratinjau"}',
  PREVIEW_FIREBASE_WEB_API_KEY: "contoh",
  PREVIEW_FIREBASE_APP_ID: "contoh",
  PREVIEW_SESSION_SECRET: "x".repeat(32),
  CLOUDFLARE_API_TOKEN: "contoh",
  CLOUDFLARE_ACCOUNT_ID: "contoh",
  PRODUCTION_R2_BUCKET_NAME: "contoh-sekolah",
  PRODUCTION_FIREBASE_PROJECT_ID: "contoh-sekolah",
};

describe("preview secrets", () => {
  it("accepts a preview with its own Firebase project and bucket", () => {
    expect(findPreviewProblems(GOOD)).toEqual([]);
  });

  it.each(Object.keys(GOOD))("stops when %s is missing", (name) => {
    expect(findPreviewProblems({ ...GOOD, [name]: "" }).join(" ")).toContain(name);
  });

  it.each([
    [{ PREVIEW_R2_BUCKET_NAME: "contoh-sekolah" }],
    [
      {
        PREVIEW_FIREBASE_PROJECT_ID: "contoh-sekolah",
        PREVIEW_FIREBASE_SERVICE_ACCOUNT_JSON: '{"project_id":"contoh-sekolah"}',
      },
    ],
    [{ PREVIEW_FIREBASE_SERVICE_ACCOUNT_JSON: '{"project_id":"contoh-sekolah"}' }],
  ])("stops when a preview value belongs to production", (values) => {
    expect(findPreviewProblems({ ...GOOD, ...values })).toHaveLength(1);
  });

  it("never prints a secret value", () => {
    const secret = "rahasia-pendek";
    const problems = findPreviewProblems({
      ...GOOD,
      PREVIEW_SESSION_SECRET: secret,
      PREVIEW_FIREBASE_SERVICE_ACCOUNT_JSON: secret,
    });
    expect(problems).toHaveLength(2);
    expect(problems.join(" ")).not.toContain(secret);
  });
});

describe("preview build", () => {
  const build = {
    name: "spensada-kehadiran-preview",
    triggers: [],
    env: { STORAGE: { type: "r2", name: "contoh-pratinjau" } },
  };

  it("accepts the preview Worker with the preview bucket", () => {
    expect(findBuildProblems(build, "contoh-pratinjau")).toEqual([]);
  });

  it("stops a production build", () => {
    const production = {
      name: "spensada-kehadiran",
      triggers: [{ type: "scheduled", schedule: "0 15 28-31 * *" }],
      env: { STORAGE: { type: "r2", name: "contoh-sekolah" } },
    };
    expect(findBuildProblems(production, "contoh-pratinjau")).toHaveLength(3);
  });
});
