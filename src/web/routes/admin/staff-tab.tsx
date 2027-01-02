import { zodResolver } from "@hookform/resolvers/zod";
import { STAFF_ROLE_LABELS, STAFF_ROLES, type StaffRole } from "@shared/domain";
import {
  type CreateStaffInput,
  CreateStaffInputSchema,
  type StaffProfile,
  type UpdateStaffInput,
  UpdateStaffInputSchema,
} from "@shared/schemas";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createColumnHelper,
  createSortedRowModel,
  rowSortingFeature,
  type SortingState,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import { useId, useMemo, useState } from "react";
import { Controller, type Resolver, useForm } from "react-hook-form";
import { AppModal } from "@/components/app-modal";
import {
  CheckboxField,
  PasswordField,
  SearchField,
  SelectField,
  TextField,
} from "@/components/form-fields";
import { Add01Icon } from "@/components/icons";
import { Notice } from "@/components/notice";
import { SortHeader } from "@/components/sort-header";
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
import { apiClient, readApiErrorMessage } from "@/lib/api";

const idCollator = new Intl.Collator("id", { numeric: true, sensitivity: "base" });

const staffTableFeatures = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
});

const columnHelper = createColumnHelper<typeof staffTableFeatures, StaffProfile>();

const EMPTY_STAFF_FORM: CreateStaffInput = {
  name: "",
  username: "",
  nip: "",
  password: "",
  allowedGoogleEmail: "",
  roles: ["duty_teacher"],
  active: true,
  homeroomClassName: "",
};

function StaffFormDialog({
  editingStaff,
  currentAdminUid,
  onClose,
}: {
  editingStaff: StaffProfile | null;
  currentAdminUid: string;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const baseId = useId();
  const formId = `${baseId}-form`;
  const [formError, setFormError] = useState<string | null>(null);
  const isSelf = editingStaff?.uid === currentAdminUid;

  const form = useForm<CreateStaffInput>({
    // Kedua skema memakai isian yang sama. Aturan sandinya berbeda saat mengubah akun.
    resolver: (editingStaff
      ? zodResolver(UpdateStaffInputSchema)
      : zodResolver(CreateStaffInputSchema)) as Resolver<CreateStaffInput>,
    mode: "onTouched",
    defaultValues: editingStaff
      ? {
          name: editingStaff.name,
          username: editingStaff.username,
          nip: editingStaff.nip ?? "",
          password: "",
          allowedGoogleEmail: editingStaff.allowedGoogleEmail ?? "",
          roles: editingStaff.roles,
          active: editingStaff.active,
          homeroomClassName: editingStaff.homeroomClassName ?? "",
        }
      : EMPTY_STAFF_FORM,
  });

  const saveMutation = useMutation({
    mutationFn: async (values: CreateStaffInput) => {
      const normalizedNip = values.nip && values.nip.trim().length > 0 ? values.nip.trim() : null;
      const payload = {
        ...values,
        nip: normalizedNip,
      };
      const response = editingStaff
        ? await apiClient.api.admin.staff[":uid"].$patch({
            param: { uid: editingStaff.uid },
            json: payload satisfies UpdateStaffInput,
          })
        : await apiClient.api.admin.staff.$post({ json: payload });
      if (!response.ok) {
        throw new Error(
          await readApiErrorMessage(response, "Akun staf belum tersimpan. Coba lagi."),
        );
      }
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["admin", "staff"] });
      if (editingStaff) {
        await queryClient.invalidateQueries({ queryKey: ["me"] });
      }
      toast.success(editingStaff ? "Perubahan akun sudah disimpan." : "Akun staf ditambahkan.");
      onClose();
    },
    onError: (error) => {
      setFormError(error.message);
    },
  });

  const { errors } = form.formState;
  const showHomeroomField = (form.watch("roles") ?? []).includes("homeroom_teacher");

  return (
    <AppModal
      open
      title={editingStaff ? "Ubah akun staf" : "Tambah staf"}
      locked={saveMutation.isPending}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" disabled={saveMutation.isPending} onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" form={formId} disabled={saveMutation.isPending}>
            {saveMutation.isPending
              ? "Menyimpan…"
              : editingStaff
                ? "Simpan perubahan"
                : "Tambah staf"}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="space-y-6"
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
          label="Nama lengkap"
          error={errors.name?.message}
          {...form.register("name")}
        />
        <TextField
          id={`${baseId}-username`}
          label="Username"
          helperText="Contoh: budi.piket"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          error={errors.username?.message}
          {...form.register("username")}
        />
        <TextField
          id={`${baseId}-nip`}
          label="NIP (opsional)"
          inputMode="numeric"
          maxLength={30}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          error={errors.nip?.message}
          {...form.register("nip")}
        />
        <PasswordField
          id={`${baseId}-password`}
          label={editingStaff ? "Sandi baru (opsional)" : "Kata sandi"}
          helperText={
            editingStaff ? "Kosongkan jika sandinya tidak diganti." : "Minimal 8 karakter."
          }
          autoComplete="new-password"
          showPasswordLabel="Tampilkan sandi"
          hidePasswordLabel="Sembunyikan sandi"
          error={errors.password?.message}
          {...form.register("password")}
        />
        <TextField
          id={`${baseId}-email`}
          type="email"
          label="Email Google (opsional)"
          helperText={
            editingStaff?.allowedGoogleEmail
              ? "Kosongkan untuk mencabut akses Google."
              : "Isi jika staf masuk dengan akun Google."
          }
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          error={errors.allowedGoogleEmail?.message}
          {...form.register("allowedGoogleEmail")}
        />

        <Controller
          control={form.control}
          name="roles"
          render={({ field }) => (
            <fieldset
              aria-invalid={errors.roles ? true : undefined}
              aria-describedby={errors.roles ? `${baseId}-roles-error` : undefined}
              className="space-y-2"
            >
              <legend className="text-sm font-medium leading-none text-foreground">Peran</legend>
              <div className="grid grid-cols-1 gap-x-4 gap-y-1 pt-1 sm:grid-cols-2">
                {STAFF_ROLES.map((role) => (
                  <CheckboxField
                    key={role}
                    id={`${baseId}-role-${role}`}
                    label={STAFF_ROLE_LABELS[role]}
                    checked={field.value.includes(role)}
                    // Admin tidak bisa mencabut peran admin miliknya sendiri.
                    disabled={isSelf && role === "admin"}
                    onCheckedChange={(checked) => {
                      field.onChange(
                        checked
                          ? Array.from(new Set([...field.value, role]))
                          : field.value.filter((item) => item !== role),
                      );
                    }}
                  />
                ))}
              </div>
              {errors.roles?.message ? (
                <p
                  id={`${baseId}-roles-error`}
                  role="alert"
                  className="type-help text-status-reject"
                >
                  {errors.roles.message}
                </p>
              ) : null}
            </fieldset>
          )}
        />

        {showHomeroomField ? (
          <TextField
            id={`${baseId}-class`}
            label="Kelas yang diampu (opsional)"
            helperText="Contoh: 7A"
            error={errors.homeroomClassName?.message}
            {...form.register("homeroomClassName")}
          />
        ) : null}

        <Controller
          control={form.control}
          name="active"
          render={({ field }) => (
            <CheckboxField
              id={`${baseId}-active`}
              label="Boleh masuk ke aplikasi"
              checked={Boolean(field.value)}
              disabled={isSelf}
              onCheckedChange={(checked) => field.onChange(checked)}
            />
          )}
        />
      </form>
    </AppModal>
  );
}

const EMPTY_STAFF: StaffProfile[] = [];

export function StaffTab({ currentAdminUid }: { currentAdminUid: string }) {
  const queryClient = useQueryClient();
  const baseId = useId();
  const [searchQuery, setSearchQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState<"all" | StaffRole>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive">("all");
  const [sorting, setSorting] = useState<SortingState>([{ id: "name", desc: false }]);
  const [sortStatusText, setSortStatusText] = useState("");
  const [dialog, setDialog] = useState<{ staff: StaffProfile | null } | null>(null);

  const staffQuery = useQuery({
    queryKey: ["admin", "staff"],
    queryFn: async () => {
      const response = await apiClient.api.admin.staff.$get();
      if (!response.ok) {
        throw new Error(
          await readApiErrorMessage(response, "Daftar akun staf gagal dimuat. Coba lagi."),
        );
      }
      const data = (await response.json()) as { staff: StaffProfile[] };
      return data.staff;
    },
  });

  const toggleActiveMutation = useMutation({
    mutationFn: async ({ uid, active }: { uid: string; active: boolean }) => {
      const response = await apiClient.api.admin.staff[":uid"].$patch({
        param: { uid },
        json: { active },
      });
      if (!response.ok) {
        throw new Error(
          await readApiErrorMessage(response, "Status akun belum berubah. Coba lagi."),
        );
      }
      return response.json();
    },
    onSuccess: async (_data, variables) => {
      await queryClient.invalidateQueries({ queryKey: ["admin", "staff"] });
      toast.success(variables.active ? "Akun staf diaktifkan." : "Akun staf dinonaktifkan.");
    },
    onError: (error) => {
      toast.error(error.message);
    },
  });

  const filteredStaff = useMemo(() => {
    const source = staffQuery.data ?? EMPTY_STAFF;
    const query = searchQuery.trim().toLowerCase();

    return source.filter((staff) => {
      if (roleFilter !== "all" && !staff.roles.includes(roleFilter)) {
        return false;
      }
      if (statusFilter === "active" && !staff.active) {
        return false;
      }
      if (statusFilter === "inactive" && staff.active) {
        return false;
      }
      if (query) {
        const haystack = [
          staff.name,
          staff.username,
          staff.nip ?? "",
          staff.allowedGoogleEmail ?? "",
          staff.homeroomClassName ?? "",
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(query)) {
          return false;
        }
      }
      return true;
    });
  }, [staffQuery.data, searchQuery, roleFilter, statusFilter]);

  const columns = useMemo(
    () =>
      columnHelper.columns([
        columnHelper.display({
          id: "rowNo",
          header: "No.",
        }),
        columnHelper.accessor("name", {
          header: "Staf",
          enableSorting: true,
          sortFn: (rowA, rowB) => idCollator.compare(rowA.original.name, rowB.original.name),
          cell: ({ row }) => (
            <div className="min-w-40 py-2">
              <p className="text-foreground">{row.original.name}</p>
              <p className="type-help text-muted-foreground">{row.original.username}</p>
              {row.original.nip ? (
                <p className="type-help text-muted-foreground tabular-nums">
                  NIP {row.original.nip}
                </p>
              ) : null}
            </div>
          ),
        }),
        columnHelper.display({
          id: "roles",
          header: "Peran",
          cell: ({ row }) =>
            row.original.roles
              .map((role) =>
                role === "homeroom_teacher" && row.original.homeroomClassName
                  ? `${STAFF_ROLE_LABELS[role]} ${row.original.homeroomClassName}`
                  : STAFF_ROLE_LABELS[role],
              )
              .join(", "),
        }),
        columnHelper.display({
          id: "auth",
          header: "Cara masuk",
          cell: ({ row }) => (
            <>
              {row.original.hasPassword ? <p>Kata sandi</p> : null}
              {row.original.allowedGoogleEmail ? (
                <p className="max-w-56 truncate">{row.original.allowedGoogleEmail}</p>
              ) : null}
              {!row.original.hasPassword && !row.original.allowedGoogleEmail ? (
                <p>Belum diatur</p>
              ) : null}
            </>
          ),
        }),
        columnHelper.accessor((row) => (row.active ? 1 : 0), {
          id: "active",
          header: "Status",
          enableSorting: true,
          cell: ({ row }) => (row.original.active ? "Aktif" : "Nonaktif"),
        }),
        columnHelper.display({
          id: "actions",
          header: "Tindakan",
          cell: ({ row }) => (
            <div className="flex items-center gap-2">
              <Button
                variant="ghost"
                size="sm"
                aria-label={`Ubah akun ${row.original.name}`}
                onClick={() => setDialog({ staff: row.original })}
              >
                Ubah
              </Button>
              {row.original.uid === currentAdminUid ? null : (
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`${row.original.active ? "Nonaktifkan" : "Aktifkan"} akun ${row.original.name}`}
                  disabled={toggleActiveMutation.isPending}
                  onClick={() =>
                    toggleActiveMutation.mutate({
                      uid: row.original.uid,
                      active: !row.original.active,
                    })
                  }
                >
                  {row.original.active ? "Nonaktifkan" : "Aktifkan"}
                </Button>
              )}
            </div>
          ),
        }),
      ]),
    [currentAdminUid, toggleActiveMutation],
  );

  const table = useTable({
    features: staffTableFeatures,
    columns,
    data: filteredStaff,
    state: { sorting },
    onSortingChange: (updater) => {
      const next = typeof updater === "function" ? updater(sorting) : updater;
      setSorting(next);
      const primary = next[0];
      if (primary) {
        const label = primary.id === "active" ? "Status" : "Staf";
        const dirLabel = primary.desc ? "menurun" : "menaik";
        setSortStatusText(
          `Diurutkan menurut ${label} (${dirLabel}), ${filteredStaff.length} baris.`,
        );
      }
    },
  });

  const hasActiveFilters =
    searchQuery.trim().length > 0 || roleFilter !== "all" || statusFilter !== "all";

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <search
          aria-label="Filter daftar akun staf"
          className="grid flex-1 grid-cols-2 items-end gap-4 lg:grid-cols-[2fr_1fr_1fr_auto]"
        >
          <div className="col-span-2 lg:col-span-1">
            <SearchField
              id={`${baseId}-search`}
              label="Cari staf"
              placeholder="Cari nama, username, NIP, email, atau kelas"
              clearLabel="Hapus pencarian"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              onClear={() => setSearchQuery("")}
            />
          </div>
          <SelectField
            id={`${baseId}-role`}
            label="Peran"
            value={roleFilter}
            onChange={(event) => setRoleFilter(event.target.value as "all" | StaffRole)}
          >
            <option value="all">Semua peran</option>
            {STAFF_ROLES.map((role) => (
              <option key={role} value={role}>
                {STAFF_ROLE_LABELS[role]}
              </option>
            ))}
          </SelectField>
          <SelectField
            id={`${baseId}-status`}
            label="Status"
            value={statusFilter}
            onChange={(event) =>
              setStatusFilter(event.target.value as "all" | "active" | "inactive")
            }
          >
            <option value="all">Semua status</option>
            <option value="active">Aktif</option>
            <option value="inactive">Nonaktif</option>
          </SelectField>
          {hasActiveFilters ? (
            <Button
              variant="ghost"
              onClick={() => {
                setSearchQuery("");
                setRoleFilter("all");
                setStatusFilter("all");
              }}
            >
              Hapus filter
            </Button>
          ) : null}
        </search>

        <Button onClick={() => setDialog({ staff: null })}>
          <Add01Icon aria-hidden="true" />
          Tambah staf
        </Button>
      </div>

      <p role="status" className="sr-only">
        {sortStatusText}
      </p>

      {staffQuery.isPending ? (
        <TableSkeleton columnCount={6} rowCount={6} aria-label="Memuat akun staf" />
      ) : null}

      {staffQuery.isError ? (
        <Notice
          kind="error"
          title="Daftar akun staf gagal dimuat"
          retry={{ busy: staffQuery.isFetching, onClick: () => void staffQuery.refetch() }}
        >
          {staffQuery.error.message}
        </Notice>
      ) : null}

      {staffQuery.isSuccess && filteredStaff.length === 0 ? (
        <p className="type-body text-muted-foreground">
          {hasActiveFilters
            ? "Tidak ada akun staf yang cocok. Ubah atau hapus filter."
            : "Belum ada akun staf."}
        </p>
      ) : null}

      {staffQuery.isSuccess && filteredStaff.length > 0 ? (
        <Table aria-label="Daftar akun staf">
          <TableHeader>
            {table.getHeaderGroups().map((group) => (
              <TableRow key={group.id} className="hover:bg-transparent">
                {group.headers.map((header) => {
                  if (header.column.id === "rowNo") {
                    return (
                      <TableHead key={header.id} className="w-12 text-right">
                        <table.FlexRender header={header} />
                      </TableHead>
                    );
                  }
                  const sorted = header.column.getIsSorted();
                  return header.column.getCanSort() ? (
                    <SortHeader
                      key={header.id}
                      label={header.column.id === "active" ? "Status" : "Staf"}
                      active={sorted !== false}
                      direction={sorted === "desc" ? "desc" : "asc"}
                      onToggle={() => header.column.toggleSorting(sorted === "asc")}
                    >
                      <table.FlexRender header={header} />
                    </SortHeader>
                  ) : (
                    <TableHead key={header.id}>
                      <table.FlexRender header={header} />
                    </TableHead>
                  );
                })}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody>
            {table.getRowModel().rows.map((row, visibleIndex) => (
              <TableRow key={row.id}>
                {row.getAllCells().map((cell) =>
                  cell.column.id === "rowNo" ? (
                    <TableCell key={cell.id} className="w-12 text-right tabular-nums">
                      {visibleIndex + 1}
                    </TableCell>
                  ) : (
                    <TableCell key={cell.id}>
                      <table.FlexRender cell={cell} />
                    </TableCell>
                  ),
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : null}

      {dialog ? (
        <StaffFormDialog
          key={dialog.staff?.uid ?? "new"}
          editingStaff={dialog.staff}
          currentAdminUid={currentAdminUid}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </div>
  );
}
