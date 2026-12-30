import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { ClassScheduleViewer } from "@/components/class-schedule-viewer";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { TableSkeleton } from "@/components/ui/skeleton";
import type { MePayload } from "@/lib/auth";
import { fetchStaffClassSchedules } from "@/routes/public/api";

interface SchedulesPageProps {
  session: MePayload;
  initialClassId?: string;
}

export function SchedulesPage({ session, initialClassId }: SchedulesPageProps) {
  const navigate = useNavigate();
  const [selectedClassId, setSelectedClassId] = useState<string>(initialClassId ?? "");
  const isAdmin = session.user.roles.includes("admin");

  const schedulesQuery = useQuery({
    queryKey: ["schedules", "classes", selectedClassId || null],
    queryFn: () => fetchStaffClassSchedules(selectedClassId || undefined),
  });

  function handleSelectClass(nextClassId: string) {
    setSelectedClassId(nextClassId);
    void navigate({
      to: "/schedules",
      search: nextClassId ? { classId: nextClassId } : {},
      replace: true,
    });
  }

  return (
    <>
      <PageHeader
        title="Jadwal kelas"
        actions={
          isAdmin ? (
            <Button asChild variant="outline">
              <Link to="/admin" search={{ tab: "classSchedules" }}>
                Kelola jadwal
              </Link>
            </Button>
          ) : undefined
        }
      >
        Jadwal pelajaran bersifat informasi dan tidak mengubah jam masuk sekolah.
      </PageHeader>

      {schedulesQuery.isPending ? (
        <TableSkeleton columnCount={4} rowCount={5} aria-label="Memuat jadwal kelas" />
      ) : schedulesQuery.isError ? (
        <Notice
          kind="error"
          title="Jadwal kelas belum bisa dimuat"
          retry={{
            busy: schedulesQuery.isFetching,
            onClick: () => void schedulesQuery.refetch(),
          }}
        >
          {schedulesQuery.error.message}
        </Notice>
      ) : (
        <ClassScheduleViewer
          classes={schedulesQuery.data.classes}
          selectedClassId={schedulesQuery.data.selectedClassId}
          schedule={schedulesQuery.data.schedule}
          onSelectClass={handleSelectClass}
        />
      )}
    </>
  );
}
