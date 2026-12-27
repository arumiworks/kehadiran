import VolumeMute from "@carbon/icons-react/es/VolumeMute";
import VolumeUp from "@carbon/icons-react/es/VolumeUp";
import { Button, SkeletonPlaceholder, SkeletonText } from "@carbon/react";
import type {
  AttendanceEntryRecord,
  AttendanceRecordResult,
  AttendanceRejectionCode,
  AttendanceTodayContext,
  ManualAttendanceInput,
} from "@shared/attendance";
import { ATTENDANCE_REJECTION_CODES } from "@shared/attendance";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
import { Facts } from "@/components/facts";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { apiClient, readApiErrorMessage } from "@/lib/api";
import type { MePayload } from "@/lib/auth";
import {
  playScanTone,
  readScanSoundEnabled,
  resolveScanTone,
  writeScanSoundEnabled,
} from "@/lib/scan-sound";
import { createNisnCooldownTracker, parseScannedQrPayload } from "@/lib/scanner";
import { CameraScannerPanel } from "./scan/camera-scanner-panel";
import { ManualAttendanceForm } from "./scan/manual-attendance-form";
import { RecentScansList } from "./scan/recent-scans-list";
import { ScanResultCard } from "./scan/scan-result-card";
import {
  formatSchoolDateLong,
  type PendingAttendanceSubmission,
  type ScanFeedbackState,
} from "./scan/types";

const SUBMISSION_TIMEOUT_MS = 10_000;
const TODAY_QUERY_KEY = ["attendance", "today"] as const;

class UnconfirmedSaveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnconfirmedSaveError";
  }
}

function isKnownRejectionCode(raw: unknown): raw is AttendanceRejectionCode {
  return typeof raw === "string" && (ATTENDANCE_REJECTION_CODES as readonly string[]).includes(raw);
}

function mergeRecordedEntryIntoTodayCache(
  previous: AttendanceTodayContext | undefined,
  result: AttendanceRecordResult,
): AttendanceTodayContext | undefined {
  if (!previous) {
    return previous;
  }

  if (result.entry.dateKey !== previous.dateKey) {
    return previous;
  }

  const alreadyInRecent = previous.recentEntries.some((item) => item.id === result.entry.id);
  const filteredRecent = previous.recentEntries.filter((item) => item.id !== result.entry.id);
  const nextRecent: AttendanceEntryRecord[] =
    result.outcome === "recorded"
      ? [result.entry, ...filteredRecent].slice(0, 20)
      : alreadyInRecent
        ? previous.recentEntries.map((item) => (item.id === result.entry.id ? result.entry : item))
        : [result.entry, ...filteredRecent].slice(0, 20);

  if (result.outcome !== "recorded") {
    return {
      ...previous,
      recentEntries: nextRecent,
    };
  }

  const addPresent = result.entry.status === "present" ? 1 : 0;
  const addLate = result.entry.status === "late" ? 1 : 0;

  return {
    ...previous,
    counts: {
      present: previous.counts.present + addPresent,
      late: previous.counts.late + addLate,
      totalArrivals: previous.counts.totalArrivals + addPresent + addLate,
    },
    recentEntries: nextRecent,
  };
}

async function withSubmissionTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(
            new UnconfirmedSaveError(
              "Koneksi terlalu lama. Tekan Coba lagi. Catatan siswa tidak akan ganda.",
            ),
          );
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
}

export function ScanPage(_props: { session: MePayload }) {
  const queryClient = useQueryClient();
  const cooldownRef = useRef(createNisnCooldownTracker());
  const inFlightNisnRef = useRef<string | null>(null);
  const resultCardContainerRef = useRef<HTMLDivElement | null>(null);

  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => readScanSoundEnabled());
  const [feedback, setFeedback] = useState<ScanFeedbackState>({ kind: "idle" });
  const [isSubmitting, setIsSubmitting] = useState(false);

  const soundEnabledRef = useRef(soundEnabled);
  soundEnabledRef.current = soundEnabled;

  const todayQuery = useQuery({
    queryKey: TODAY_QUERY_KEY,
    queryFn: async () => {
      const response = await apiClient.api.attendance.today.$get();
      if (!response.ok) {
        throw new Error(
          await readApiErrorMessage(response, "Catatan hari ini gagal dimuat. Coba lagi."),
        );
      }
      return (await response.json()) as AttendanceTodayContext;
    },
    refetchInterval: 45_000,
  });

  const handleToggleSound = () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    writeScanSoundEnabled(next);
    if (next) {
      playScanTone("present", true);
    }
  };

  const executeAttendanceSubmission = useCallback(
    async (submission: PendingAttendanceSubmission): Promise<boolean> => {
      inFlightNisnRef.current = submission.nisn;
      setIsSubmitting(true);
      setFeedback({ kind: "submitting", submission });

      try {
        const response = await withSubmissionTimeout(
          submission.source === "qr_scan"
            ? apiClient.api.attendance.scans.$post({
                json: { nisn: submission.nisn },
              })
            : apiClient.api.attendance.manual.$post({
                json: { nisn: submission.nisn, reason: submission.reason },
              }),
          SUBMISSION_TIMEOUT_MS,
        );

        if (response.status >= 500) {
          throw new UnconfirmedSaveError(
            "Aplikasi sedang terganggu. Tekan Coba lagi. Catatan siswa tidak akan ganda.",
          );
        }

        if (!response.ok) {
          let rejectionCode: AttendanceRejectionCode = "INVALID_NISN";
          let message = "Kehadiran siswa ini tidak bisa dicatat.";
          try {
            const errBody = (await response.json()) as { code?: unknown; message?: unknown };
            if (isKnownRejectionCode(errBody.code)) {
              rejectionCode = errBody.code;
            }
            if (typeof errBody.message === "string" && errBody.message.trim().length > 0) {
              message = errBody.message;
            }
          } catch {
            // Gunakan fallback pesan penolakan
          }

          playScanTone("rejected", soundEnabledRef.current);
          setFeedback({
            kind: "rejected",
            code: rejectionCode,
            rawValue: submission.nisn,
            message,
            source: submission.source,
          });
          return false;
        }

        const result = (await response.json()) as AttendanceRecordResult;
        const tone = resolveScanTone({
          outcome: result.outcome,
          status: result.entry.status,
        });
        playScanTone(tone, soundEnabledRef.current);

        queryClient.setQueryData<AttendanceTodayContext>(TODAY_QUERY_KEY, (prev) =>
          mergeRecordedEntryIntoTodayCache(prev, result),
        );
        void queryClient.invalidateQueries({ queryKey: TODAY_QUERY_KEY });

        if (result.outcome === "already_recorded") {
          setFeedback({ kind: "already_recorded", entry: result.entry });
        } else {
          setFeedback({ kind: "recorded", entry: result.entry });
        }

        return true;
      } catch (error) {
        // Buka cooldown untuk NISN ini agar tombol Coba lagi atau pindai ulang dapat langsung jalan
        cooldownRef.current.release(submission.nisn);

        const detail =
          error instanceof UnconfirmedSaveError
            ? error.message
            : "Internet terputus. Tekan Coba lagi. Catatan siswa tidak akan ganda.";

        playScanTone("rejected", soundEnabledRef.current);
        setFeedback({
          kind: "unconfirmed_network",
          submission,
          detail,
        });
        return false;
      } finally {
        inFlightNisnRef.current = null;
        setIsSubmitting(false);
      }
    },
    [queryClient],
  );

  const handleQrDetected = useCallback(
    (rawValue: string) => {
      const parsed = parseScannedQrPayload(rawValue);
      if (!parsed.valid) {
        // Hindari membanjiri suara bila QR non-NISN yang sama terus berada di depan kamera
        const syntheticKey = `invalid:${parsed.rawValue.slice(0, 40)}`;
        if (!cooldownRef.current.tryAcquire(syntheticKey)) {
          return;
        }
        playScanTone("rejected", soundEnabledRef.current);
        setFeedback({
          kind: "rejected",
          code: "INVALID_QR_PAYLOAD",
          rawValue: parsed.rawValue,
          message: parsed.message,
          source: "qr_scan",
        });
        return;
      }

      if (inFlightNisnRef.current === parsed.nisn) {
        return;
      }

      if (!cooldownRef.current.tryAcquire(parsed.nisn)) {
        return;
      }

      void executeAttendanceSubmission({
        source: "qr_scan",
        nisn: parsed.nisn,
      });
    },
    [executeAttendanceSubmission],
  );

  const handleManualSubmit = useCallback(
    async (values: ManualAttendanceInput): Promise<boolean> => {
      const ok = await executeAttendanceSubmission({
        source: "manual",
        nisn: values.nisn,
        reason: values.reason,
      });
      resultCardContainerRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "nearest",
      });
      return ok;
    },
    [executeAttendanceSubmission],
  );

  const handleRetrySubmission = useCallback(
    (submission: PendingAttendanceSubmission) => {
      void executeAttendanceSubmission(submission);
    },
    [executeAttendanceSubmission],
  );

  if (todayQuery.isPending) {
    return (
      <div className="space-y-8" aria-busy="true">
        <SkeletonText heading width="12rem" />
        <div className="grid gap-8 lg:grid-cols-2">
          <SkeletonPlaceholder className="aspect-4/3 h-auto w-full" />
          <SkeletonPlaceholder className="h-44 w-full" />
        </div>
      </div>
    );
  }

  if (todayQuery.isError) {
    return (
      <>
        <PageHeader title="Pindai QR" />
        <Notice
          kind="error"
          title="Catatan hari ini gagal dimuat"
          retry={{ busy: todayQuery.isFetching, onClick: () => void todayQuery.refetch() }}
        >
          {todayQuery.error.message}
        </Notice>
      </>
    );
  }

  const today = todayQuery.data;
  const recordingDisabled = !today.isSchoolDay;

  return (
    <>
      <PageHeader
        title="Pindai QR"
        actions={
          <Button
            kind="ghost"
            renderIcon={soundEnabled ? VolumeUp : VolumeMute}
            aria-pressed={soundEnabled}
            onClick={handleToggleSound}
          >
            {soundEnabled ? "Suara aktif" : "Suara mati"}
          </Button>
        }
      >
        {formatSchoolDateLong(today.dateKey, today.weekday)}. Batas tepat waktu pukul{" "}
        {today.lateThresholdTime.replace(":", ".")}.
      </PageHeader>

      {recordingDisabled ? (
        <div className="space-y-4">
          <Notice
            kind="warning"
            title={
              today.closedReasonType === "holiday"
                ? `Hari libur sekolah${today.holidayName ? `: ${today.holidayName}` : ""}`
                : "Hari ini bukan hari sekolah"
            }
          >
            {today.closedReasonMessage ?? "Pencatatan dibuka lagi pada hari sekolah berikutnya."}
          </Notice>
          <img
            src="/illustrations/holiday.png"
            alt=""
            className="h-40 w-full object-cover lg:h-56"
          />
        </div>
      ) : null}

      {/* Ponsel: hasil, kamera, catat manual, lalu daftar. Laptop: kamera di kiri, sisanya di kanan. */}
      <div className="grid gap-8 lg:grid-cols-2 lg:grid-rows-[auto_1fr] lg:items-start">
        <div className="space-y-6 lg:col-start-2">
          <div ref={resultCardContainerRef} className="scroll-mt-16">
            <ScanResultCard
              feedback={feedback}
              isRetrying={isSubmitting}
              onRetry={handleRetrySubmission}
            />
          </div>
          <Facts
            items={[
              { label: "Hadir", value: today.counts.present },
              { label: "Terlambat", value: today.counts.late },
              { label: "Total datang", value: today.counts.totalArrivals },
            ]}
          />
        </div>

        <div className="space-y-8 lg:col-start-1 lg:row-span-2 lg:row-start-1">
          <CameraScannerPanel disabled={recordingDisabled} onQrDetected={handleQrDetected} />
          <ManualAttendanceForm
            disabled={recordingDisabled}
            isSubmitting={isSubmitting}
            onSubmitManual={handleManualSubmit}
          />
        </div>

        <RecentScansList entries={today.recentEntries} className="lg:col-start-2" />
      </div>
    </>
  );
}
