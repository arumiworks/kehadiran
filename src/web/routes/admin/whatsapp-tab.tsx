import { TZDate } from "@date-fns/tz";
import {
  DEFAULT_WA_TEMPLATES,
  formatWaDateIndonesian,
  formatWaTimeIndonesian,
  maskWhatsappPhone,
  renderWaTemplate,
  UpdateWaTemplateInputSchema,
  WA_ARRIVAL_FLOOR_PERCENT_MAX,
  WA_ARRIVAL_FLOOR_PERCENT_MIN,
  WA_DELAY_MINUTES_MAX,
  WA_DELAY_MINUTES_MIN,
  WA_EVENT_DESCRIPTIONS,
  WA_EVENT_LABELS,
  WA_EVENT_TYPES,
  WA_OUTBOX_STATUS_LABELS,
  WA_OUTBOX_STATUSES,
  WA_TEMPLATE_PLACEHOLDERS,
  type WaEventType,
  type WaOutboxRecord,
  type WaOutboxStatus,
  type WaTemplateRecord,
  type WaTemplateVars,
  WaTestSendInputSchema,
} from "@shared/whatsapp";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { type FormEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import { AppModal } from "@/components/app-modal";
import { CursorPagination } from "@/components/cursor-pagination";
import { EmptyState } from "@/components/empty-state";
import { CheckboxField, SelectField, TextareaField, TextField } from "@/components/form-fields";
import {
  AlertCircleIcon,
  type AppIcon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  HelpCircleIcon,
  RefreshIcon,
  RemoveCircleIcon,
  RotateClockwiseIcon,
} from "@/components/icons";
import { Notice } from "@/components/notice";
import { toast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { FieldSkeleton, Skeleton, TableSkeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { sanitizeStaffMessage } from "@/lib/api";
import { cn } from "@/lib/utils";
import {
  cancelWaOutboxRequest,
  fetchWaOutbox,
  fetchWaSettings,
  fetchWaTemplates,
  retryWaOutboxRequest,
  sendWaTestRequest,
  updateWaSettingsRequest,
  updateWaTemplateRequest,
} from "./wa-api";

const MISSING_KEY_MESSAGE =
  "Kunci layanan WhatsApp belum dipasang di server. Hubungi pengelola server sebelum mengaktifkan notifikasi.";

const OUTBOX_PAGE_SIZE = 25;

const PREVIEW_STATUS_BY_EVENT: Record<WaEventType, string> = {
  scan_masuk: "Hadir",
  terlambat: "Terlambat",
  tidak_hadir: "Alfa",
  izin: "Izin",
};

const OUTBOX_STATUS_META: Record<WaOutboxStatus, { icon: AppIcon; className: string }> = {
  pending: { icon: Clock01Icon, className: "text-status-late" },
  sending: { icon: RotateClockwiseIcon, className: "text-status-late" },
  sent: { icon: CheckmarkCircle02Icon, className: "text-status-present" },
  failed: { icon: AlertCircleIcon, className: "text-status-reject" },
  uncertain: { icon: HelpCircleIcon, className: "text-status-late" },
  cancelled: { icon: RemoveCircleIcon, className: "text-status-unrecorded" },
};

function getSampleTemplateVars(eventType: WaEventType): WaTemplateVars {
  return {
    nama: "Aisyah Putri Ramadhani",
    kelas: "7A",
    tanggal: "15 Juli 2026",
    jam: "06.55",
    status: PREVIEW_STATUS_BY_EVENT[eventType],
    sekolah: "SMP Negeri 1 Dawe Kudus",
  };
}

function formatOutboxTimestamp(iso: string, timeZone: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  const tzDate = new TZDate(date, timeZone);
  const dateKey = format(tzDate, "yyyy-MM-dd");
  const timeText = formatWaTimeIndonesian(format(tzDate, "HH:mm"));
  return `${formatWaDateIndonesian(dateKey)}, ${timeText}`;
}

function resolveTemplateList(records: WaTemplateRecord[] | undefined): WaTemplateRecord[] {
  const byEvent = new Map<WaEventType, WaTemplateRecord>();
  for (const record of records ?? []) {
    byEvent.set(record.eventType, record);
  }
  return WA_EVENT_TYPES.map(
    (eventType) =>
      byEvent.get(eventType) ?? {
        eventType,
        enabled: DEFAULT_WA_TEMPLATES[eventType].enabled,
        body: DEFAULT_WA_TEMPLATES[eventType].body,
        updatedBy: null,
        updatedByName: null,
        updatedAt: null,
      },
  );
}

function OutboxStatusLabel({ status }: { status: WaOutboxStatus }) {
  const { icon: Icon, className } = OUTBOX_STATUS_META[status];
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <Icon className={cn("size-4 shrink-0", className)} aria-hidden="true" />
      <span>{WA_OUTBOX_STATUS_LABELS[status]}</span>
    </span>
  );
}

function TemplateEditorModal({
  template,
  onClose,
}: {
  template: WaTemplateRecord;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const baseId = useId();
  const formId = `${baseId}-form`;
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const [enabled, setEnabled] = useState(template.enabled);
  const [body, setBody] = useState(template.body);
  const [bodyError, setBodyError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const saveMutation = useMutation({
    mutationFn: (payload: { enabled: boolean; body: string }) =>
      updateWaTemplateRequest(template.eventType, payload),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["admin", "wa", "templates"] });
      toast.success("Templat pesan sudah disimpan.");
      onClose();
    },
    onError: (error) => {
      setFormError(error.message);
    },
  });

  const previewText = useMemo(
    () => renderWaTemplate(body, getSampleTemplateVars(template.eventType)),
    [body, template.eventType],
  );

  function handleInsertPlaceholder(placeholder: string) {
    const textarea = textareaRef.current;
    if (!textarea) {
      setBody(
        (prev) => `${prev}${prev.endsWith(" ") || prev.length === 0 ? "" : " "}${placeholder}`,
      );
      setBodyError(null);
      return;
    }
    const start = textarea.selectionStart ?? body.length;
    const end = textarea.selectionEnd ?? body.length;
    const next = `${body.slice(0, start)}${placeholder}${body.slice(end)}`;
    setBody(next);
    setBodyError(null);
    requestAnimationFrame(() => {
      textarea.focus();
      const cursor = start + placeholder.length;
      textarea.setSelectionRange(cursor, cursor);
    });
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    const parsed = UpdateWaTemplateInputSchema.safeParse({ enabled, body });
    if (!parsed.success) {
      setBodyError(parsed.error.issues[0]?.message ?? "Periksa kembali isi templat.");
      return;
    }
    setBodyError(null);
    saveMutation.mutate(parsed.data);
  }

  return (
    <AppModal
      open
      size="md"
      title={`Ubah templat ${WA_EVENT_LABELS[template.eventType]}`}
      locked={saveMutation.isPending}
      onClose={onClose}
      footer={
        <>
          <Button variant="outline" disabled={saveMutation.isPending} onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" form={formId} disabled={saveMutation.isPending}>
            {saveMutation.isPending ? "Menyimpan..." : "Simpan templat"}
          </Button>
        </>
      }
    >
      <form id={formId} className="space-y-5" noValidate onSubmit={handleSubmit}>
        {formError ? <Notice kind="error" title={formError} /> : null}

        <p className="type-body text-muted-foreground">
          {WA_EVENT_DESCRIPTIONS[template.eventType]}
        </p>

        <CheckboxField
          id={`${baseId}-template-enabled`}
          label="Aktifkan templat ini"
          checked={enabled}
          onCheckedChange={(checked) => setEnabled(checked)}
        />

        <TextareaField
          ref={textareaRef}
          id={`${baseId}-template-body`}
          data-modal-primary-focus
          label="Isi pesan"
          rows={4}
          maxLength={1000}
          value={body}
          onChange={(event) => {
            setBody(event.target.value);
            if (bodyError) {
              setBodyError(null);
            }
          }}
          error={bodyError ?? undefined}
        />

        <div className="space-y-2">
          <p className="text-sm font-medium leading-none text-foreground">Sisipkan data otomatis</p>
          <div className="flex flex-wrap gap-2">
            {WA_TEMPLATE_PLACEHOLDERS.map((placeholder) => (
              <Button
                key={placeholder}
                variant="outline"
                size="sm"
                className="font-mono"
                onClick={() => handleInsertPlaceholder(placeholder)}
              >
                {placeholder}
              </Button>
            ))}
          </div>
        </div>

        <div className="space-y-1.5 rounded-md bg-muted/50 px-4 py-3">
          <p className="text-sm font-medium leading-none text-foreground">
            Pratinjau pesan (data contoh)
          </p>
          <p className="type-body whitespace-pre-wrap text-foreground">
            {previewText.trim().length > 0 ? previewText : "-"}
          </p>
        </div>
      </form>
    </AppModal>
  );
}

interface WhatsappTabProps {
  timeZone: string;
}

export function WhatsappTab({ timeZone }: WhatsappTabProps) {
  const queryClient = useQueryClient();
  const baseId = useId();

  const todayDateKey = useMemo(
    () => format(new TZDate(new Date(), timeZone), "yyyy-MM-dd"),
    [timeZone],
  );

  // Settings state
  const [waEnabled, setWaEnabled] = useState(false);
  const [waDelayText, setWaDelayText] = useState("60");
  const [waFloorText, setWaFloorText] = useState("50");
  const [delayError, setDelayError] = useState<string | null>(null);
  const [floorError, setFloorError] = useState<string | null>(null);
  const [settingsFormError, setSettingsFormError] = useState<string | null>(null);

  // Template modal state
  const [editingTemplate, setEditingTemplate] = useState<WaTemplateRecord | null>(null);

  // Test send state
  const [testPhone, setTestPhone] = useState("");
  const [testEventType, setTestEventType] = useState<WaEventType>("scan_masuk");
  const [testPhoneError, setTestPhoneError] = useState<string | null>(null);
  const [testFormError, setTestFormError] = useState<string | null>(null);

  // Outbox filters & pagination
  const [statusFilter, setStatusFilter] = useState<WaOutboxStatus | "all">("all");
  const [eventFilter, setEventFilter] = useState<WaEventType | "all">("all");
  const [dateFilter, setDateFilter] = useState(todayDateKey);
  const [cursorStack, setCursorStack] = useState<string[]>([]);
  const [pendingActionId, setPendingActionId] = useState<string | null>(null);

  const currentCursor = cursorStack[cursorStack.length - 1];
  const effectiveDateFilter = dateFilter || todayDateKey;

  const settingsQuery = useQuery({
    queryKey: ["admin", "wa", "settings"],
    queryFn: fetchWaSettings,
  });

  const templatesQuery = useQuery({
    queryKey: ["admin", "wa", "templates"],
    queryFn: fetchWaTemplates,
  });

  const outboxQuery = useQuery({
    queryKey: [
      "admin",
      "wa",
      "outbox",
      {
        status: statusFilter,
        eventType: eventFilter,
        dateKey: effectiveDateFilter,
        cursor: currentCursor ?? null,
      },
    ],
    queryFn: () =>
      fetchWaOutbox({
        ...(statusFilter !== "all" ? { status: statusFilter } : {}),
        ...(eventFilter !== "all" ? { eventType: eventFilter } : {}),
        dateKey: effectiveDateFilter,
        ...(currentCursor ? { cursor: currentCursor } : {}),
        limit: String(OUTBOX_PAGE_SIZE),
      }),
  });

  useEffect(() => {
    if (settingsQuery.data) {
      setWaEnabled(settingsQuery.data.waEnabled);
      setWaDelayText(String(settingsQuery.data.waDelayMinutes));
      setWaFloorText(String(settingsQuery.data.waArrivalFloorPercent));
    }
  }, [settingsQuery.data]);

  const saveSettingsMutation = useMutation({
    mutationFn: updateWaSettingsRequest,
    onSuccess: async (updated) => {
      queryClient.setQueryData(["admin", "wa", "settings"], updated);
      await queryClient.invalidateQueries({ queryKey: ["wa", "holds", "today"] });
      setSettingsFormError(null);
      toast.success("Pengaturan notifikasi WhatsApp sudah disimpan.");
    },
    onError: (error) => {
      setSettingsFormError(error.message);
    },
  });

  const testSendMutation = useMutation({
    mutationFn: sendWaTestRequest,
    onSuccess: (result) => {
      setTestFormError(null);
      setTestPhoneError(null);
      toast.success(`Pesan uji sudah dikirim ke ${result.maskedPhone}.`);
    },
    onError: (error) => {
      setTestFormError(error.message);
    },
  });

  const retryMutation = useMutation({
    mutationFn: (id: string) => {
      setPendingActionId(id);
      return retryWaOutboxRequest(id);
    },
    onSuccess: async (item) => {
      await queryClient.invalidateQueries({ queryKey: ["admin", "wa", "outbox"] });
      if (item.status === "cancelled") {
        toast.success("Pesan dibatalkan karena siswa tidak lagi berstatus Alfa.");
      } else {
        toast.success("Pesan sudah dijadwalkan untuk dikirim ulang.");
      }
    },
    onError: (error) => {
      toast.error(error.message);
    },
    onSettled: () => {
      setPendingActionId(null);
    },
  });

  const cancelMutation = useMutation({
    mutationFn: (id: string) => {
      setPendingActionId(id);
      return cancelWaOutboxRequest(id);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["admin", "wa", "outbox"] });
      toast.success("Pesan dalam antrean sudah dibatalkan.");
    },
    onError: (error) => {
      toast.error(error.message);
    },
    onSettled: () => {
      setPendingActionId(null);
    },
  });

  const templates = useMemo(() => resolveTemplateList(templatesQuery.data), [templatesQuery.data]);

  function handleSettingsSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSettingsFormError(null);
    setDelayError(null);
    setFloorError(null);

    const trimmedDelay = waDelayText.trim();
    const parsedDelay = /^\d+$/.test(trimmedDelay) ? Number(trimmedDelay) : Number.NaN;
    const trimmedFloor = waFloorText.trim();
    const parsedFloor = /^\d+$/.test(trimmedFloor) ? Number(trimmedFloor) : Number.NaN;

    let valid = true;
    if (
      !Number.isInteger(parsedDelay) ||
      parsedDelay < WA_DELAY_MINUTES_MIN ||
      parsedDelay > WA_DELAY_MINUTES_MAX
    ) {
      setDelayError(
        `Jeda kirim harus berupa angka bulat antara ${WA_DELAY_MINUTES_MIN} sampai ${WA_DELAY_MINUTES_MAX} menit.`,
      );
      valid = false;
    }

    if (
      !Number.isInteger(parsedFloor) ||
      parsedFloor < WA_ARRIVAL_FLOOR_PERCENT_MIN ||
      parsedFloor > WA_ARRIVAL_FLOOR_PERCENT_MAX
    ) {
      setFloorError(
        `Batas minimal kedatangan harus berupa angka bulat antara ${WA_ARRIVAL_FLOOR_PERCENT_MIN}% sampai ${WA_ARRIVAL_FLOOR_PERCENT_MAX}%.`,
      );
      valid = false;
    }

    if (!valid) {
      return;
    }

    saveSettingsMutation.mutate({
      waEnabled: settingsQuery.data?.hasFonnteToken ? waEnabled : false,
      waDelayMinutes: parsedDelay,
      waArrivalFloorPercent: parsedFloor,
    });
  }

  function handleTestSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTestFormError(null);
    setTestPhoneError(null);

    const parsed = WaTestSendInputSchema.safeParse({
      phone: testPhone,
      eventType: testEventType,
    });
    if (!parsed.success) {
      setTestPhoneError(
        parsed.error.issues[0]?.message ?? "Periksa kembali nomor WhatsApp tujuan.",
      );
      return;
    }

    testSendMutation.mutate({
      phone: parsed.data.phone,
      eventType: testEventType,
    });
  }

  function resetOutboxFilters() {
    setStatusFilter("all");
    setEventFilter("all");
    setDateFilter(todayDateKey);
    setCursorStack([]);
  }

  function canRetryRow(item: WaOutboxRecord): boolean {
    return item.status === "failed" && item.dateKey === todayDateKey;
  }

  function canCancelRow(item: WaOutboxRecord): boolean {
    return item.status === "pending";
  }

  const hasFonnteToken = settingsQuery.data?.hasFonnteToken ?? false;
  const outboxItems = outboxQuery.data?.items ?? [];
  const nextCursor = outboxQuery.data?.nextCursor ?? null;
  const counts = outboxQuery.data?.counts ?? {
    pending: 0,
    sending: 0,
    sent: 0,
    failed: 0,
    uncertain: 0,
    cancelled: 0,
  };
  const hasOutboxFilters =
    statusFilter !== "all" || eventFilter !== "all" || effectiveDateFilter !== todayDateKey;

  return (
    <div className="space-y-10">
      <section aria-labelledby={`${baseId}-settings-heading`} className="max-w-2xl space-y-5">
        <h2 id={`${baseId}-settings-heading`} className="type-section">
          Pengaturan umum
        </h2>

        {settingsQuery.isPending ? (
          <div
            role="status"
            aria-busy="true"
            aria-label="Memuat pengaturan notifikasi WhatsApp"
            className="space-y-5"
          >
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-6 w-56" />
            <div className="grid gap-4 sm:grid-cols-2">
              <FieldSkeleton />
              <FieldSkeleton />
            </div>
            <Skeleton className="h-11 w-40" />
          </div>
        ) : null}

        {settingsQuery.isError ? (
          <Notice
            kind="error"
            title="Pengaturan notifikasi WhatsApp gagal dimuat"
            retry={{
              busy: settingsQuery.isFetching,
              onClick: () => void settingsQuery.refetch(),
            }}
          >
            {settingsQuery.error.message}
          </Notice>
        ) : null}

        {settingsQuery.isSuccess ? (
          <>
            {hasFonnteToken ? (
              <Notice kind="info" title="Layanan WhatsApp siap dipakai" />
            ) : (
              <Notice kind="warning" title={MISSING_KEY_MESSAGE} />
            )}

            {settingsFormError ? <Notice kind="error" title={settingsFormError} /> : null}

            <form className="space-y-5" noValidate onSubmit={handleSettingsSubmit}>
              <CheckboxField
                id={`${baseId}-wa-enabled`}
                label="Aktifkan notifikasi WhatsApp"
                checked={hasFonnteToken ? waEnabled : false}
                disabled={!hasFonnteToken}
                onCheckedChange={(checked) => setWaEnabled(checked)}
              />

              <div className="grid gap-4 sm:grid-cols-2">
                <TextField
                  id={`${baseId}-wa-delay`}
                  type="number"
                  inputMode="numeric"
                  min={WA_DELAY_MINUTES_MIN}
                  max={WA_DELAY_MINUTES_MAX}
                  label="Jeda kirim pesan tidak hadir (menit)"
                  helperText="Antara 15 sampai 240 menit setelah sesi masuk ditutup."
                  value={waDelayText}
                  error={delayError ?? undefined}
                  onChange={(event) => {
                    setWaDelayText(event.target.value);
                    if (delayError) {
                      setDelayError(null);
                    }
                  }}
                />

                <TextField
                  id={`${baseId}-wa-floor`}
                  type="number"
                  inputMode="numeric"
                  min={WA_ARRIVAL_FLOOR_PERCENT_MIN}
                  max={WA_ARRIVAL_FLOOR_PERCENT_MAX}
                  label="Batas minimal kedatangan (%)"
                  helperText="Antara 10% sampai 90% siswa wajib hadir."
                  value={waFloorText}
                  error={floorError ?? undefined}
                  onChange={(event) => {
                    setWaFloorText(event.target.value);
                    if (floorError) {
                      setFloorError(null);
                    }
                  }}
                />
              </div>

              <Button type="submit" disabled={saveSettingsMutation.isPending}>
                {saveSettingsMutation.isPending ? "Menyimpan..." : "Simpan pengaturan"}
              </Button>
            </form>
          </>
        ) : null}
      </section>

      <section
        aria-labelledby={`${baseId}-templates-heading`}
        className="space-y-4 border-t border-border pt-8"
      >
        <h2 id={`${baseId}-templates-heading`} className="type-section">
          Templat pesan
        </h2>

        {templatesQuery.isPending ? (
          <div
            role="status"
            aria-busy="true"
            aria-label="Memuat templat pesan"
            className="space-y-3"
          >
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
          </div>
        ) : null}

        {templatesQuery.isError ? (
          <Notice
            kind="error"
            title="Daftar templat pesan gagal dimuat"
            retry={{
              busy: templatesQuery.isFetching,
              onClick: () => void templatesQuery.refetch(),
            }}
          >
            {templatesQuery.error.message}
          </Notice>
        ) : null}

        {templatesQuery.isSuccess ? (
          <ul className="divide-y divide-border border-y border-border">
            {templates.map((item) => (
              <li
                key={item.eventType}
                className="flex flex-col gap-3 py-4 sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    <p className="type-item">{WA_EVENT_LABELS[item.eventType]}</p>
                    <span className="type-help inline-flex items-center gap-1.5 text-foreground">
                      {item.enabled ? (
                        <>
                          <CheckmarkCircle02Icon
                            className="size-4 shrink-0 text-status-present"
                            aria-hidden="true"
                          />
                          <span>Aktif</span>
                        </>
                      ) : (
                        <>
                          <RemoveCircleIcon
                            className="size-4 shrink-0 text-status-unrecorded"
                            aria-hidden="true"
                          />
                          <span>Nonaktif</span>
                        </>
                      )}
                    </span>
                  </div>
                  <p className="type-help text-muted-foreground">
                    {WA_EVENT_DESCRIPTIONS[item.eventType]}
                  </p>
                  <p className="type-body whitespace-pre-wrap text-foreground">{item.body}</p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  className="self-start sm:shrink-0"
                  aria-label={`Ubah templat ${WA_EVENT_LABELS[item.eventType]}`}
                  onClick={() => setEditingTemplate(item)}
                >
                  Ubah templat
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      <section
        aria-labelledby={`${baseId}-test-heading`}
        className="space-y-4 border-t border-border pt-8"
      >
        <div className="space-y-1">
          <h2 id={`${baseId}-test-heading`} className="type-section">
            Uji kirim pesan
          </h2>
          <p className="type-body text-muted-foreground">
            Kirim satu pesan contoh untuk memastikan sambungan layanan WhatsApp berjalan.
          </p>
        </div>

        {testFormError ? <Notice kind="error" title={testFormError} /> : null}

        <form
          className="grid max-w-3xl items-start gap-4 sm:grid-cols-[1fr_1fr_auto]"
          noValidate
          onSubmit={handleTestSubmit}
        >
          <TextField
            id={`${baseId}-test-phone`}
            type="tel"
            inputMode="tel"
            label="Nomor WhatsApp tujuan"
            placeholder="Contoh: 081234567890"
            value={testPhone}
            error={testPhoneError ?? undefined}
            onChange={(event) => {
              setTestPhone(event.target.value);
              if (testPhoneError) {
                setTestPhoneError(null);
              }
            }}
          />

          <SelectField
            id={`${baseId}-test-event`}
            label="Jenis pesan uji"
            value={testEventType}
            onChange={(event) => setTestEventType(event.target.value as WaEventType)}
          >
            {WA_EVENT_TYPES.map((type) => (
              <option key={type} value={type}>
                {WA_EVENT_LABELS[type]}
              </option>
            ))}
          </SelectField>

          <Button
            type="submit"
            variant="outline"
            className="sm:mt-[22px]"
            disabled={!hasFonnteToken || testSendMutation.isPending}
          >
            {testSendMutation.isPending ? "Mengirim..." : "Kirim pesan uji"}
          </Button>
        </form>
      </section>

      <section
        aria-labelledby={`${baseId}-outbox-heading`}
        className="space-y-4 border-t border-border pt-8"
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h2 id={`${baseId}-outbox-heading`} className="type-section">
            Antrean pesan keluar
          </h2>
          <Button
            variant="outline"
            size="sm"
            disabled={outboxQuery.isFetching}
            onClick={() => void outboxQuery.refetch()}
          >
            <RefreshIcon aria-hidden="true" />
            Muat ulang antrean
          </Button>
        </div>

        <search
          aria-label="Filter antrean pesan keluar"
          className="grid grid-cols-1 items-end gap-4 sm:grid-cols-2 lg:grid-cols-4"
        >
          <SelectField
            id={`${baseId}-filter-status`}
            label="Status"
            value={statusFilter}
            onChange={(event) => {
              setStatusFilter(event.target.value as WaOutboxStatus | "all");
              setCursorStack([]);
            }}
          >
            <option value="all">Semua</option>
            {WA_OUTBOX_STATUSES.filter((status) => status !== "sending").map((status) => (
              <option key={status} value={status}>
                {WA_OUTBOX_STATUS_LABELS[status]}
              </option>
            ))}
          </SelectField>

          <SelectField
            id={`${baseId}-filter-event`}
            label="Jenis pesan"
            value={eventFilter}
            onChange={(event) => {
              setEventFilter(event.target.value as WaEventType | "all");
              setCursorStack([]);
            }}
          >
            <option value="all">Semua</option>
            {WA_EVENT_TYPES.map((type) => (
              <option key={type} value={type}>
                {WA_EVENT_LABELS[type]}
              </option>
            ))}
          </SelectField>

          <TextField
            id={`${baseId}-filter-date`}
            type="date"
            label="Tanggal"
            value={dateFilter}
            onChange={(event) => {
              setDateFilter(event.target.value);
              setCursorStack([]);
            }}
          />

          {hasOutboxFilters ? (
            <Button variant="ghost" className="justify-self-start" onClick={resetOutboxFilters}>
              Hapus filter
            </Button>
          ) : null}
        </search>

        {outboxQuery.isSuccess ? (
          <ul
            aria-label="Ringkasan jumlah antrean pesan"
            className="type-help flex flex-wrap gap-x-6 gap-y-1 text-muted-foreground tabular-nums"
          >
            <li>Menunggu: {counts.pending}</li>
            <li>Terkirim: {counts.sent}</li>
            <li>Gagal: {counts.failed}</li>
            {(counts.uncertain ?? 0) + (counts.sending ?? 0) > 0 ? (
              <li>Belum pasti: {(counts.uncertain ?? 0) + (counts.sending ?? 0)}</li>
            ) : null}
            <li>Dibatalkan: {counts.cancelled}</li>
          </ul>
        ) : null}

        {outboxQuery.isPending ? (
          <TableSkeleton columnCount={9} rowCount={4} aria-label="Memuat antrean pesan keluar" />
        ) : null}

        {outboxQuery.isError ? (
          <Notice
            kind="error"
            title="Antrean pesan keluar gagal dimuat"
            retry={{
              busy: outboxQuery.isFetching,
              onClick: () => void outboxQuery.refetch(),
            }}
          >
            {outboxQuery.error.message}
          </Notice>
        ) : null}

        {outboxQuery.isSuccess ? (
          outboxItems.length === 0 ? (
            <EmptyState title="Belum ada pesan dalam antrean">
              {hasOutboxFilters
                ? "Tidak ada pesan yang cocok dengan filter ini. Ubah atau hapus filter untuk melihat catatan lain."
                : "Pesan notifikasi untuk orang tua atau wali siswa akan muncul di sini setelah dijadwalkan."}
            </EmptyState>
          ) : (
            <div className="space-y-4">
              <ul className="divide-y divide-border border-y border-border md:hidden">
                {outboxItems.map((item) => {
                  const rowBusy = pendingActionId === item.id;
                  const errorText = item.lastError ? sanitizeStaffMessage(item.lastError) : null;
                  const showRetry = canRetryRow(item);
                  const showCancel = canCancelRow(item);
                  const displayStatus: WaOutboxStatus =
                    item.status === "sending" ? "uncertain" : item.status;

                  return (
                    <li key={item.id} className="space-y-2 py-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="type-item">{item.studentName ?? "-"}</p>
                          {item.className ? (
                            <p className="type-help text-muted-foreground">{item.className}</p>
                          ) : null}
                        </div>
                        <span className="type-help shrink-0 text-foreground">
                          <OutboxStatusLabel status={displayStatus} />
                        </span>
                      </div>
                      <p className="type-body text-foreground">{WA_EVENT_LABELS[item.eventType]}</p>
                      <p className="type-help text-muted-foreground tabular-nums">
                        {maskWhatsappPhone(item.recipientPhone)}
                      </p>
                      <p className="type-help text-muted-foreground tabular-nums">
                        Percobaan: {item.attempts}
                      </p>
                      <p className="type-help text-muted-foreground tabular-nums">
                        {formatOutboxTimestamp(item.sentAt ?? item.createdAt, timeZone)}
                      </p>
                      {errorText ? (
                        <p className="type-help text-status-reject">{errorText}</p>
                      ) : null}
                      {showRetry || showCancel ? (
                        <div className="flex flex-wrap gap-2 pt-1">
                          {showRetry ? (
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={rowBusy}
                              aria-label={`Kirim ulang pesan untuk ${item.studentName ?? item.id}`}
                              onClick={() => retryMutation.mutate(item.id)}
                            >
                              Kirim ulang
                            </Button>
                          ) : null}
                          {showCancel ? (
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={rowBusy}
                              aria-label={`Batalkan pesan untuk ${item.studentName ?? item.id}`}
                              onClick={() => cancelMutation.mutate(item.id)}
                            >
                              Batalkan
                            </Button>
                          ) : null}
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>

              <div className="hidden md:block">
                <Table
                  aria-label="Antrean pesan keluar"
                  wrapperClassName="border-y border-border"
                  className="tabular-nums"
                >
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="w-12 text-right">No.</TableHead>
                      <TableHead>Siswa dan kelas</TableHead>
                      <TableHead>Jenis pesan</TableHead>
                      <TableHead>Nomor tujuan</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Percobaan</TableHead>
                      <TableHead>Waktu</TableHead>
                      <TableHead>Keterangan</TableHead>
                      <TableHead>Tindakan</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {outboxItems.map((item, index) => {
                      const rowNumber = cursorStack.length * OUTBOX_PAGE_SIZE + index + 1;
                      const rowBusy = pendingActionId === item.id;
                      const errorText = item.lastError ? sanitizeStaffMessage(item.lastError) : "-";
                      const showRetry = canRetryRow(item);
                      const showCancel = canCancelRow(item);
                      const displayStatus: WaOutboxStatus =
                        item.status === "sending" ? "uncertain" : item.status;

                      return (
                        <TableRow key={item.id}>
                          <TableCell className="w-12 text-right">{rowNumber}</TableCell>
                          <TableCell>
                            <p className="font-medium text-foreground">{item.studentName ?? "-"}</p>
                            {item.className ? (
                              <p className="type-help text-muted-foreground">{item.className}</p>
                            ) : null}
                          </TableCell>
                          <TableCell>{WA_EVENT_LABELS[item.eventType]}</TableCell>
                          <TableCell className="whitespace-nowrap">
                            {maskWhatsappPhone(item.recipientPhone)}
                          </TableCell>
                          <TableCell>
                            <OutboxStatusLabel status={displayStatus} />
                          </TableCell>
                          <TableCell className="text-right">{item.attempts}</TableCell>
                          <TableCell className="whitespace-nowrap">
                            {formatOutboxTimestamp(item.sentAt ?? item.createdAt, timeZone)}
                          </TableCell>
                          <TableCell className={item.lastError ? "text-status-reject" : undefined}>
                            {errorText}
                          </TableCell>
                          <TableCell>
                            {showRetry || showCancel ? (
                              <div className="flex items-center gap-2">
                                {showRetry ? (
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    disabled={rowBusy}
                                    aria-label={`Kirim ulang pesan untuk ${item.studentName ?? item.id}`}
                                    onClick={() => retryMutation.mutate(item.id)}
                                  >
                                    Kirim ulang
                                  </Button>
                                ) : null}
                                {showCancel ? (
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    disabled={rowBusy}
                                    aria-label={`Batalkan pesan untuk ${item.studentName ?? item.id}`}
                                    onClick={() => cancelMutation.mutate(item.id)}
                                  >
                                    Batalkan
                                  </Button>
                                ) : null}
                              </div>
                            ) : (
                              "-"
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>

              <CursorPagination
                page={cursorStack.length + 1}
                hasNext={nextCursor !== null}
                busy={outboxQuery.isFetching}
                onPrevious={() => setCursorStack((prev) => prev.slice(0, -1))}
                onNext={() => {
                  if (nextCursor) {
                    setCursorStack((prev) => [...prev, nextCursor]);
                  }
                }}
              />
            </div>
          )
        ) : null}
      </section>

      {editingTemplate ? (
        <TemplateEditorModal template={editingTemplate} onClose={() => setEditingTemplate(null)} />
      ) : null}
    </div>
  );
}
