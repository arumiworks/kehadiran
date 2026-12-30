import {
  DASHBOARD_STATUS_COLORS,
  type DailyArrivalBucket,
  type DailySummaryClassBucket,
  type DashboardTrendPoint,
} from "@shared/dashboard";
import { useMemo } from "react";
import { Bar, BarChart, CartesianGrid, Cell, Line, LineChart, XAxis, YAxis } from "recharts";
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart";

const STATUS_SERIES = [
  { key: "present", label: "Hadir", color: DASHBOARD_STATUS_COLORS.present },
  { key: "late", label: "Terlambat", color: DASHBOARD_STATUS_COLORS.late },
  { key: "dispensasi", label: "Dispensasi", color: DASHBOARD_STATUS_COLORS.dispensasi },
  { key: "excused", label: "Izin", color: DASHBOARD_STATUS_COLORS.excused },
  { key: "sick", label: "Sakit", color: DASHBOARD_STATUS_COLORS.sick },
  { key: "absent", label: "Alfa", color: DASHBOARD_STATUS_COLORS.absent },
  { key: "unrecorded", label: "Belum hadir", color: DASHBOARD_STATUS_COLORS.unrecorded },
] as const;

const STATUS_CHART_CONFIG: ChartConfig = Object.fromEntries(
  STATUS_SERIES.map((series) => [series.key, { label: series.label, color: series.color }]),
);

const TREND_CHART_CONFIG: ChartConfig = {
  trendPercent: {
    label: "Kehadiran",
    color: DASHBOARD_STATUS_COLORS.present,
  },
};

const ARRIVAL_CHART_CONFIG: ChartConfig = {
  onTime: {
    label: "Tepat waktu",
    color: DASHBOARD_STATUS_COLORS.present,
  },
  late: {
    label: "Setelah batas",
    color: DASHBOARD_STATUS_COLORS.late,
  },
};

const PERCENT_FORMATTER = new Intl.NumberFormat("id-ID", {
  maximumFractionDigits: 0,
});

function formatPercent(value: number): string {
  return PERCENT_FORMATTER.format(value);
}

interface RawTooltipItem {
  dataKey?: unknown;
  name?: unknown;
  value?: unknown;
  color?: string;
  fill?: string;
  payload?: unknown;
}

function toTooltipEntry(item: RawTooltipItem) {
  return {
    dataKey:
      typeof item.dataKey === "string" || typeof item.dataKey === "number"
        ? item.dataKey
        : undefined,
    name: typeof item.name === "string" ? item.name : undefined,
    value:
      typeof item.value === "number" || typeof item.value === "string" ? item.value : undefined,
    color: item.color ?? item.fill,
  };
}

function toTooltipPayload(payload: readonly RawTooltipItem[] | undefined) {
  return payload ? payload.map(toTooltipEntry) : undefined;
}

interface ClassStackedBarChartProps {
  classes: readonly DailySummaryClassBucket[];
  onSelectClass: (classId: string) => void;
}

export function ClassStackedBarChart({ classes, onSelectClass }: ClassStackedBarChartProps) {
  const data = useMemo(
    () => classes.map((cls) => ({ ...cls, dispensasi: cls.dispensasi ?? 0 })),
    [classes],
  );
  const chartHeight = Math.max(220, classes.length * 36 + 68);

  return (
    <div className="space-y-3">
      <div className="w-full min-w-0" style={{ height: `${chartHeight}px` }}>
        <ChartContainer
          config={STATUS_CHART_CONFIG}
          className="h-full"
          aria-label="Grafik batang bertumpuk kehadiran per kelas hari ini"
        >
          <BarChart
            data={data}
            layout="vertical"
            margin={{ top: 8, right: 16, bottom: 8, left: 4 }}
          >
            <CartesianGrid horizontal={false} stroke="var(--border)" />
            <XAxis
              type="number"
              allowDecimals={false}
              tick={{ fill: "var(--muted-foreground)" }}
              tickLine={false}
              axisLine={{ stroke: "var(--border)" }}
            />
            <YAxis
              type="category"
              dataKey="className"
              width={56}
              tick={{ fill: "var(--foreground)" }}
              tickLine={false}
              axisLine={{ stroke: "var(--border)" }}
            />
            <ChartTooltip
              cursor={{ fill: "var(--muted)", opacity: 0.6 }}
              content={(tooltipProps) => (
                <ChartTooltipContent
                  active={tooltipProps.active}
                  payload={toTooltipPayload(tooltipProps.payload)}
                  label={tooltipProps.label}
                  valueFormatter={(value) => `${String(value)} siswa`}
                />
              )}
            />
            {STATUS_SERIES.map((series) => (
              <Bar
                key={series.key}
                dataKey={series.key}
                name={series.label}
                stackId="status"
                fill={series.color}
                isAnimationActive={false}
                radius={0}
                maxBarSize={24}
                style={{ cursor: "pointer" }}
                onClick={(entry) => {
                  const payload = entry?.payload as { classId?: unknown } | undefined;
                  if (typeof payload?.classId === "string" && payload.classId.length > 0) {
                    onSelectClass(payload.classId);
                  }
                }}
              />
            ))}
          </BarChart>
        </ChartContainer>
      </div>
      <ul
        aria-label="Keterangan status kehadiran"
        className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted-foreground"
      >
        {STATUS_SERIES.map((series) => (
          <li key={series.key} className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="inline-block size-2.5 shrink-0"
              style={{ backgroundColor: series.color }}
            />
            <span>{series.label}</span>
          </li>
        ))}
      </ul>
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
        ...point,
        trendPercent: point.attendancePercent ?? point.arrivedPercent,
      })),
    [points],
  );

  return (
    <ChartContainer
      config={TREND_CHART_CONFIG}
      className="h-70"
      aria-label="Grafik garis persentase kehadiran 30 hari sekolah terakhir"
    >
      <LineChart data={data} margin={{ top: 8, right: 16, bottom: 8, left: 4 }}>
        <CartesianGrid vertical={false} stroke="var(--border)" />
        <XAxis
          dataKey="label"
          tick={{ fill: "var(--muted-foreground)" }}
          tickLine={false}
          axisLine={{ stroke: "var(--border)" }}
        />
        <YAxis
          domain={[0, 100]}
          width={48}
          tickFormatter={(value: number) => `${String(value)}%`}
          tick={{ fill: "var(--muted-foreground)" }}
          tickLine={false}
          axisLine={{ stroke: "var(--border)" }}
        />
        <ChartTooltip
          content={(tooltipProps) => (
            <ChartTooltipContent
              active={tooltipProps.active}
              payload={toTooltipPayload(tooltipProps.payload)}
              label={tooltipProps.label}
              valueFormatter={(value) => `${formatPercent(Number(value))}%`}
            />
          )}
        />
        <Line
          type="linear"
          dataKey="trendPercent"
          name="Kehadiran"
          stroke={DASHBOARD_STATUS_COLORS.present}
          strokeWidth={2}
          dot={{ r: 4, fill: DASHBOARD_STATUS_COLORS.present }}
          activeDot={{ r: 5, fill: DASHBOARD_STATUS_COLORS.present }}
          isAnimationActive={false}
        />
      </LineChart>
    </ChartContainer>
  );
}

interface ArrivalHistogramChartProps {
  buckets: readonly DailyArrivalBucket[];
  lateThresholdTime: string;
}

export function ArrivalHistogramChart({ buckets, lateThresholdTime }: ArrivalHistogramChartProps) {
  const data = useMemo(() => [...buckets], [buckets]);

  return (
    <div className="space-y-3">
      <ChartContainer
        config={ARRIVAL_CHART_CONFIG}
        className="h-65"
        aria-label={`Grafik kolom jumlah kedatangan siswa per sepuluh menit hari ini dengan batas pukul ${lateThresholdTime.replace(":", ".")}`}
      >
        <BarChart data={data} margin={{ top: 8, right: 16, bottom: 8, left: 4 }}>
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <XAxis
            dataKey="label"
            tick={{ fill: "var(--muted-foreground)" }}
            tickLine={false}
            axisLine={{ stroke: "var(--border)" }}
          />
          <YAxis
            allowDecimals={false}
            width={36}
            tick={{ fill: "var(--muted-foreground)" }}
            tickLine={false}
            axisLine={{ stroke: "var(--border)" }}
          />
          <ChartTooltip
            cursor={{ fill: "var(--muted)", opacity: 0.6 }}
            content={(tooltipProps) => {
              const payload = tooltipProps.payload?.map((item) => {
                const raw = item.payload as { isLateBucket?: unknown } | undefined;
                const isLate = raw?.isLateBucket === true;
                return {
                  dataKey: isLate ? "late" : "onTime",
                  name: isLate ? "Setelah batas" : "Tepat waktu",
                  value:
                    typeof item.value === "number" || typeof item.value === "string"
                      ? item.value
                      : undefined,
                  color: isLate ? DASHBOARD_STATUS_COLORS.late : DASHBOARD_STATUS_COLORS.present,
                };
              });
              return (
                <ChartTooltipContent
                  active={tooltipProps.active}
                  payload={payload}
                  label={tooltipProps.label}
                  valueFormatter={(value) => `${String(value)} siswa`}
                />
              );
            }}
          />
          <Bar dataKey="count" name="Jumlah siswa" isAnimationActive={false} radius={0}>
            {data.map((bucket) => (
              <Cell
                key={bucket.startHHmm}
                fill={
                  bucket.isLateBucket
                    ? DASHBOARD_STATUS_COLORS.late
                    : DASHBOARD_STATUS_COLORS.present
                }
              />
            ))}
          </Bar>
        </BarChart>
      </ChartContainer>
      <ul
        aria-label="Keterangan kategori waktu kedatangan"
        className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted-foreground"
      >
        <li className="flex items-center gap-2">
          <span
            aria-hidden="true"
            className="inline-block size-2.5 shrink-0"
            style={{ backgroundColor: DASHBOARD_STATUS_COLORS.present }}
          />
          <span>Tepat waktu</span>
        </li>
        <li className="flex items-center gap-2">
          <span
            aria-hidden="true"
            className="inline-block size-2.5 shrink-0"
            style={{ backgroundColor: DASHBOARD_STATUS_COLORS.late }}
          />
          <span>Setelah batas</span>
        </li>
      </ul>
    </div>
  );
}
