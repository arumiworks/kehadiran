import "@carbon/charts-react/styles.css";
import {
  type BarChartOptions,
  LineChart,
  type LineChartOptions,
  ScaleTypes,
  SimpleBarChart,
  StackedBarChart,
  type StackedBarChartOptions,
  TruncationTypes,
} from "@carbon/charts-react";
import {
  DASHBOARD_STATUS_COLORS,
  type DailyArrivalBucket,
  type DailySummaryClassBucket,
  type DashboardTrendPoint,
} from "@shared/dashboard";
import { type ComponentRef, useEffect, useMemo, useRef } from "react";

const STATUS_SERIES = [
  { key: "present", label: "Hadir", color: DASHBOARD_STATUS_COLORS.present },
  { key: "late", label: "Terlambat", color: DASHBOARD_STATUS_COLORS.late },
  { key: "excused", label: "Izin", color: DASHBOARD_STATUS_COLORS.excused },
  { key: "sick", label: "Sakit", color: DASHBOARD_STATUS_COLORS.sick },
  { key: "absent", label: "Alfa", color: DASHBOARD_STATUS_COLORS.absent },
  { key: "unrecorded", label: "Belum ada catatan", color: DASHBOARD_STATUS_COLORS.unrecorded },
] as const;

const PERCENT_FORMATTER = new Intl.NumberFormat("id-ID", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

function formatPercent(value: number): string {
  return PERCENT_FORMATTER.format(value);
}

function integerTickFormatter(tick: number | Date): string {
  const numeric = Number(tick);
  return Number.isInteger(numeric) ? String(numeric) : "";
}

interface BarClickEvent {
  detail?: {
    datum?: {
      classId?: string;
      key?: string;
      data?: {
        classId?: string;
        key?: string;
      };
    };
  };
}

interface ClassStackedBarChartProps {
  classes: readonly DailySummaryClassBucket[];
  onSelectClass: (classId: string) => void;
}

export function ClassStackedBarChart({ classes, onSelectClass }: ClassStackedBarChartProps) {
  const chartRef = useRef<ComponentRef<typeof StackedBarChart> | null>(null);

  const classIdByName = useMemo(() => {
    const map = new Map<string, string>();
    for (const cls of classes) {
      map.set(cls.className, cls.classId);
    }
    return map;
  }, [classes]);

  const data = useMemo(() => {
    const rows: Array<{ group: string; key: string; value: number; classId: string }> = [];
    for (const cls of classes) {
      for (const series of STATUS_SERIES) {
        rows.push({
          group: series.label,
          key: cls.className,
          value: cls[series.key],
          classId: cls.classId,
        });
      }
    }
    return rows;
  }, [classes]);

  const options = useMemo<StackedBarChartOptions>(
    () => ({
      theme: "white",
      animations: false,
      resizable: true,
      height: `${Math.max(220, classes.length * 36 + 60)}px`,
      toolbar: { enabled: false },
      accessibility: {
        svgAriaLabel: "Grafik batang bertumpuk kehadiran per kelas hari ini",
      },
      axes: {
        left: {
          mapsTo: "key",
          scaleType: ScaleTypes.LABELS,
          title: "Kelas",
        },
        bottom: {
          mapsTo: "value",
          scaleType: ScaleTypes.LINEAR,
          title: "Jumlah siswa",
          includeZero: true,
          ticks: {
            formatter: integerTickFormatter,
          },
        },
      },
      color: {
        scale: Object.fromEntries(STATUS_SERIES.map((series) => [series.label, series.color])),
      },
      legend: {
        enabled: true,
        position: "bottom",
        clickable: false,
        order: STATUS_SERIES.map((series) => series.label),
        truncation: {
          type: TruncationTypes.NONE,
        },
      },
      tooltip: {
        enabled: true,
        groupLabel: "Status",
        totalLabel: "Jumlah",
        valueFormatter: (value: unknown) => `${String(value)} siswa`,
      },
      bars: {
        maxWidth: 24,
      },
    }),
    [classes.length],
  );

  useEffect(() => {
    const events = chartRef.current?.chart?.services?.events;
    if (!events) {
      return;
    }

    const handleBarClick = (event: BarClickEvent) => {
      const datum = event.detail?.datum;
      const classId =
        datum?.data?.classId ??
        datum?.classId ??
        classIdByName.get(datum?.data?.key ?? datum?.key ?? "");
      if (classId) {
        onSelectClass(classId);
      }
    };

    events.addEventListener("bar-click", handleBarClick);
    return () => {
      if (typeof events.removeEventListener === "function") {
        events.removeEventListener("bar-click", handleBarClick);
      }
    };
  }, [classIdByName, onSelectClass]);

  return (
    <div className="w-full overflow-x-auto">
      <StackedBarChart ref={chartRef} data={data} options={options} />
    </div>
  );
}

interface AttendanceTrendLineChartProps {
  points: readonly DashboardTrendPoint[];
}

export function AttendanceTrendLineChart({ points }: AttendanceTrendLineChartProps) {
  const data = useMemo(
    () =>
      points.map((point) => ({
        group: "Persentase datang",
        key: point.label,
        value: point.arrivedPercent,
      })),
    [points],
  );

  const options = useMemo<LineChartOptions>(
    () => ({
      theme: "white",
      animations: false,
      resizable: true,
      height: "280px",
      toolbar: { enabled: false },
      curve: "curveLinear",
      points: {
        enabled: true,
        radius: 4,
        filled: true,
      },
      accessibility: {
        svgAriaLabel: "Grafik garis persentase kedatangan 30 hari sekolah terakhir",
      },
      axes: {
        bottom: {
          mapsTo: "key",
          scaleType: ScaleTypes.LABELS,
          title: "Hari sekolah",
        },
        left: {
          mapsTo: "value",
          scaleType: ScaleTypes.LINEAR,
          title: "Persentase datang",
          domain: [0, 100],
          ticks: {
            formatter: (tick: number | Date) => `${String(tick)}%`,
          },
        },
      },
      color: {
        scale: {
          "Persentase datang": DASHBOARD_STATUS_COLORS.present,
        },
      },
      legend: {
        enabled: false,
      },
      tooltip: {
        enabled: true,
        groupLabel: "Ukuran",
        valueFormatter: (value: unknown) => `${formatPercent(Number(value))}%`,
      },
    }),
    [],
  );

  return (
    <div className="w-full overflow-x-auto">
      <LineChart data={data} options={options} />
    </div>
  );
}

interface ArrivalHistogramChartProps {
  buckets: readonly DailyArrivalBucket[];
  lateThresholdTime: string;
}

export function ArrivalHistogramChart({ buckets, lateThresholdTime }: ArrivalHistogramChartProps) {
  const data = useMemo(
    () =>
      buckets.map((bucket) => ({
        group: bucket.isLateBucket ? "Setelah batas" : "Tepat waktu",
        key: bucket.label,
        value: bucket.count,
      })),
    [buckets],
  );

  const options = useMemo<BarChartOptions>(
    () => ({
      theme: "white",
      animations: false,
      resizable: true,
      height: "260px",
      toolbar: { enabled: false },
      accessibility: {
        svgAriaLabel: "Grafik kolom jumlah kedatangan siswa per sepuluh menit hari ini",
      },
      axes: {
        bottom: {
          mapsTo: "key",
          scaleType: ScaleTypes.LABELS,
          title: `Rentang jam (batas ${lateThresholdTime.replace(":", ".")})`,
        },
        left: {
          mapsTo: "value",
          scaleType: ScaleTypes.LINEAR,
          title: "Jumlah siswa",
          includeZero: true,
          ticks: {
            formatter: integerTickFormatter,
          },
        },
      },
      color: {
        scale: {
          "Tepat waktu": DASHBOARD_STATUS_COLORS.present,
          "Setelah batas": DASHBOARD_STATUS_COLORS.late,
        },
      },
      legend: {
        enabled: true,
        position: "bottom",
        clickable: false,
        order: ["Tepat waktu", "Setelah batas"],
      },
      tooltip: {
        enabled: true,
        groupLabel: "Kategori",
        valueFormatter: (value: unknown) => `${String(value)} siswa`,
      },
    }),
    [lateThresholdTime],
  );

  return (
    <div className="w-full overflow-x-auto">
      <SimpleBarChart data={data} options={options} />
    </div>
  );
}
