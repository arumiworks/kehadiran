import {
  Button,
  Checkbox,
  CheckboxGroup,
  FileUploaderButton,
  Select,
  SelectItem,
  SkeletonPlaceholder,
  TextInput,
} from "@carbon/react";
import { zodResolver } from "@hookform/resolvers/zod";
import { WEEKDAY_LABELS, WEEKDAYS } from "@shared/domain";
import {
  type SchoolSettings,
  type UpdateSchoolSettingsInput,
  UpdateSchoolSettingsSchema,
} from "@shared/schemas";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { BrandMark } from "@/components/brand-mark";
import { Notice } from "@/components/notice";
import { toast } from "@/components/toast";
import { apiClient, readApiErrorMessage, readCsrfToken } from "@/lib/api";

const SCHOOL_TIMEZONES = [
  { value: "Asia/Jakarta", text: "WIB (Asia/Jakarta)" },
  { value: "Asia/Makassar", text: "WITA (Asia/Makassar)" },
  { value: "Asia/Jayapura", text: "WIT (Asia/Jayapura)" },
] as const;

const LOGO_ACCEPT = ["image/png", "image/jpeg", "image/webp", "image/svg+xml"];

export function SettingsTab() {
  const queryClient = useQueryClient();
  const baseId = useId();
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [uploadingSlot, setUploadingSlot] = useState<"landscape" | "square" | null>(null);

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
      });
    }
  }, [settingsQuery.data, settingsForm]);

  const saveSettingsMutation = useMutation({
    mutationFn: async (values: UpdateSchoolSettingsInput) => {
      const response = await apiClient.api.admin.settings.$put({ json: values });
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
      await queryClient.invalidateQueries({ queryKey: ["me"] });
      toast.success("Pengaturan sekolah sudah disimpan.");
    },
    onError: (error) => {
      setSettingsError(error.message);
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
    return <SkeletonPlaceholder className="h-96 w-full" aria-label="Memuat pengaturan" />;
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
  const logoSlots = [
    {
      slot: "landscape",
      label: "Logo landscape",
      use: "Dipakai di halaman masuk, PDF, dan flyer.",
    },
    { slot: "square", label: "Lambang persegi", use: "Dipakai di menu dan kartu QR." },
  ] as const;

  return (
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
          <TextInput
            id={`${baseId}-school-name`}
            labelText="Nama sekolah"
            invalid={Boolean(errors.schoolName)}
            invalidText={errors.schoolName?.message}
            {...settingsForm.register("schoolName")}
          />
          <TextInput
            id={`${baseId}-academic-year`}
            labelText="Tahun ajaran"
            helperText="Contoh: 2026/2027"
            invalid={Boolean(errors.academicYear)}
            invalidText={errors.academicYear?.message}
            {...settingsForm.register("academicYear")}
          />
          <TextInput
            id={`${baseId}-late-threshold`}
            type="time"
            labelText="Batas datang tepat waktu"
            helperText="Siswa yang datang tepat pada jam ini masih dicatat Hadir."
            invalid={Boolean(errors.lateThresholdTime)}
            invalidText={errors.lateThresholdTime?.message}
            {...settingsForm.register("lateThresholdTime")}
          />
          <Select
            id={`${baseId}-timezone`}
            labelText="Zona waktu"
            invalid={Boolean(errors.timezone)}
            invalidText={errors.timezone?.message}
            {...settingsForm.register("timezone")}
          >
            {SCHOOL_TIMEZONES.map((item) => (
              <SelectItem key={item.value} value={item.value} text={item.text} />
            ))}
            {knownTimezone ? null : <SelectItem value={timezone} text={timezone} />}
          </Select>

          <Controller
            control={settingsForm.control}
            name="effectiveDays"
            render={({ field }) => (
              <CheckboxGroup
                legendText="Hari sekolah"
                invalid={Boolean(errors.effectiveDays)}
                invalidText={errors.effectiveDays?.message}
              >
                {WEEKDAYS.map((day) => (
                  <Checkbox
                    key={day}
                    id={`${baseId}-day-${day}`}
                    labelText={WEEKDAY_LABELS[day]}
                    checked={field.value.includes(day)}
                    onChange={(_event, { checked }) => {
                      field.onChange(
                        checked
                          ? WEEKDAYS.filter((item) => item === day || field.value.includes(item))
                          : field.value.filter((item) => item !== day),
                      );
                    }}
                  />
                ))}
              </CheckboxGroup>
            )}
          />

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
            <FileUploaderButton
              accept={LOGO_ACCEPT}
              buttonKind="tertiary"
              size="md"
              disableLabelChanges
              labelText={uploadingSlot === slot ? "Mengunggah…" : `Ganti ${label.toLowerCase()}`}
              disabled={uploadingSlot !== null}
              onChange={(event) => void handleLogoUpload(slot, event.target.files?.[0])}
            />
          </div>
        ))}
      </section>
    </div>
  );
}
