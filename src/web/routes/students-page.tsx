import { LIST_LIMIT_ALL } from "@shared/exports";
import { rowNumberForIndex } from "@shared/row-numbers";
import type {
  ClassSummary,
  SortDirection,
  StudentActiveFilter,
  StudentListResponse,
  StudentRecord,
  StudentSortField,
} from "@shared/students";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { createColumnHelper, tableFeatures, useTable } from "@tanstack/react-table";
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { CursorPagination } from "@/components/cursor-pagination";
import { EmptyState } from "@/components/empty-state";
import { SearchField, SelectField } from "@/components/form-fields";
import { Add01Icon, ArrowDown01RoundIcon, MoreVerticalIcon } from "@/components/icons";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { SortHeader } from "@/components/sort-header";
import { StudentPhoto } from "@/components/student-photo";
import { toast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
import type { MePayload } from "@/lib/auth";
import { slugifyExportPart } from "@/lib/export-download";
import {
  buildClassesPdfBlob,
  buildStudentsPdfBlob,
  loadLandscapeLogoDataUrl,
} from "@/lib/report-pdf";
import {
  downloadStudentQrPdfSheet,
  downloadStudentQrPngOrZip,
  type QrCardSchoolIdentity,
} from "@/lib/student-qr-cards";
import { formatAttendanceDate } from "./attendance/format";
import { completeStaffDownload } from "./reports/complete-staff-download";
import { formatGeneratedAtLabel } from "./reports/format";
import { BulkPhotoDialog } from "./students/bulk-photo-dialog";
import { ClassesDialog } from "./students/classes-dialog";
import { ImportXlsxDialog } from "./students/import-xlsx-dialog";
import { DeleteStudentDialog, MoveStudentsDialog, QrCardsDialog } from "./students/student-dialogs";
import { StudentFormDialog } from "./students/student-form-dialog";

const studentTableFeatures = tableFeatures({});
const columnHelper = createColumnHelper<typeof studentTableFeatures, StudentRecord>();

const SORTABLE_COLUMN_LABELS: Record<StudentSortField, string> = {
  name: "Nama siswa",
  nisn: "NISN",
  className: "Kelas",
};

function sortFieldFromColumnId(columnId: string): StudentSortField | null {
  return columnId === "name" || columnId === "nisn" || columnId === "className" ? columnId : null;
}

const EMPTY_CLASSES: ClassSummary[] = [];
const EMPTY_STUDENTS: StudentRecord[] = [];
const EXPORT_PAGE_GUARD = 200;

async function fetchAllStudentsForExport(query: {
  q?: string;
  classId?: string;
  active: StudentActiveFilter;
  sort: StudentSortField;
  dir: SortDirection;
}): Promise<StudentListResponse> {
  const loadPage = async (cursor?: string) => {
    const response = await apiClient.api.students.$get({
      query: {
        ...(query.q ? { q: query.q } : {}),
        ...(query.classId ? { classId: query.classId } : {}),
        active: query.active,
        sort: query.sort,
        dir: query.dir,
        limit: LIST_LIMIT_ALL,
        ...(cursor ? { cursor } : {}),
      },
    });
    if (!response.ok) {
      throw new Error(
        await readApiErrorMessage(response, "Daftar siswa gagal dimuat untuk diunduh."),
      );
    }
    return (await response.json()) as StudentListResponse;
  };

  const first = await loadPage();
  if (!first.nextCursor) {
    return first;
  }

  const students = [...first.students];
  let cursor: string | null = first.nextCursor;
  for (let pageGuard = 0; pageGuard < EXPORT_PAGE_GUARD && cursor; pageGuard += 1) {
    const page = await loadPage(cursor);
    students.push(...page.students);
    cursor = page.nextCursor;
  }
  if (cursor) {
    throw new Error("Daftar siswa terlalu panjang untuk diunduh sekaligus. Persempit filter.");
  }
  return {
    ...first,
    students,
    nextCursor: null,
    filteredCount: Math.max(first.filteredCount, students.length),
  };
}

export function StudentsPage({ session }: { session: MePayload }) {
  const queryClient = useQueryClient();
  const baseId = useId();

  const [searchInput, setSearchInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [classFilter, setClassFilter] = useState<string>("all");
  const [activeFilter, setActiveFilter] = useState<StudentActiveFilter>("all");
  const [sortField, setSortField] = useState<StudentSortField>("name");
  const [sortDir, setSortDir] = useState<SortDirection>("asc");
  const [pageSize, setPageSize] = useState<"25" | "50" | "100">("25");
  const [cursorStack, setCursorStack] = useState<string[]>([]);
  const [sortAnnouncement, setSortAnnouncement] = useState("");

  const [selectedById, setSelectedById] = useState<Map<string, StudentRecord>>(() => new Map());

  const [classesDialogOpen, setClassesDialogOpen] = useState(false);
  const [studentFormOpen, setStudentFormOpen] = useState(false);
  const [editingStudent, setEditingStudent] = useState<StudentRecord | null>(null);
  const [deletingStudent, setDeletingStudent] = useState<StudentRecord | null>(null);
  const [moveDialogOpen, setMoveDialogOpen] = useState(false);
  const [importDialogOpen, setImportDialogOpen] = useState(false);
  const [bulkPhotoOpen, setBulkPhotoOpen] = useState(false);
  const [qrDialogOpen, setQrDialogOpen] = useState(false);
  const [bulkQrBusy, setBulkQrBusy] = useState<"pdf" | "png" | null>(null);
  const [listExportBusy, setListExportBusy] = useState<"students" | "classes" | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      const trimmed = searchInput.trim();
      setDebouncedQuery((prev) => {
        if (prev !== trimmed) {
          setCursorStack([]);
        }
        return trimmed;
      });
    }, 220);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const currentCursor = cursorStack[cursorStack.length - 1];

  const classesQuery = useQuery({
    queryKey: ["classes"],
    queryFn: async () => {
      const response = await apiClient.api.classes.$get();
      if (!response.ok) {
        throw new Error(
          await readApiErrorMessage(response, "Daftar kelas gagal dimuat. Coba lagi."),
        );
      }
      return response.json();
    },
  });

  const studentsQuery = useQuery({
    queryKey: [
      "students",
      {
        q: debouncedQuery,
        classId: classFilter,
        active: activeFilter,
        sort: sortField,
        dir: sortDir,
        limit: pageSize,
        cursor: currentCursor ?? null,
      },
    ],
    queryFn: async () => {
      const response = await apiClient.api.students.$get({
        query: {
          ...(debouncedQuery ? { q: debouncedQuery } : {}),
          ...(classFilter !== "all" ? { classId: classFilter } : {}),
          active: activeFilter,
          sort: sortField,
          dir: sortDir,
          limit: pageSize,
          ...(currentCursor ? { cursor: currentCursor } : {}),
        },
      });
      if (!response.ok) {
        throw new Error(
          await readApiErrorMessage(response, "Daftar siswa gagal dimuat. Coba lagi."),
        );
      }
      return (await response.json()) as StudentListResponse;
    },
  });

  const classes = classesQuery.data?.classes ?? EMPTY_CLASSES;
  const academicYear =
    studentsQuery.data?.academicYear ??
    classesQuery.data?.academicYear ??
    session.school.academicYear;
  const pageStudents = studentsQuery.data?.students ?? EMPTY_STUDENTS;
  const totalCount = studentsQuery.data?.totalCount ?? 0;
  const nextCursor = studentsQuery.data?.nextCursor ?? null;

  // Sinkronkan data siswa terpilih apabila baris pada halaman ini mengalami pembaruan
  useEffect(() => {
    if (pageStudents.length === 0) {
      return;
    }
    setSelectedById((prev) => {
      if (prev.size === 0) {
        return prev;
      }
      let changed = false;
      const next = new Map(prev);
      for (const student of pageStudents) {
        if (next.has(student.id) && next.get(student.id) !== student) {
          next.set(student.id, student);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [pageStudents]);

  const schoolIdentity: QrCardSchoolIdentity = useMemo(
    () => ({
      schoolName: session.school.schoolName,
      academicYear,
      logoSquareKey: session.school.logoSquareKey,
    }),
    [session.school.schoolName, session.school.logoSquareKey, academicYear],
  );

  const toggleActiveMutation = useMutation({
    mutationFn: async ({ id, active }: { id: string; active: boolean }) => {
      const response = await apiClient.api.students[":id"].$patch({
        param: { id },
        json: { active },
      });
      if (!response.ok) {
        throw new Error(
          await readApiErrorMessage(response, "Status siswa belum berubah. Coba lagi."),
        );
      }
      return response.json();
    },
    onSuccess: async (payload) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["students"] }),
        queryClient.invalidateQueries({ queryKey: ["classes"] }),
      ]);
      toast.success(
        payload.student.active
          ? `${payload.student.name} diaktifkan kembali.`
          : `${payload.student.name} dinonaktifkan. Riwayat kehadiran tetap tersimpan.`,
      );
    },
    onError: (error) => {
      toast.error(error.message);
    },
  });

  const handleSingleQrDownload = useCallback(
    async (student: StudentRecord) => {
      try {
        await downloadStudentQrPngOrZip({
          students: [student],
          school: schoolIdentity,
        });
        toast.success(`Kartu QR ${student.name} sudah diunduh.`);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Kartu QR gagal diunduh. Coba lagi.");
      }
    },
    [schoolIdentity],
  );

  const selectedStudents = useMemo(() => Array.from(selectedById.values()), [selectedById]);
  const selectedIds = useMemo(() => Array.from(selectedById.keys()), [selectedById]);

  const allOnPageSelected =
    pageStudents.length > 0 && pageStudents.every((student) => selectedById.has(student.id));
  const someOnPageSelected =
    !allOnPageSelected && pageStudents.some((student) => selectedById.has(student.id));

  const handleToggleAllOnPage = () => {
    setSelectedById((prev) => {
      const next = new Map(prev);
      if (!allOnPageSelected) {
        for (const student of pageStudents) {
          next.set(student.id, student);
        }
      } else {
        for (const student of pageStudents) {
          next.delete(student.id);
        }
      }
      return next;
    });
  };

  const handleToggleRow = (student: StudentRecord) => {
    setSelectedById((prev) => {
      const next = new Map(prev);
      if (!next.delete(student.id)) {
        next.set(student.id, student);
      }
      return next;
    });
  };

  const handleSortToggle = (targetField: StudentSortField) => {
    const nextDir: SortDirection =
      sortField === targetField ? (sortDir === "asc" ? "desc" : "asc") : "asc";
    setSortField(targetField);
    setSortDir(nextDir);
    setCursorStack([]);
    setSortAnnouncement(
      `Diurutkan menurut ${SORTABLE_COLUMN_LABELS[targetField]}, ${nextDir === "asc" ? "menaik" : "menurun"}.`,
    );
  };

  const handleBulkQrDownload = async (format: "pdf" | "png") => {
    if (selectedStudents.length === 0) {
      return;
    }
    setBulkQrBusy(format);
    try {
      const label = `terpilih-${selectedStudents.length}-siswa`;
      if (format === "pdf") {
        const res = await downloadStudentQrPdfSheet({
          students: selectedStudents,
          school: schoolIdentity,
          documentLabel: label,
        });
        toast.success(
          `PDF berisi ${res.count} kartu dalam ${res.pageCount} halaman A4 sudah diunduh.`,
        );
      } else {
        const res = await downloadStudentQrPngOrZip({
          students: selectedStudents,
          school: schoolIdentity,
          archiveLabel: label,
        });
        toast.success(
          res.format === "png"
            ? "Kartu QR sudah diunduh."
            : `ZIP berisi ${res.count} kartu QR sudah diunduh.`,
        );
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Kartu QR gagal dibuat. Coba lagi.");
    } finally {
      setBulkQrBusy(null);
    }
  };

  const handleDownloadStudentsPdf = async () => {
    setListExportBusy("students");
    try {
      const [list, logoDataUrl] = await Promise.all([
        fetchAllStudentsForExport({
          ...(debouncedQuery ? { q: debouncedQuery } : {}),
          ...(classFilter !== "all" ? { classId: classFilter } : {}),
          active: activeFilter,
          sort: sortField,
          dir: sortDir,
        }),
        loadLandscapeLogoDataUrl(session.school.logoLandscapeKey),
      ]);
      const classLabel =
        classFilter === "all"
          ? "Semua kelas"
          : `Kelas ${classes.find((item) => item.id === classFilter)?.name ?? classFilter}`;
      const activeLabel =
        activeFilter === "active"
          ? "Aktif"
          : activeFilter === "inactive"
            ? "Nonaktif"
            : "Semua status";
      const filterParts = [classLabel, activeLabel];
      if (debouncedQuery) {
        filterParts.push(`Pencarian ${debouncedQuery}`);
      }
      const blob = await buildStudentsPdfBlob({
        schoolName: session.school.schoolName,
        academicYear: list.academicYear,
        generatedAtLabel: formatGeneratedAtLabel(session.school.timezone),
        logoDataUrl,
        scopeLabel: filterParts.join(", "),
        rows: list.students,
      });
      const classSlug =
        classFilter === "all"
          ? "semua-kelas"
          : slugifyExportPart(classes.find((item) => item.id === classFilter)?.name ?? classFilter);
      const filename = `daftar-siswa-${classSlug || "kelas"}.pdf`;
      await completeStaffDownload({
        blob,
        filename,
        archive: {
          kind: "students_pdf",
          filename,
          ...(classFilter !== "all" ? { classId: classFilter } : {}),
        },
        successMessage: "PDF daftar siswa sudah diunduh.",
      });
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "PDF daftar siswa gagal disusun. Coba lagi.",
      );
    } finally {
      setListExportBusy(null);
    }
  };

  const handleDownloadClassesPdf = async () => {
    setListExportBusy("classes");
    try {
      const logoDataUrl = await loadLandscapeLogoDataUrl(session.school.logoLandscapeKey);
      const blob = await buildClassesPdfBlob({
        schoolName: session.school.schoolName,
        academicYear,
        generatedAtLabel: formatGeneratedAtLabel(session.school.timezone),
        logoDataUrl,
        rows: classes,
      });
      const filename = "daftar-kelas.pdf";
      await completeStaffDownload({
        blob,
        filename,
        archive: {
          kind: "classes_pdf",
          filename,
        },
        successMessage: "PDF daftar kelas sudah diunduh.",
      });
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "PDF daftar kelas gagal disusun. Coba lagi.",
      );
    } finally {
      setListExportBusy(null);
    }
  };

  const currentPage = cursorStack.length + 1;
  const currentPageSize = Number(pageSize);

  const columns = useMemo(
    () =>
      columnHelper.columns([
        columnHelper.display({
          id: "rowNo",
          header: "No.",
        }),
        columnHelper.accessor("name", {
          id: "name",
          header: "Nama siswa",
          cell: ({ row }) => (
            <div className="flex min-w-48 items-center gap-3 py-1">
              <StudentPhoto
                studentId={row.original.id}
                name={row.original.name}
                photoUpdatedAt={row.original.photoUpdatedAt}
                size="table"
              />
              <Link
                to="/reports/students/$studentId"
                params={{ studentId: row.original.id }}
                search={{ from: "students" }}
                className="text-foreground underline-offset-4 hover:underline"
              >
                {row.original.name}
              </Link>
            </div>
          ),
        }),
        columnHelper.accessor("nisn", {
          id: "nisn",
          header: "NISN",
          cell: ({ row }) => (
            <div className="tabular-nums">
              <p>{row.original.nisn}</p>
              {row.original.nis ? (
                <p className="type-help text-muted-foreground">NIS {row.original.nis}</p>
              ) : null}
            </div>
          ),
        }),
        columnHelper.accessor("className", {
          id: "className",
          header: "Kelas",
          cell: ({ row }) => row.original.className,
        }),
        columnHelper.display({
          id: "status",
          header: "Status",
          cell: ({ row }) => (row.original.active ? "Aktif" : "Nonaktif"),
        }),
        columnHelper.display({
          id: "lastAttendance",
          header: "Terakhir tercatat",
          cell: ({ row }) =>
            row.original.lastAttendanceDate
              ? formatAttendanceDate(row.original.lastAttendanceDate)
              : "Belum pernah",
        }),
        columnHelper.display({
          id: "actions",
          header: "Tindakan",
          cell: ({ row }) => {
            const student = row.original;
            return (
              <div className="flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Ubah data ${student.name}`}
                  onClick={() => {
                    setEditingStudent(student);
                    setStudentFormOpen(true);
                  }}
                >
                  Ubah
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Tindakan lain untuk ${student.name}`}
                    >
                      <MoreVerticalIcon aria-hidden="true" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem asChild>
                      <Link
                        to="/reports/students/$studentId"
                        params={{ studentId: student.id }}
                        search={{ from: "students" }}
                      >
                        Riwayat
                      </Link>
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => void handleSingleQrDownload(student)}>
                      Unduh kartu QR
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      disabled={toggleActiveMutation.isPending}
                      onSelect={() =>
                        toggleActiveMutation.mutate({ id: student.id, active: !student.active })
                      }
                    >
                      {student.active ? "Nonaktifkan" : "Aktifkan"}
                    </DropdownMenuItem>
                    {/* Siswa yang sudah punya catatan kehadiran hanya bisa dinonaktifkan (D-32). */}
                    {student.lastAttendanceDate === null ? (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          variant="destructive"
                          onSelect={() => setDeletingStudent(student)}
                        >
                          Hapus
                        </DropdownMenuItem>
                      </>
                    ) : null}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            );
          },
        }),
      ]),
    [toggleActiveMutation, handleSingleQrDownload],
  );

  const table = useTable({
    features: studentTableFeatures,
    columns,
    data: pageStudents,
  });

  const hasActiveFilters =
    searchInput.trim().length > 0 || classFilter !== "all" || activeFilter !== "all";

  const clearFilters = () => {
    setSearchInput("");
    setDebouncedQuery("");
    setClassFilter("all");
    setActiveFilter("all");
    setCursorStack([]);
  };
  const openNewStudent = () => {
    setEditingStudent(null);
    setStudentFormOpen(true);
  };
  const noClasses = classesQuery.isSuccess && classes.length === 0;

  return (
    <>
      <PageHeader
        title="Data siswa"
        actions={
          <>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" disabled={listExportBusy !== null}>
                  {listExportBusy ? "Menyusun PDF…" : "Lainnya"}
                  <ArrowDown01RoundIcon aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => setClassesDialogOpen(true)}>
                  Kelola kelas
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setBulkPhotoOpen(true)}>
                  Unggah foto sekaligus
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={classes.length === 0 && selectedStudents.length === 0}
                  onSelect={() => setQrDialogOpen(true)}
                >
                  Cetak kartu QR
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void handleDownloadStudentsPdf()}>
                  Unduh PDF daftar siswa
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={classesQuery.isPending}
                  onSelect={() => void handleDownloadClassesPdf()}
                >
                  Unduh PDF daftar kelas
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button variant="outline" onClick={() => setImportDialogOpen(true)}>
              Impor Excel
            </Button>
            {noClasses ? null : (
              <Button onClick={openNewStudent}>
                <Add01Icon aria-hidden="true" />
                Tambah siswa
              </Button>
            )}
          </>
        }
      >
        Tahun ajaran {academicYear}, {totalCount} siswa di {classes.length} kelas
      </PageHeader>

      {classesQuery.isError ? (
        <Notice
          kind="error"
          title="Daftar kelas gagal dimuat"
          retry={{ busy: classesQuery.isFetching, onClick: () => void classesQuery.refetch() }}
        >
          {classesQuery.error.message}
        </Notice>
      ) : null}

      {noClasses ? (
        <EmptyState
          image="/illustrations/empty-classes.png"
          title="Belum ada kelas"
          actions={<Button onClick={() => setClassesDialogOpen(true)}>Tambah kelas</Button>}
        >
          Tambah kelas dulu, atau impor Excel untuk membuat kelas dan siswa sekaligus.
        </EmptyState>
      ) : null}

      {noClasses || (studentsQuery.isSuccess && totalCount === 0 && !hasActiveFilters) ? null : (
        <search
          aria-label="Filter data siswa"
          className="grid grid-cols-2 items-end gap-4 lg:grid-cols-[2fr_1fr_1fr_1fr_auto]"
        >
          <div className="col-span-2 lg:col-span-1">
            <SearchField
              id={`${baseId}-search`}
              label="Cari siswa"
              placeholder="Cari nama, NISN, atau NIS"
              clearLabel="Hapus pencarian"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              onClear={() => {
                setSearchInput("");
                setDebouncedQuery("");
                setCursorStack([]);
              }}
            />
          </div>
          <SelectField
            id={`${baseId}-class`}
            name="classId"
            label="Kelas"
            value={classFilter}
            onChange={(event) => {
              setClassFilter(event.target.value);
              setCursorStack([]);
            }}
          >
            <option value="all">Semua kelas</option>
            {classes.map((cls) => (
              <option key={cls.id} value={cls.id}>
                {cls.name} ({cls.studentCount})
              </option>
            ))}
          </SelectField>
          <SelectField
            id={`${baseId}-active`}
            name="active"
            label="Status"
            value={activeFilter}
            onChange={(event) => {
              setActiveFilter(event.target.value as StudentActiveFilter);
              setCursorStack([]);
            }}
          >
            <option value="all">Semua status</option>
            <option value="active">Aktif</option>
            <option value="inactive">Nonaktif</option>
          </SelectField>
          <SelectField
            id={`${baseId}-limit`}
            name="limit"
            label="Baris per halaman"
            value={pageSize}
            onChange={(event) => {
              setPageSize(event.target.value as "25" | "50" | "100");
              setCursorStack([]);
            }}
          >
            <option value="25">25</option>
            <option value="50">50</option>
            <option value="100">100</option>
          </SelectField>
          {hasActiveFilters ? (
            <Button variant="ghost" onClick={clearFilters}>
              Hapus filter
            </Button>
          ) : null}
        </search>
      )}

      <p role="status" className="sr-only">
        {sortAnnouncement}
      </p>

      {studentsQuery.isPending ? (
        <TableSkeleton columnCount={8} rowCount={8} aria-label="Memuat data siswa" />
      ) : null}

      {studentsQuery.isError ? (
        <Notice
          kind="error"
          title="Data siswa gagal dimuat"
          retry={{ busy: studentsQuery.isFetching, onClick: () => void studentsQuery.refetch() }}
        >
          {studentsQuery.error.message}
        </Notice>
      ) : null}

      {studentsQuery.isSuccess && pageStudents.length === 0 && !noClasses ? (
        hasActiveFilters ? (
          <p className="type-body py-8 text-muted-foreground">
            Tidak ada siswa yang cocok. Ubah atau hapus filter.
          </p>
        ) : (
          <EmptyState image="/illustrations/empty-students.png" title="Belum ada siswa">
            Tambah siswa satu per satu, atau impor dari Excel.
          </EmptyState>
        )
      ) : null}

      {studentsQuery.isSuccess && pageStudents.length > 0 ? (
        <section aria-label="Data siswa" className="space-y-4">
          {selectedStudents.length > 0 ? (
            <section
              aria-label="Tindakan untuk siswa terpilih"
              className="flex flex-wrap items-center gap-2 rounded-md bg-surface px-4 py-2"
            >
              <p className="type-item me-auto">{selectedStudents.length} siswa dipilih</p>
              <Button
                variant="ghost"
                size="sm"
                disabled={classes.length === 0}
                onClick={() => setMoveDialogOpen(true)}
              >
                Pindah kelas
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={bulkQrBusy !== null}
                onClick={() => void handleBulkQrDownload("pdf")}
              >
                {bulkQrBusy === "pdf" ? "Menyusun PDF…" : "Kartu QR (PDF)"}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={bulkQrBusy !== null}
                onClick={() => void handleBulkQrDownload("png")}
              >
                {bulkQrBusy === "png" ? "Menyusun PNG…" : "Kartu QR (PNG)"}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setSelectedById(new Map())}>
                Batalkan pilihan
              </Button>
            </section>
          ) : null}

          <Table aria-label="Data siswa" wrapperClassName="border-y border-border">
            <TableHeader>
              {table.getHeaderGroups().map((group) => (
                <TableRow key={group.id}>
                  <TableHead className="w-12">
                    <Checkbox
                      id={`${baseId}-select-all`}
                      aria-label="Pilih semua siswa di halaman ini"
                      checked={allOnPageSelected}
                      indeterminate={someOnPageSelected}
                      onCheckedChange={handleToggleAllOnPage}
                    />
                  </TableHead>
                  {group.headers.map((header) => {
                    if (header.column.id === "rowNo") {
                      return (
                        <TableHead key={header.id} className="w-12 text-right">
                          <table.FlexRender header={header} />
                        </TableHead>
                      );
                    }
                    const field = sortFieldFromColumnId(header.column.id);
                    return field ? (
                      <SortHeader
                        key={header.id}
                        label={SORTABLE_COLUMN_LABELS[field]}
                        active={sortField === field}
                        direction={sortDir}
                        onToggle={() => handleSortToggle(field)}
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
              {table.getRowModel().rows.map((row, visibleIndex) => {
                const student = row.original;
                const selected = selectedById.has(student.id);
                return (
                  <TableRow key={row.id} data-state={selected ? "selected" : undefined}>
                    <TableCell className="w-12">
                      <Checkbox
                        id={`${baseId}-select-${student.id}`}
                        aria-label={`Pilih ${student.name}`}
                        checked={selected}
                        onCheckedChange={() => handleToggleRow(student)}
                      />
                    </TableCell>
                    {row.getAllCells().map((cell) =>
                      cell.column.id === "rowNo" ? (
                        <TableCell key={cell.id} className="w-12 text-right tabular-nums">
                          {rowNumberForIndex(visibleIndex, currentPage, currentPageSize)}
                        </TableCell>
                      ) : (
                        <TableCell key={cell.id}>
                          <table.FlexRender cell={cell} />
                        </TableCell>
                      ),
                    )}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>

          <CursorPagination
            page={cursorStack.length + 1}
            hasNext={nextCursor !== null}
            busy={studentsQuery.isFetching}
            onPrevious={() => setCursorStack((prev) => prev.slice(0, -1))}
            onNext={() => {
              if (nextCursor) {
                setCursorStack((prev) => [...prev, nextCursor]);
              }
            }}
          />
        </section>
      ) : null}

      <ClassesDialog
        open={classesDialogOpen}
        onClose={() => setClassesDialogOpen(false)}
        classes={classes}
        academicYear={academicYear}
        onClassMutated={({ previousId, nextId }) => {
          if (classFilter === previousId) {
            setClassFilter(nextId ?? "all");
            setCursorStack([]);
          }
        }}
      />

      <StudentFormDialog
        open={studentFormOpen}
        onClose={() => {
          setStudentFormOpen(false);
          setEditingStudent(null);
        }}
        editingStudent={editingStudent}
        classes={classes}
        defaultClassId={classFilter !== "all" ? classFilter : undefined}
        onOpenManageClasses={() => setClassesDialogOpen(true)}
      />

      <DeleteStudentDialog
        student={deletingStudent}
        onClose={() => setDeletingStudent(null)}
        onDeleted={(deletedId) => {
          setSelectedById((prev) => {
            if (!prev.has(deletedId)) {
              return prev;
            }
            const next = new Map(prev);
            next.delete(deletedId);
            return next;
          });
        }}
      />

      <MoveStudentsDialog
        open={moveDialogOpen}
        onClose={() => setMoveDialogOpen(false)}
        selectedIds={selectedIds}
        classes={classes}
        onMoved={() => setSelectedById(new Map())}
      />

      <ImportXlsxDialog
        open={importDialogOpen}
        onClose={() => setImportDialogOpen(false)}
        academicYear={academicYear}
      />

      <BulkPhotoDialog open={bulkPhotoOpen} onClose={() => setBulkPhotoOpen(false)} />

      <QrCardsDialog
        open={qrDialogOpen}
        onClose={() => setQrDialogOpen(false)}
        classes={classes}
        selectedStudents={selectedStudents}
        defaultClassId={classFilter !== "all" ? classFilter : undefined}
        school={schoolIdentity}
      />
    </>
  );
}
