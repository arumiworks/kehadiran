import {
  PUBLIC_RATE_LIMIT_MAX_REQUESTS,
  PUBLIC_RATE_LIMIT_WINDOW_MS,
} from "../../shared/public-info.ts";
import { registerTokenCacheResetHook } from "./firestore.ts";

const WINDOW_MS = 5 * 60_000;
const MAX_FAILURES = 8;
const MAX_PUBLIC_BUCKETS = 2_000;

const failureBuckets = new Map<string, number[]>();
const publicRequestBuckets = new Map<string, number[]>();

function prune(nowMs: number, timestamps: number[], windowMs = WINDOW_MS): number[] {
  return timestamps.filter((ts) => nowMs - ts < windowMs);
}

function prunePublicBuckets(nowMs: number): void {
  for (const [key, timestamps] of publicRequestBuckets.entries()) {
    const active = prune(nowMs, timestamps, PUBLIC_RATE_LIMIT_WINDOW_MS);
    if (active.length === 0) {
      publicRequestBuckets.delete(key);
    } else {
      publicRequestBuckets.set(key, active);
    }
  }
}

export function buildLoginRateLimitKey(ip: string, identifier: string): string {
  return `${ip.trim() || "unknown"}::${identifier.trim().toLowerCase()}`;
}

export function isLoginRateLimited(key: string, nowMs = Date.now()): boolean {
  const current = failureBuckets.get(key);
  if (!current) {
    return false;
  }
  const active = prune(nowMs, current);
  if (active.length === 0) {
    failureBuckets.delete(key);
    return false;
  }
  failureBuckets.set(key, active);
  return active.length >= MAX_FAILURES;
}

export function recordLoginFailure(key: string, nowMs = Date.now()): void {
  const active = prune(nowMs, failureBuckets.get(key) ?? []);
  active.push(nowMs);
  failureBuckets.set(key, active);
}

export function clearLoginFailures(key: string): void {
  failureBuckets.delete(key);
}

export async function isCloudflareLoginRateLimited(
  limiter: Pick<RateLimit, "limit"> | undefined,
  key: string,
): Promise<boolean> {
  if (!limiter) {
    return false;
  }
  const outcome = await limiter.limit({ key });
  return !outcome.success;
}

export function resetAllLoginRateLimits(): void {
  failureBuckets.clear();
}

export interface PublicRateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export function checkPublicRateLimit(ip: string, nowMs = Date.now()): PublicRateLimitResult {
  if (publicRequestBuckets.size > MAX_PUBLIC_BUCKETS) {
    prunePublicBuckets(nowMs);
  }

  const key = ip.trim() || "local";
  const active = prune(nowMs, publicRequestBuckets.get(key) ?? [], PUBLIC_RATE_LIMIT_WINDOW_MS);

  if (active.length >= PUBLIC_RATE_LIMIT_MAX_REQUESTS) {
    const oldest = active[0] ?? nowMs;
    const retryAfterMs = Math.max(1_000, PUBLIC_RATE_LIMIT_WINDOW_MS - (nowMs - oldest));
    publicRequestBuckets.set(key, active);
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
    };
  }

  active.push(nowMs);
  publicRequestBuckets.set(key, active);
  return {
    allowed: true,
    remaining: Math.max(0, PUBLIC_RATE_LIMIT_MAX_REQUESTS - active.length),
    retryAfterSeconds: 0,
  };
}

export function resetAllPublicRateLimits(): void {
  publicRequestBuckets.clear();
}

registerTokenCacheResetHook(() => resetAllPublicRateLimits());
