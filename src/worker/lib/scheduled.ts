import { SUMMARY_CRON_UTC } from "../../shared/dashboard.ts";
import { isLastSchoolDayOfMonth } from "../../shared/domain.ts";
import { writeScheduledDailySummary } from "./attendance-summary.ts";
import { createWorkerFirestore } from "./auth.ts";
import {
  BACKUP_STORAGE_UNAVAILABLE_MESSAGE,
  createScheduledBackup,
  resolveBackupStorage,
} from "./backup-store.ts";
import type { WorkerEnvInput } from "./env.ts";
import { formatSchoolDateKey, loadSchoolSettings } from "./school-data.ts";

export async function handleScheduledBackup(
  controller: ScheduledController,
  env: WorkerEnvInput,
  _ctx: ExecutionContext,
): Promise<void> {
  const firestore = createWorkerFirestore(env);
  if (!firestore) {
    console.error("Koneksi data sekolah belum siap. Tugas terjadwal dilewati.");
    return;
  }

  const now = new Date(controller.scheduledTime || Date.now());

  if (controller.cron === SUMMARY_CRON_UTC) {
    try {
      await writeScheduledDailySummary({ firestore, now });
    } catch (error) {
      const message = error instanceof Error ? error.message : "unknown";
      console.error("Ringkasan kehadiran harian gagal diselesaikan.", message);
    }
    return;
  }

  const storage = resolveBackupStorage(env);
  if (!storage) {
    console.error(BACKUP_STORAGE_UNAVAILABLE_MESSAGE);
    return;
  }

  try {
    const settings = await loadSchoolSettings(firestore);
    const schoolDate = formatSchoolDateKey(now, settings.timezone);
    if (!isLastSchoolDayOfMonth(schoolDate)) {
      return;
    }
    await createScheduledBackup({ firestore, storage, now });
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown";
    console.error("Cadangan bulanan gagal diselesaikan.", message);
  }
}
