import { zodResolver } from "@hookform/resolvers/zod";
import {
  type CreateSubjectInput,
  CreateSubjectInputSchema,
  MAX_SUBJECT_CODE,
  MAX_SUBJECT_NAME,
  type SubjectRecord,
} from "@shared/public-info";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { Controller, type Resolver, useForm } from "react-hook-form";
import { AppModal } from "@/components/app-modal";
import { EmptyState } from "@/components/empty-state";
import { CheckboxField, TextField } from "@/components/form-fields";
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
import {
  createSubjectRequest,
  deleteSubjectRequest,
  fetchAdminSubjects,
  updateSubjectRequest,
} from "./public-admin-api";

function SubjectFormDialog({
  editing,
  onClose,
}: {
  editing: SubjectRecord | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const baseId = useId();
  const formId = `${baseId}-form`;
  const [formError, setFormError] = useState<string | null>(null);

  const form = useForm<CreateSubjectInput>({
    resolver: zodResolver(CreateSubjectInputSchema) as Resolver<CreateSubjectInput>,
    mode: "onTouched",
    defaultValues: editing
      ? {
          code: editing.code,
          name: editing.name,
          active: editing.active,
        }
      : {
          code: "",
          name: "",
          active: true,
        },
  });

  const saveMutation = useMutation({
    mutationFn: async (values: CreateSubjectInput) => {
      if (editing) {
        return updateSubjectRequest(editing.id, values);
      }
      return createSubjectRequest(values);
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["admin", "subjects"] }),
        queryClient.invalidateQueries({ queryKey: ["schedules", "classes"] }),
        queryClient.invalidateQueries({ queryKey: ["public", "schedules"] }),
      ]);
      toast.success(
        editing ? "Perubahan mata pelajaran sudah disimpan." : "Mata pelajaran sudah ditambahkan.",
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
      title={editing ? "Ubah mata pelajaran" : "Tambah mata pelajaran"}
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
                : "Simpan mata pelajaran"}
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
          id={`${baseId}-code`}
          data-modal-primary-focus
          label="Kode mata pelajaran"
          helperText="Contoh: MTK, BIN, IPA."
          maxLength={MAX_SUBJECT_CODE}
          autoCorrect="off"
          autoCapitalize="characters"
          spellCheck={false}
          error={errors.code?.message}
          {...form.register("code")}
        />

        <TextField
          id={`${baseId}-name`}
          label="Nama mata pelajaran"
          maxLength={MAX_SUBJECT_NAME}
          error={errors.name?.message}
          {...form.register("name")}
        />

        <Controller
          control={form.control}
          name="active"
          render={({ field }) => (
            <CheckboxField
              id={`${baseId}-active`}
              label="Aktif untuk jadwal baru"
              checked={Boolean(field.value)}
              onCheckedChange={(checked) => field.onChange(checked)}
            />
          )}
        />
      </form>
    </AppModal>
  );
}

function DeleteSubjectDialog({ item, onClose }: { item: SubjectRecord; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const deleteMutation = useMutation({
    mutationFn: () => deleteSubjectRequest(item.id),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["admin", "subjects"] }),
        queryClient.invalidateQueries({ queryKey: ["schedules", "classes"] }),
        queryClient.invalidateQueries({ queryKey: ["public", "schedules"] }),
      ]);
      toast.success("Mata pelajaran sudah dihapus.");
      onClose();
    },
    onError: (error) => {
      setErrorMessage(error.message);
    },
  });

  return (
    <AppModal
      open
      title="Hapus mata pelajaran"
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
            {deleteMutation.isPending ? "Menghapus..." : "Hapus mata pelajaran"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {errorMessage ? <Notice kind="error" title={errorMessage} /> : null}
        <p className="type-body">
          Hapus mata pelajaran &quot;{item.name}&quot; ({item.code})? Mata pelajaran yang masih
          dipakai pada jadwal kelas tidak bisa dihapus.
        </p>
      </div>
    </AppModal>
  );
}

export function SubjectsTab() {
  const [formState, setFormState] = useState<{ open: boolean; item: SubjectRecord | null }>({
    open: false,
    item: null,
  });
  const [deleting, setDeleting] = useState<SubjectRecord | null>(null);

  const subjectsQuery = useQuery({
    queryKey: ["admin", "subjects"],
    queryFn: fetchAdminSubjects,
  });

  const subjects = subjectsQuery.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="type-section">Mata pelajaran</h2>
          <p className="type-body text-muted-foreground">
            Daftar mata pelajaran yang dapat dipakai saat menyusun jadwal kelas.
          </p>
        </div>
        <Button variant="default" onClick={() => setFormState({ open: true, item: null })}>
          <Add01Icon aria-hidden="true" />
          Tambah mata pelajaran
        </Button>
      </div>

      {subjectsQuery.isPending ? (
        <TableSkeleton columnCount={5} rowCount={3} aria-label="Memuat daftar mata pelajaran" />
      ) : subjectsQuery.isError ? (
        <Notice
          kind="error"
          title="Daftar mata pelajaran gagal dimuat"
          retry={{
            busy: subjectsQuery.isFetching,
            onClick: () => void subjectsQuery.refetch(),
          }}
        >
          {subjectsQuery.error.message}
        </Notice>
      ) : subjects.length === 0 ? (
        <EmptyState title="Belum ada mata pelajaran">
          Tambahkan mata pelajaran terlebih dahulu sebelum menyusun jadwal kelas.
        </EmptyState>
      ) : (
        <Table aria-label="Daftar mata pelajaran" wrapperClassName="border-y border-border">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="w-12 text-right">No.</TableHead>
              <TableHead>Kode</TableHead>
              <TableHead>Nama mata pelajaran</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Tindakan</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {subjects.map((item, index) => (
              <TableRow key={item.id}>
                <TableCell className="text-right tabular-nums">{index + 1}</TableCell>
                <TableCell className="font-mono text-xs font-medium">{item.code}</TableCell>
                <TableCell className="font-medium">{item.name}</TableCell>
                <TableCell>{item.active ? "Aktif" : "Nonaktif"}</TableCell>
                <TableCell>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`Ubah mata pelajaran ${item.name}`}
                      onClick={() => setFormState({ open: true, item })}
                    >
                      Ubah
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`Hapus mata pelajaran ${item.name}`}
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
        <SubjectFormDialog
          key={formState.item?.id ?? "new"}
          editing={formState.item}
          onClose={() => setFormState({ open: false, item: null })}
        />
      ) : null}

      {deleting ? <DeleteSubjectDialog item={deleting} onClose={() => setDeleting(null)} /> : null}
    </div>
  );
}
