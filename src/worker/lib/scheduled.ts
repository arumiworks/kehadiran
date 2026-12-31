import { ARRIVAL_CLOSE_CRON_UTC, SUMMARY_CRON_UTC } from "../../shared/dashboard.ts";
import { isLastSchoolDayOfMonth } from "../../shared/domain.ts";
import { type ArrivalCloseTickContext, runArrivalCloseFinalizer } from "./attendance-engine.ts";
import { writeScheduledDailySummary } from "./attendance-summary.ts";
import { createWorkerFirestore } from "./auth.ts";
import {
  BACKUP_STORAGE_UNAVAILABLE_MESSAGE,
  createScheduledBackup,
  resolveBackupStorage,
  writeBackupLastRunStatus,
} from "./backup-store.ts";
import type { WorkerEnvInput } from "./env.ts";
import { isRestoreInProgress } from "./restore-lock.ts";
import { formatSchoolDateKey, loadSchoolSettings } from "./school-data.ts";
import { dispatchPendingWaOutbox, evaluateAndQueueAbsentNotices } from "./whatsapp-store.ts";

/**
 * D-118 (retentionPolicyStatus = "hold_until_policy"):
 * Tugas terjadwal hanya menulis finalisasi sesi masuk, ringkasan harian
 * (`attendanceSummaries`), dan cadangan bulanan ke R2 (`backups/`). Tugas terjadwal
 * DILARANG menghapus dokumen Firestore aktif (siswa, staf, kehadiran, tahun ajaran,
 * atau pengaturan) sebelum kebijakan retensi resmi sekolah ditetapkan.
 */
export async function handleScheduledBackup(
  controller: ScheduledController,
  env: WorkerEnvInput,
  _ctx: ExecutionContext,
): Promise<void> {
  const firestore = createWorkerFirestore(env);
  if (!firestore) {
    const message = "Koneksi data sekolah belum siap. Tugas terjadwal dilewati.";
    console.error(message);
    throw new Error(message);
  }

  const now = new Date(controller.scheduledTime || Date.now());

  if (await isRestoreInProgress(firestore)) {
    return;
  }

  if (controller.cron === ARRIVAL_CLOSE_CRON_UTC) {
    const failures: string[] = [];
    let tickContext: ArrivalCloseTickContext | undefined;
    let autoAlfaWritten = 0;
    let queuedAbsentCount = 0;

    try {
      const finalized = await runArrivalCloseFinalizer({
        firestore,
        now,
        onTickContext: (ctx) => {
          tickContext = ctx;
        },
      });
      autoAlfaWritten = finalized.autoAlfaWritten;
    } catch (error) {
      const message = error instanceof Error ? error.message : "unknown";
      console.error("Finalisasi penutupan sesi masuk gagal diselesaikan.", message);
      failures.push(`finalizer: ${message}`);
    }
    try {
      const absentResult = await evaluateAndQueueAbsentNotices({
        firestore,
        now,
        ...(tickContext ? { preloaded: tickContext } : {}),
      });
      queuedAbsentCount = absentResult.queuedCount;
    } catch (error) {
      const message = error instanceof Error ? error.message : "unknown";
      console.error("Evaluasi notifikasi tidak hadir WhatsApp gagal diselesaikan.", message);
      failures.push(`wa_absent_eval: ${message}`);
    }
    try {
      const maxPerTick = !tickContext
        ? 1
        : autoAlfaWritten > 0 || queuedAbsentCount > 0
          ? 2
          : undefined;
      await dispatchPendingWaOutbox({
        firestore,
        env,
        now,
        ...(tickContext ? { preloaded: tickContext } : {}),
        ...(maxPerTick !== undefined ? { maxPerTick } : {}),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "unknown";
      console.error("Pengiriman antrean WhatsApp gagal diselesaikan.", message);
      failures.push(`wa_dispatch: ${message}`);
    }

    if (failures.length > 0) {
      throw new Error(`Tugas 5 menit selesai dengan kegagalan: ${failures.join("; ")}`);
    }
    return;
  }

  if (controller.cron === SUMMARY_CRON_UTC) {
    try {
      await writeScheduledDailySummary({ firestore, now });
    } catch (error) {
      const message = error instanceof Error ? error.message : "unknown";
      console.error("Ringkasan kehadiran harian gagal diselesaikan.", message);
      throw error;
    }
    return;
  }

  const storage = resolveBackupStorage(env);
  if (!storage) {
    console.error(BACKUP_STORAGE_UNAVAILABLE_MESSAGE);
    throw new Error(BACKUP_STORAGE_UNAVAILABLE_MESSAGE);
  }

  try {
    const settings = await loadSchoolSettings(firestore);
    const schoolDate = formatSchoolDateKey(now, settings.timezone);
    if (!isLastSchoolDayOfMonth(schoolDate)) {
      return;
    }
    // D-118: hanya menulis arsip R2 & memangkas arsip R2 kedaluwarsa, tidak menghapus data Firestore aktif.
    await createScheduledBackup({ firestore, storage, now });
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown";
    console.error("Cadangan bulanan gagal diselesaikan.", message);
    await writeBackupLastRunStatus(storage, {
      ranAt: now.toISOString(),
      trigger: "scheduled",
      status: "failed",
      backupId: null,
      reusedExisting: false,
      error: message.slice(0, 240),
    });
    throw error;
  }
}
