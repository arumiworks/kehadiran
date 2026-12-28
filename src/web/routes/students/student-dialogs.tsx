import type { ClassSummary, StudentRecord } from "@shared/students";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useEffect, useId, useState } from "react";
import { AppModal } from "@/components/app-modal";
import { SelectField } from "@/components/form-fields";
import { Notice } from "@/components/notice";
import { toast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { apiClient, readApiErrorMessage } from "@/lib/api";
import {
  downloadStudentQrPdfSheet,
  downloadStudentQrPngOrZip,
  fetchAllActiveStudentsForClass,
  type QrCardSchoolIdentity,
} from "@/lib/student-qr-cards";

export function DeleteStudentDialog({
  student,
  onClose,
  onDeleted,
}: {
  student: StudentRecord | null;
  onClose: () => void;
  onDeleted: (deletedId: string) => void;
}) {
  const queryClient = useQueryClient();
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (student) {
      setErrorMessage(null);
    }
  }, [student]);

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const response = await apiClient.api.students[":id"].$delete({
        param: { id },
      });
      if (!response.ok) {
        throw new Error(await readApiErrorMessage(response, "Siswa belum terhapus. Coba lagi."));
      }
      return response.json();
    },
    onSuccess: async (_data, deletedId) => {
      setErrorMessage(null);
      onDeleted(deletedId);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["students"] }),
        queryClient.invalidateQueries({ queryKey: ["classes"] }),
      ]);
      toast.success("Data siswa sudah dihapus.");
      onClose();
    },
    onError: (error) => {
      setErrorMessage(error.message);
    },
  });

  return (
    <AppModal
      open={student !== null}
      title={`Hapus ${student?.name ?? "siswa"}?`}
      danger
      locked={deleteMutation.isPending}
      onClose={onClose}
      footer={
        <>
          <Button variant="outline" disabled={deleteMutation.isPending} onClick={onClose}>
            Batal
          </Button>
          <Button
            variant="destructive"
            disabled={deleteMutation.isPending}
            onClick={() => {
              if (student) {
                deleteMutation.mutate(student.id);
              }
            }}
          >
            {deleteMutation.isPending ? "Menghapus…" : "Hapus siswa"}
          </Button>
        </>
      }
    >
      {errorMessage ? <Notice kind="error" title={errorMessage} /> : null}
      <p className="type-body">
        Data siswa kelas {student?.className} dengan NISN {student?.nisn} akan hilang dan tidak bisa
        dikembalikan.
      </p>
    </AppModal>
  );
}

export function MoveStudentsDialog({
  open,
  onClose,
  selectedIds,
  classes,
  onMoved,
}: {
  open: boolean;
  onClose: () => void;
  selectedIds: readonly string[];
  classes: readonly ClassSummary[];
  onMoved: () => void;
}) {
  const queryClient = useQueryClient();
  const baseId = useId();
  const [targetClassId, setTargetClassId] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setErrorMessage(null);
      setTargetClassId((prev) =>
        prev && classes.some((cls) => cls.id === prev) ? prev : (classes[0]?.id ?? ""),
      );
    }
  }, [open, classes]);

  const moveMutation = useMutation({
    mutationFn: async (destinationId: string) => {
      const response = await apiClient.api.students.move.$post({
        json: {
          studentIds: [...selectedIds],
          targetClassId: destinationId,
        },
      });
      if (!response.ok) {
        throw new Error(await readApiErrorMessage(response, "Siswa belum dipindahkan. Coba lagi."));
      }
      return response.json();
    },
    onSuccess: async (payload) => {
      setErrorMessage(null);
      onMoved();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["students"] }),
        queryClient.invalidateQueries({ queryKey: ["classes"] }),
      ]);
      toast.success(
        `${payload.movedCount} siswa dipindahkan ke kelas ${payload.targetClass.name}.`,
      );
      onClose();
    },
    onError: (error) => {
      setErrorMessage(error.message);
    },
  });

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!targetClassId) {
      setErrorMessage("Pilih kelas tujuan.");
      return;
    }
    moveMutation.mutate(targetClassId);
  }

  const formId = `${baseId}-form`;

  return (
    <AppModal
      open={open}
      title={`Pindahkan ${selectedIds.length} siswa`}
      locked={moveMutation.isPending}
      onClose={onClose}
      footer={
        <>
          <Button variant="outline" disabled={moveMutation.isPending} onClick={onClose}>
            Batal
          </Button>
          <Button
            type="submit"
            form={formId}
            disabled={moveMutation.isPending || classes.length === 0 || selectedIds.length === 0}
          >
            {moveMutation.isPending ? "Memindahkan…" : "Pindahkan siswa"}
          </Button>
        </>
      }
    >
      {errorMessage ? <Notice kind="error" title={errorMessage} /> : null}
      <form id={formId} onSubmit={handleSubmit}>
        <SelectField
          id={`${baseId}-target-class`}
          data-modal-primary-focus
          name="targetClassId"
          label="Kelas tujuan"
          helperText="Catatan kehadiran lama tetap memakai kelas asal."
          value={targetClassId}
          onChange={(event) => setTargetClassId(event.target.value)}
        >
          {classes.map((cls) => (
            <option key={cls.id} value={cls.id}>
              {cls.name}
            </option>
          ))}
        </SelectField>
      </form>
    </AppModal>
  );
}

export function QrCardsDialog({
  open,
  onClose,
  classes,
  selectedStudents,
  defaultClassId,
  school,
}: {
  open: boolean;
  onClose: () => void;
  classes: readonly ClassSummary[];
  selectedStudents: readonly StudentRecord[];
  defaultClassId?: string;
  school: QrCardSchoolIdentity;
}) {
  const baseId = useId();
  const [scope, setScope] = useState<"class" | "selected">("class");
  const [classId, setClassId] = useState("");
  const [busyMode, setBusyMode] = useState<"pdf" | "png" | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    setErrorMessage(null);
    const preferredClassId =
      defaultClassId && classes.some((cls) => cls.id === defaultClassId)
        ? defaultClassId
        : (classes[0]?.id ?? "");
    setClassId(preferredClassId);
    setScope(selectedStudents.length > 0 ? "selected" : "class");
  }, [open, classes, defaultClassId, selectedStudents.length]);

  const selectedClass = classes.find((cls) => cls.id === classId) ?? null;

  async function handleGenerate(format: "pdf" | "png") {
    setErrorMessage(null);
    setBusyMode(format);
    try {
      let targetStudents: readonly StudentRecord[] = [];
      let label = school.academicYear;

      if (scope === "selected") {
        if (selectedStudents.length === 0) {
          throw new Error("Pilih siswa di tabel dulu.");
        }
        targetStudents = selectedStudents;
        label = `terpilih-${selectedStudents.length}-siswa`;
      } else {
        if (!classId || !selectedClass) {
          throw new Error("Pilih kelas.");
        }
        const fetched = await fetchAllActiveStudentsForClass(classId);
        if (fetched.length === 0) {
          throw new Error(`Belum ada siswa aktif di kelas ${selectedClass.name}.`);
        }
        targetStudents = fetched;
        label = `kelas-${selectedClass.name}`;
      }

      if (format === "pdf") {
        const res = await downloadStudentQrPdfSheet({
          students: targetStudents,
          school,
          documentLabel: label,
        });
        toast.success(
          `PDF berisi ${res.count} kartu dalam ${res.pageCount} halaman A4 sudah diunduh.`,
        );
      } else {
        const res = await downloadStudentQrPngOrZip({
          students: targetStudents,
          school,
          archiveLabel: label,
        });
        toast.success(
          res.format === "png"
            ? "Kartu QR sudah diunduh."
            : `ZIP berisi ${res.count} kartu QR sudah diunduh.`,
        );
      }
      onClose();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Kartu QR gagal dibuat. Coba lagi.");
    } finally {
      setBusyMode(null);
    }
  }

  const disabled = busyMode !== null || (scope === "class" && classes.length === 0);

  return (
    <AppModal
      open={open}
      title="Cetak kartu QR"
      locked={busyMode !== null}
      onClose={onClose}
      footer={
        <>
          <Button variant="outline" disabled={disabled} onClick={() => void handleGenerate("png")}>
            {busyMode === "png" ? "Menyusun PNG…" : "Unduh PNG"}
          </Button>
          <Button disabled={disabled} onClick={() => void handleGenerate("pdf")}>
            {busyMode === "pdf" ? "Menyusun PDF…" : "Unduh PDF A4"}
          </Button>
        </>
      }
    >
      {errorMessage ? <Notice kind="error" title={errorMessage} /> : null}

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium leading-none text-foreground">Kartu untuk</legend>
        <RadioGroup
          value={scope}
          onValueChange={(value) => setScope(value === "selected" ? "selected" : "class")}
          className="gap-2.5 pt-1"
        >
          <div className="flex min-h-9 items-center gap-2">
            <RadioGroupItem id={`${baseId}-scope-class`} value="class" />
            <Label htmlFor={`${baseId}-scope-class`} className="cursor-pointer font-normal">
              Semua siswa aktif di satu kelas
            </Label>
          </div>
          <div className="flex min-h-9 items-center gap-2">
            <RadioGroupItem
              id={`${baseId}-scope-selected`}
              value="selected"
              disabled={selectedStudents.length === 0}
            />
            <Label
              htmlFor={`${baseId}-scope-selected`}
              className={
                selectedStudents.length === 0
                  ? "cursor-not-allowed font-normal opacity-60"
                  : "cursor-pointer font-normal"
              }
            >
              Siswa yang dipilih di tabel ({selectedStudents.length})
            </Label>
          </div>
        </RadioGroup>
      </fieldset>

      {scope === "class" ? (
        <SelectField
          id={`${baseId}-qr-class`}
          name="classId"
          label="Kelas"
          value={classId}
          disabled={classes.length === 0}
          onChange={(event) => setClassId(event.target.value)}
        >
          {classes.length === 0 ? <option value="">Belum ada kelas</option> : null}
          {classes.map((cls) => (
            <option key={cls.id} value={cls.id}>
              {cls.name} ({cls.activeStudentCount} siswa aktif)
            </option>
          ))}
        </SelectField>
      ) : null}
    </AppModal>
  );
}
