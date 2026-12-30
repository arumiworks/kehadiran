import {
  CLASS_SCHEDULE_DAY_LABELS,
  CLASS_SCHEDULE_DAYS,
  type ClassScheduleDay,
  type PublicScheduleClassOption,
  type PublicScheduleSlot,
} from "@shared/public-info";
import { useId, useMemo, useState } from "react";
import { EmptyState } from "@/components/empty-state";
import { SelectField } from "@/components/form-fields";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

export interface ScheduleViewerSlot {
  dayOfWeek: ClassScheduleDay;
  period: number;
  startTime: string;
  endTime: string;
  subjectCode?: string;
  subjectName: string;
  teacherName: string | null;
}

export interface ScheduleViewerClassData {
  classId: string;
  className: string;
  grade: number | null;
  schoolYear: string;
  slots: ScheduleViewerSlot[] | PublicScheduleSlot[];
}

interface ClassScheduleViewerProps {
  classes: readonly PublicScheduleClassOption[];
  selectedClassId: string | null;
  schedule: ScheduleViewerClassData | null;
  onSelectClass: (classId: string) => void;
  tableCaptionPrefix?: string;
}

function formatTimeDot(hhmm: string): string {
  return hhmm.trim().replace(":", ".");
}

export function ClassScheduleViewer({
  classes,
  selectedClassId,
  schedule,
  onSelectClass,
  tableCaptionPrefix = "Jadwal kelas",
}: ClassScheduleViewerProps) {
  const baseId = useId();
  const [selectedDay, setSelectedDay] = useState<"all" | ClassScheduleDay>("all");

  const activeDays = useMemo<ClassScheduleDay[]>(() => {
    if (selectedDay !== "all") {
      return [selectedDay];
    }
    return [...CLASS_SCHEDULE_DAYS];
  }, [selectedDay]);

  const slotsByDay = useMemo(() => {
    const grouped = new Map<ClassScheduleDay, ScheduleViewerSlot[]>();
    for (const day of CLASS_SCHEDULE_DAYS) {
      grouped.set(day, []);
    }
    for (const slot of schedule?.slots ?? []) {
      const list = grouped.get(slot.dayOfWeek) ?? [];
      list.push(slot);
      grouped.set(slot.dayOfWeek, list);
    }
    for (const list of grouped.values()) {
      list.sort((left, right) => {
        if (left.period !== right.period) {
          return left.period - right.period;
        }
        return left.startTime.localeCompare(right.startTime);
      });
    }
    return grouped;
  }, [schedule?.slots]);

  if (classes.length === 0) {
    return (
      <EmptyState title="Belum ada kelas">
        Jadwal pelajaran akan tampil setelah kelas dan jadwal ditambahkan oleh admin sekolah.
      </EmptyState>
    );
  }

  const visibleDays =
    selectedDay === "all"
      ? activeDays.filter((day) => (slotsByDay.get(day)?.length ?? 0) > 0)
      : activeDays;
  const totalSlots = schedule?.slots.length ?? 0;

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:max-w-lg sm:grid-cols-2">
        <SelectField
          id={`${baseId}-class`}
          label="Pilih kelas"
          value={selectedClassId ?? classes[0]?.classId ?? ""}
          onChange={(event) => onSelectClass(event.target.value)}
        >
          {classes.map((cls) => (
            <option key={cls.classId} value={cls.classId}>
              {cls.className}
            </option>
          ))}
        </SelectField>

        <SelectField
          id={`${baseId}-day`}
          label="Hari"
          value={String(selectedDay)}
          onChange={(event) => {
            const raw = event.target.value;
            setSelectedDay(raw === "all" ? "all" : (Number(raw) as ClassScheduleDay));
          }}
        >
          <option value="all">Semua hari</option>
          {CLASS_SCHEDULE_DAYS.map((day) => (
            <option key={day} value={String(day)}>
              {CLASS_SCHEDULE_DAY_LABELS[day]}
            </option>
          ))}
        </SelectField>
      </div>

      {totalSlots === 0 ? (
        <EmptyState title="Jadwal belum tersedia">
          {schedule
            ? `Belum ada jadwal pelajaran untuk kelas ${schedule.className}.`
            : "Belum ada jadwal pelajaran untuk kelas ini."}
        </EmptyState>
      ) : visibleDays.length === 0 ? (
        <p className="type-body text-muted-foreground">
          Belum ada pelajaran pada hari {CLASS_SCHEDULE_DAY_LABELS[selectedDay as ClassScheduleDay]}
          .
        </p>
      ) : (
        <div className="space-y-8">
          {visibleDays.map((day) => {
            const daySlots = slotsByDay.get(day) ?? [];
            const dayLabel = CLASS_SCHEDULE_DAY_LABELS[day];
            const classLabel = schedule?.className ?? "";
            return (
              <section key={day} aria-labelledby={`${baseId}-day-${day}`} className="space-y-3">
                <h3 id={`${baseId}-day-${day}`} className="type-item">
                  {dayLabel}
                </h3>

                {daySlots.length === 0 ? (
                  <p className="type-body text-muted-foreground">
                    Belum ada pelajaran pada hari {dayLabel}.
                  </p>
                ) : (
                  <>
                    <ul
                      aria-label={`${tableCaptionPrefix} ${classLabel} hari ${dayLabel}`}
                      className="divide-y divide-border border-y border-border md:hidden"
                    >
                      {daySlots.map((slot) => (
                        <li
                          key={`${day}-${slot.period}-${slot.startTime}`}
                          className="space-y-1 py-3"
                        >
                          <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <p className="type-body font-medium text-foreground">
                              {slot.subjectName}
                            </p>
                            <p className="type-help tabular-nums text-muted-foreground">
                              Jam ke-{slot.period}
                            </p>
                          </div>
                          <p className="type-help tabular-nums text-muted-foreground">
                            {formatTimeDot(slot.startTime)} - {formatTimeDot(slot.endTime)}
                          </p>
                          <p className="type-help text-muted-foreground">
                            Guru: {slot.teacherName || "-"}
                          </p>
                        </li>
                      ))}
                    </ul>

                    <div className="hidden md:block">
                      <Table
                        aria-label={`${tableCaptionPrefix} ${classLabel} hari ${dayLabel}`}
                        wrapperClassName="border-y border-border"
                      >
                        <TableHeader>
                          <TableRow className="hover:bg-transparent">
                            <TableHead className="w-24 text-right">Jam ke</TableHead>
                            <TableHead className="w-36">Waktu</TableHead>
                            <TableHead>Mata pelajaran</TableHead>
                            <TableHead>Guru</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {daySlots.map((slot) => (
                            <TableRow key={`${day}-${slot.period}-${slot.startTime}`}>
                              <TableCell className="text-right tabular-nums">
                                {slot.period}
                              </TableCell>
                              <TableCell className="tabular-nums whitespace-nowrap">
                                {formatTimeDot(slot.startTime)} - {formatTimeDot(slot.endTime)}
                              </TableCell>
                              <TableCell className="font-medium">{slot.subjectName}</TableCell>
                              <TableCell className="text-muted-foreground">
                                {slot.teacherName || "-"}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  </>
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
