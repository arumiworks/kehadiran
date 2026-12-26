import { zodResolver } from "@hookform/resolvers/zod";
import { AlertCircleIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  type ClassSummary,
  type CreateStudentInput,
  CreateStudentInputSchema,
  STUDENT_GENDER_LABELS,
  STUDENT_GENDERS,
  type StudentRecord,
} from "@shared/students";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import {
  deleteStudentPhoto,
  STUDENT_PHOTO_ACCEPT,
  StudentPhoto,
  uploadStudentPhoto,
  validateStudentPhotoFile,
} from "@/components/student-photo";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiClient, readApiErrorMessage } from "@/lib/api";

interface StudentFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editingStudent: StudentRecord | null;
  classes: readonly ClassSummary[];
  defaultClassId?: string;
  onOpenManageClasses?: () => void;
}

export function StudentFormDialog({
  open,
  onOpenChange,
  editingStudent,
  classes,
  defaultClassId,
  onOpenManageClasses,
}: StudentFormDialogProps) {
  const queryClient = useQueryClient();
  const baseId = useId();
  const [formError, setFormError] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [pendingPhotoFile, setPendingPhotoFile] = useState<File | null>(null);
  const [pendingPhotoPreview, setPendingPhotoPreview] = useState<string | null>(null);
  const [removePhoto, setRemovePhoto] = useState(false);
  const [confirmRemovePhoto, setConfirmRemovePhoto] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const isEditing = Boolean(editingStudent);
  const hasStoredPhoto = Boolean(editingStudent?.photoUpdatedAt) && !removePhoto;

  const fallbackClassId =
    defaultClassId && classes.some((cls) => cls.id === defaultClassId)
      ? defaultClassId
      : (classes[0]?.id ?? "");

  const form = useForm<CreateStudentInput>({
    resolver: zodResolver(CreateStudentInputSchema),
    mode: "onBlur",
    defaultValues: {
      nisn: "",
      nis: "",
      name: "",
      gender: "L",
      birthDate: "",
      classId: fallbackClassId,
      active: true,
    },
  });

  useEffect(() => {
    if (!pendingPhotoFile) {
      setPendingPhotoPreview(null);
      return;
    }
    const objectUrl = URL.createObjectURL(pendingPhotoFile);
    setPendingPhotoPreview(objectUrl);
    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [pendingPhotoFile]);

  useEffect(() => {
    if (!open) {
      return;
    }
    setFormError(null);
    setPhotoError(null);
    setPendingPhotoFile(null);
    setRemovePhoto(false);
    setConfirmRemovePhoto(false);
    setPhotoBusy(false);
    if (editingStudent) {
      form.reset({
        nisn: editingStudent.nisn,
        nis: editingStudent.nis ?? "",
        name: editingStudent.name,
        gender: editingStudent.gender,
        birthDate: editingStudent.birthDate ?? "",
        classId: editingStudent.classId,
        active: editingStudent.active,
      });
    } else {
      form.reset({
        nisn: "",
        nis: "",
        name: "",
        gender: "L",
        birthDate: "",
        classId: fallbackClassId,
        active: true,
      });
    }
  }, [open, editingStudent, fallbackClassId, form]);

  const createMutation = useMutation({
    mutationFn: async (values: CreateStudentInput) => {
      const response = await apiClient.api.students.$post({
        json: {
          ...values,
          nis: values.nis && values.nis.trim().length > 0 ? values.nis.trim() : null,
          birthDate:
            values.birthDate && values.birthDate.trim().length > 0 ? values.birthDate.trim() : null,
        },
      });
      if (!response.ok) {
        throw new Error(await readApiErrorMessage(response, "Gagal menambahkan data siswa."));
      }
      return response.json();
    },
    onSuccess: async (payload) => {
      setFormError(null);
      try {
        await applyPhotoChange(payload.student.id);
      } catch (error) {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ["students"] }),
          queryClient.invalidateQueries({ queryKey: ["classes"] }),
        ]);
        toast.success(`Siswa ${payload.student.name} berhasil ditambahkan.`);
        toast.error(
          error instanceof Error
            ? `${error.message} Buka Ubah untuk mengunggah foto.`
            : "Siswa sudah ditambahkan, tetapi foto belum tersimpan. Buka Ubah untuk mengunggah foto.",
        );
        onOpenChange(false);
        return;
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["students"] }),
        queryClient.invalidateQueries({ queryKey: ["classes"] }),
      ]);
      toast.success(
        pendingPhotoFile
          ? `Siswa ${payload.student.name} dan fotonya berhasil ditambahkan.`
          : `Siswa ${payload.student.name} berhasil ditambahkan.`,
      );
      onOpenChange(false);
    },
    onError: (error) => {
      setFormError(error.message);
    },
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, values }: { id: string; values: CreateStudentInput }) => {
      const response = await apiClient.api.students[":id"].$patch({
        param: { id },
        json: {
          nisn: values.nisn,
          nis: values.nis && values.nis.trim().length > 0 ? values.nis.trim() : null,
          name: values.name,
          gender: values.gender,
          birthDate:
            values.birthDate && values.birthDate.trim().length > 0 ? values.birthDate.trim() : null,
          classId: values.classId,
          active: values.active,
        },
      });
      if (!response.ok) {
        throw new Error(await readApiErrorMessage(response, "Gagal menyimpan perubahan siswa."));
      }
      return response.json();
    },
    onSuccess: async (payload) => {
      setFormError(null);
      try {
        await applyPhotoChange(payload.student.id);
      } catch (error) {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ["students"] }),
          queryClient.invalidateQueries({ queryKey: ["classes"] }),
        ]);
        setFormError(
          error instanceof Error
            ? `Data siswa tersimpan, tetapi foto belum berubah. ${error.message}`
            : "Data siswa tersimpan, tetapi foto belum berubah. Coba lagi.",
        );
        return;
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["students"] }),
        queryClient.invalidateQueries({ queryKey: ["classes"] }),
      ]);
      toast.success(`Perubahan data ${payload.student.name} berhasil disimpan.`);
      onOpenChange(false);
    },
    onError: (error) => {
      setFormError(error.message);
    },
  });

  const isSubmitting = createMutation.isPending || updateMutation.isPending || photoBusy;

  const applyPhotoChange = async (studentId: string) => {
    if (pendingPhotoFile) {
      setPhotoBusy(true);
      try {
        await uploadStudentPhoto(studentId, pendingPhotoFile);
      } finally {
        setPhotoBusy(false);
      }
      return;
    }
    if (removePhoto && editingStudent?.photoUpdatedAt) {
      setPhotoBusy(true);
      try {
        await deleteStudentPhoto(studentId);
      } finally {
        setPhotoBusy(false);
      }
    }
  };

  const handlePhotoFile = (file: File | undefined) => {
    if (!file) {
      return;
    }
    const validationError = validateStudentPhotoFile(file);
    if (validationError) {
      setPhotoError(validationError);
      return;
    }
    setPhotoError(null);
    setRemovePhoto(false);
    setConfirmRemovePhoto(false);
    setPendingPhotoFile(file);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setFormError(null);
        }
        onOpenChange(next);
      }}
    >
      <DialogContent className="w-[min(calc(100dvw-2rem),36rem)]">
        <DialogHeader>
          <DialogTitle>{isEditing ? "Ubah data siswa" : "Tambah siswa"}</DialogTitle>
          <DialogDescription>
            {isEditing
              ? "Perbarui identitas siswa, kelas aktif, atau NISN. Mengubah NISN akan memperbarui indeks pencarian QR secara otomatis."
              : "Masukkan NISN 10 digit sesuai data pokok pendidikan. Angka nol di depan disimpan utuh."}
          </DialogDescription>
        </DialogHeader>

        {formError && (
          <div
            role="alert"
            className="mb-4 flex items-start gap-2 rounded-lg border border-rose-700/25 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-900"
          >
            <HugeiconsIcon
              icon={AlertCircleIcon}
              size={16}
              strokeWidth={2}
              aria-hidden="true"
              className="mt-0.5 shrink-0"
            />
            <span>{formError}</span>
          </div>
        )}

        {classes.length === 0 ? (
          <div className="space-y-4 rounded-xl border border-border bg-surface-subtle p-4 text-sm text-foreground">
            <p>
              Belum ada kelas terdaftar pada tahun ajaran aktif. Buat minimal satu kelas terlebih
              dahulu sebelum menambahkan siswa secara manual.
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" className="min-h-11" onClick={() => onOpenChange(false)}>
                Tutup
              </Button>
              {onOpenManageClasses && (
                <Button
                  className="min-h-11"
                  onClick={() => {
                    onOpenChange(false);
                    onOpenManageClasses();
                  }}
                >
                  Buka kelola kelas
                </Button>
              )}
            </div>
          </div>
        ) : (
          <form
            onSubmit={form.handleSubmit((values) => {
              if (editingStudent) {
                updateMutation.mutate({ id: editingStudent.id, values });
              } else {
                createMutation.mutate(values);
              }
            })}
            className="space-y-4"
            noValidate
          >
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={`${baseId}-nisn`}>NISN (10 digit)</Label>
                <Input
                  id={`${baseId}-nisn`}
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]{10}"
                  maxLength={10}
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="0091234561"
                  className="font-mono tabular-nums"
                  aria-describedby={`${baseId}-nisn-hint`}
                  aria-invalid={Boolean(form.formState.errors.nisn)}
                  {...form.register("nisn")}
                />
                <p id={`${baseId}-nisn-hint`} className="text-xs text-muted-foreground">
                  Tepat 10 angka; nol di depan tetap aman.
                </p>
                {form.formState.errors.nisn && (
                  <p className="text-xs text-rose-800">{form.formState.errors.nisn.message}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor={`${baseId}-nis`}>NIS lokal (opsional)</Label>
                <Input
                  id={`${baseId}-nis`}
                  type="text"
                  maxLength={32}
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="Contoh: 2607001"
                  className="tabular-nums"
                  aria-invalid={Boolean(form.formState.errors.nis)}
                  {...form.register("nis")}
                />
                {form.formState.errors.nis && (
                  <p className="text-xs text-rose-800">{form.formState.errors.nis.message}</p>
                )}
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor={`${baseId}-name`}>Nama lengkap siswa</Label>
              <Input
                id={`${baseId}-name`}
                placeholder="Contoh: Aisyah Putri Ramadhani"
                aria-invalid={Boolean(form.formState.errors.name)}
                {...form.register("name")}
              />
              {form.formState.errors.name && (
                <p className="text-xs text-rose-800">{form.formState.errors.name.message}</p>
              )}
            </div>

            <div className="space-y-2">
              <div className="space-y-0.5">
                <p className="text-sm font-medium text-foreground">Foto siswa</p>
                <p id={`${baseId}-photo-hint`} className="text-xs text-muted-foreground">
                  Anda dapat mengunggah berkas PNG, JPEG, atau WebP. Ukuran maksimal 2 MB.
                </p>
              </div>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
                <StudentPhoto
                  studentId={editingStudent?.id ?? "baru"}
                  name={form.watch("name") || editingStudent?.name || "Siswa"}
                  photoUpdatedAt={hasStoredPhoto ? editingStudent?.photoUpdatedAt : null}
                  previewUrl={pendingPhotoPreview}
                  size="form"
                />
                <div className="flex min-w-0 flex-1 flex-col gap-2">
                  <div className="flex flex-wrap gap-2">
                    <div className="relative">
                      <input
                        id={`${baseId}-photo`}
                        type="file"
                        accept={STUDENT_PHOTO_ACCEPT}
                        className="peer sr-only"
                        disabled={isSubmitting}
                        aria-describedby={`${baseId}-photo-hint`}
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          event.target.value = "";
                          handlePhotoFile(file);
                        }}
                      />
                      <Label
                        htmlFor={`${baseId}-photo`}
                        className="inline-flex min-h-11 cursor-pointer items-center rounded-lg border border-border bg-surface px-3.5 text-sm font-medium text-foreground transition-colors hover:bg-muted/70 peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-disabled:cursor-not-allowed peer-disabled:opacity-50"
                      >
                        {pendingPhotoFile || hasStoredPhoto ? "Ganti foto" : "Pilih foto"}
                      </Label>
                    </div>
                    {(pendingPhotoFile || hasStoredPhoto) && !confirmRemovePhoto && (
                      <Button
                        type="button"
                        variant="ghost"
                        className="min-h-11 text-rose-800 hover:bg-rose-50 hover:text-rose-900"
                        disabled={isSubmitting}
                        onClick={() => {
                          if (!editingStudent?.photoUpdatedAt) {
                            setPendingPhotoFile(null);
                            setPhotoError(null);
                            return;
                          }
                          setConfirmRemovePhoto(true);
                        }}
                      >
                        Hapus foto
                      </Button>
                    )}
                  </div>
                  {confirmRemovePhoto && (
                    <div className="space-y-2">
                      <p className="text-sm text-foreground">
                        Hapus foto siswa ini? Foto tidak tampil lagi sampai Anda mengunggah yang
                        baru.
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          className="min-h-11"
                          onClick={() => setConfirmRemovePhoto(false)}
                        >
                          Batal hapus
                        </Button>
                        <Button
                          type="button"
                          className="min-h-11 bg-rose-800 text-white hover:bg-rose-900"
                          onClick={() => {
                            setPendingPhotoFile(null);
                            setRemovePhoto(Boolean(editingStudent?.photoUpdatedAt));
                            setConfirmRemovePhoto(false);
                            setPhotoError(null);
                          }}
                        >
                          Ya, hapus foto
                        </Button>
                      </div>
                    </div>
                  )}
                  {pendingPhotoFile && (
                    <p className="text-xs text-muted-foreground">
                      Foto baru tersimpan setelah Anda menekan{" "}
                      {isEditing ? "Simpan perubahan" : "Tambah siswa"}.
                    </p>
                  )}
                  {photoError && (
                    <p role="alert" className="text-xs text-rose-800">
                      {photoError}
                    </p>
                  )}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={`${baseId}-class`}>Kelas</Label>
                <select
                  id={`${baseId}-class`}
                  aria-invalid={Boolean(form.formState.errors.classId)}
                  className="flex min-h-11 w-full rounded-lg border border-border-strong bg-surface px-3 pr-7 text-base text-foreground outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-ring/30 sm:text-sm"
                  {...form.register("classId")}
                >
                  {classes.map((cls) => (
                    <option key={cls.id} value={cls.id}>
                      Kelas {cls.name}
                    </option>
                  ))}
                </select>
                {form.formState.errors.classId && (
                  <p className="text-xs text-rose-800">{form.formState.errors.classId.message}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor={`${baseId}-birth`}>Tanggal lahir (opsional)</Label>
                <Input
                  id={`${baseId}-birth`}
                  type="date"
                  className="tabular-nums"
                  aria-invalid={Boolean(form.formState.errors.birthDate)}
                  {...form.register("birthDate")}
                />
                {form.formState.errors.birthDate && (
                  <p className="text-xs text-rose-800">{form.formState.errors.birthDate.message}</p>
                )}
              </div>
            </div>

            <Controller
              control={form.control}
              name="gender"
              render={({ field }) => (
                <fieldset className="space-y-1.5">
                  <legend className="text-sm font-medium text-foreground">Jenis kelamin</legend>
                  <div className="grid grid-cols-2 gap-2.5">
                    {STUDENT_GENDERS.map((gender) => {
                      const radioId = `${baseId}-gender-${gender}`;
                      const selected = field.value === gender;
                      return (
                        <label
                          key={gender}
                          htmlFor={radioId}
                          className={`flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg border px-3.5 py-2 text-sm font-medium transition-colors ${
                            selected
                              ? "border-primary bg-surface-subtle text-foreground"
                              : "border-border bg-surface text-foreground hover:bg-muted/60"
                          }`}
                        >
                          <input
                            id={radioId}
                            type="radio"
                            name={field.name}
                            value={gender}
                            checked={selected}
                            onChange={() => field.onChange(gender)}
                            className="size-4 accent-primary"
                          />
                          <span>
                            {STUDENT_GENDER_LABELS[gender]} ({gender})
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              )}
            />

            <Controller
              control={form.control}
              name="active"
              render={({ field }) => (
                <div className="flex min-h-11 items-center gap-2.5 pt-1">
                  <Checkbox
                    id={`${baseId}-active`}
                    checked={field.value}
                    onCheckedChange={(checked) => field.onChange(checked === true)}
                  />
                  <Label htmlFor={`${baseId}-active`} className="cursor-pointer font-normal">
                    Siswa aktif terdaftar pada tahun ajaran berjalan
                  </Label>
                </div>
              )}
            />

            <div className="flex justify-end gap-2 border-t border-border pt-4">
              <Button
                type="button"
                variant="outline"
                className="min-h-11"
                onClick={() => onOpenChange(false)}
              >
                Batal
              </Button>
              <Button type="submit" className="min-h-11" disabled={isSubmitting}>
                {isSubmitting ? "Menyimpan…" : isEditing ? "Simpan perubahan" : "Tambah siswa"}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
