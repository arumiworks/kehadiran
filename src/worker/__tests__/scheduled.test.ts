import { beforeEach, describe, expect, it, vi } from "vitest";
import { ARRIVAL_CLOSE_CRON_UTC, SUMMARY_CRON_UTC } from "../../shared/dashboard.ts";
import { BACKUP_CRON_UTC } from "../../shared/domain.ts";

const mocks = vi.hoisted(() => ({
  createWorkerFirestore: vi.fn(),
  runArrivalCloseFinalizer: vi.fn(),
  evaluateAndQueueAbsentNotices: vi.fn(),
  dispatchPendingWaOutbox: vi.fn(),
  writeScheduledDailySummary: vi.fn(),
  isRestoreInProgress: vi.fn(),
  loadSchoolSettings: vi.fn(),
  createScheduledBackup: vi.fn(),
  writeBackupLastRunStatus: vi.fn(),
  resolveBackupStorage: vi.fn(),
}));

vi.mock("../lib/auth.ts", () => ({
  createWorkerFirestore: mocks.createWorkerFirestore,
}));
vi.mock("../lib/attendance-engine.ts", () => ({
  runArrivalCloseFinalizer: mocks.runArrivalCloseFinalizer,
}));
vi.mock("../lib/attendance-summary.ts", () => ({
  writeScheduledDailySummary: mocks.writeScheduledDailySummary,
}));
vi.mock("../lib/restore-lock.ts", () => ({
  isRestoreInProgress: mocks.isRestoreInProgress,
}));
vi.mock("../lib/school-data.ts", async () => {
  const actual =
    await vi.importActual<typeof import("../lib/school-data.ts")>("../lib/school-data.ts");
  return {
    ...actual,
    loadSchoolSettings: mocks.loadSchoolSettings,
  };
});
vi.mock("../lib/backup-store.ts", () => ({
  BACKUP_STORAGE_UNAVAILABLE_MESSAGE: "Penyimpanan berkas sekolah belum siap.",
  createScheduledBackup: mocks.createScheduledBackup,
  resolveBackupStorage: mocks.resolveBackupStorage,
  writeBackupLastRunStatus: mocks.writeBackupLastRunStatus,
}));
vi.mock("../lib/whatsapp-store.ts", () => ({
  evaluateAndQueueAbsentNotices: mocks.evaluateAndQueueAbsentNotices,
  dispatchPendingWaOutbox: mocks.dispatchPendingWaOutbox,
}));

import { handleScheduledBackup } from "../lib/scheduled.ts";

describe("scheduled cron failure propagation & last backup status (PR 2)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createWorkerFirestore.mockReturnValue({});
    mocks.isRestoreInProgress.mockResolvedValue(false);
    mocks.loadSchoolSettings.mockResolvedValue({ timezone: "Asia/Jakarta" });
    mocks.resolveBackupStorage.mockReturnValue({ get: vi.fn(), put: vi.fn() });
    mocks.runArrivalCloseFinalizer.mockResolvedValue({
      finalized: true,
      autoAlfaWritten: 0,
      leaveWritten: 0,
    });
    mocks.evaluateAndQueueAbsentNotices.mockResolvedValue({
      outcome: "disabled",
      holdCreated: false,
      queuedCount: 0,
    });
    mocks.dispatchPendingWaOutbox.mockResolvedValue({
      processed: 0,
      sent: 0,
      retried: 0,
      failed: 0,
      expired: 0,
    });
    mocks.writeScheduledDailySummary.mockResolvedValue(undefined);
    mocks.createScheduledBackup.mockResolvedValue({
      backup: { id: "bulanan-2026-12" },
      reusedExisting: false,
    });
    mocks.writeBackupLastRunStatus.mockResolvedValue(undefined);
  });

  it("runs all three 5-minute steps even when step 1 fails, then throws so Cloudflare records failure", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.runArrivalCloseFinalizer.mockRejectedValueOnce(new Error("finalizer boom"));

    await expect(
      handleScheduledBackup(
        {
          cron: ARRIVAL_CLOSE_CRON_UTC,
          scheduledTime: Date.parse("2026-12-31T03:00:00.000Z"),
        } as ScheduledController,
        {},
        {} as ExecutionContext,
      ),
    ).rejects.toThrow(/finalizer boom/);

    expect(mocks.runArrivalCloseFinalizer).toHaveBeenCalledTimes(1);
    expect(mocks.evaluateAndQueueAbsentNotices).toHaveBeenCalledTimes(1);
    expect(mocks.dispatchPendingWaOutbox).toHaveBeenCalledTimes(1);
    errorSpy.mockRestore();
  });

  it("throws when summary cron fails", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.writeScheduledDailySummary.mockRejectedValueOnce(new Error("summary boom"));

    await expect(
      handleScheduledBackup(
        {
          cron: SUMMARY_CRON_UTC,
          scheduledTime: Date.parse("2026-12-31T10:00:00.000Z"),
        } as ScheduledController,
        {},
        {} as ExecutionContext,
      ),
    ).rejects.toThrow("summary boom");
    errorSpy.mockRestore();
  });

  it("records failed status and throws when monthly backup fails", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const fakeStorage = { get: vi.fn(), put: vi.fn() };
    mocks.resolveBackupStorage.mockReturnValue(fakeStorage);
    mocks.createScheduledBackup.mockRejectedValueOnce(new Error("r2 write failed"));

    // 2026-12-31 22:00 WIB (15:00 UTC) is the last day of December
    const scheduledTime = Date.parse("2026-12-31T15:00:00.000Z");
    await expect(
      handleScheduledBackup(
        {
          cron: BACKUP_CRON_UTC,
          scheduledTime,
        } as ScheduledController,
        {},
        {} as ExecutionContext,
      ),
    ).rejects.toThrow("r2 write failed");

    expect(mocks.writeBackupLastRunStatus).toHaveBeenCalledWith(fakeStorage, {
      ranAt: new Date(scheduledTime).toISOString(),
      trigger: "scheduled",
      status: "failed",
      backupId: null,
      reusedExisting: false,
      error: "r2 write failed",
    });
    errorSpy.mockRestore();
  });

  it("throws when backup storage is unavailable", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.resolveBackupStorage.mockReturnValue(null);

    await expect(
      handleScheduledBackup(
        {
          cron: BACKUP_CRON_UTC,
          scheduledTime: Date.parse("2026-12-31T15:00:00.000Z"),
        } as ScheduledController,
        {},
        {} as ExecutionContext,
      ),
    ).rejects.toThrow(/Penyimpanan berkas sekolah/);
    errorSpy.mockRestore();
  });

  it("exits early with zero downstream calls on all three crons when restore lock is active", async () => {
    mocks.isRestoreInProgress.mockResolvedValue(true);

    for (const cron of [ARRIVAL_CLOSE_CRON_UTC, SUMMARY_CRON_UTC, BACKUP_CRON_UTC]) {
      await handleScheduledBackup(
        {
          cron,
          scheduledTime: Date.parse("2026-12-31T15:00:00.000Z"),
        } as ScheduledController,
        {},
        {} as ExecutionContext,
      );
    }

    expect(mocks.runArrivalCloseFinalizer).not.toHaveBeenCalled();
    expect(mocks.evaluateAndQueueAbsentNotices).not.toHaveBeenCalled();
    expect(mocks.dispatchPendingWaOutbox).not.toHaveBeenCalled();
    expect(mocks.writeScheduledDailySummary).not.toHaveBeenCalled();
    expect(mocks.createScheduledBackup).not.toHaveBeenCalled();
  });
});
