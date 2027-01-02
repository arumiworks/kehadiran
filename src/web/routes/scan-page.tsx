import { TZDate } from "@date-fns/tz";
import type {
  AttendanceEntryRecord,
  AttendanceRecordResult,
  AttendanceRejectionCode,
  AttendanceTodayContext,
  ManualAttendanceInput,
} from "@shared/attendance";
import {
  ATTENDANCE_REJECTION_CODES,
  formatStructuredReason,
  MANUAL_REASON_LABELS,
} from "@shared/attendance";
import { formatHolidayScopeTargetLabel } from "@shared/calendar";
import {
  canOverrideTodayScheduleByRole,
  evaluateArrivalStatus,
  inferGradeFromClassName,
} from "@shared/domain";
import {
  type BatchScanItemResult,
  computeCorrectedDate,
  rosterArrivalIsAlreadyFinal,
  SYNC_HEARTBEAT_INTERVAL_MS,
} from "@shared/scan-offline";
import { evaluateScanWindow, formatTimeDot } from "@shared/schedule";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Facts } from "@/components/facts";
import { VolumeHighIcon, VolumeMute02Icon } from "@/components/icons";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { WaHoldBanner } from "@/components/wa-hold-banner";
import { apiClient, readApiErrorMessage } from "@/lib/api";
import type { MePayload } from "@/lib/auth";
import {
  deleteQueueItem,
  enqueueLocalScan,
  type LocalScanQueueItem,
  listQueueItems,
  loadLocalRoster,
  markStaleDateItemsForReview,
  type StoredLocalRoster,
  saveLocalRoster,
  subscribeScanQueue,
  updateLocalRosterStudentRecorded,
} from "@/lib/scan-offline-db";
import {
  playScanTone,
  readScanSoundEnabled,
  resolveScanTone,
  writeScanSoundEnabled,
} from "@/lib/scan-sound";
import {
  fetchAttendanceRoster,
  flushScanQueue,
  type ScanSyncStatus,
  sendSyncHeartbeat,
} from "@/lib/scan-sync";
import { createNisnCooldownTracker, parseScannedQrPayload } from "@/lib/scanner";
import { CameraScannerPanel } from "./scan/camera-scanner-panel";
import { ManualAttendanceForm } from "./scan/manual-attendance-form";
import { type ColleaguePendingSummary, QueueStatusPanel } from "./scan/queue-status-panel";
import { RecentScansList } from "./scan/recent-scans-list";
import { ScanResultCard } from "./scan/scan-result-card";
import { TodayOverrideModal } from "./scan/today-override-modal";
import {
  formatSchoolDateLong,
  type PendingAttendanceSubmission,
  type ScanFeedbackState,
} from "./scan/types";

const SUBMISSION_TIMEOUT_MS = 10_000;
const SYNC_INTERVAL_MS = 15_000;
const TODAY_QUERY_KEY = ["attendance", "today"] as const;
const ROSTER_QUERY_KEY = ["attendance", "roster"] as const;
const UNKNOWN_OFFLINE_CARD_MESSAGE =
  "Kartu tidak ada di daftar siswa pada perangkat ini. Sambungkan internet untuk memeriksa siswa baru.";

class UnconfirmedSaveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnconfirmedSaveError";
  }
}

function createClientScanId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `scan-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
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

function reconcileConfirmedEntryInTodayCache(
  previous: AttendanceTodayContext | undefined,
  result: Extract<BatchScanItemResult, { ok: true }>,
  optimisticStatus: "present" | "late" | undefined,
): AttendanceTodayContext | undefined {
  if (!previous || result.entry.dateKey !== previous.dateKey) {
    return previous;
  }

  if (!optimisticStatus) {
    return mergeRecordedEntryIntoTodayCache(previous, {
      outcome: result.outcome,
      entry: result.entry,
    });
  }

  const nextRecent = previous.recentEntries.some((item) => item.id === result.entry.id)
    ? previous.recentEntries.map((item) => (item.id === result.entry.id ? result.entry : item))
    : [result.entry, ...previous.recentEntries].slice(0, 20);

  const presentDelta =
    (result.entry.status === "present" ? 1 : 0) - (optimisticStatus === "present" ? 1 : 0);
  const lateDelta =
    (result.entry.status === "late" ? 1 : 0) - (optimisticStatus === "late" ? 1 : 0);
  const present = Math.max(0, previous.counts.present + presentDelta);
  const late = Math.max(0, previous.counts.late + lateDelta);

  return {
    ...previous,
    counts: {
      present,
      late,
      totalArrivals: present + late,
    },
    recentEntries: nextRecent,
  };
}

function removeRejectedEntryFromTodayCache(
  previous: AttendanceTodayContext | undefined,
  item: LocalScanQueueItem,
  optimisticStatus: "present" | "late" | undefined,
): AttendanceTodayContext | undefined {
  if (!previous || item.schoolDateKey !== previous.dateKey) {
    return previous;
  }

  const nextRecent = previous.recentEntries.filter(
    (entry) => !(entry.studentId === item.studentId && entry.dateKey === item.schoolDateKey),
  );
  if (!optimisticStatus) {
    return {
      ...previous,
      recentEntries: nextRecent,
    };
  }

  const present = Math.max(0, previous.counts.present - (optimisticStatus === "present" ? 1 : 0));
  const late = Math.max(0, previous.counts.late - (optimisticStatus === "late" ? 1 : 0));

  return {
    ...previous,
    counts: {
      present,
      late,
      totalArrivals: present + late,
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

export function ScanPage({ session }: { session: MePayload }) {
  const queryClient = useQueryClient();
  const cooldownRef = useRef(createNisnCooldownTracker());
  const inFlightNisnRef = useRef<string | null>(null);
  const resultCardContainerRef = useRef<HTMLDivElement | null>(null);
  const optimisticallyMergedStatusRef = useRef(new Map<string, "present" | "late">());

  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => readScanSoundEnabled());
  const [feedback, setFeedback] = useState<ScanFeedbackState>({ kind: "idle" });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [cachedRoster, setCachedRoster] = useState<StoredLocalRoster | null>(null);
  const [rosterLoaded, setRosterLoaded] = useState(false);
  const [queueItems, setQueueItems] = useState<LocalScanQueueItem[]>([]);
  const [syncStatus, setSyncStatus] = useState<ScanSyncStatus>("idle");
  const [offlineRecentEntries, setOfflineRecentEntries] = useState<AttendanceEntryRecord[]>([]);
  const [todayOverrideOpen, setTodayOverrideOpen] = useState(false);
  const [clockNowMs, setClockNowMs] = useState<number>(() => Date.now());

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

  const rosterQuery = useQuery({
    queryKey: ROSTER_QUERY_KEY,
    queryFn: fetchAttendanceRoster,
    staleTime: 60_000,
    refetchInterval: false,
    retry: false,
  });

  useEffect(() => {
    let active = true;
    void loadLocalRoster().then((stored) => {
      if (!active) {
        return;
      }
      if (stored) {
        setCachedRoster(stored);
      }
      setRosterLoaded(true);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const data = rosterQuery.data;
    if (!data?.ok) {
      return;
    }
    setCachedRoster({
      roster: data.roster,
      clockOffsetMs: data.clockOffsetMs,
      savedAtIso: new Date().toISOString(),
    });
    setRosterLoaded(true);
    void markStaleDateItemsForReview(data.roster.dateKey);
  }, [rosterQuery.data]);

  const refreshQueueSnapshot = useCallback(async () => {
    const items = await listQueueItems();
    setQueueItems(items);
  }, []);

  useEffect(() => {
    void refreshQueueSnapshot();
    return subscribeScanQueue(() => {
      void refreshQueueSnapshot();
    });
  }, [refreshQueueSnapshot]);

  const activeRoster = useMemo(() => {
    if (!cachedRoster) {
      return null;
    }
    if (todayQuery.data) {
      return cachedRoster.roster.dateKey === todayQuery.data.dateKey ? cachedRoster : null;
    }
    const correctedNow = computeCorrectedDate(clockNowMs, cachedRoster.clockOffsetMs);
    const localDateKey = format(
      new TZDate(correctedNow, cachedRoster.roster.timezone),
      "yyyy-MM-dd",
    );
    return cachedRoster.roster.dateKey === localDateKey ? cachedRoster : null;
  }, [cachedRoster, clockNowMs, todayQuery.data]);

  useEffect(() => {
    if (!activeRoster) {
      return;
    }
    setClockNowMs(Date.now());
    const intervalId = setInterval(() => {
      setClockNowMs(Date.now());
    }, 30_000);
    return () => clearInterval(intervalId);
  }, [activeRoster]);

  const effectiveDateKey = todayQuery.data?.dateKey ?? activeRoster?.roster.dateKey ?? null;
  const effectiveDateKeyRef = useRef(effectiveDateKey);
  effectiveDateKeyRef.current = effectiveDateKey;

  useEffect(() => {
    if (!effectiveDateKey) {
      return;
    }
    void markStaleDateItemsForReview(effectiveDateKey);
  }, [effectiveDateKey]);

  const staffPendingItems = useMemo(
    () =>
      queueItems.filter((item) => item.state === "pending" && item.staffUid === session.user.uid),
    [queueItems, session.user.uid],
  );
  const staffPendingCount = staffPendingItems.length;
  const staffPendingCountRef = useRef(staffPendingCount);
  staffPendingCountRef.current = staffPendingCount;

  const colleaguePending = useMemo<ColleaguePendingSummary[]>(() => {
    const grouped = new Map<string, ColleaguePendingSummary>();
    for (const item of queueItems) {
      if (item.state !== "pending" || item.staffUid === session.user.uid) {
        continue;
      }
      const existing = grouped.get(item.staffUid);
      if (existing) {
        existing.count += 1;
      } else {
        grouped.set(item.staffUid, {
          staffUid: item.staffUid,
          staffName: item.staffName,
          count: 1,
        });
      }
    }
    return [...grouped.values()];
  }, [queueItems, session.user.uid]);

  const reviewItems = useMemo(
    () =>
      queueItems.filter(
        (item) => item.state === "needs_review" && item.staffUid === session.user.uid,
      ),
    [queueItems, session.user.uid],
  );

  const handleEntryConfirmed = useCallback(
    (result: Extract<BatchScanItemResult, { ok: true }>) => {
      const key = `${result.entry.dateKey}:${result.entry.studentId}`;
      const optimisticStatus = optimisticallyMergedStatusRef.current.get(key);
      optimisticallyMergedStatusRef.current.delete(key);

      queryClient.setQueryData<AttendanceTodayContext>(TODAY_QUERY_KEY, (prev) =>
        reconcileConfirmedEntryInTodayCache(prev, result, optimisticStatus),
      );

      setOfflineRecentEntries((prev) => {
        const exists = prev.some((entry) => entry.id === result.entry.id);
        if (exists) {
          return prev.map((entry) => (entry.id === result.entry.id ? result.entry : entry));
        }
        return [result.entry, ...prev].slice(0, 20);
      });

      setCachedRoster((prev) => {
        if (!prev || prev.roster.dateKey !== result.entry.dateKey) {
          return prev;
        }
        return {
          ...prev,
          roster: {
            ...prev.roster,
            students: prev.roster.students.map((student) =>
              student.nisn === result.entry.nisn
                ? {
                    ...student,
                    recordedStatus: result.entry.status,
                    recordedArrivalTime: result.entry.arrivalTime,
                    recordedSource: result.entry.source,
                  }
                : student,
            ),
          },
        };
      });

      setFeedback((prev) => {
        if (
          prev.kind === "recorded" &&
          prev.entry.studentId === result.entry.studentId &&
          prev.entry.dateKey === result.entry.dateKey
        ) {
          return {
            kind: "recorded",
            entry: result.entry,
          };
        }
        return prev;
      });
    },
    [queryClient],
  );

  const handleEntryRejected = useCallback(
    (queueItem: LocalScanQueueItem, result: Extract<BatchScanItemResult, { ok: false }>) => {
      const key = `${queueItem.schoolDateKey}:${queueItem.studentId}`;
      const optimisticStatus = optimisticallyMergedStatusRef.current.get(key);
      optimisticallyMergedStatusRef.current.delete(key);

      queryClient.setQueryData<AttendanceTodayContext>(TODAY_QUERY_KEY, (prev) =>
        removeRejectedEntryFromTodayCache(prev, queueItem, optimisticStatus),
      );

      setOfflineRecentEntries((prev) =>
        prev.filter(
          (entry) =>
            !(entry.studentId === queueItem.studentId && entry.dateKey === queueItem.schoolDateKey),
        ),
      );

      setCachedRoster((prev) => {
        if (!prev || prev.roster.dateKey !== queueItem.schoolDateKey) {
          return prev;
        }
        const nextStudents = prev.roster.students.map((student) => {
          if (
            student.nisn === queueItem.nisn &&
            student.recordedSource === queueItem.source &&
            student.recordedArrivalTime === queueItem.localArrivalTime
          ) {
            return {
              ...student,
              recordedStatus: null,
              recordedArrivalTime: null,
              recordedSource: null,
            };
          }
          return student;
        });
        const nextStored: StoredLocalRoster = {
          ...prev,
          roster: {
            ...prev.roster,
            students: nextStudents,
          },
        };
        void saveLocalRoster(nextStored);
        return nextStored;
      });

      setFeedback((prev) => {
        if (
          prev.kind === "recorded" &&
          prev.entry.studentId === queueItem.studentId &&
          prev.entry.dateKey === queueItem.schoolDateKey &&
          prev.localSaved
        ) {
          return {
            kind: "rejected",
            code: isKnownRejectionCode(result.code) ? result.code : "INVALID_NISN",
            rawValue: queueItem.nisn,
            message: result.message,
            source: queueItem.source,
          };
        }
        return prev;
      });
    },
    [queryClient],
  );

  const triggerFlush = useCallback(
    async (explicitDateKey?: string) => {
      const targetDateKey = explicitDateKey ?? effectiveDateKeyRef.current;
      if (!targetDateKey) {
        return;
      }
      setSyncStatus("syncing");
      const result = await flushScanQueue({
        staffUid: session.user.uid,
        todayDateKey: targetDateKey,
        onEntryConfirmed: handleEntryConfirmed,
        onEntryRejected: handleEntryRejected,
      });
      setSyncStatus(result.status);

      if (result.status !== "idle") {
        setFeedback((prev) => {
          if (prev.kind === "recorded" && prev.localSaved === "syncing") {
            return { ...prev, localSaved: "queued" };
          }
          return prev;
        });
      }
    },
    [handleEntryConfirmed, handleEntryRejected, session.user.uid],
  );

  useEffect(() => {
    if (!effectiveDateKey) {
      return;
    }
    void triggerFlush(effectiveDateKey);
  }, [effectiveDateKey, triggerFlush]);

  useEffect(() => {
    const handleOnline = () => {
      void triggerFlush();
    };
    window.addEventListener("online", handleOnline);
    const intervalId = setInterval(() => {
      if (staffPendingCountRef.current > 0) {
        void triggerFlush();
      }
    }, SYNC_INTERVAL_MS);

    return () => {
      window.removeEventListener("online", handleOnline);
      clearInterval(intervalId);
    };
  }, [triggerFlush]);

  const clockOffsetMsRef = useRef(0);
  clockOffsetMsRef.current = activeRoster?.clockOffsetMs ?? 0;

  useEffect(() => {
    if (!effectiveDateKey) {
      return;
    }
    const emitHeartbeat = (state: "open" | "closed", keepalive = false) => {
      void sendSyncHeartbeat({
        dateKey: effectiveDateKey,
        pendingCount: staffPendingCountRef.current,
        clockOffsetMs: clockOffsetMsRef.current,
        state,
        keepalive,
      });
    };

    emitHeartbeat("open");

    const intervalId = setInterval(() => {
      if (document.visibilityState === "hidden") {
        return;
      }
      emitHeartbeat("open");
    }, SYNC_HEARTBEAT_INTERVAL_MS);

    const handleOnline = () => {
      if (document.visibilityState !== "hidden") {
        emitHeartbeat("open");
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        emitHeartbeat("closed", true);
      } else {
        emitHeartbeat("open");
      }
    };

    const handlePageHide = () => {
      emitHeartbeat("closed", true);
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("pagehide", handlePageHide);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      clearInterval(intervalId);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("pagehide", handlePageHide);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      emitHeartbeat("closed", true);
    };
  }, [effectiveDateKey]);

  useEffect(() => {
    if (staffPendingCount === 0) {
      return;
    }
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [staffPendingCount]);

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
      const isOnline = typeof navigator === "undefined" ? true : navigator.onLine !== false;
      const shouldBypassLocalRoster =
        submission.source === "manual" && Boolean(submission.arrivalTime) && isOnline;

      if (activeRoster && !shouldBypassLocalRoster) {
        const student = activeRoster.roster.students.find((item) => item.nisn === submission.nisn);
        if (student) {
          const rawDeviceDate = new Date();
          const correctedDate = computeCorrectedDate(
            rawDeviceDate.getTime(),
            activeRoster.clockOffsetMs,
          );
          const tzDate = new TZDate(correctedDate, activeRoster.roster.timezone);
          const localArrivalTime =
            submission.source === "manual" && submission.arrivalTime
              ? submission.arrivalTime
              : format(tzDate, "HH:mm");
          const localDateKey = format(tzDate, "yyyy-MM-dd");
          const localCutoff =
            activeRoster.roster.lateCutoff ?? activeRoster.roster.lateThresholdTime;

          const evalResult = evaluateScanWindow({
            timeHHmm: localArrivalTime,
            source: submission.source,
            schedule: {
              isSchoolDay: activeRoster.roster.isSchoolDay,
              scheduleSource: activeRoster.roster.scheduleSource ?? "legacy",
              openScanTime: activeRoster.roster.openScanTime ?? "00:00",
              closeScanTime: activeRoster.roster.closeScanTime ?? "23:59",
              scopedHolidays: activeRoster.roster.scopedHolidays ?? [],
            },
            student: {
              classId: student.classId,
              className: student.className,
              grade: student.grade ?? inferGradeFromClassName(student.className),
            },
          });
          if (!evalResult.ok) {
            playScanTone("rejected", soundEnabledRef.current);
            setFeedback({
              kind: "rejected",
              code: evalResult.code,
              rawValue: submission.nisn,
              message: evalResult.message,
              source: submission.source,
            });
            return false;
          }

          if (rosterArrivalIsAlreadyFinal(student)) {
            const existingEntry: AttendanceEntryRecord = {
              id: student.id,
              dateKey: activeRoster.roster.dateKey,
              studentId: student.id,
              nisn: student.nisn,
              studentName: student.name,
              classId: student.classId,
              className: student.className,
              academicYear: activeRoster.roster.academicYear,
              status: student.recordedStatus,
              arrivalTime: student.recordedArrivalTime,
              lateThresholdTime: localCutoff,
              source: student.recordedSource ?? "qr_scan",
              reason: null,
              recordedAt: new Date().toISOString(),
              recordedBy: session.user.uid,
              recordedByName: session.user.name,
              updatedAt: new Date().toISOString(),
              updatedBy: session.user.uid,
            };
            playScanTone("rejected", soundEnabledRef.current);
            setFeedback({ kind: "already_recorded", entry: existingEntry });
            return true;
          }

          const localStatus = evaluateArrivalStatus(localArrivalTime, localCutoff);
          const scannedAtIso = correctedDate.toISOString();
          const manualReasonCode =
            submission.source === "manual" ? submission.reasonCode : undefined;
          const manualReasonNote =
            submission.source === "manual" ? submission.reasonNote?.trim() || null : null;
          const formattedManualReason =
            submission.source === "manual" && manualReasonCode
              ? formatStructuredReason(MANUAL_REASON_LABELS[manualReasonCode], manualReasonNote)
              : null;

          const queueItem: LocalScanQueueItem = {
            clientId: createClientScanId(),
            staffUid: session.user.uid,
            staffName: session.user.name,
            nisn: student.nisn,
            studentId: student.id,
            studentName: student.name,
            className: student.className,
            source: submission.source,
            reason: formattedManualReason,
            ...(manualReasonCode ? { reasonCode: manualReasonCode } : {}),
            ...(submission.source === "manual" ? { reasonNote: manualReasonNote } : {}),
            scannedAtIso,
            schoolDateKey: localDateKey,
            localStatus,
            localArrivalTime,
            deviceClockOffsetMs: Math.round(activeRoster.clockOffsetMs),
            rawDeviceTimeIso: rawDeviceDate.toISOString(),
            state: "pending",
            reviewReason: null,
            createdAtIso: rawDeviceDate.toISOString(),
          };

          await enqueueLocalScan(queueItem);

          const hasApprovedLeave = Boolean(student.hasApprovedLeave && student.recordedStatus);
          const optimisticStatus =
            hasApprovedLeave && student.recordedStatus ? student.recordedStatus : localStatus;
          const optimisticSource = hasApprovedLeave ? "leave" : submission.source;

          await updateLocalRosterStudentRecorded({
            dateKey: activeRoster.roster.dateKey,
            nisn: student.nisn,
            status: optimisticStatus,
            arrivalTime: localArrivalTime,
            source: optimisticSource,
          });

          setCachedRoster((prev) => {
            if (!prev || prev.roster.dateKey !== activeRoster.roster.dateKey) {
              return prev;
            }
            return {
              ...prev,
              roster: {
                ...prev.roster,
                students: prev.roster.students.map((item) =>
                  item.nisn === student.nisn
                    ? {
                        ...item,
                        recordedStatus: optimisticStatus,
                        recordedArrivalTime: localArrivalTime,
                        recordedSource: optimisticSource,
                      }
                    : item,
                ),
              },
            };
          });

          const nowIso = new Date().toISOString();
          const optimisticEntry: AttendanceEntryRecord = {
            id: student.id,
            dateKey: localDateKey,
            studentId: student.id,
            nisn: student.nisn,
            studentName: student.name,
            classId: student.classId,
            className: student.className,
            academicYear: activeRoster.roster.academicYear,
            status: optimisticStatus,
            arrivalTime: localArrivalTime,
            lateThresholdTime: localCutoff,
            source: optimisticSource,
            reason: formattedManualReason,
            ...(manualReasonCode ? { reasonCode: manualReasonCode } : {}),
            ...(manualReasonNote !== null ? { reasonNote: manualReasonNote } : {}),
            ...(hasApprovedLeave ? { hasLeaveScanConflict: true } : {}),
            recordedAt: scannedAtIso,
            recordedBy: session.user.uid,
            recordedByName: session.user.name,
            updatedAt: nowIso,
            updatedBy: session.user.uid,
            serverReceivedAt: null,
            timeSource: "device",
          };

          const mergeKey = `${localDateKey}:${student.id}`;
          if (!hasApprovedLeave && !optimisticallyMergedStatusRef.current.has(mergeKey)) {
            optimisticallyMergedStatusRef.current.set(mergeKey, localStatus);
            queryClient.setQueryData<AttendanceTodayContext>(TODAY_QUERY_KEY, (prev) =>
              mergeRecordedEntryIntoTodayCache(prev, {
                outcome: "recorded",
                entry: optimisticEntry,
              }),
            );
          }

          setOfflineRecentEntries((prev) => {
            const filtered = prev.filter((item) => item.id !== optimisticEntry.id);
            return [optimisticEntry, ...filtered].slice(0, 20);
          });

          playScanTone(
            resolveScanTone({ outcome: "recorded", status: localStatus }),
            soundEnabledRef.current,
          );

          setFeedback({
            kind: "recorded",
            entry: optimisticEntry,
            localSaved: isOnline ? "syncing" : "queued",
          });

          if (isOnline) {
            void triggerFlush(localDateKey);
          } else {
            setSyncStatus("offline");
          }

          return true;
        }

        if (!isOnline) {
          playScanTone("rejected", soundEnabledRef.current);
          setFeedback({
            kind: "rejected",
            code: "STUDENT_NOT_FOUND",
            rawValue: submission.nisn,
            message: UNKNOWN_OFFLINE_CARD_MESSAGE,
            source: submission.source,
          });
          return false;
        }
      }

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
                json: {
                  nisn: submission.nisn,
                  reasonCode: submission.reasonCode,
                  ...(submission.reasonNote?.trim()
                    ? { reasonNote: submission.reasonNote.trim() }
                    : {}),
                  ...(submission.arrivalTime?.trim()
                    ? { arrivalTime: submission.arrivalTime.trim() }
                    : {}),
                },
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

        if (result.outcome === "already_recorded") {
          setFeedback({ kind: "already_recorded", entry: result.entry });
        } else {
          setFeedback({ kind: "recorded", entry: result.entry });
        }

        return true;
      } catch (error) {
        cooldownRef.current.release(submission.nisn);

        if (activeRoster && !shouldBypassLocalRoster) {
          playScanTone("rejected", soundEnabledRef.current);
          setFeedback({
            kind: "rejected",
            code: "STUDENT_NOT_FOUND",
            rawValue: submission.nisn,
            message: UNKNOWN_OFFLINE_CARD_MESSAGE,
            source: submission.source,
          });
          return false;
        }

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
    [activeRoster, queryClient, session.user.name, session.user.uid, triggerFlush],
  );

  const handleQrDetected = useCallback(
    (rawValue: string) => {
      const parsed = parseScannedQrPayload(rawValue);
      if (!parsed.valid) {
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
        reasonCode: values.reasonCode,
        ...(values.reasonNote?.trim() ? { reasonNote: values.reasonNote.trim() } : {}),
        ...(values.arrivalTime?.trim() ? { arrivalTime: values.arrivalTime.trim() } : {}),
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

  const handleDismissReviewItem = useCallback(async (clientId: string) => {
    await deleteQueueItem(clientId);
  }, []);

  const today: AttendanceTodayContext | null = useMemo(() => {
    if (todayQuery.data) {
      return todayQuery.data;
    }
    if (!activeRoster) {
      return null;
    }
    const { roster } = activeRoster;
    let present = 0;
    let late = 0;
    for (const student of roster.students) {
      if (student.recordedStatus === "present") {
        present += 1;
      } else if (student.recordedStatus === "late") {
        late += 1;
      }
    }
    return {
      dateKey: roster.dateKey,
      weekday: roster.weekday,
      serverTimeHHmm: roster.serverTimeHHmm,
      timezone: roster.timezone,
      academicYear: roster.academicYear,
      schoolName: roster.schoolName,
      lateThresholdTime: roster.lateThresholdTime,
      ...(roster.openScanTime !== undefined ? { openScanTime: roster.openScanTime } : {}),
      ...(roster.arrivalStartTime !== undefined
        ? { arrivalStartTime: roster.arrivalStartTime }
        : {}),
      ...(roster.lateToleranceMinutes !== undefined
        ? { lateToleranceMinutes: roster.lateToleranceMinutes }
        : {}),
      ...(roster.lateCutoff !== undefined ? { lateCutoff: roster.lateCutoff } : {}),
      ...(roster.closeScanTime !== undefined ? { closeScanTime: roster.closeScanTime } : {}),
      ...(roster.scheduleSource !== undefined ? { scheduleSource: roster.scheduleSource } : {}),
      ...(roster.scheduleName !== undefined ? { scheduleName: roster.scheduleName } : {}),
      ...(roster.hasTodayOverride !== undefined
        ? { hasTodayOverride: roster.hasTodayOverride }
        : {}),
      ...(roster.scopedHolidays !== undefined ? { scopedHolidays: roster.scopedHolidays } : {}),
      isSchoolDay: roster.isSchoolDay,
      closedReasonType: roster.closedReasonType,
      closedReasonMessage: roster.closedReasonMessage,
      holidayName: roster.holidayName,
      counts: {
        present,
        late,
        totalArrivals: present + late,
      },
      recentEntries: offlineRecentEntries,
    };
  }, [activeRoster, offlineRecentEntries, todayQuery.data]);

  const currentSchoolTimeHHmm = useMemo(() => {
    if (activeRoster) {
      return format(
        new TZDate(
          computeCorrectedDate(clockNowMs, activeRoster.clockOffsetMs),
          activeRoster.roster.timezone,
        ),
        "HH:mm",
      );
    }
    return today?.serverTimeHHmm ?? null;
  }, [activeRoster, clockNowMs, today?.serverTimeHHmm]);

  const windowEvaluation = useMemo(() => {
    if (
      !today?.isSchoolDay ||
      !today.scheduleSource ||
      today.scheduleSource === "legacy" ||
      !today.openScanTime ||
      !today.closeScanTime ||
      !currentSchoolTimeHHmm
    ) {
      return null;
    }
    return evaluateScanWindow({
      timeHHmm: currentSchoolTimeHHmm,
      source: "qr_scan",
      schedule: {
        isSchoolDay: today.isSchoolDay,
        scheduleSource: today.scheduleSource,
        openScanTime: today.openScanTime,
        closeScanTime: today.closeScanTime,
        scopedHolidays: today.scopedHolidays ?? [],
      },
    });
  }, [currentSchoolTimeHHmm, today]);

  if (!today && (todayQuery.isPending || !rosterLoaded)) {
    return (
      <div className="space-y-8" aria-busy="true">
        <Skeleton className="h-9 w-48" />
        <div className="grid gap-8 lg:grid-cols-2">
          <Skeleton className="aspect-4/3 w-full rounded-lg" />
          <Skeleton className="h-44 w-full rounded-lg" />
        </div>
      </div>
    );
  }

  if (!today) {
    return (
      <>
        <PageHeader title="Pindai QR" />
        <Notice
          kind="error"
          title="Catatan hari ini gagal dimuat"
          retry={{ busy: todayQuery.isFetching, onClick: () => void todayQuery.refetch() }}
        >
          {todayQuery.error?.message ?? "Catatan hari ini gagal dimuat. Coba lagi."}
        </Notice>
      </>
    );
  }

  const canOverrideToday = canOverrideTodayScheduleByRole(session.user.roles);
  const effectiveCutoff = today.lateCutoff ?? today.lateThresholdTime;
  const hasScheduleWindow =
    Boolean(today.scheduleSource && today.scheduleSource !== "legacy") &&
    Boolean(today.openScanTime && today.closeScanTime);
  const isBeforeOpen =
    windowEvaluation !== null && !windowEvaluation.ok && windowEvaluation.code === "SCAN_NOT_OPEN";
  const isAfterClose =
    windowEvaluation !== null && !windowEvaluation.ok && windowEvaluation.code === "SCAN_CLOSED";
  const cameraDisabled = !today.isSchoolDay || isBeforeOpen || isAfterClose;
  const manualDisabled = !today.isSchoolDay;
  const scopedHolidaysToday = today.scopedHolidays ?? [];

  return (
    <>
      <PageHeader
        title="Pindai QR"
        actions={
          <>
            {canOverrideToday ? (
              <Button variant="outline" onClick={() => setTodayOverrideOpen(true)}>
                Ubah jam hari ini
              </Button>
            ) : null}
            <Button variant="ghost" aria-pressed={soundEnabled} onClick={handleToggleSound}>
              {soundEnabled ? (
                <VolumeHighIcon aria-hidden="true" />
              ) : (
                <VolumeMute02Icon aria-hidden="true" />
              )}
              {soundEnabled ? "Suara aktif" : "Suara mati"}
            </Button>
          </>
        }
      >
        {formatSchoolDateLong(today.dateKey, today.weekday)}. Batas tepat waktu pukul{" "}
        {formatTimeDot(effectiveCutoff)}.
        {hasScheduleWindow && today.openScanTime && today.closeScanTime
          ? ` Sesi scan pukul ${formatTimeDot(today.openScanTime)} sampai ${formatTimeDot(today.closeScanTime)}.`
          : ""}
      </PageHeader>

      <WaHoldBanner session={session} />

      {!today.isSchoolDay ? (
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
            className="h-40 w-full rounded-lg object-cover lg:h-56"
          />
        </div>
      ) : null}

      {today.isSchoolDay && isBeforeOpen && today.openScanTime ? (
        <Notice
          kind="warning"
          title={`Scan masuk dibuka pukul ${formatTimeDot(today.openScanTime)}.`}
        />
      ) : null}

      {today.isSchoolDay && isAfterClose ? (
        <Notice
          kind="warning"
          title="Sesi masuk sudah ditutup. Catat lewat input manual jika siswa baru tiba."
        />
      ) : null}

      {today.hasTodayOverride ? (
        <Notice
          kind="info"
          title={`Jam hari ini sedang diubah. Batas tepat waktu pukul ${formatTimeDot(effectiveCutoff)}.`}
        />
      ) : null}

      {scopedHolidaysToday.length > 0 ? (
        <Notice kind="info" title="Ada hari libur sebagian kelas hari ini">
          <ul className="space-y-1">
            {scopedHolidaysToday.map((item) => (
              <li key={item.id}>
                {item.name} untuk{" "}
                {formatHolidayScopeTargetLabel({
                  scope: item.scope,
                  grades: item.grades,
                  classIds: item.classIds,
                  classNames: item.classNames,
                })}{" "}
                hari ini.
              </li>
            ))}
          </ul>
        </Notice>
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
          <QueueStatusPanel
            pendingCount={staffPendingCount}
            syncStatus={syncStatus}
            isSyncing={syncStatus === "syncing"}
            colleaguePending={colleaguePending}
            reviewItems={reviewItems}
            onSyncNow={() => void triggerFlush()}
            onDismissReviewItem={(clientId) => void handleDismissReviewItem(clientId)}
          />
        </div>

        <div className="space-y-8 lg:col-start-1 lg:row-span-2 lg:row-start-1">
          <CameraScannerPanel disabled={cameraDisabled} onQrDetected={handleQrDetected} />
          <ManualAttendanceForm
            disabled={manualDisabled}
            isSubmitting={isSubmitting}
            onSubmitManual={handleManualSubmit}
          />
        </div>

        <RecentScansList
          entries={today.recentEntries}
          todayDateKey={today.dateKey}
          currentStaffUid={session.user.uid}
          isAdmin={session.user.roles.includes("admin")}
          isDutyTeacher={session.user.roles.includes("duty_teacher")}
          onManualCancelled={(cancelled) => {
            setOfflineRecentEntries((prev) => prev.filter((item) => item.id !== cancelled.id));
            void queryClient.invalidateQueries({ queryKey: TODAY_QUERY_KEY });
            void queryClient.invalidateQueries({ queryKey: ROSTER_QUERY_KEY });
          }}
          className="lg:col-start-2"
        />
      </div>

      <TodayOverrideModal open={todayOverrideOpen} onClose={() => setTodayOverrideOpen(false)} />
    </>
  );
}
