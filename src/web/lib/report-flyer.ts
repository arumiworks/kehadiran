import {
  type AttendanceReportRow,
  type AttendanceReportTotals,
  computeAttendancePercent,
  computeEffectiveAttendanceCount,
} from "@shared/reports";

export const FLYER_WIDTH = 1080;
export const FLYER_BASE_HEIGHT = 1350;
export const FLYER_PAD_X = 48;
export const FLYER_PAD_TOP = 48;
export const FLYER_PAD_BOTTOM = 40;
export const FLYER_CONTENT_WIDTH = FLYER_WIDTH - FLYER_PAD_X * 2;
const FLYER_FOOTER_BAND_HEIGHT = 78;
const FLYER_MAX_JPEG_BYTES = 950_000;
const FLYER_TWO_COLUMN_THRESHOLD = 16;

const FONT_FAMILY = '"IBM Plex Sans", system-ui, -apple-system, sans-serif';

const COLORS = {
  white: "#ffffff",
  gray10: "#f4f4f4",
  gray20: "#e0e0e0",
  gray60: "#6f6f6f",
  gray100: "#161616",
  blue60: "#0f62fe",
  present: "#198038",
  late: "#ba4e00",
  dispensasi: "#0f766e",
  excused: "#00539a",
  sick: "#8a3ffc",
  absent: "#da1e28",
  unrecorded: "#6f6f6f",
} as const;

type StatusKey = "present" | "late" | "dispensasi" | "excused" | "sick" | "absent" | "unrecorded";

interface StatusSpec {
  key: StatusKey;
  label: string;
  color: string;
}

const HERO_STATUS_SPECS: readonly StatusSpec[] = [
  { key: "present", label: "Hadir", color: COLORS.present },
  { key: "late", label: "Terlambat", color: COLORS.late },
  { key: "dispensasi", label: "Dispensasi", color: COLORS.dispensasi },
  { key: "excused", label: "Izin", color: COLORS.excused },
  { key: "sick", label: "Sakit", color: COLORS.sick },
  { key: "absent", label: "Alfa", color: COLORS.absent },
];

const UNRECORDED_SPEC: StatusSpec = {
  key: "unrecorded",
  label: "Belum hadir",
  color: COLORS.unrecorded,
};

function getStatusValue(
  source: Pick<
    AttendanceReportTotals,
    "present" | "late" | "excused" | "sick" | "absent" | "unrecorded"
  > & { dispensasi?: number; belumHadir?: number },
  key: StatusKey,
): number {
  if (key === "dispensasi") {
    return source.dispensasi ?? 0;
  }
  if (key === "unrecorded") {
    return source.belumHadir ?? source.unrecorded;
  }
  return source[key];
}

function shouldShowBelumHadir(input: FlyerJpegInput): boolean {
  if (input.isFinal === false || input.todayNotFinalNotice) {
    return true;
  }
  if (getStatusValue(input.totals, "unrecorded") > 0) {
    return true;
  }
  return input.classRows.some((row) => getStatusValue(row, "unrecorded") > 0);
}

export interface FlyerJpegInput {
  schoolName: string;
  dateKey: string;
  dateLabel: string;
  scopeLabel: string;
  generatedAtLabel?: string;
  logoDataUrl: string;
  totals: AttendanceReportTotals;
  classRows: AttendanceReportRow[];
  isFinal?: boolean;
  todayNotFinalNotice?: string | null;
}

export interface FlyerCopy {
  schoolName: string;
  title: string;
  dateLabel: string;
  scopeLabel: string;
  notFinalNotice: string | null;
  arrivalPercentLabel: string;
  arrivalSummaryLine: string;
  arrivalFormulaNote: string;
  proportionCaption: string;
  statusLines: Array<{ label: string; value: string }>;
  totalArrivalsLine: string;
  unrecordedNote: string;
  classSummaryTitle: string | null;
  classCountLabel: string | null;
  classSummaryLines: string[];
  generatedAtLine: string | null;
  allText: string[];
}

export interface FlyerBarSegment {
  key: StatusKey;
  label: string;
  value: number;
  color: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FlyerHeroStatCell {
  key: StatusKey;
  label: string;
  value: number;
  color: string;
  x: number;
  y: number;
  width: number;
  height: number;
  showBottomRule: boolean;
}

export interface FlyerTableColumn {
  key: "className" | StatusKey;
  lines: string[];
  x: number;
  width: number;
  align: "left" | "right";
}

export interface FlyerTableRowLayout {
  row: AttendanceReportRow;
  y: number;
  height: number;
  gradeBreak: boolean;
}

export interface FlyerTableBlockLayout {
  x: number;
  width: number;
  columns: FlyerTableColumn[];
  rows: FlyerTableRowLayout[];
}

export interface FlyerSingleStatusRowLayout {
  key: StatusKey;
  label: string;
  value: number;
  percentLabel: string;
  ratio: number;
  color: string;
  y: number;
  height: number;
}

export interface FlyerLayout {
  width: number;
  height: number;
  contentX: number;
  contentWidth: number;
  header: {
    top: number;
    ruleY: number;
    logoMaxWidth: number;
    logoMaxHeight: number;
  };
  hero: {
    top: number;
    bottom: number;
    splitX: number;
    dividerTop: number;
    dividerBottom: number;
    leftX: number;
    leftWidth: number;
    stats: FlyerHeroStatCell[];
  };
  bar: {
    topRuleY: number;
    y: number;
    height: number;
    captionY: number;
    bottomRuleY: number;
    segments: FlyerBarSegment[];
  };
  showClassTable: boolean;
  tableColumns: 0 | 1 | 2;
  sectionTitleY: number;
  tableHeaderTop: number;
  tableHeaderBottom: number;
  tableBodyBottom: number;
  tableDividerX: number | null;
  tableBlocks: FlyerTableBlockLayout[];
  singleStatusRows: FlyerSingleStatusRowLayout[];
  footer: {
    ruleY: number;
    textY: number;
  };
}

function shouldShowClassSummary(scopeLabel: string, classRows: AttendanceReportRow[]): boolean {
  if (classRows.length === 0) {
    return false;
  }
  if (scopeLabel === "Semua kelas") {
    return true;
  }
  const uniqueClasses = new Set(classRows.map((row) => row.className));
  return uniqueClasses.size > 1;
}

function computeEffectiveStudents(totals: AttendanceReportTotals): number {
  return (
    totals.effectiveSchoolStudents ??
    totals.present +
      totals.late +
      (totals.dispensasi ?? 0) +
      totals.excused +
      totals.sick +
      totals.absent
  );
}

function computeTotalStudents(totals: AttendanceReportTotals): number {
  return computeEffectiveStudents(totals) + getStatusValue(totals, "unrecorded");
}

function formatPercentageLabel(value: number, total: number): string {
  if (total <= 0 || value <= 0) {
    return "0%";
  }
  if (value >= total) {
    return "100%";
  }
  const raw = ((value / total) * 100).toFixed(1);
  if (raw === "100.0") {
    return "99,9%";
  }
  return `${raw.replace(".", ",")}%`;
}

function classGradePrefix(name: string): string {
  const match = name.trim().match(/^\d+/);
  return match ? match[0] : "";
}

/**
 * Menyusun teks flyer dari angka rekap. Identitas pribadi tidak masuk ke masukan ini.
 */
export function buildFlyerCopy(input: FlyerJpegInput): FlyerCopy {
  const showBelumHadir = shouldShowBelumHadir(input);
  const specs = showBelumHadir ? [...HERO_STATUS_SPECS, UNRECORDED_SPEC] : HERO_STATUS_SPECS;
  const statusLines = specs.map((spec) => ({
    label: spec.label,
    value: String(getStatusValue(input.totals, spec.key)),
  }));
  const dispensasi = getStatusValue(input.totals, "dispensasi");
  const belumHadir = getStatusValue(input.totals, "unrecorded");
  const effectiveStudents = computeEffectiveStudents(input.totals);
  const totalStudents = computeTotalStudents(input.totals);
  const attendedCount = computeEffectiveAttendanceCount({
    present: input.totals.present,
    late: input.totals.late,
    dispensasi,
  });
  const totalArrivals = input.totals.present + input.totals.late;
  const attendancePct =
    input.totals.attendancePercent !== undefined
      ? input.totals.attendancePercent
      : computeAttendancePercent(
          { present: input.totals.present, late: input.totals.late, dispensasi },
          effectiveStudents,
        );
  const arrivalPercentLabel = attendancePct !== null ? `${attendancePct}%` : "—";
  const arrivalSummaryLine = `${attendedCount} dari ${effectiveStudents} siswa hadir`;
  const arrivalFormulaNote = "Hadir, Terlambat, dan Dispensasi dihitung hadir.";
  const proportionCaption = showBelumHadir
    ? `Proporsi dari ${totalStudents} siswa aktif (Belum hadir ${belumHadir})`
    : `Proporsi dari ${effectiveStudents} siswa efektif`;
  const notFinalNotice = input.todayNotFinalNotice ?? null;
  const unrecordedNote = showBelumHadir
    ? "Belum hadir tidak dihitung sebagai Alfa."
    : "Dispensasi tidak dihitung sebagai ketidakhadiran.";
  const generatedAtLine = input.generatedAtLabel ? `Dibuat ${input.generatedAtLabel}` : null;
  const showClasses = shouldShowClassSummary(input.scopeLabel, input.classRows);
  const classSummaryLines = showClasses
    ? input.classRows.map((row) => {
        const rowDisp = getStatusValue(row, "dispensasi");
        const rowBelum = getStatusValue(row, "unrecorded");
        const base = `${row.className}: Hadir ${row.present}, Terlambat ${row.late}, Dispensasi ${rowDisp}, Izin ${row.excused}, Sakit ${row.sick}, Alfa ${row.absent}`;
        return showBelumHadir ? `${base}, Belum hadir ${rowBelum}` : base;
      })
    : [];
  const classCountLabel = showClasses ? `${input.classRows.length} kelas` : null;

  const allText = [
    input.schoolName,
    "Rekap kehadiran harian",
    input.dateLabel,
    input.scopeLabel,
    ...(notFinalNotice ? [notFinalNotice] : []),
    arrivalPercentLabel,
    arrivalSummaryLine,
    arrivalFormulaNote,
    ...statusLines.map((line) => `${line.label} ${line.value}`),
    `Total kedatangan ${totalArrivals}`,
    proportionCaption,
    unrecordedNote,
    ...(showClasses ? ["Ringkasan per kelas", ...classSummaryLines] : []),
    ...(generatedAtLine ? [generatedAtLine] : []),
  ];

  return {
    schoolName: input.schoolName,
    title: "Rekap kehadiran harian",
    dateLabel: input.dateLabel,
    scopeLabel: input.scopeLabel,
    notFinalNotice,
    arrivalPercentLabel,
    arrivalSummaryLine,
    arrivalFormulaNote,
    proportionCaption,
    statusLines,
    totalArrivalsLine: `Total kedatangan ${totalArrivals}`,
    unrecordedNote,
    classSummaryTitle: showClasses ? "Ringkasan per kelas" : null,
    classCountLabel,
    classSummaryLines,
    generatedAtLine,
    allText,
  };
}

function buildBarSegments(
  totals: AttendanceReportTotals,
  x: number,
  y: number,
  width: number,
  height: number,
  showBelumHadir: boolean,
): FlyerBarSegment[] {
  const specs = showBelumHadir ? [...HERO_STATUS_SPECS, UNRECORDED_SPEC] : HERO_STATUS_SPECS;
  const totalStudents = showBelumHadir
    ? computeTotalStudents(totals)
    : computeEffectiveStudents(totals);
  const active = specs
    .map((spec) => ({
      ...spec,
      value: getStatusValue(totals, spec.key),
    }))
    .filter((item) => item.value > 0);

  if (totalStudents <= 0 || active.length === 0) {
    return [];
  }

  const gap = 2;
  const minWidth = 4;
  const usableWidth = width - gap * (active.length - 1);
  const rawWidths = active.map((item) => (item.value / totalStudents) * usableWidth);
  const clamped = rawWidths.map((item) => item < minWidth);
  let boostNeeded = 0;

  const adjusted = rawWidths.map((item, index) => {
    if (clamped[index]) {
      boostNeeded += minWidth - item;
      return minWidth;
    }
    return item;
  });

  if (boostNeeded > 0) {
    let donorPool = 0;
    for (let index = 0; index < adjusted.length; index += 1) {
      if (!clamped[index]) {
        donorPool += Math.max(0, (adjusted[index] ?? 0) - minWidth);
      }
    }
    if (donorPool > 0) {
      let remainingBoost = boostNeeded;
      for (let index = 0; index < adjusted.length; index += 1) {
        if (!clamped[index]) {
          const current = adjusted[index] ?? 0;
          const spare = Math.max(0, current - minWidth);
          const share = Math.min(spare, (spare / donorPool) * remainingBoost);
          adjusted[index] = current - share;
          donorPool -= spare;
          remainingBoost -= share;
        }
      }
    }
  }

  const segments: FlyerBarSegment[] = [];
  let cursorX = x;
  const rightEdge = x + width;

  for (let index = 0; index < active.length; index += 1) {
    const item = active[index];
    if (!item) {
      continue;
    }
    const isLast = index === active.length - 1;
    const segWidth = isLast ? Math.max(0, rightEdge - cursorX) : (adjusted[index] ?? 0);
    segments.push({
      key: item.key,
      label: item.label,
      value: item.value,
      color: item.color,
      x: cursorX,
      y,
      width: segWidth,
      height,
    });
    cursorX += segWidth + gap;
  }

  return segments;
}

function buildColumns(
  startX: number,
  defs: ReadonlyArray<{
    key: "className" | StatusKey;
    lines: readonly string[];
    width: number;
    align: "left" | "right";
  }>,
): FlyerTableColumn[] {
  let cursorX = startX;
  return defs.map((def) => {
    const col: FlyerTableColumn = {
      key: def.key,
      lines: [...def.lines],
      x: cursorX,
      width: def.width,
      align: def.align,
    };
    cursorX += def.width;
    return col;
  });
}

function buildBlockRows(
  rows: AttendanceReportRow[],
  startY: number,
  rowHeight: number,
): FlyerTableRowLayout[] {
  return rows.map((row, index) => {
    const prevRow = index > 0 ? rows[index - 1] : null;
    const prevPrefix = prevRow ? classGradePrefix(prevRow.className) : "";
    const currPrefix = classGradePrefix(row.className);
    const gradeBreak = Boolean(prevPrefix && currPrefix && prevPrefix !== currPrefix);
    return {
      row,
      y: startY + index * rowHeight,
      height: rowHeight,
      gradeBreak,
    };
  });
}

// Sum = 984
const SINGLE_COLUMN_FINAL_DEFS = [
  { key: "className", lines: ["Kelas"], width: 164, align: "left" },
  { key: "present", lines: ["Hadir"], width: 136, align: "right" },
  { key: "late", lines: ["Terlambat"], width: 148, align: "right" },
  { key: "dispensasi", lines: ["Dispensasi"], width: 152, align: "right" },
  { key: "excused", lines: ["Izin"], width: 128, align: "right" },
  { key: "sick", lines: ["Sakit"], width: 128, align: "right" },
  { key: "absent", lines: ["Alfa"], width: 128, align: "right" },
] as const;

// Sum = 984
const SINGLE_COLUMN_PENDING_DEFS = [
  { key: "className", lines: ["Kelas"], width: 120, align: "left" },
  { key: "present", lines: ["Hadir"], width: 112, align: "right" },
  { key: "late", lines: ["Terlambat"], width: 132, align: "right" },
  { key: "dispensasi", lines: ["Dispensasi"], width: 136, align: "right" },
  { key: "excused", lines: ["Izin"], width: 108, align: "right" },
  { key: "sick", lines: ["Sakit"], width: 108, align: "right" },
  { key: "absent", lines: ["Alfa"], width: 108, align: "right" },
  { key: "unrecorded", lines: ["Belum hadir"], width: 160, align: "right" },
] as const;

// Sum = 466
const TWO_COLUMN_FINAL_DEFS = [
  { key: "className", lines: ["Kelas"], width: 56, align: "left" },
  { key: "present", lines: ["Hadir"], width: 66, align: "right" },
  { key: "late", lines: ["Terlambat"], width: 84, align: "right" },
  { key: "dispensasi", lines: ["Disp."], width: 66, align: "right" },
  { key: "excused", lines: ["Izin"], width: 64, align: "right" },
  { key: "sick", lines: ["Sakit"], width: 66, align: "right" },
  { key: "absent", lines: ["Alfa"], width: 64, align: "right" },
] as const;

// Sum = 466
const TWO_COLUMN_PENDING_DEFS = [
  { key: "className", lines: ["Kelas"], width: 50, align: "left" },
  { key: "present", lines: ["Hadir"], width: 58, align: "right" },
  { key: "late", lines: ["Telat"], width: 64, align: "right" },
  { key: "dispensasi", lines: ["Disp."], width: 60, align: "right" },
  { key: "excused", lines: ["Izin"], width: 52, align: "right" },
  { key: "sick", lines: ["Sakit"], width: 56, align: "right" },
  { key: "absent", lines: ["Alfa"], width: 52, align: "right" },
  { key: "unrecorded", lines: ["Belum", "hadir"], width: 74, align: "right" },
] as const;

/**
 * Menghitung posisi deterministik seluruh elemen flyer Opsi C (Matriks Dua Zona).
 */
export function computeFlyerLayout(input: FlyerJpegInput): FlyerLayout {
  const showBelumHadir = shouldShowBelumHadir(input);
  const showClassTable = shouldShowClassSummary(input.scopeLabel, input.classRows);
  const splitX = FLYER_PAD_X + Math.round(FLYER_CONTENT_WIDTH * 0.45);
  const heroLeftWidth = splitX - 32 - FLYER_PAD_X;
  const heroRightX = splitX + 32;
  const heroRightWidth = FLYER_PAD_X + FLYER_CONTENT_WIDTH - heroRightX;
  const statColGap = 28;
  const statColWidth = (heroRightWidth - statColGap) / 2;
  const statRowHeight = 60;
  const statStartY = 155;

  const stats: FlyerHeroStatCell[] = HERO_STATUS_SPECS.map((spec, index) => {
    const col = index % 2;
    const row = Math.floor(index / 2);
    return {
      key: spec.key,
      label: spec.label,
      value: getStatusValue(input.totals, spec.key),
      color: spec.color,
      x: heroRightX + col * (statColWidth + statColGap),
      y: statStartY + row * statRowHeight,
      width: statColWidth,
      height: statRowHeight,
      showBottomRule: row < 2,
    };
  });

  const barTopRuleY = 360;
  const barY = 378;
  const barHeight = 20;
  const barCaptionY = 422;
  const barBottomRuleY = 446;
  const segments = buildBarSegments(
    input.totals,
    FLYER_PAD_X,
    barY,
    FLYER_CONTENT_WIDTH,
    barHeight,
    showBelumHadir,
  );

  const tableHeaderTop = 498;
  const tableHeaderBottom = 542;

  let tableColumns: 0 | 1 | 2 = 0;
  let sectionTitleY = 488;
  let tableBodyBottom = tableHeaderBottom;
  let tableDividerX: number | null = null;
  const tableBlocks: FlyerTableBlockLayout[] = [];
  const singleStatusRows: FlyerSingleStatusRowLayout[] = [];

  if (showClassTable) {
    sectionTitleY = 482;
    if (input.classRows.length > FLYER_TWO_COLUMN_THRESHOLD) {
      tableColumns = 2;
      const rowHeight = 46;
      const leftCount = Math.ceil(input.classRows.length / 2);
      const leftRows = input.classRows.slice(0, leftCount);
      const rightRows = input.classRows.slice(leftCount);
      const blockWidth = 466;
      const leftX = FLYER_PAD_X;
      const rightX = FLYER_PAD_X + blockWidth + 52;
      const defs = showBelumHadir ? TWO_COLUMN_PENDING_DEFS : TWO_COLUMN_FINAL_DEFS;
      tableDividerX = FLYER_PAD_X + blockWidth + 26;

      tableBlocks.push({
        x: leftX,
        width: blockWidth,
        columns: buildColumns(leftX, defs),
        rows: buildBlockRows(leftRows, tableHeaderBottom, rowHeight),
      });
      tableBlocks.push({
        x: rightX,
        width: blockWidth,
        columns: buildColumns(rightX, defs),
        rows: buildBlockRows(rightRows, tableHeaderBottom, rowHeight),
      });
      tableBodyBottom = tableHeaderBottom + Math.max(leftRows.length, rightRows.length) * rowHeight;
    } else {
      tableColumns = 1;
      const rowHeight = 43;
      const defs = showBelumHadir ? SINGLE_COLUMN_PENDING_DEFS : SINGLE_COLUMN_FINAL_DEFS;
      tableBlocks.push({
        x: FLYER_PAD_X,
        width: FLYER_CONTENT_WIDTH,
        columns: buildColumns(FLYER_PAD_X, defs),
        rows: buildBlockRows(input.classRows, tableHeaderBottom, rowHeight),
      });
      tableBodyBottom = tableHeaderBottom + input.classRows.length * rowHeight;
    }
  } else {
    const specs = showBelumHadir ? [...HERO_STATUS_SPECS, UNRECORDED_SPEC] : HERO_STATUS_SPECS;
    const totalStudents = showBelumHadir
      ? computeTotalStudents(input.totals)
      : computeEffectiveStudents(input.totals);
    const startY = 520;
    const rowHeight = showBelumHadir ? 68 : 76;
    for (let index = 0; index < specs.length; index += 1) {
      const spec = specs[index];
      if (!spec) {
        continue;
      }
      const value = getStatusValue(input.totals, spec.key);
      singleStatusRows.push({
        key: spec.key,
        label: spec.label,
        value,
        percentLabel: formatPercentageLabel(value, totalStudents),
        ratio: totalStudents > 0 ? Math.min(1, Math.max(0, value / totalStudents)) : 0,
        color: spec.color,
        y: startY + index * rowHeight,
        height: rowHeight,
      });
    }
    tableBodyBottom = startY + specs.length * rowHeight;
  }

  const height = Math.max(
    FLYER_BASE_HEIGHT,
    tableBodyBottom + FLYER_PAD_BOTTOM + FLYER_FOOTER_BAND_HEIGHT,
  );
  const footerRuleY = height - FLYER_FOOTER_BAND_HEIGHT;
  const footerTextY = height - 46;

  return {
    width: FLYER_WIDTH,
    height,
    contentX: FLYER_PAD_X,
    contentWidth: FLYER_CONTENT_WIDTH,
    header: {
      top: FLYER_PAD_TOP,
      ruleY: 124,
      logoMaxWidth: 190,
      logoMaxHeight: 56,
    },
    hero: {
      top: 126,
      bottom: barTopRuleY,
      splitX,
      dividerTop: 154,
      dividerBottom: 336,
      leftX: FLYER_PAD_X,
      leftWidth: heroLeftWidth,
      stats,
    },
    bar: {
      topRuleY: barTopRuleY,
      y: barY,
      height: barHeight,
      captionY: barCaptionY,
      bottomRuleY: barBottomRuleY,
      segments,
    },
    showClassTable,
    tableColumns,
    sectionTitleY,
    tableHeaderTop,
    tableHeaderBottom,
    tableBodyBottom,
    tableDividerX,
    tableBlocks,
    singleStatusRows,
    footer: {
      ruleY: footerRuleY,
      textY: footerTextY,
    },
  };
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Logo sekolah gagal dimuat."));
    img.src = src;
  });
}

async function ensureFlyerFontsLoaded(): Promise<void> {
  if (typeof document === "undefined" || !("fonts" in document)) {
    return;
  }
  await Promise.allSettled([
    document.fonts.load('400 16px "IBM Plex Sans"'),
    document.fonts.load('600 16px "IBM Plex Sans"'),
    document.fonts.load('700 16px "IBM Plex Sans"'),
    document.fonts.ready,
  ]);
}

function fitFontSize(
  ctx: CanvasRenderingContext2D,
  text: string,
  weight: number,
  maxSize: number,
  minSize: number,
  maxWidth: number,
): number {
  let size = maxSize;
  while (size > minSize) {
    ctx.font = `${weight} ${size}px ${FONT_FAMILY}`;
    if (ctx.measureText(text).width <= maxWidth) {
      return size;
    }
    size -= 2;
  }
  return minSize;
}

function drawHorizontalRule(
  ctx: CanvasRenderingContext2D,
  x1: number,
  x2: number,
  y: number,
  color: string,
  lineWidth = 1,
): void {
  ctx.fillStyle = color;
  ctx.fillRect(x1, y, x2 - x1, lineWidth);
}

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (output) => {
        if (output) {
          resolve(output);
          return;
        }
        reject(new Error("Flyer JPG gagal dibuat. Coba lagi."));
      },
      "image/jpeg",
      quality,
    );
  });
}

/**
 * Membuat flyer JPG rekap satu hari (Opsi C: Matriks Dua Zona).
 * Identitas pribadi siswa tidak digambar.
 */
export async function buildFlyerJpegBlob(input: FlyerJpegInput): Promise<Blob> {
  if (typeof document === "undefined") {
    throw new Error("Flyer JPG hanya bisa dibuat di browser.");
  }

  await ensureFlyerFontsLoaded();

  const copy = buildFlyerCopy(input);
  const layout = computeFlyerLayout(input);

  const canvas = document.createElement("canvas");
  canvas.width = layout.width;
  canvas.height = layout.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Flyer JPG gagal dibuat. Coba browser lain.");
  }

  const contentRight = layout.contentX + layout.contentWidth;

  // Latar belakang putih bersih tanpa bayangan atau gradasi
  ctx.fillStyle = COLORS.white;
  ctx.fillRect(0, 0, layout.width, layout.height);

  // Header: logo landscape + garis pemisah + nama sekolah/judul | tanggal + cakupan
  let headerTextX = layout.contentX;
  const logoCenterY = layout.header.top + layout.header.logoMaxHeight / 2;
  try {
    const logo = await loadImageElement(input.logoDataUrl);
    const natW = Math.max(1, logo.naturalWidth || layout.header.logoMaxWidth);
    const natH = Math.max(1, logo.naturalHeight || layout.header.logoMaxHeight);
    const ratio = Math.min(layout.header.logoMaxWidth / natW, layout.header.logoMaxHeight / natH);
    const drawW = natW * ratio;
    const drawH = natH * ratio;
    ctx.drawImage(logo, layout.contentX, logoCenterY - drawH / 2, drawW, drawH);
    const ruleX = layout.contentX + drawW + 20;
    ctx.fillStyle = COLORS.gray20;
    ctx.fillRect(ruleX, logoCenterY - 21, 1, 42);
    headerTextX = ruleX + 20;
  } catch {
    headerTextX = layout.contentX;
  }

  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  ctx.fillStyle = COLORS.gray100;
  ctx.font = `600 18px ${FONT_FAMILY}`;
  ctx.fillText(copy.schoolName, headerTextX, logoCenterY - 3, 390);
  ctx.fillStyle = COLORS.gray60;
  ctx.font = `400 15px ${FONT_FAMILY}`;
  ctx.fillText(copy.title, headerTextX, logoCenterY + 19, 390);

  ctx.textAlign = "right";
  ctx.fillStyle = COLORS.gray100;
  ctx.font = `600 22px ${FONT_FAMILY}`;
  ctx.fillText(copy.dateLabel, contentRight, logoCenterY - 2, 340);
  ctx.fillStyle = COLORS.gray60;
  ctx.font = `400 15px ${FONT_FAMILY}`;
  ctx.fillText(copy.scopeLabel, contentRight, logoCenterY + 20, 340);

  drawHorizontalRule(ctx, layout.contentX, contentRight, layout.header.ruleY, COLORS.gray100, 2);

  // Zona Hero Terbagi: persentase kedatangan besar di kiri, kisi 2x3 status di kanan
  ctx.fillStyle = COLORS.gray20;
  ctx.fillRect(
    layout.hero.splitX,
    layout.hero.dividerTop,
    1,
    layout.hero.dividerBottom - layout.hero.dividerTop,
  );

  const pctFontSize = fitFontSize(
    ctx,
    copy.arrivalPercentLabel,
    600,
    108,
    72,
    layout.hero.leftWidth - 6,
  );
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = COLORS.gray100;
  ctx.font = `600 ${pctFontSize}px ${FONT_FAMILY}`;
  ctx.fillText(copy.arrivalPercentLabel, layout.hero.leftX, 250, layout.hero.leftWidth);

  const summaryFontSize = fitFontSize(
    ctx,
    copy.arrivalSummaryLine,
    600,
    25,
    19,
    layout.hero.leftWidth - 6,
  );
  ctx.font = `600 ${summaryFontSize}px ${FONT_FAMILY}`;
  ctx.fillText(copy.arrivalSummaryLine, layout.hero.leftX, 294, layout.hero.leftWidth);

  ctx.fillStyle = COLORS.gray60;
  ctx.font = `400 14.5px ${FONT_FAMILY}`;
  ctx.fillText(copy.arrivalFormulaNote, layout.hero.leftX, 319, layout.hero.leftWidth);

  if (copy.notFinalNotice) {
    ctx.fillStyle = COLORS.late;
    ctx.font = `600 13.5px ${FONT_FAMILY}`;
    ctx.fillText(copy.notFinalNotice, layout.hero.leftX, 342, layout.hero.leftWidth);
  }

  for (const cell of layout.hero.stats) {
    const midY = cell.y + cell.height / 2;
    ctx.fillStyle = cell.color;
    ctx.fillRect(cell.x, midY - 5, 10, 10);

    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillStyle = COLORS.gray100;
    ctx.font = `400 15.5px ${FONT_FAMILY}`;
    ctx.fillText(cell.label, cell.x + 20, midY + 1, cell.width - 88);

    ctx.textAlign = "right";
    ctx.fillStyle = cell.key === "absent" && cell.value > 0 ? COLORS.absent : COLORS.gray100;
    ctx.font = `600 30px ${FONT_FAMILY}`;
    ctx.fillText(String(cell.value), cell.x + cell.width, midY + 1);

    if (cell.showBottomRule) {
      drawHorizontalRule(ctx, cell.x, cell.x + cell.width, cell.y + cell.height, COLORS.gray20, 1);
    }
  }

  // Balok proporsi penuh selebar konten
  drawHorizontalRule(ctx, layout.contentX, contentRight, layout.bar.topRuleY, COLORS.gray20, 1);

  if (layout.bar.segments.length === 0) {
    ctx.fillStyle = COLORS.gray10;
    ctx.fillRect(layout.contentX, layout.bar.y, layout.contentWidth, layout.bar.height);
  } else {
    for (const seg of layout.bar.segments) {
      ctx.fillStyle = seg.color;
      ctx.fillRect(seg.x, seg.y, seg.width, seg.height);
    }
  }

  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  ctx.fillStyle = COLORS.gray60;
  ctx.font = `400 13.5px ${FONT_FAMILY}`;
  ctx.fillText(copy.proportionCaption, layout.contentX, layout.bar.captionY);
  ctx.textAlign = "right";
  ctx.fillText(copy.unrecordedNote, contentRight, layout.bar.captionY);

  drawHorizontalRule(ctx, layout.contentX, contentRight, layout.bar.bottomRuleY, COLORS.gray20, 1);

  // Zona bawah: tabel kelas (1 atau 2 kolom) atau rincian satu kelas
  if (layout.showClassTable) {
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = COLORS.gray100;
    ctx.font = `600 19px ${FONT_FAMILY}`;
    ctx.fillText(
      copy.classSummaryTitle ?? "Ringkasan per kelas",
      layout.contentX,
      layout.sectionTitleY,
    );

    if (copy.classCountLabel) {
      ctx.textAlign = "right";
      ctx.fillStyle = COLORS.gray60;
      ctx.font = `400 14px ${FONT_FAMILY}`;
      ctx.fillText(copy.classCountLabel, contentRight, layout.sectionTitleY);
    }

    if (layout.tableDividerX !== null) {
      ctx.fillStyle = COLORS.gray20;
      ctx.fillRect(
        layout.tableDividerX,
        layout.tableHeaderTop,
        1,
        layout.tableBodyBottom - layout.tableHeaderTop,
      );
    }

    for (const block of layout.tableBlocks) {
      // Tajuk kolom tabel
      ctx.fillStyle = COLORS.gray60;
      ctx.font = `600 12.5px ${FONT_FAMILY}`;
      ctx.textBaseline = "alphabetic";

      for (const col of block.columns) {
        const textX = col.align === "left" ? col.x + 2 : col.x + col.width - 2;
        ctx.textAlign = col.align;
        const lineCount = col.lines.length;
        for (let lineIdx = 0; lineIdx < lineCount; lineIdx += 1) {
          const line = col.lines[lineIdx] ?? "";
          const baselineY =
            lineCount === 1
              ? layout.tableHeaderBottom - 11
              : layout.tableHeaderBottom - 11 - (lineCount - 1 - lineIdx) * 15;
          ctx.fillText(line, textX, baselineY, col.width - 4);
        }
      }

      drawHorizontalRule(
        ctx,
        block.x,
        block.x + block.width,
        layout.tableHeaderBottom,
        COLORS.gray100,
        2,
      );

      // Baris data kelas
      const fontSize = layout.tableColumns === 2 ? 15.5 : 16;
      for (const entry of block.rows) {
        if (entry.gradeBreak) {
          drawHorizontalRule(ctx, block.x, block.x + block.width, entry.y, COLORS.gray60, 1);
        }

        const midY = entry.y + entry.height / 2;
        ctx.textBaseline = "middle";

        for (const col of block.columns) {
          if (col.key === "className") {
            ctx.textAlign = "left";
            ctx.fillStyle = COLORS.gray100;
            ctx.font = `600 ${fontSize}px ${FONT_FAMILY}`;
            ctx.fillText(entry.row.className, col.x + 2, midY + 1, col.width - 6);
          } else {
            const value = getStatusValue(entry.row, col.key);
            const isAbsentAlert = col.key === "absent" && value > 0;
            const isMutedZero = col.key !== "present" && value === 0;
            ctx.textAlign = "right";
            ctx.fillStyle = isAbsentAlert
              ? COLORS.absent
              : isMutedZero
                ? COLORS.gray60
                : COLORS.gray100;
            ctx.font = `${isAbsentAlert ? 600 : 400} ${fontSize}px ${FONT_FAMILY}`;
            ctx.fillText(String(value), col.x + col.width - 2, midY + 1);
          }
        }

        drawHorizontalRule(
          ctx,
          block.x,
          block.x + block.width,
          entry.y + entry.height,
          COLORS.gray20,
          1,
        );
      }
    }
  } else {
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = COLORS.gray100;
    ctx.font = `600 19px ${FONT_FAMILY}`;
    ctx.fillText("Rincian status kelas", layout.contentX, layout.sectionTitleY);

    ctx.textAlign = "right";
    ctx.fillStyle = COLORS.gray60;
    ctx.font = `400 14px ${FONT_FAMILY}`;
    ctx.fillText(copy.scopeLabel, contentRight, layout.sectionTitleY);

    const firstRowY = layout.singleStatusRows[0]?.y ?? 520;
    drawHorizontalRule(ctx, layout.contentX, contentRight, firstRowY, COLORS.gray100, 2);

    const labelX = layout.contentX + 24;
    const trackX = layout.contentX + 260;
    const trackWidth = 492;
    const trackHeight = 10;
    const countX = contentRight - 96;
    const pctX = contentRight;

    for (const item of layout.singleStatusRows) {
      const midY = item.y + item.height / 2;

      ctx.fillStyle = item.color;
      ctx.fillRect(layout.contentX, midY - 6, 12, 12);

      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillStyle = COLORS.gray100;
      ctx.font = `600 18px ${FONT_FAMILY}`;
      ctx.fillText(item.label, labelX, midY + 1, 224);

      ctx.fillStyle = COLORS.gray10;
      ctx.fillRect(trackX, midY - trackHeight / 2, trackWidth, trackHeight);
      if (item.value > 0) {
        ctx.fillStyle = item.color;
        ctx.fillRect(
          trackX,
          midY - trackHeight / 2,
          Math.max(4, Math.round(trackWidth * item.ratio)),
          trackHeight,
        );
      }

      ctx.textAlign = "right";
      ctx.fillStyle =
        item.key === "absent" && item.value > 0
          ? COLORS.absent
          : item.value === 0
            ? COLORS.gray60
            : COLORS.gray100;
      ctx.font = `600 26px ${FONT_FAMILY}`;
      ctx.fillText(String(item.value), countX, midY + 1);

      ctx.fillStyle = COLORS.gray60;
      ctx.font = `400 16px ${FONT_FAMILY}`;
      ctx.fillText(item.percentLabel, pctX, midY + 1);

      drawHorizontalRule(
        ctx,
        layout.contentX,
        contentRight,
        item.y + item.height,
        COLORS.gray20,
        1,
      );
    }
  }

  // Footer
  drawHorizontalRule(ctx, layout.contentX, contentRight, layout.footer.ruleY, COLORS.gray20, 1);
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  ctx.fillStyle = COLORS.gray100;
  ctx.font = `600 14.5px ${FONT_FAMILY}`;
  ctx.fillText(copy.schoolName, layout.contentX, layout.footer.textY, 520);

  if (copy.generatedAtLine) {
    ctx.textAlign = "right";
    ctx.fillStyle = COLORS.gray60;
    ctx.font = `400 14.5px ${FONT_FAMILY}`;
    ctx.fillText(copy.generatedAtLine, contentRight, layout.footer.textY, 420);
  }

  const primaryBlob = await canvasToJpegBlob(canvas, 0.88);
  if (primaryBlob.size > FLYER_MAX_JPEG_BYTES) {
    return canvasToJpegBlob(canvas, 0.8);
  }
  return primaryBlob;
}
