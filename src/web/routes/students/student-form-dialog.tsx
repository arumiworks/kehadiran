import { zodResolver } from "@hookform/resolvers/zod";
import {
  type ClassSummary,
  type CreateStudentInput,
  CreateStudentInputSchema,
  parseOptionalParentWhatsapp,
  STUDENT_GENDER_LABELS,
  STUDENT_GENDERS,
  type StudentRecord,
} from "@shared/students";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useState } from "react";
import { Controller, type Resolver, useForm } from "react-hook-form";
import { AppModal } from "@/components/app-modal";
import {
  CheckboxField,
  FilePickerButton,
  SelectField,
  TextareaField,
  TextField,
} from "@/components/form-fields";
import { Notice } from "@/components/notice";
import {
  deleteStudentPhoto,
  STUDENT_PHOTO_ACCEPT,
  StudentPhoto,
  uploadStudentPhoto,
  validateStudentPhotoFile,
} from "@/components/student-photo";
import { toast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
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
    resolver: zodResolver(CreateStudentInputSchema) as Resolver<CreateStudentInput>,
    mode: "onBlur",
    defaultValues: {
      nisn: "",
      nis: "",
      name: "",
      gender: "L",
      birthDate: "",
      classId: fallbackClassId,
      active: true,
      address: "",
      parentName: "",
      parentWhatsapp: "",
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
        address: editingStudent.address ?? "",
        parentName: editingStudent.parentName ?? "",
        parentWhatsapp: editingStudent.parentWhatsapp ?? "",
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
        address: "",
        parentName: "",
        parentWhatsapp: "",
      });
    }
  }, [open, editingStudent, fallbackClassId, form]);

  const buildStudentPayload = (values: CreateStudentInput) => {
    const parsedWa = parseOptionalParentWhatsapp(values.parentWhatsapp);
    if (!parsedWa.ok) {
      throw new Error(parsedWa.error);
    }
    return {
      nisn: values.nisn,
      nis: values.nis && values.nis.trim().length > 0 ? values.nis.trim() : null,
      name: values.name,
      gender: values.gender,
      birthDate:
        values.birthDate && values.birthDate.trim().length > 0 ? values.birthDate.trim() : null,
      classId: values.classId,
      active: values.active,
      address: values.address && values.address.trim().length > 0 ? values.address.trim() : null,
      parentName:
        values.parentName && values.parentName.trim().length > 0 ? values.parentName.trim() : null,
      parentWhatsapp: parsedWa.value,
    };
  };

  const createMutation = useMutation({
    mutationFn: async (values: CreateStudentInput) => {
      const response = await apiClient.api.students.$post({
        json: buildStudentPayload(values),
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
        json: buildStudentPayload(values),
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
            <Button variant="outline" onClick={onClose}>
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
          <Button variant="outline" disabled={isSubmitting} onClick={onClose}>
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
        className="space-y-5"
        noValidate
      >
        {formError ? <Notice kind="error" title={formError} /> : null}

        <TextField
          id={`${baseId}-name`}
          data-modal-primary-focus
          label="Nama lengkap"
          error={errors.name?.message}
          {...form.register("name")}
        />
        <TextField
          id={`${baseId}-nisn`}
          label="NISN"
          helperText="10 angka, termasuk nol di depan"
          inputMode="numeric"
          maxLength={10}
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          error={errors.nisn?.message}
          {...form.register("nisn")}
        />
        <TextField
          id={`${baseId}-nis`}
          label="NIS (opsional)"
          maxLength={32}
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          error={errors.nis?.message}
          {...form.register("nis")}
        />
        <SelectField
          id={`${baseId}-class`}
          label="Kelas"
          error={errors.classId?.message}
          {...form.register("classId")}
        >
          {classes.map((cls) => (
            <option key={cls.id} value={cls.id}>
              {cls.name}
            </option>
          ))}
        </SelectField>
        <Controller
          control={form.control}
          name="gender"
          render={({ field }) => (
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium leading-none text-foreground">
                Jenis kelamin
              </legend>
              <RadioGroup
                value={field.value}
                onValueChange={(value) => field.onChange(value)}
                className="flex flex-wrap gap-6 pt-1"
              >
                {STUDENT_GENDERS.map((gender) => {
                  const itemId = `${baseId}-gender-${gender}`;
                  return (
                    <div key={gender} className="flex min-h-9 items-center gap-2">
                      <RadioGroupItem id={itemId} value={gender} />
                      <Label htmlFor={itemId} className="cursor-pointer font-normal">
                        {STUDENT_GENDER_LABELS[gender]}
                      </Label>
                    </div>
                  );
                })}
              </RadioGroup>
            </fieldset>
          )}
        />
        <TextField
          id={`${baseId}-birth`}
          type="date"
          label="Tanggal lahir (opsional)"
          error={errors.birthDate?.message}
          {...form.register("birthDate")}
        />
        <TextareaField
          id={`${baseId}-address`}
          label="Alamat (opsional)"
          rows={2}
          maxLength={255}
          error={errors.address?.message}
          {...form.register("address")}
        />
        <TextField
          id={`${baseId}-parent-name`}
          label="Nama orang tua/wali (opsional)"
          maxLength={100}
          error={errors.parentName?.message}
          {...form.register("parentName")}
        />
        <TextField
          id={`${baseId}-parent-wa`}
          label="Nomor WA orang tua/wali (opsional)"
          helperText="Contoh: 081234567890 atau 6281234567890"
          inputMode="tel"
          maxLength={24}
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          error={errors.parentWhatsapp?.message}
          {...form.register("parentWhatsapp")}
        />

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium leading-none text-foreground">
            Foto (opsional)
          </legend>
          <div className="flex items-start gap-4 pt-1">
            <StudentPhoto
              studentId={editingStudent?.id ?? "baru"}
              name={form.watch("name") || "Siswa"}
              photoUpdatedAt={hasStoredPhoto ? editingStudent?.photoUpdatedAt : null}
              previewUrl={pendingPhotoPreview}
              size="form"
            />
            <div className="space-y-2">
              <div className="flex flex-wrap gap-2">
                <FilePickerButton
                  accept={STUDENT_PHOTO_ACCEPT}
                  variant="outline"
                  size="sm"
                  label={hasPhoto ? "Ganti foto" : "Pilih foto"}
                  disabled={isSubmitting}
                  onFiles={(files) => handlePhotoFile(files?.[0])}
                />
                {hasPhoto ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-status-reject hover:bg-status-reject-tint hover:text-status-reject"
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
            <CheckboxField
              id={`${baseId}-active`}
              label="Siswa aktif"
              checked={Boolean(field.value)}
              onCheckedChange={(checked) => field.onChange(checked)}
            />
          )}
        />
      </form>
    </AppModal>
  );
}
