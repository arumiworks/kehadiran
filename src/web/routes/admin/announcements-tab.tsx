import { zodResolver } from "@hookform/resolvers/zod";
import {
  type AnnouncementRecord,
  type CreateAnnouncementInput,
  CreateAnnouncementInputSchema,
  MAX_ANNOUNCEMENT_BODY,
  MAX_ANNOUNCEMENT_TITLE,
} from "@shared/public-info";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { Controller, type Resolver, useForm } from "react-hook-form";
import { AppModal } from "@/components/app-modal";
import { EmptyState } from "@/components/empty-state";
import { CheckboxField, TextareaField, TextField } from "@/components/form-fields";
import { Add01Icon } from "@/components/icons";
import { Notice } from "@/components/notice";
import { toast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { TableSkeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatAttendanceDate } from "@/routes/attendance/format";
import {
  createAnnouncementRequest,
  deleteAnnouncementRequest,
  fetchAdminAnnouncements,
  updateAnnouncementRequest,
} from "./public-admin-api";

function formatPublishRange(item: AnnouncementRecord): string {
  if (item.publishStartAt && item.publishEndAt) {
    return `${formatAttendanceDate(item.publishStartAt)} sampai ${formatAttendanceDate(item.publishEndAt)}`;
  }
  if (item.publishStartAt) {
    return `Mulai ${formatAttendanceDate(item.publishStartAt)}`;
  }
  if (item.publishEndAt) {
    return `Sampai ${formatAttendanceDate(item.publishEndAt)}`;
  }
  return "Selalu tayang";
}

function AnnouncementFormDialog({
  editing,
  onClose,
}: {
  editing: AnnouncementRecord | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const baseId = useId();
  const formId = `${baseId}-form`;
  const [formError, setFormError] = useState<string | null>(null);

  const form = useForm<CreateAnnouncementInput>({
    resolver: zodResolver(CreateAnnouncementInputSchema) as Resolver<CreateAnnouncementInput>,
    mode: "onTouched",
    defaultValues: editing
      ? {
          title: editing.title,
          body: editing.body,
          isPublished: editing.isPublished,
          publishStartAt: editing.publishStartAt,
          publishEndAt: editing.publishEndAt,
        }
      : {
          title: "",
          body: "",
          isPublished: true,
          publishStartAt: null,
          publishEndAt: null,
        },
  });

  const saveMutation = useMutation({
    mutationFn: async (values: CreateAnnouncementInput) => {
      if (editing) {
        return updateAnnouncementRequest(editing.id, values);
      }
      return createAnnouncementRequest(values);
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["admin", "announcements"] }),
        queryClient.invalidateQueries({ queryKey: ["public", "overview"] }),
      ]);
      toast.success(
        editing ? "Perubahan pengumuman sudah disimpan." : "Pengumuman sudah ditambahkan.",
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
      title={editing ? "Ubah pengumuman" : "Tambah pengumuman"}
      locked={saveMutation.isPending}
      onClose={onClose}
      footer={
        <>
          <Button variant="outline" disabled={saveMutation.isPending} onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" form={formId} disabled={saveMutation.isPending}>
            {saveMutation.isPending
              ? "Menyimpan..."
              : editing
                ? "Simpan perubahan"
                : "Simpan pengumuman"}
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
          id={`${baseId}-title`}
          data-modal-primary-focus
          label="Judul pengumuman"
          maxLength={MAX_ANNOUNCEMENT_TITLE}
          error={errors.title?.message}
          {...form.register("title")}
        />

        <TextareaField
          id={`${baseId}-body`}
          label="Isi pengumuman"
          helperText="Ditampilkan sebagai teks polos tanpa format HTML."
          rows={5}
          maxLength={MAX_ANNOUNCEMENT_BODY}
          error={errors.body?.message}
          {...form.register("body")}
        />

        <div className="grid gap-4 sm:grid-cols-2">
          <Controller
            control={form.control}
            name="publishStartAt"
            render={({ field }) => (
              <TextField
                id={`${baseId}-start`}
                type="date"
                label="Tanggal mulai tayang (opsional)"
                value={field.value ?? ""}
                onChange={(event) => field.onChange(event.target.value || null)}
                error={errors.publishStartAt?.message}
              />
            )}
          />
          <Controller
            control={form.control}
            name="publishEndAt"
            render={({ field }) => (
              <TextField
                id={`${baseId}-end`}
                type="date"
                label="Tanggal akhir tayang (opsional)"
                value={field.value ?? ""}
                onChange={(event) => field.onChange(event.target.value || null)}
                error={errors.publishEndAt?.message}
              />
            )}
          />
        </div>

        <Controller
          control={form.control}
          name="isPublished"
          render={({ field }) => (
            <CheckboxField
              id={`${baseId}-published`}
              label="Tayangkan di halaman publik"
              checked={Boolean(field.value)}
              onCheckedChange={(checked) => field.onChange(checked)}
            />
          )}
        />
      </form>
    </AppModal>
  );
}

function DeleteAnnouncementDialog({
  item,
  onClose,
}: {
  item: AnnouncementRecord;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const deleteMutation = useMutation({
    mutationFn: () => deleteAnnouncementRequest(item.id),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["admin", "announcements"] }),
        queryClient.invalidateQueries({ queryKey: ["public", "overview"] }),
      ]);
      toast.success("Pengumuman sudah dihapus.");
      onClose();
    },
    onError: (error) => {
      setErrorMessage(error.message);
    },
  });

  return (
    <AppModal
      open
      title="Hapus pengumuman"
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
              setErrorMessage(null);
              deleteMutation.mutate();
            }}
          >
            {deleteMutation.isPending ? "Menghapus..." : "Hapus pengumuman"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {errorMessage ? <Notice kind="error" title={errorMessage} /> : null}
        <p className="type-body">
          Hapus pengumuman &quot;{item.title}&quot;? Pengumuman ini akan langsung hilang dari
          halaman publik dan tidak dapat dikembalikan.
        </p>
      </div>
    </AppModal>
  );
}

export function AnnouncementsTab() {
  const [formState, setFormState] = useState<{ open: boolean; item: AnnouncementRecord | null }>({
    open: false,
    item: null,
  });
  const [deleting, setDeleting] = useState<AnnouncementRecord | null>(null);

  const announcementsQuery = useQuery({
    queryKey: ["admin", "announcements"],
    queryFn: fetchAdminAnnouncements,
  });

  const announcements = announcementsQuery.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="type-section">Pengumuman publik</h2>
          <p className="type-body text-muted-foreground">
            Pengumuman aktif tampil di halaman publik tanpa perlu masuk akun.
          </p>
        </div>
        <Button variant="default" onClick={() => setFormState({ open: true, item: null })}>
          <Add01Icon aria-hidden="true" />
          Tambah pengumuman
        </Button>
      </div>

      {announcementsQuery.isPending ? (
        <TableSkeleton columnCount={6} rowCount={3} aria-label="Memuat daftar pengumuman" />
      ) : announcementsQuery.isError ? (
        <Notice
          kind="error"
          title="Daftar pengumuman gagal dimuat"
          retry={{
            busy: announcementsQuery.isFetching,
            onClick: () => void announcementsQuery.refetch(),
          }}
        >
          {announcementsQuery.error.message}
        </Notice>
      ) : announcements.length === 0 ? (
        <EmptyState title="Belum ada pengumuman">
          Tambahkan pengumuman sekolah agar dapat dibaca orang tua dan warga sekolah di halaman
          publik.
        </EmptyState>
      ) : (
        <Table aria-label="Daftar pengumuman" wrapperClassName="border-y border-border">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="w-12 text-right">No.</TableHead>
              <TableHead>Judul</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Masa tayang</TableHead>
              <TableHead>Diperbarui</TableHead>
              <TableHead>Tindakan</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {announcements.map((item, index) => (
              <TableRow key={item.id}>
                <TableCell className="text-right tabular-nums">{index + 1}</TableCell>
                <TableCell className="font-medium">{item.title}</TableCell>
                <TableCell>{item.isPublished ? "Tayang" : "Draf"}</TableCell>
                <TableCell>{formatPublishRange(item)}</TableCell>
                <TableCell>{formatAttendanceDate(item.updatedAt.slice(0, 10))}</TableCell>
                <TableCell>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`Ubah pengumuman ${item.title}`}
                      onClick={() => setFormState({ open: true, item })}
                    >
                      Ubah
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`Hapus pengumuman ${item.title}`}
                      onClick={() => setDeleting(item)}
                    >
                      Hapus
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      {formState.open ? (
        <AnnouncementFormDialog
          key={formState.item?.id ?? "new"}
          editing={formState.item}
          onClose={() => setFormState({ open: false, item: null })}
        />
      ) : null}

      {deleting ? (
        <DeleteAnnouncementDialog item={deleting} onClose={() => setDeleting(null)} />
      ) : null}
    </div>
  );
}
