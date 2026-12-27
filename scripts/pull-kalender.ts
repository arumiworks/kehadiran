import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const DEFAULT_REPO = "arumiworks/kalender";
const DEFAULT_COMMIT = "9cdb9ab4b759e0030508e4c9ebdf2662e8ee24c7";
const REGION_CODES = ["33", "33.19"] as const;
const PROVINCE_CODE = "33";
const OUTPUT_PATH = resolve(process.cwd(), "src/shared/calendar/kalender.json");

interface RawHoliday {
  date: string;
  name: string;
  kind: "libur_nasional" | "cuti_bersama" | "libur_daerah" | string;
  estimate?: boolean;
}

interface RawHolidaysFile {
  years: Record<
    string,
    {
      year: number;
      source?: string;
      legal?: string;
      holidays: RawHoliday[];
    }
  >;
}

interface RawRegionalFile {
  entries: Array<{
    code: string;
    year: number;
    source?: string;
    holidays: RawHoliday[];
  }>;
}

interface RawSchoolPeriod {
  kind: string;
  from: string;
  until: string;
  name: string;
  week?: 5 | 6;
  estimate?: boolean;
}

interface RawSchoolFile {
  calendars: Array<{
    code: string;
    schoolYear: string;
    from: string;
    until: string;
    applies?: string;
    note?: string;
    periods: RawSchoolPeriod[];
  }>;
}

function parseCommitArg(args: readonly string[]): string {
  const flagIndex = args.indexOf("--commit");
  if (flagIndex >= 0 && args[flagIndex + 1]) {
    const value = args[flagIndex + 1]?.trim() ?? "";
    if (!/^[a-f0-9]{7,40}$/i.test(value)) {
      throw new Error(`Invalid commit SHA: ${value}`);
    }
    return value;
  }
  return DEFAULT_COMMIT;
}

async function fetchJsonFile<T>(commit: string, fileName: string): Promise<T> {
  const url = `https://raw.githubusercontent.com/${DEFAULT_REPO}/${commit}/data/${fileName}`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch ${url} (HTTP ${response.status})`);
  }
  return (await response.json()) as T;
}

async function main() {
  const commit = parseCommitArg(process.argv.slice(2));
  const [holidaysRaw, regionalRaw, schoolRaw] = await Promise.all([
    fetchJsonFile<RawHolidaysFile>(commit, "holidays.json"),
    fetchJsonFile<RawRegionalFile>(commit, "regional.json"),
    fetchJsonFile<RawSchoolFile>(commit, "school.json"),
  ]);

  const national = Object.entries(holidaysRaw.years)
    .sort(([a], [b]) => Number(a) - Number(b))
    .flatMap(([, yearBlock]) =>
      yearBlock.holidays.map((item) => ({
        date: item.date,
        name: item.name,
        kind: item.kind === "cuti_bersama" ? ("joint_leave" as const) : ("national" as const),
        year: yearBlock.year,
        estimate: Boolean(item.estimate),
        source: yearBlock.source ?? null,
        legal: yearBlock.legal ?? null,
      })),
    )
    .sort((a, b) => a.date.localeCompare(b.date));

  const regionalSet = new Set<string>(REGION_CODES);
  const regional = regionalRaw.entries
    .filter((entry) => regionalSet.has(entry.code))
    .flatMap((entry) =>
      entry.holidays.map((item) => ({
        code: entry.code,
        year: entry.year,
        date: item.date,
        name: item.name,
        kind: "regional" as const,
        estimate: Boolean(item.estimate),
        source: entry.source ?? null,
      })),
    )
    .sort((a, b) => a.date.localeCompare(b.date));

  const schoolCalendars = schoolRaw.calendars
    .filter((calendar) => calendar.code === PROVINCE_CODE)
    .map((calendar) => ({
      code: calendar.code,
      schoolYear: calendar.schoolYear,
      from: calendar.from,
      until: calendar.until,
      applies: calendar.applies ?? null,
      note: calendar.note ?? null,
      periods: calendar.periods
        .filter((period) => period.kind === "libur")
        .map((period) => ({
          from: period.from,
          until: period.until,
          name: period.name,
          ...(period.week !== undefined ? { week: period.week } : {}),
          ...(period.estimate ? { estimate: true } : {}),
        })),
    }))
    .sort((a, b) => a.schoolYear.localeCompare(b.schoolYear));

  const bundle = {
    sourceRepo: DEFAULT_REPO,
    commit,
    pulledAt: new Date().toISOString().slice(0, 10),
    regionCodes: [...REGION_CODES],
    provinceCode: PROVINCE_CODE,
    national,
    regional,
    schoolCalendars,
  };

  mkdirSync(dirname(OUTPUT_PATH), { recursive: true });
  writeFileSync(OUTPUT_PATH, `${JSON.stringify(bundle, null, 2)}\n`, "utf8");
  console.log(
    `Wrote ${OUTPUT_PATH} (${national.length} national/joint leave, ${regional.length} regional, ${schoolCalendars.length} school calendars).`,
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
