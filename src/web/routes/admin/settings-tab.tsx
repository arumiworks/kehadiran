import { zodResolver } from "@hookform/resolvers/zod";
import { WEEKDAY_LABELS, WEEKDAYS } from "@shared/domain";
import {
  type CreateSchoolYearInput,
  CreateSchoolYearInputSchema,
  DEFAULT_PRIVACY_NOTICE_TEXT,
  type SchoolSettings,
  type SchoolYearRecord,
  type UpdateSchoolSettingsInput,
  UpdateSchoolSettingsSchema,
  type UpdateSchoolYearInput,
} from "@shared/schemas";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useState } from "react";
import { Controller, type Resolver, useForm } from "react-hook-form";
import { AppModal } from "@/components/app-modal";
import { BrandMark } from "@/components/brand-mark";
import {
  CheckboxField,
  FilePickerButton,
  SelectField,
  TextareaField,
  TextField,
} from "@/components/form-fields";
import { Add01Icon } from "@/components/icons";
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
import { apiClient, readApiErrorMessage, readCsrfToken } from "@/lib/api";
import { formatAttendanceDate } from "../attendance/format";

const SCHOOL_TIMEZONES = [
  { value: "Asia/Jakarta", text: "WIB (Asia/Jakarta)" },
  { value: "Asia/Makassar", text: "WITA (Asia/Makassar)" },
  { value: "Asia/Jayapura", text: "WIT (Asia/Jayapura)" },
] as const;

const LOGO_ACCEPT = ["image/png", "image/jpeg", "image/webp", "image/svg+xml"];

const RETENTION_POLICY_NOTE =
  "Data sekolah dan kehadiran disimpan tanpa penghapusan otomatis hingga ada kebijakan tertulis sekolah.";

const EMPTY_SCHOOL_YEARS: SchoolYearRecord[] = [];

async function fetchSchoolYears(): Promise<SchoolYearRecord[]> {
  const response = await apiClient.api.admin["school-years"].$get();
  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(response, "Daftar tahun ajaran gagal dimuat. Coba lagi."),
    );
  }
  const data = (await response.json()) as { schoolYears: SchoolYearRecord[] };
  return data.schoolYears;
}

async function createSchoolYearRequest(input: CreateSchoolYearInput): Promise<SchoolYearRecord> {
  const response = await apiClient.api.admin["school-years"].$post({ json: input });
  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(response, "Tahun ajaran belum ditambahkan. Coba lagi."),
    );
  }
  const data = (await response.json()) as { schoolYear: SchoolYearRecord };
  return data.schoolYear;
}

async function updateSchoolYearRequest(
  id: string,
  input: UpdateSchoolYearInput,
): Promise<SchoolYearRecord> {
  const response = await apiClient.api.admin["school-years"][":id"].$patch({
    param: { id },
    json: input,
  });
  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(response, "Perubahan tahun ajaran belum tersimpan. Coba lagi."),
    );
  }
  const data = (await response.json()) as { schoolYear: SchoolYearRecord };
  return data.schoolYear;
}

function SchoolYearFormDialog({
  editingYear,
  defaultActive,
  onClose,
}: {
  editingYear: SchoolYearRecord | null;
  defaultActive: boolean;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const baseId = useId();
  const formId = `${baseId}-form`;
  const [formError, setFormError] = useState<string | null>(null);

  const form = useForm<CreateSchoolYearInput>({
    resolver: zodResolver(CreateSchoolYearInputSchema) as Resolver<CreateSchoolYearInput>,
    mode: "onTouched",
    defaultValues: editingYear
      ? {
          name: editingYear.name,
          startDate: editingYear.startDate,
          endDate: editingYear.endDate,
          oddSemesterStart: editingYear.oddSemesterStart,
          oddSemesterEnd: editingYear.oddSemesterEnd,
          evenSemesterStart: editingYear.evenSemesterStart,
          evenSemesterEnd: editingYear.evenSemesterEnd,
          isActive: editingYear.isActive,
        }
      : {
          name: "",
          startDate: "",
          endDate: "",
          oddSemesterStart: "",
          oddSemesterEnd: "",
          evenSemesterStart: "",
          evenSemesterEnd: "",
          isActive: defaultActive,
        },
  });

  const saveMutation = useMutation({
    mutationFn: async (values: CreateSchoolYearInput) => {
      if (editingYear) {
        return updateSchoolYearRequest(editingYear.id, values);
      }
      return createSchoolYearRequest(values);
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["admin", "school-years"] }),
        queryClient.invalidateQueries({ queryKey: ["admin", "settings"] }),
        queryClient.invalidateQueries({ queryKey: ["me"] }),
      ]);
      toast.success(
        editingYear ? "Perubahan tahun ajaran sudah disimpan." : "Tahun ajaran sudah ditambahkan.",
      );
      onClose();
    },
    onError: (error) => {
      setFormError(error.message);
    },
  });

  const { errors } = form.formState;

  return (
    <AppModal
      open
      title={editingYear ? "Ubah tahun ajaran" : "Tambah tahun ajaran"}
      locked={saveMutation.isPending}
      onClose={onClose}
      footer={
        <>
          <Button variant="outline" disabled={saveMutation.isPending} onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" form={formId} disabled={saveMutation.isPending}>
            {saveMutation.isPending
              ? "Menyimpan…"
              : editingYear
                ? "Simpan perubahan"
                : "Tambah tahun ajaran"}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="space-y-5"
        noValidate
        onSubmit={form.handleSubmit((values) => {
          setFormError(null);
          saveMutation.mutate(values);
        })}
      >
        {formError ? <Notice kind="error" title={formError} /> : null}

        <TextField
          id={`${baseId}-name`}
          data-modal-primary-focus
          label="Tahun ajaran"
          helperText="Contoh: 2026/2027"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          error={errors.name?.message}
          {...form.register("name")}
        />

        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            id={`${baseId}-start-date`}
            type="date"
            label="Mulai tahun ajaran"
            error={errors.startDate?.message}
            {...form.register("startDate")}
          />
          <TextField
            id={`${baseId}-end-date`}
            type="date"
            label="Akhir tahun ajaran"
            error={errors.endDate?.message}
            {...form.register("endDate")}
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            id={`${baseId}-odd-start`}
            type="date"
            label="Mulai semester ganjil"
            error={errors.oddSemesterStart?.message}
            {...form.register("oddSemesterStart")}
          />
          <TextField
            id={`${baseId}-odd-end`}
            type="date"
            label="Akhir semester ganjil"
            error={errors.oddSemesterEnd?.message}
            {...form.register("oddSemesterEnd")}
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            id={`${baseId}-even-start`}
            type="date"
            label="Mulai semester genap"
            error={errors.evenSemesterStart?.message}
            {...form.register("evenSemesterStart")}
          />
          <TextField
            id={`${baseId}-even-end`}
            type="date"
            label="Akhir semester genap"
            error={errors.evenSemesterEnd?.message}
            {...form.register("evenSemesterEnd")}
          />
        </div>

        <Controller
          control={form.control}
          name="isActive"
          render={({ field }) => (
            <CheckboxField
              id={`${baseId}-active`}
              label="Jadikan tahun ajaran aktif"
              checked={Boolean(field.value)}
              onCheckedChange={(checked) => field.onChange(checked)}
            />
          )}
        />
      </form>
    </AppModal>
  );
}

export function SettingsTab() {
  const queryClient = useQueryClient();
  const baseId = useId();
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [uploadingSlot, setUploadingSlot] = useState<"landscape" | "square" | null>(null);
  const [schoolYearDialog, setSchoolYearDialog] = useState<{
    year: SchoolYearRecord | null;
  } | null>(null);

  const settingsQuery = useQuery({
    queryKey: ["admin", "settings"],
    queryFn: async () => {
      const response = await apiClient.api.admin.settings.$get();
      if (!response.ok) {
        throw new Error(
          await readApiErrorMessage(response, "Pengaturan sekolah gagal dimuat. Coba lagi."),
        );
      }
      const data = (await response.json()) as { settings: SchoolSettings };
      return data.settings;
    },
  });

  const schoolYearsQuery = useQuery({
    queryKey: ["admin", "school-years"],
    queryFn: fetchSchoolYears,
  });

  const settingsForm = useForm<UpdateSchoolSettingsInput>({
    resolver: zodResolver(UpdateSchoolSettingsSchema),
    mode: "onTouched",
    defaultValues: {
      schoolName: "SMP Negeri 1 Dawe Kudus",
      timezone: "Asia/Jakarta",
      lateThresholdTime: "07:00",
      effectiveDays: ["mon", "tue", "wed", "thu", "fri", "sat"],
      academicYear: "2026/2027",
      logoLandscapeKey: null,
      logoSquareKey: null,
      schoolAddress: "",
      schoolCity: "",
      activeSchoolYearId: null,
      privacyNoticeText: DEFAULT_PRIVACY_NOTICE_TEXT,
      retentionPolicyStatus: "hold_until_policy",
      publicRecapEnabled: true,
    },
  });

  useEffect(() => {
    if (settingsQuery.data) {
      settingsForm.reset({
        schoolName: settingsQuery.data.schoolName,
        timezone: settingsQuery.data.timezone,
        lateThresholdTime: settingsQuery.data.lateThresholdTime,
        effectiveDays: settingsQuery.data.effectiveDays,
        academicYear: settingsQuery.data.academicYear,
        logoLandscapeKey: settingsQuery.data.logoLandscapeKey,
        logoSquareKey: settingsQuery.data.logoSquareKey,
        schoolAddress: settingsQuery.data.schoolAddress ?? "",
        schoolCity: settingsQuery.data.schoolCity ?? "",
        activeSchoolYearId: settingsQuery.data.activeSchoolYearId ?? null,
        privacyNoticeText: settingsQuery.data.privacyNoticeText ?? DEFAULT_PRIVACY_NOTICE_TEXT,
        retentionPolicyStatus: settingsQuery.data.retentionPolicyStatus ?? "hold_until_policy",
        publicRecapEnabled: settingsQuery.data.publicRecapEnabled ?? true,
      });
    }
  }, [settingsQuery.data, settingsForm]);

  const saveSettingsMutation = useMutation({
    mutationFn: async (values: UpdateSchoolSettingsInput) => {
      const payload: UpdateSchoolSettingsInput = {
        ...values,
        schoolAddress:
          values.schoolAddress && values.schoolAddress.trim().length > 0
            ? values.schoolAddress.trim()
            : null,
        schoolCity:
          values.schoolCity && values.schoolCity.trim().length > 0
            ? values.schoolCity.trim()
            : null,
        privacyNoticeText:
          values.privacyNoticeText && values.privacyNoticeText.trim().length > 0
            ? values.privacyNoticeText.trim()
            : null,
        retentionPolicyStatus: "hold_until_policy",
        publicRecapEnabled: values.publicRecapEnabled ?? true,
      };
      const response = await apiClient.api.admin.settings.$put({ json: payload });
      if (!response.ok) {
        throw new Error(
          await readApiErrorMessage(response, "Pengaturan sekolah belum tersimpan. Coba lagi."),
        );
      }
      return (await response.json()) as { settings: SchoolSettings };
    },
    onSuccess: async (data) => {
      setSettingsError(null);
      queryClient.setQueryData(["admin", "settings"], data.settings);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["me"] }),
        queryClient.invalidateQueries({ queryKey: ["setup-status"] }),
        queryClient.invalidateQueries({ queryKey: ["public", "overview"] }),
      ]);
      toast.success("Pengaturan sekolah sudah disimpan.");
    },
    onError: (error) => {
      setSettingsError(error.message);
    },
  });

  const activateSchoolYearMutation = useMutation({
    mutationFn: async (id: string) => updateSchoolYearRequest(id, { isActive: true }),
    onSuccess: async (updated) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["admin", "school-years"] }),
        queryClient.invalidateQueries({ queryKey: ["admin", "settings"] }),
        queryClient.invalidateQueries({ queryKey: ["me"] }),
      ]);
      toast.success(`Tahun ajaran ${updated.name} sudah diaktifkan.`);
    },
    onError: (error) => {
      toast.error(error.message);
    },
  });

  async function handleLogoUpload(slot: "landscape" | "square", file: File | undefined) {
    if (!file || !settingsQuery.data) {
      return;
    }

    const extByType: Record<string, string> = {
      "image/png": "png",
      "image/jpeg": "jpg",
      "image/webp": "webp",
      "image/svg+xml": "svg",
    };
    const ext = extByType[file.type];
    if (!ext) {
      toast.error("Format logo harus PNG, JPEG, WebP, atau SVG.");
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      toast.error("Ukuran logo lebih dari 2 MB. Pilih berkas yang lebih kecil.");
      return;
    }

    const filename = slot === "landscape" ? `logo-prima-landscape.${ext}` : `logo-spensada.${ext}`;
    setUploadingSlot(slot);
    try {
      const csrf = readCsrfToken();

      const uploadResponse = await fetch(
        `/api/admin/assets/school/${encodeURIComponent(filename)}`,
        {
          method: "PUT",
          credentials: "include",
          headers: {
            "Content-Type": file.type,
            ...(csrf ? { "x-csrf-token": csrf } : {}),
          },
          body: file,
        },
      );

      if (!uploadResponse.ok) {
        throw new Error(
          await readApiErrorMessage(uploadResponse, "Logo gagal diunggah. Coba lagi."),
        );
      }

      const uploaded = (await uploadResponse.json()) as { key: string; url: string };
      const current = settingsQuery.data;
      const updatedPayload: UpdateSchoolSettingsInput = {
        ...current,
        logoLandscapeKey: slot === "landscape" ? uploaded.key : current.logoLandscapeKey,
        logoSquareKey: slot === "square" ? uploaded.key : current.logoSquareKey,
      };

      await saveSettingsMutation.mutateAsync(updatedPayload);
      toast.success("Logo sekolah sudah tersimpan.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Logo gagal diunggah. Coba lagi.");
    } finally {
      setUploadingSlot(null);
    }
  }

  if (settingsQuery.isPending) {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label="Memuat pengaturan"
        className="grid gap-12 lg:grid-cols-2 lg:gap-16"
      >
        <div className="space-y-6">
          <Skeleton className="h-7 w-28" />
          <FieldSkeleton />
          <FieldSkeleton />
          <FieldSkeleton />
          <FieldSkeleton />
          <div className="space-y-3">
            <Skeleton className="h-4 w-24" />
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {WEEKDAYS.map((day) => (
                <Skeleton key={day} className="h-6 w-24" />
              ))}
            </div>
          </div>
          <Skeleton className="h-11 w-40" />
        </div>
        <div className="space-y-6">
          <div className="space-y-2">
            <Skeleton className="h-7 w-32" />
            <Skeleton className="h-5 w-72 max-w-full" />
          </div>
          <div className="space-y-3">
            <Skeleton className="h-5 w-36" />
            <Skeleton className="h-16 w-48" />
            <Skeleton className="h-11 w-44" />
          </div>
          <div className="space-y-3">
            <Skeleton className="h-5 w-36" />
            <Skeleton className="size-16" />
            <Skeleton className="h-11 w-44" />
          </div>
        </div>
      </div>
    );
  }

  if (settingsQuery.isError) {
    return (
      <Notice
        kind="error"
        title="Pengaturan sekolah gagal dimuat"
        retry={{ busy: settingsQuery.isFetching, onClick: () => void settingsQuery.refetch() }}
      >
        {settingsQuery.error.message}
      </Notice>
    );
  }

  const { schoolName, logoLandscapeKey, logoSquareKey, timezone } = settingsQuery.data;
  const { errors } = settingsForm.formState;
  const knownTimezone = SCHOOL_TIMEZONES.some((item) => item.value === timezone);
  const schoolYears = schoolYearsQuery.data ?? EMPTY_SCHOOL_YEARS;
  const logoSlots = [
    {
      slot: "landscape",
      label: "Logo landscape",
      use: "Dipakai di halaman masuk, PDF, dan flyer.",
    },
    { slot: "square", label: "Lambang persegi", use: "Dipakai di menu dan kartu QR." },
  ] as const;

  return (
    <div className="space-y-12">
      <div className="grid gap-12 lg:grid-cols-2 lg:gap-16">
        <section aria-labelledby={`${baseId}-school-heading`} className="space-y-6">
          <h2 id={`${baseId}-school-heading`} className="type-section">
            Sekolah
          </h2>

          {settingsError ? <Notice kind="error" title={settingsError} /> : null}

          <form
            onSubmit={settingsForm.handleSubmit((values) => saveSettingsMutation.mutate(values))}
            className="space-y-6"
            noValidate
          >
            <TextField
              id={`${baseId}-school-name`}
              label="Nama sekolah"
              error={errors.schoolName?.message}
              {...settingsForm.register("schoolName")}
            />
            <TextField
              id={`${baseId}-school-address`}
              label="Alamat sekolah (opsional)"
              maxLength={255}
              error={errors.schoolAddress?.message}
              {...settingsForm.register("schoolAddress")}
            />
            <TextField
              id={`${baseId}-school-city`}
              label="Kota/kabupaten (opsional)"
              maxLength={100}
              error={errors.schoolCity?.message}
              {...settingsForm.register("schoolCity")}
            />
            <TextField
              id={`${baseId}-academic-year`}
              label="Tahun ajaran"
              helperText="Contoh: 2026/2027"
              error={errors.academicYear?.message}
              {...settingsForm.register("academicYear")}
            />
            <TextField
              id={`${baseId}-late-threshold`}
              type="time"
              label="Batas datang tepat waktu"
              helperText="Siswa yang datang tepat pada jam ini masih dicatat Hadir."
              error={errors.lateThresholdTime?.message}
              {...settingsForm.register("lateThresholdTime")}
            />
            <SelectField
              id={`${baseId}-timezone`}
              label="Zona waktu"
              error={errors.timezone?.message}
              {...settingsForm.register("timezone")}
            >
              {SCHOOL_TIMEZONES.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.text}
                </option>
              ))}
              {knownTimezone ? null : <option value={timezone}>{timezone}</option>}
            </SelectField>

            <Controller
              control={settingsForm.control}
              name="effectiveDays"
              render={({ field }) => (
                <fieldset
                  aria-invalid={errors.effectiveDays ? true : undefined}
                  aria-describedby={errors.effectiveDays ? `${baseId}-days-error` : undefined}
                  className="space-y-2"
                >
                  <legend className="text-sm font-medium leading-none text-foreground">
                    Hari sekolah
                  </legend>
                  <div className="grid grid-cols-2 gap-x-4 gap-y-1 pt-1 sm:grid-cols-3">
                    {WEEKDAYS.map((day) => (
                      <CheckboxField
                        key={day}
                        id={`${baseId}-day-${day}`}
                        label={WEEKDAY_LABELS[day]}
                        checked={field.value.includes(day)}
                        onCheckedChange={(checked) => {
                          field.onChange(
                            checked
                              ? WEEKDAYS.filter(
                                  (item) => item === day || field.value.includes(item),
                                )
                              : field.value.filter((item) => item !== day),
                          );
                        }}
                      />
                    ))}
                  </div>
                  {errors.effectiveDays?.message ? (
                    <p
                      id={`${baseId}-days-error`}
                      role="alert"
                      className="type-help text-status-reject"
                    >
                      {errors.effectiveDays.message}
                    </p>
                  ) : null}
                </fieldset>
              )}
            />

            <TextareaField
              id={`${baseId}-privacy-notice`}
              label="Pemberitahuan privasi"
              helperText="Ditampilkan di halaman masuk dan bagian bawah halaman publik."
              rows={4}
              maxLength={2000}
              error={errors.privacyNoticeText?.message}
              {...settingsForm.register("privacyNoticeText")}
            />

            <Controller
              control={settingsForm.control}
              name="publicRecapEnabled"
              render={({ field }) => (
                <CheckboxField
                  id={`${baseId}-public-recap`}
                  label="Tampilkan rekap kehadiran hari ini di halaman publik"
                  checked={field.value !== false}
                  onCheckedChange={(checked) => field.onChange(checked)}
                />
              )}
            />

            <div className="space-y-1">
              <p className="text-sm font-medium leading-none text-foreground">Penyimpanan data</p>
              <p className="type-help text-muted-foreground">{RETENTION_POLICY_NOTE}</p>
            </div>

            <Button type="submit" disabled={saveSettingsMutation.isPending}>
              {saveSettingsMutation.isPending ? "Menyimpan…" : "Simpan pengaturan"}
            </Button>
          </form>
        </section>

        <section aria-labelledby={`${baseId}-assets-heading`} className="space-y-6">
          <div className="space-y-2">
            <h2 id={`${baseId}-assets-heading`} className="type-section">
              Logo sekolah
            </h2>
            <p className="type-body text-muted-foreground">
              PNG, JPEG, WebP, atau SVG. Ukuran paling besar 2 MB.
            </p>
          </div>

          {logoSlots.map(({ slot, label, use }) => (
            <div key={slot} className="space-y-3">
              <div>
                <p className="type-item">{label}</p>
                <p className="type-body text-muted-foreground">{use}</p>
              </div>
              <BrandMark
                variant={slot === "landscape" ? "landscape" : "compact"}
                schoolName={schoolName}
                logoLandscapeKey={logoLandscapeKey}
                logoSquareKey={logoSquareKey}
                className={slot === "square" ? "size-16" : undefined}
              />
              <FilePickerButton
                accept={LOGO_ACCEPT.join(",")}
                variant="outline"
                label={uploadingSlot === slot ? "Mengunggah…" : `Ganti ${label.toLowerCase()}`}
                disabled={uploadingSlot !== null}
                onFiles={(files) => void handleLogoUpload(slot, files?.[0])}
              />
            </div>
          ))}
        </section>
      </div>

      <section
        aria-labelledby={`${baseId}-school-years-heading`}
        className="space-y-4 border-t border-border pt-8"
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h2 id={`${baseId}-school-years-heading`} className="type-section">
            Tahun ajaran dan semester
          </h2>
          <Button variant="outline" onClick={() => setSchoolYearDialog({ year: null })}>
            <Add01Icon aria-hidden="true" />
            Tambah tahun ajaran
          </Button>
        </div>

        {schoolYearsQuery.isPending ? (
          <TableSkeleton columnCount={7} rowCount={2} aria-label="Memuat daftar tahun ajaran" />
        ) : null}

        {schoolYearsQuery.isError ? (
          <Notice
            kind="error"
            title="Daftar tahun ajaran gagal dimuat"
            retry={{
              busy: schoolYearsQuery.isFetching,
              onClick: () => void schoolYearsQuery.refetch(),
            }}
          >
            {schoolYearsQuery.error.message}
          </Notice>
        ) : null}

        {schoolYearsQuery.isSuccess && schoolYears.length === 0 ? (
          <p className="type-body text-muted-foreground">
            Belum ada tahun ajaran tercatat. Tambahkan tahun ajaran beserta tanggal semester ganjil
            dan genap.
          </p>
        ) : null}

        {schoolYearsQuery.isSuccess && schoolYears.length > 0 ? (
          <Table aria-label="Daftar tahun ajaran" wrapperClassName="border-y border-border">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="w-12 text-right">No.</TableHead>
                <TableHead>Tahun ajaran</TableHead>
                <TableHead>Rentang</TableHead>
                <TableHead>Semester ganjil</TableHead>
                <TableHead>Semester genap</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Tindakan</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {schoolYears.map((year, index) => (
                <TableRow key={year.id}>
                  <TableCell className="w-12 text-right tabular-nums">{index + 1}</TableCell>
                  <TableCell className="font-medium tabular-nums">{year.name}</TableCell>
                  <TableCell>
                    {formatAttendanceDate(year.startDate)} sampai{" "}
                    {formatAttendanceDate(year.endDate)}
                  </TableCell>
                  <TableCell>
                    {formatAttendanceDate(year.oddSemesterStart)} sampai{" "}
                    {formatAttendanceDate(year.oddSemesterEnd)}
                  </TableCell>
                  <TableCell>
                    {formatAttendanceDate(year.evenSemesterStart)} sampai{" "}
                    {formatAttendanceDate(year.evenSemesterEnd)}
                  </TableCell>
                  <TableCell>{year.isActive ? "Aktif" : "Tidak aktif"}</TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Ubah tahun ajaran ${year.name}`}
                        onClick={() => setSchoolYearDialog({ year })}
                      >
                        Ubah
                      </Button>
                      {year.isActive ? null : (
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`Aktifkan tahun ajaran ${year.name}`}
                          disabled={activateSchoolYearMutation.isPending}
                          onClick={() => activateSchoolYearMutation.mutate(year.id)}
                        >
                          Aktifkan
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : null}
      </section>

      {schoolYearDialog ? (
        <SchoolYearFormDialog
          key={schoolYearDialog.year?.id ?? "new"}
          editingYear={schoolYearDialog.year}
          defaultActive={schoolYears.length === 0}
          onClose={() => setSchoolYearDialog(null)}
        />
      ) : null}
    </div>
  );
}
