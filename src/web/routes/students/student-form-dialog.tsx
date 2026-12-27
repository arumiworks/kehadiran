import {
  Button,
  Checkbox,
  FileUploaderButton,
  RadioButton,
  RadioButtonGroup,
  Select,
  SelectItem,
  TextInput,
} from "@carbon/react";
import { zodResolver } from "@hookform/resolvers/zod";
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
import { AppModal } from "@/components/app-modal";
import { Notice } from "@/components/notice";
import {
  deleteStudentPhoto,
  STUDENT_PHOTO_ACCEPT,
  StudentPhoto,
  uploadStudentPhoto,
  validateStudentPhotoFile,
} from "@/components/student-photo";
import { toast } from "@/components/toast";
import { apiClient, readApiErrorMessage } from "@/lib/api";

interface StudentFormDialogProps {
  open: boolean;
  onClose: () => void;
  editingStudent: StudentRecord | null;
  classes: readonly ClassSummary[];
  defaultClassId?: string;
  onOpenManageClasses: () => void;
}

export function StudentFormDialog({
  open,
  onClose,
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
        throw new Error(await readApiErrorMessage(response, "Siswa belum ditambahkan. Coba lagi."));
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
        toast.success(`${payload.student.name} sudah ditambahkan.`);
        toast.error(
          error instanceof Error
            ? `${error.message} Buka Ubah untuk mengunggah foto.`
            : "Siswa sudah ditambahkan, tetapi foto belum tersimpan. Buka Ubah untuk mengunggah foto.",
        );
        onClose();
        return;
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["students"] }),
        queryClient.invalidateQueries({ queryKey: ["classes"] }),
      ]);
      toast.success(
        pendingPhotoFile
          ? `${payload.student.name} dan fotonya sudah ditambahkan.`
          : `${payload.student.name} sudah ditambahkan.`,
      );
      onClose();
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
        throw new Error(
          await readApiErrorMessage(response, "Perubahan belum tersimpan. Coba lagi."),
        );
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
      toast.success(`Data ${payload.student.name} sudah disimpan.`);
      onClose();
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
    setPendingPhotoFile(file);
  };

  const { errors } = form.formState;
  const formId = `${baseId}-form`;
  const hasPhoto = pendingPhotoFile !== null || hasStoredPhoto;

  if (classes.length === 0) {
    return (
      <AppModal
        open={open}
        title="Buat kelas dulu"
        onClose={onClose}
        footer={
          <>
            <Button kind="secondary" onClick={onClose}>
              Tutup
            </Button>
            <Button
              onClick={() => {
                onClose();
                onOpenManageClasses();
              }}
            >
              Kelola kelas
            </Button>
          </>
        }
      >
        <p className="type-body">Setiap siswa harus punya kelas, dan sekarang belum ada kelas.</p>
      </AppModal>
    );
  }

  return (
    <AppModal
      open={open}
      title={isEditing ? "Ubah data siswa" : "Tambah siswa"}
      locked={isSubmitting}
      onClose={onClose}
      footer={
        <>
          <Button kind="secondary" disabled={isSubmitting} onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" form={formId} disabled={isSubmitting}>
            {isSubmitting ? "Menyimpan…" : isEditing ? "Simpan perubahan" : "Tambah siswa"}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        onSubmit={form.handleSubmit((values) => {
          if (editingStudent) {
            updateMutation.mutate({ id: editingStudent.id, values });
          } else {
            createMutation.mutate(values);
          }
        })}
        className="space-y-6"
        noValidate
      >
        {formError ? <Notice kind="error" title={formError} /> : null}

        <TextInput
          id={`${baseId}-name`}
          data-modal-primary-focus
          labelText="Nama lengkap"
          invalid={Boolean(errors.name)}
          invalidText={errors.name?.message}
          {...form.register("name")}
        />
        <TextInput
          id={`${baseId}-nisn`}
          labelText="NISN"
          helperText="10 angka, termasuk nol di depan"
          inputMode="numeric"
          maxLength={10}
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          invalid={Boolean(errors.nisn)}
          invalidText={errors.nisn?.message}
          {...form.register("nisn")}
        />
        <TextInput
          id={`${baseId}-nis`}
          labelText="NIS (opsional)"
          maxLength={32}
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          invalid={Boolean(errors.nis)}
          invalidText={errors.nis?.message}
          {...form.register("nis")}
        />
        <Select
          id={`${baseId}-class`}
          labelText="Kelas"
          invalid={Boolean(errors.classId)}
          invalidText={errors.classId?.message}
          {...form.register("classId")}
        >
          {classes.map((cls) => (
            <SelectItem key={cls.id} value={cls.id} text={cls.name} />
          ))}
        </Select>
        <Controller
          control={form.control}
          name="gender"
          render={({ field }) => (
            <RadioButtonGroup
              name={`${baseId}-gender`}
              legendText="Jenis kelamin"
              valueSelected={field.value}
              onChange={(value) => field.onChange(value)}
            >
              {STUDENT_GENDERS.map((gender) => (
                <RadioButton
                  key={gender}
                  id={`${baseId}-gender-${gender}`}
                  value={gender}
                  labelText={STUDENT_GENDER_LABELS[gender]}
                />
              ))}
            </RadioButtonGroup>
          )}
        />
        <TextInput
          id={`${baseId}-birth`}
          type="date"
          labelText="Tanggal lahir (opsional)"
          invalid={Boolean(errors.birthDate)}
          invalidText={errors.birthDate?.message}
          {...form.register("birthDate")}
        />

        <fieldset className="space-y-2">
          <legend className="type-help text-muted-foreground">Foto (opsional)</legend>
          <div className="flex items-start gap-4">
            <StudentPhoto
              studentId={editingStudent?.id ?? "baru"}
              name={form.watch("name") || "Siswa"}
              photoUpdatedAt={hasStoredPhoto ? editingStudent?.photoUpdatedAt : null}
              previewUrl={pendingPhotoPreview}
              size="form"
            />
            <div className="space-y-2">
              <div className="flex flex-wrap gap-2">
                <FileUploaderButton
                  accept={STUDENT_PHOTO_ACCEPT.split(",")}
                  buttonKind="tertiary"
                  size="md"
                  disableLabelChanges
                  labelText={hasPhoto ? "Ganti foto" : "Pilih foto"}
                  disabled={isSubmitting}
                  onChange={(event) => handlePhotoFile(event.target.files?.[0])}
                />
                {hasPhoto ? (
                  <Button
                    kind="danger--ghost"
                    size="md"
                    disabled={isSubmitting}
                    onClick={() => {
                      setPendingPhotoFile(null);
                      setRemovePhoto(Boolean(editingStudent?.photoUpdatedAt));
                      setPhotoError(null);
                    }}
                  >
                    Hapus foto
                  </Button>
                ) : null}
              </div>
              <p className="type-help text-muted-foreground">
                {removePhoto
                  ? "Foto dihapus setelah Anda menyimpan perubahan."
                  : "PNG, JPEG, atau WebP. Ukuran paling besar 2 MB."}
              </p>
              {photoError ? (
                <p role="alert" className="type-help text-status-reject">
                  {photoError}
                </p>
              ) : null}
            </div>
          </div>
        </fieldset>

        <Controller
          control={form.control}
          name="active"
          render={({ field }) => (
            <Checkbox
              id={`${baseId}-active`}
              labelText="Siswa aktif"
              checked={Boolean(field.value)}
              onChange={(_event, { checked }) => field.onChange(checked)}
            />
          )}
        />
      </form>
    </AppModal>
  );
}
