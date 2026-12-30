import type {
  UpdateWaSettingsInput,
  UpdateWaTemplateInput,
  WaEventType,
  WaHoldRecord,
  WaHoldReleaseResponse,
  WaHoldTodayResponse,
  WaOutboxListQuery,
  WaOutboxListResponse,
  WaOutboxRecord,
  WaSettings,
  WaTemplateRecord,
} from "@shared/whatsapp";
import { apiClient, readApiErrorMessage } from "@/lib/api";

export async function fetchWaSettings(): Promise<WaSettings> {
  const response = await apiClient.api.admin.wa.settings.$get();
  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(
        response,
        "Pengaturan notifikasi WhatsApp gagal dimuat. Coba lagi.",
      ),
    );
  }
  const data = (await response.json()) as { settings: WaSettings };
  return data.settings;
}

export async function updateWaSettingsRequest(input: UpdateWaSettingsInput): Promise<WaSettings> {
  const response = await apiClient.api.admin.wa.settings.$put({ json: input });
  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(
        response,
        "Pengaturan notifikasi WhatsApp belum tersimpan. Coba lagi.",
      ),
    );
  }
  const data = (await response.json()) as { settings: WaSettings };
  return data.settings;
}

export async function fetchWaTemplates(): Promise<WaTemplateRecord[]> {
  const response = await apiClient.api.admin.wa.templates.$get();
  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(response, "Daftar templat pesan gagal dimuat. Coba lagi."),
    );
  }
  const data = (await response.json()) as { templates: WaTemplateRecord[] };
  return data.templates;
}

export async function updateWaTemplateRequest(
  eventType: WaEventType,
  input: UpdateWaTemplateInput,
): Promise<WaTemplateRecord> {
  const response = await apiClient.api.admin.wa.templates[":eventType"].$put({
    param: { eventType },
    json: input,
  });
  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(response, "Perubahan templat pesan belum tersimpan. Coba lagi."),
    );
  }
  const data = (await response.json()) as { template: WaTemplateRecord };
  return data.template;
}

export async function sendWaTestRequest(input: {
  phone: string;
  eventType?: WaEventType;
  message?: string;
}): Promise<{ ok: true; maskedPhone: string; providerMessageId: string | null }> {
  const response = await apiClient.api.admin.wa.test.$post({ json: input });
  if (!response.ok) {
    throw new Error(await readApiErrorMessage(response, "Pesan uji gagal dikirim. Coba lagi."));
  }
  return (await response.json()) as {
    ok: true;
    maskedPhone: string;
    providerMessageId: string | null;
  };
}

export async function fetchWaOutbox(
  query: Partial<WaOutboxListQuery> = {},
): Promise<WaOutboxListResponse> {
  const response = await apiClient.api.admin.wa.outbox.$get({
    query: {
      ...(query.status ? { status: query.status } : {}),
      ...(query.dateKey ? { dateKey: query.dateKey } : {}),
      ...(query.eventType ? { eventType: query.eventType } : {}),
      ...(query.cursor ? { cursor: query.cursor } : {}),
      ...(query.limit ? { limit: query.limit } : {}),
    },
  });
  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(response, "Antrean pesan keluar gagal dimuat. Coba lagi."),
    );
  }
  return (await response.json()) as WaOutboxListResponse;
}

export async function retryWaOutboxRequest(id: string): Promise<WaOutboxRecord> {
  const response = await apiClient.api.admin.wa.outbox[":id"].retry.$post({
    param: { id },
  });
  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(response, "Pesan belum bisa dijadwalkan ulang. Coba lagi."),
    );
  }
  const data = (await response.json()) as { item: WaOutboxRecord };
  return data.item;
}

export async function cancelWaOutboxRequest(id: string): Promise<WaOutboxRecord> {
  const response = await apiClient.api.admin.wa.outbox[":id"].cancel.$post({
    param: { id },
  });
  if (!response.ok) {
    throw new Error(await readApiErrorMessage(response, "Pesan belum dibatalkan. Coba lagi."));
  }
  const data = (await response.json()) as { item: WaOutboxRecord };
  return data.item;
}

export async function fetchTodayWaHold(): Promise<WaHoldTodayResponse | null> {
  try {
    const response = await apiClient.api.wa.holds.today.$get();
    if (!response.ok) {
      return null;
    }
    const data = (await response.json()) as Partial<WaHoldTodayResponse> | null;
    if (!data || typeof data !== "object" || !("hold" in data)) {
      return null;
    }
    return data as WaHoldTodayResponse;
  } catch {
    return null;
  }
}

export async function releaseWaHoldRequest(dateKey: string): Promise<WaHoldReleaseResponse> {
  const response = await apiClient.api.wa.holds[":date"].release.$post({
    param: { date: dateKey },
  });
  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(response, "Pesan tidak hadir hari ini belum dilepas. Coba lagi."),
    );
  }
  return (await response.json()) as WaHoldReleaseResponse;
}

export async function cancelWaHoldRequest(dateKey: string): Promise<WaHoldRecord> {
  const response = await apiClient.api.wa.holds[":date"].cancel.$post({
    param: { date: dateKey },
  });
  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(
        response,
        "Pesan tidak hadir hari ini belum dibatalkan. Coba lagi.",
      ),
    );
  }
  const data = (await response.json()) as { hold: WaHoldRecord };
  return data.hold;
}
