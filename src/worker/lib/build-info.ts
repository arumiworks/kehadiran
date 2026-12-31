declare const __APP_COMMIT__: string | undefined;

export function getBuildCommit(): string {
  if (typeof __APP_COMMIT__ === "string" && __APP_COMMIT__.trim().length > 0) {
    return __APP_COMMIT__.trim();
  }
  return "dev";
}
