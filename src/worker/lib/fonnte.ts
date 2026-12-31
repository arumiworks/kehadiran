import { maskWhatsappPhone } from "../../shared/whatsapp.ts";

export const FONNTE_SEND_URL = "https://api.fonnte.com/send";
export const FONNTE_TIMEOUT_MS = 8_000;

const MAX_ERROR_LENGTH = 240;
const PHONE_SEQUENCE_PATTERN = /\+?62\d{8,13}|\b08\d{8,13}\b/g;
const TRANSIENT_REASON_PATTERN =
  /timeout|timed\s*out|temporary|temporarily|busy|overload|try\s*again|rate\s*limit|too\s*many|unavailable|server\s*error|gangguan|sibuk|sementara/i;

export interface FonnteSendOptions {
  apiToken: string;
  recipientPhone: string;
  messageBody: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

export type FonnteSendResult =
  | { ok: true; providerMessageId: string | null }
  | { ok: false; error: string; retryable: boolean; uncertain: boolean };

interface FonnteResponseBody {
  status?: boolean;
  id?: string[] | string | number;
  reason?: string;
  detail?: string;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function truncateSafe(value: string, maxLength = MAX_ERROR_LENGTH): string {
  if (value.length <= maxLength) {
    return value;
  }
  return `${value.slice(0, maxLength - 3).trimEnd()}...`;
}

function redactPhoneVariants(input: string, phone: string): string {
  const masked = maskWhatsappPhone(phone);
  const variants = new Set<string>();
  const trimmed = phone.trim();
  const digits = trimmed.replace(/\D/g, "");

  if (trimmed.length >= 6) {
    variants.add(trimmed);
  }
  if (digits.length >= 8) {
    variants.add(digits);
    variants.add(`+${digits}`);
    if (digits.startsWith("628")) {
      variants.add(`0${digits.slice(2)}`);
    }
  }

  let output = input;
  for (const variant of variants) {
    output = output.replace(new RegExp(escapeRegExp(variant), "g"), masked);
  }
  return output;
}

/**
 * Strips API tokens, raw phone numbers, and control whitespace from provider errors
 * before storing or displaying them. Never echoes message content.
 */
export function sanitizeFonnteError(
  raw: string,
  secrets?: { apiToken?: string; phone?: string },
): string {
  let cleaned = typeof raw === "string" ? raw : "";

  if (secrets?.apiToken) {
    const token = secrets.apiToken.trim();
    if (token.length > 0) {
      cleaned = cleaned.replace(new RegExp(escapeRegExp(token), "g"), "[redacted]");
    }
  }

  if (secrets?.phone) {
    cleaned = redactPhoneVariants(cleaned, secrets.phone);
  }

  cleaned = cleaned.replace(PHONE_SEQUENCE_PATTERN, (match) => maskWhatsappPhone(match));
  cleaned = cleaned.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]");
  cleaned = cleaned.replace(/\s+/g, " ").trim();

  if (!cleaned) {
    return "Pengiriman pesan WhatsApp gagal.";
  }

  return truncateSafe(cleaned);
}

function extractProviderMessageId(body: FonnteResponseBody): string | null {
  if (Array.isArray(body.id)) {
    const first = body.id[0];
    if (typeof first === "string" && first.trim().length > 0) {
      return first.trim();
    }
    if (typeof first === "number" && Number.isFinite(first)) {
      return String(first);
    }
    return null;
  }

  if (typeof body.id === "string" && body.id.trim().length > 0) {
    return body.id.trim();
  }
  if (typeof body.id === "number" && Number.isFinite(body.id)) {
    return String(body.id);
  }
  return null;
}

function redactMessageBody(raw: string, messageBody: string): string {
  const trimmedBody = messageBody.trim();
  if (!trimmedBody) {
    return raw;
  }
  return raw.replace(new RegExp(escapeRegExp(trimmedBody), "g"), "[isi pesan]");
}

function isAbortOrTimeoutError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const name = "name" in error ? String(error.name) : "";
  return name === "AbortError" || name === "TimeoutError";
}

/**
 * Sends one WhatsApp text message through Fonnte with strict timeout and redaction.
 * Never logs the API token, message body, or unmasked recipient phone number.
 */
export async function sendFonnteMessage(options: FonnteSendOptions): Promise<FonnteSendResult> {
  const fetchFn = options.fetchFn ?? fetch;
  const timeoutMs = options.timeoutMs ?? FONNTE_TIMEOUT_MS;
  const secrets = {
    apiToken: options.apiToken,
    phone: options.recipientPhone,
  };

  let response: Response;
  try {
    response = await fetchFn(FONNTE_SEND_URL, {
      method: "POST",
      headers: {
        Authorization: options.apiToken,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        target: options.recipientPhone,
        message: options.messageBody,
        countryCode: "62",
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    if (isAbortOrTimeoutError(error)) {
      return {
        ok: false,
        error: "Batas waktu tunggu layanan WhatsApp habis. Status pengiriman belum pasti.",
        retryable: false,
        uncertain: true,
      };
    }

    const rawError = error instanceof Error ? error.message : "Gagal menghubungi layanan WhatsApp.";
    const withoutBody = redactMessageBody(rawError, options.messageBody);
    return {
      ok: false,
      error: sanitizeFonnteError(withoutBody || "Gagal menghubungi layanan WhatsApp.", secrets),
      retryable: false,
      uncertain: true,
    };
  }

  let rawText = "";
  try {
    rawText = await response.text();
  } catch {
    const isExplicitTransient = response.status >= 500 || response.status === 429;
    return {
      ok: false,
      error: isExplicitTransient
        ? `Layanan WhatsApp mengalami gangguan sementara (HTTP ${response.status}).`
        : `Respons layanan WhatsApp tidak dapat dibaca (HTTP ${response.status}).`,
      retryable: isExplicitTransient,
      uncertain: !isExplicitTransient,
    };
  }

  let parsedBody: FonnteResponseBody | null = null;
  if (rawText.trim().length > 0) {
    try {
      const candidate = JSON.parse(rawText) as unknown;
      if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) {
        parsedBody = candidate as FonnteResponseBody;
      }
    } catch {
      parsedBody = null;
    }
  }

  const rawReason = [parsedBody?.reason, parsedBody?.detail]
    .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    .join(" - ");

  if (!response.ok) {
    const retryable = response.status === 429 || response.status >= 500;
    const fallback = retryable
      ? `Layanan WhatsApp mengalami gangguan sementara (HTTP ${response.status}).`
      : `Permintaan pengiriman WhatsApp ditolak (HTTP ${response.status}).`;
    const withoutBody = redactMessageBody(rawReason || fallback, options.messageBody);
    return {
      ok: false,
      error: sanitizeFonnteError(withoutBody, secrets),
      retryable,
      uncertain: false,
    };
  }

  if (!parsedBody) {
    return {
      ok: false,
      error: "Respons layanan WhatsApp tidak dapat dibaca. Status pengiriman belum pasti.",
      retryable: false,
      uncertain: true,
    };
  }

  if (parsedBody.status === false) {
    const retryable = TRANSIENT_REASON_PATTERN.test(rawReason);
    const fallback = "Pengiriman pesan WhatsApp ditolak oleh layanan.";
    const withoutBody = redactMessageBody(rawReason || fallback, options.messageBody);
    return {
      ok: false,
      error: sanitizeFonnteError(withoutBody, secrets),
      retryable,
      uncertain: false,
    };
  }

  return {
    ok: true,
    providerMessageId: extractProviderMessageId(parsedBody),
  };
}
