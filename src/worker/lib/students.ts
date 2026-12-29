import { NisnSchema } from "../../shared/domain.ts";
import {
  normalizeStudentName,
  normalizeStudentNameLower,
  parseOptionalParentWhatsapp,
  resolveStudentActivePeriods,
  type StudentActivePeriod,
  StudentActivePeriodSchema,
  type StudentGender,
  type StudentNisnIndexDoc,
  type StudentRecord,
} from "../../shared/students.ts";
import type {
  FirestoreClient,
  FirestoreDocumentResult,
  FirestoreTransactionContext,
} from "./firestore.ts";

export type StudentReadSource =
  Pick<FirestoreClient, "getDocument"> | Pick<FirestoreTransactionContext, "get">;

function readDocumentFromSource<T>(
  source: StudentReadSource,
  path: string,
): Promise<FirestoreDocumentResult<T>> {
  if ("get" in source) {
    return source.get<T>(path);
  }
  return source.getDocument<T>(path);
}

function hydrateOptionalText(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const cleaned = value.trim().replace(/\s+/g, " ");
  return cleaned.length > 0 ? cleaned : null;
}

function hydrateOptionalParentWhatsapp(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const parsed = parseOptionalParentWhatsapp(value);
  return parsed.ok ? parsed.value : null;
}

function hydrateRawActivePeriods(value: unknown): StudentActivePeriod[] | undefined {
  if (!Array.isArray(value) || value.length === 0) {
    return undefined;
  }
  const valid: StudentActivePeriod[] = [];
  for (const item of value) {
    const parsed = StudentActivePeriodSchema.safeParse(item);
    if (parsed.success) {
      valid.push(parsed.data);
    }
  }
  return valid.length > 0 ? valid : undefined;
}

export function buildInitialStudentActivePeriods(
  active: boolean,
  todayDateKey: string,
  explicitPeriods?: readonly StudentActivePeriod[],
): StudentActivePeriod[] {
  if (Array.isArray(explicitPeriods) && explicitPeriods.length > 0) {
    return explicitPeriods.map((period) => ({ ...period }));
  }

  if (active) {
    return [{ startDate: todayDateKey, endDate: null }];
  }

  return [{ startDate: todayDateKey, endDate: todayDateKey }];
}

function maxDateKey(left: string, right: string): string {
  if (left >= right) {
    return left;
  }
  return right;
}

export function transitionStudentActivePeriods(options: {
  currentActive: boolean;
  nextActive: boolean;
  currentPeriods: readonly StudentActivePeriod[];
  todayDateKey: string;
  explicitPeriods?: readonly StudentActivePeriod[];
}): StudentActivePeriod[] {
  const { currentActive, nextActive, currentPeriods, todayDateKey, explicitPeriods } = options;

  if (Array.isArray(explicitPeriods) && explicitPeriods.length > 0) {
    return explicitPeriods.map((period) => ({ ...period }));
  }

  const periods = currentPeriods.map((period) => ({ ...period }));

  if (currentActive === nextActive) {
    if (periods.length > 0) {
      return periods;
    }
    return buildInitialStudentActivePeriods(nextActive, todayDateKey);
  }

  if (currentActive && !nextActive) {
    for (let index = periods.length - 1; index >= 0; index -= 1) {
      const period = periods[index];
      if (period && period.endDate === null && !period.cancelled) {
        periods[index] = { ...period, endDate: maxDateKey(todayDateKey, period.startDate) };
        return periods;
      }
    }
    for (let index = periods.length - 1; index >= 0; index -= 1) {
      const period = periods[index];
      if (period && period.endDate === null) {
        periods[index] = { ...period, endDate: maxDateKey(todayDateKey, period.startDate) };
        return periods;
      }
    }
    return periods.length > 0 ? periods : [{ startDate: todayDateKey, endDate: todayDateKey }];
  }

  // Transition inactive -> active
  const hasOpenPeriod = periods.some((period) => period.endDate === null && !period.cancelled);
  if (hasOpenPeriod) {
    return periods;
  }

  return [...periods, { startDate: todayDateKey, endDate: null }];
}

export function hydrateStudentRecord(docId: string, raw: Partial<StudentRecord>): StudentRecord {
  const cleanName = normalizeStudentName(raw.name ?? "");
  const gender: StudentGender = raw.gender === "P" ? "P" : "L";
  const active = Boolean(raw.active);
  const createdAt = String(raw.createdAt ?? "");
  const updatedAt = String(raw.updatedAt ?? "");
  const activePeriods = resolveStudentActivePeriods({
    active,
    createdAt,
    updatedAt,
    activePeriods: hydrateRawActivePeriods(raw.activePeriods),
  });

  return {
    id: raw.id ?? docId,
    nisn: String(raw.nisn ?? ""),
    nis: raw.nis && String(raw.nis).trim().length > 0 ? String(raw.nis).trim() : null,
    name: cleanName,
    nameLower:
      raw.nameLower && raw.nameLower.trim().length > 0
        ? raw.nameLower
        : normalizeStudentNameLower(cleanName),
    gender,
    birthDate:
      raw.birthDate && String(raw.birthDate).trim().length > 0
        ? String(raw.birthDate).trim()
        : null,
    classId: String(raw.classId ?? ""),
    className: String(raw.className ?? ""),
    academicYear: String(raw.academicYear ?? ""),
    active,
    parentWhatsapp: hydrateOptionalParentWhatsapp(raw.parentWhatsapp),
    parentName: hydrateOptionalText(raw.parentName),
    address: hydrateOptionalText(raw.address),
    activePeriods,
    lastAttendanceDate:
      raw.lastAttendanceDate && String(raw.lastAttendanceDate).trim().length > 0
        ? String(raw.lastAttendanceDate).trim()
        : null,
    photoUpdatedAt:
      raw.photoUpdatedAt && String(raw.photoUpdatedAt).trim().length > 0
        ? String(raw.photoUpdatedAt).trim()
        : null,
    createdAt,
    updatedAt,
    createdBy: String(raw.createdBy ?? ""),
    updatedBy: String(raw.updatedBy ?? ""),
  };
}

/**
 * D-34: Membaca indeks `studentNisns/{nisn}` lalu dokumen `students/{studentId}`,
 * baik menggunakan `FirestoreClient` biasa maupun `FirestoreTransactionContext` di dalam transaksi.
 */
export async function findStudentByNisn(
  source: StudentReadSource,
  rawNisn: string,
): Promise<StudentRecord | null> {
  const parsedNisn = NisnSchema.safeParse(rawNisn);
  if (!parsedNisn.success) {
    return null;
  }

  const indexSnap = await readDocumentFromSource<Partial<StudentNisnIndexDoc>>(
    source,
    `studentNisns/${parsedNisn.data}`,
  );
  if (!indexSnap.exists || !indexSnap.data?.studentId) {
    return null;
  }

  const studentId = indexSnap.data.studentId;
  const studentSnap = await readDocumentFromSource<Partial<StudentRecord>>(
    source,
    `students/${studentId}`,
  );
  if (!studentSnap.exists || !studentSnap.data) {
    return null;
  }

  return hydrateStudentRecord(studentId, studentSnap.data);
}

export async function findStudentById(
  source: StudentReadSource,
  studentId: string,
): Promise<StudentRecord | null> {
  const trimmedId = studentId.trim();
  if (!trimmedId) {
    return null;
  }

  const studentSnap = await readDocumentFromSource<Partial<StudentRecord>>(
    source,
    `students/${trimmedId}`,
  );
  if (!studentSnap.exists || !studentSnap.data) {
    return null;
  }

  return hydrateStudentRecord(trimmedId, studentSnap.data);
}
