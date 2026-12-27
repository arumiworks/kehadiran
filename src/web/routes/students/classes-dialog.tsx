import Add from "@carbon/icons-react/es/Add";
import { Button, TextInput } from "@carbon/react";
import type { ClassSummary } from "@shared/students";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useId, useState } from "react";
import { AppModal } from "@/components/app-modal";
import { Notice } from "@/components/notice";
import { toast } from "@/components/toast";
import { apiClient, readApiErrorMessage } from "@/lib/api";

interface ClassesDialogProps {
  open: boolean;
  onClose: () => void;
  classes: readonly ClassSummary[];
  academicYear: string;
  onClassMutated?: (change: { previousId: string; nextId: string | null }) => void;
}

export function ClassesDialog({
  open,
  onClose,
  classes,
  academicYear,
  onClassMutated,
}: ClassesDialogProps) {
  const queryClient = useQueryClient();
  const baseId = useId();
  const [newClassName, setNewClassName] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const createMutation = useMutation({
    mutationFn: async (name: string) => {
      const response = await apiClient.api.classes.$post({
        json: { name },
      });
      if (!response.ok) {
        throw new Error(await readApiErrorMessage(response, "Kelas belum ditambahkan. Coba lagi."));
      }
      return response.json();
    },
    onSuccess: async (payload) => {
      setErrorMessage(null);
      setNewClassName("");
      await queryClient.invalidateQueries({ queryKey: ["classes"] });
      toast.success(`Kelas ${payload.class.name} sudah ditambahkan.`);
    },
    onError: (error) => {
      setErrorMessage(error.message);
    },
  });

  const renameMutation = useMutation({
    mutationFn: async ({ id, name }: { id: string; name: string }) => {
      const response = await apiClient.api.classes[":id"].$patch({
        param: { id },
        json: { name },
      });
      if (!response.ok) {
        throw new Error(
          await readApiErrorMessage(response, "Nama kelas belum berubah. Coba lagi."),
        );
      }
      return response.json();
    },
    onSuccess: async (payload, variables) => {
      setErrorMessage(null);
      setEditingId(null);
      setEditingName("");
      onClassMutated?.({ previousId: variables.id, nextId: payload.class.id });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["classes"] }),
        queryClient.invalidateQueries({ queryKey: ["students"] }),
      ]);
      toast.success(`Nama kelas diubah menjadi ${payload.class.name}.`);
    },
    onError: (error) => {
      setErrorMessage(error.message);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const response = await apiClient.api.classes[":id"].$delete({
        param: { id },
      });
      if (!response.ok) {
        throw new Error(await readApiErrorMessage(response, "Kelas belum terhapus. Coba lagi."));
      }
      return response.json();
    },
    onSuccess: async (_payload, deletedId) => {
      setErrorMessage(null);
      setConfirmDeleteId(null);
      onClassMutated?.({ previousId: deletedId, nextId: null });
      await queryClient.invalidateQueries({ queryKey: ["classes"] });
      toast.success("Kelas sudah dihapus.");
    },
    onError: (error) => {
      setErrorMessage(error.message);
    },
  });

  function handleCreateSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = newClassName.trim();
    if (!trimmed) {
      setErrorMessage("Isi nama kelas.");
      return;
    }
    createMutation.mutate(trimmed);
  }

  function handleRenameSubmit(event: FormEvent<HTMLFormElement>, classId: string) {
    event.preventDefault();
    const trimmed = editingName.trim();
    if (!trimmed) {
      setErrorMessage("Isi nama kelas.");
      return;
    }
    renameMutation.mutate({ id: classId, name: trimmed });
  }

  function closeDialog() {
    setErrorMessage(null);
    setEditingId(null);
    setConfirmDeleteId(null);
    onClose();
  }

  return (
    <AppModal open={open} title="Kelola kelas" size="md" onClose={closeDialog}>
      {errorMessage ? <Notice kind="error" title={errorMessage} /> : null}

      <form onSubmit={handleCreateSubmit} className="flex items-end gap-2">
        <TextInput
          id={`${baseId}-new-class`}
          data-modal-primary-focus
          name="className"
          labelText="Kelas baru"
          placeholder="Contoh: 7A"
          maxLength={40}
          autoCorrect="off"
          spellCheck={false}
          value={newClassName}
          onChange={(event) => {
            setNewClassName(event.target.value);
            setErrorMessage(null);
          }}
        />
        <Button type="submit" renderIcon={Add} disabled={createMutation.isPending}>
          {createMutation.isPending ? "Menambahkan…" : "Tambah"}
        </Button>
      </form>

      {classes.length === 0 ? (
        <p className="type-body text-muted-foreground">
          Belum ada kelas pada tahun ajaran {academicYear}.
        </p>
      ) : (
        <ul className="divide-y divide-border border-y border-border">
          {classes.map((cls) => (
            <li key={cls.id} className="py-2">
              {editingId === cls.id ? (
                <form
                  onSubmit={(event) => handleRenameSubmit(event, cls.id)}
                  className="flex flex-wrap items-end gap-2"
                >
                  <TextInput
                    id={`${baseId}-edit-${cls.id}`}
                    name="updatedClassName"
                    labelText={`Nama baru untuk kelas ${cls.name}`}
                    className="min-w-40 flex-1"
                    maxLength={40}
                    autoCorrect="off"
                    spellCheck={false}
                    value={editingName}
                    onChange={(event) => setEditingName(event.target.value)}
                  />
                  <Button type="submit" kind="tertiary" disabled={renameMutation.isPending}>
                    {renameMutation.isPending ? "Menyimpan…" : "Simpan"}
                  </Button>
                  <Button kind="ghost" onClick={() => setEditingId(null)}>
                    Batal
                  </Button>
                </form>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="type-item">{cls.name}</p>
                    <p className="type-body text-muted-foreground">{cls.studentCount} siswa</p>
                  </div>
                  {confirmDeleteId === cls.id ? (
                    <div className="flex gap-2">
                      <Button
                        kind="danger"
                        size="md"
                        disabled={deleteMutation.isPending}
                        onClick={() => deleteMutation.mutate(cls.id)}
                      >
                        {deleteMutation.isPending ? "Menghapus…" : `Hapus kelas ${cls.name}`}
                      </Button>
                      <Button kind="ghost" size="md" onClick={() => setConfirmDeleteId(null)}>
                        Batal
                      </Button>
                    </div>
                  ) : (
                    <div className="flex gap-2">
                      <Button
                        kind="ghost"
                        size="md"
                        aria-label={`Ubah nama kelas ${cls.name}`}
                        onClick={() => {
                          setConfirmDeleteId(null);
                          setErrorMessage(null);
                          setEditingId(cls.id);
                          setEditingName(cls.name);
                        }}
                      >
                        Ubah nama
                      </Button>
                      {/* Kelas yang masih berisi siswa tidak bisa dihapus. */}
                      {cls.studentCount === 0 ? (
                        <Button
                          kind="danger--ghost"
                          size="md"
                          aria-label={`Hapus kelas ${cls.name}`}
                          onClick={() => {
                            setEditingId(null);
                            setErrorMessage(null);
                            setConfirmDeleteId(cls.id);
                          }}
                        >
                          Hapus
                        </Button>
                      ) : null}
                    </div>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </AppModal>
  );
}
