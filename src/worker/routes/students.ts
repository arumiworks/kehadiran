import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { ROLE_CAPABILITY_GROUPS } from "../../shared/domain.ts";
import {
  type ClassRecord,
  type ClassSummary,
  CreateStudentInputSchema,
  ImportCommitInputSchema,
  ImportPreviewInputSchema,
  MatchStudentPhotosInputSchema,
  MoveStudentsInputSchema,
  normalizeStudentName,
  normalizeStudentNameLower,
  resolveStudentActivePeriods,
  StudentListQuerySchema,
  type StudentNisnIndexDoc,
  type StudentRecord,
  UpdateStudentInputSchema,
} from "../../shared/students.ts";
import { createWorkerFirestore, requireAuth, requireRole, type WorkerAppEnv } from "../lib/auth.ts";
import { FirestoreConflictError } from "../lib/firestore.ts";
import { rejectWritesDuringRestore } from "../lib/restore-lock.ts";
import { formatSchoolDateKey, loadSchoolSettings } from "../lib/school-data.ts";
import { commitStudentImport, createStudentImportPreview } from "../lib/student-import.ts";
import {
  deleteStudentPhoto,
  putStudentPhoto,
  putStudentPhotoBackupCopy,
  studentPhotoKey,
  validateStudentPhotoUpload,
} from "../lib/student-photo.ts";
import {
  chunkArray,
  filterSortAndPaginateStudents,
  formatValidationMessage,
  hydrateClassRecord,
  loadStudentsByClassId,
  loadStudentsForAcademicYear,
} from "../lib/student-store.ts";
import {
  buildInitialStudentActivePeriods,
  findStudentById,
  hydrateStudentRecord,
  transitionStudentActivePeriods,
} from "../lib/students.ts";

async function readStudentPhotoUpload(context: {
  req: {
    header: (name: string) => string | undefined;
    arrayBuffer: () => Promise<ArrayBuffer>;
    parseBody: () => Promise<Record<string, string | File | (string | File)[]>>;
  };
}): Promise<
  | { ok: true; bytes: ArrayBuffer; declaredContentType: string }
  | { ok: false; status: 400; message: string }
> {
  const contentTypeHeader = context.req.header("content-type") ?? "";
  if (contentTypeHeader.toLowerCase().includes("multipart/form-data")) {
    const body = await context.req.parseBody();
    const named = body.photo ?? body.file;
    const candidate = Array.isArray(named)
      ? named.find((value) => value instanceof File)
      : named instanceof File
        ? named
        : Object.values(body)
            .flatMap((value) => (Array.isArray(value) ? value : [value]))
            .find((value) => value instanceof File);

    if (!(candidate instanceof File)) {
      return {
        ok: false,
        status: 400,
        message: "Pilih berkas foto PNG, JPEG, atau WebP untuk diunggah.",
      };
    }

    return {
      ok: true,
      bytes: await candidate.arrayBuffer(),
      declaredContentType: candidate.type,
    };
  }

  return {
    ok: true,
    bytes: await context.req.arrayBuffer(),
    declaredContentType: contentTypeHeader,
  };
}

export const studentsRoutes = new Hono<WorkerAppEnv>()
  .use("*", requireAuth, requireRole(...ROLE_CAPABILITY_GROUPS.manageStudents))
  .use("*", rejectWritesDuringRestore)
  .get(
    "/",
    zValidator("query", StudentListQuerySchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: formatValidationMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: "Koneksi database Firestore belum terkonfigurasi." }, 503);
      }

      const settings = await loadSchoolSettings(firestore);
      const query = context.req.valid("query");
      const allStudents = await loadStudentsForAcademicYear(firestore, settings.academicYear);

      const outcome = filterSortAndPaginateStudents({
        allStudents,
        academicYear: settings.academicYear,
        query,
      });

      if (!outcome.ok) {
        return context.json({ message: outcome.message }, 400);
      }

      return context.json(outcome.response);
    },
  )
  .post(
    "/move",
    zValidator("json", MoveStudentsInputSchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: formatValidationMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: "Koneksi database Firestore belum terkonfigurasi." }, 503);
      }

      const settings = await loadSchoolSettings(firestore);
      const authStaff = context.get("authStaff");
      const input = context.req.valid("json");

      const targetSnap = await firestore.getDocument<Partial<ClassRecord>>(
        `classes/${input.targetClassId}`,
      );
      if (!targetSnap.exists || !targetSnap.data) {
        return context.json({ message: "Kelas tujuan tidak ditemukan." }, 404);
      }

      const targetClass = hydrateClassRecord(input.targetClassId, targetSnap.data);
      if (targetClass.academicYear !== settings.academicYear) {
        return context.json(
          { message: "Kelas tujuan tidak termasuk pada tahun ajaran aktif saat ini." },
          400,
        );
      }

      const uniqueIds = Array.from(new Set(input.studentIds));
      const nowIso = new Date().toISOString();
      let movedCount = 0;

      for (const batch of chunkArray(uniqueIds, 50)) {
        let batchMoved = 0;
        await firestore.runTransaction(async (tx) => {
          batchMoved = 0;
          for (const studentId of batch) {
            const snap = await tx.get<Partial<StudentRecord>>(`students/${studentId}`);
            if (!snap.exists || !snap.data) {
              continue;
            }
            tx.update(`students/${studentId}`, {
              classId: targetClass.id,
              className: targetClass.name,
              updatedAt: nowIso,
              updatedBy: authStaff.uid,
            });
            batchMoved += 1;
          }
        });
        movedCount += batchMoved;
      }

      const classStudents = await loadStudentsByClassId(firestore, targetClass.id);
      const targetClassSummary: ClassSummary = {
        ...targetClass,
        studentCount: classStudents.length,
        activeStudentCount: classStudents.filter((student) => student.active).length,
      };

      return context.json({
        movedCount,
        targetClass: targetClassSummary,
      });
    },
  )
  .post(
    "/imports/preview",
    zValidator("json", ImportPreviewInputSchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: formatValidationMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: "Koneksi database Firestore belum terkonfigurasi." }, 503);
      }

      const storage = context.env.STORAGE;
      if (!storage) {
        return context.json({ message: "Penyimpanan Cloudflare R2 belum terikat." }, 503);
      }

      const settings = await loadSchoolSettings(firestore);
      const authStaff = context.get("authStaff");
      const input = context.req.valid("json");

      const preview = await createStudentImportPreview({
        firestore,
        storage,
        academicYear: settings.academicYear,
        actorUid: authStaff.uid,
        input,
      });

      return context.json(preview);
    },
  )
  .post(
    "/imports/:id/commit",
    zValidator("json", ImportCommitInputSchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: formatValidationMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: "Koneksi database Firestore belum terkonfigurasi." }, 503);
      }

      const storage = context.env.STORAGE;
      if (!storage) {
        return context.json({ message: "Penyimpanan Cloudflare R2 belum terikat." }, 503);
      }

      const importId = context.req.param("id");
      const authStaff = context.get("authStaff");
      const input = context.req.valid("json");
      const settings = await loadSchoolSettings(firestore);
      const schoolDateKey = formatSchoolDateKey(new Date(), settings.timezone);

      const outcome = await commitStudentImport({
        firestore,
        storage,
        importId,
        actorUid: authStaff.uid,
        input,
        schoolDateKey,
      });

      if (outcome.status === "invalid_id") {
        return context.json({ message: "ID sesi pratinjau impor tidak valid." }, 400);
      }
      if (outcome.status === "not_found") {
        return context.json(
          { message: "Sesi pratinjau impor tidak ditemukan atau telah kedaluwarsa." },
          404,
        );
      }
      if (outcome.status === "already_committed") {
        return context.json({ message: "Sesi impor ini sudah pernah disimpan sebelumnya." }, 409);
      }

      return context.json(outcome.result);
    },
  )
  .post(
    "/photos/match",
    zValidator("json", MatchStudentPhotosInputSchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: formatValidationMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: "Koneksi database Firestore belum terkonfigurasi." }, 503);
      }

      const settings = await loadSchoolSettings(firestore);
      const input = context.req.valid("json");
      const allStudents = await loadStudentsForAcademicYear(firestore, settings.academicYear);
      const byNisn = new Map<string, StudentRecord>();
      for (const student of allStudents) {
        byNisn.set(student.nisn, student);
      }

      const matches = Array.from(new Set(input.nisns)).flatMap((nisn) => {
        const student = byNisn.get(nisn);
        if (!student) {
          return [];
        }
        return [
          {
            nisn: student.nisn,
            studentId: student.id,
            name: student.name,
            className: student.className,
            hasPhoto: Boolean(student.photoUpdatedAt),
          },
        ];
      });

      return context.json({ matches }, 200);
    },
  )
  .post(
    "/",
    zValidator("json", CreateStudentInputSchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: formatValidationMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: "Koneksi database Firestore belum terkonfigurasi." }, 503);
      }

      const settings = await loadSchoolSettings(firestore);
      const authStaff = context.get("authStaff");
      const input = context.req.valid("json");

      const classSnap = await firestore.getDocument<Partial<ClassRecord>>(
        `classes/${input.classId}`,
      );
      if (!classSnap.exists || !classSnap.data) {
        return context.json({ message: "Kelas yang dipilih tidak ditemukan." }, 404);
      }

      const classDoc = hydrateClassRecord(input.classId, classSnap.data);
      if (classDoc.academicYear !== settings.academicYear) {
        return context.json(
          { message: "Kelas yang dipilih tidak berada pada tahun ajaran aktif." },
          400,
        );
      }

      const studentId = crypto.randomUUID();
      const now = new Date();
      const nowIso = now.toISOString();
      const todayDateKey = formatSchoolDateKey(now, settings.timezone);
      const cleanNisn = input.nisn.trim();
      const cleanNis = input.nis && input.nis.trim().length > 0 ? input.nis.trim() : null;
      const cleanName = normalizeStudentName(input.name);
      const cleanBirthDate =
        input.birthDate && input.birthDate.trim().length > 0 ? input.birthDate.trim() : null;
      const parentWhatsapp = input.parentWhatsapp ?? null;
      const parentName = input.parentName ?? null;
      const address = input.address ?? null;
      const activePeriods = buildInitialStudentActivePeriods(
        input.active,
        todayDateKey,
        input.activePeriods,
      );

      let studentDoc: StudentRecord = {
        id: studentId,
        nisn: cleanNisn,
        nis: cleanNis,
        name: cleanName,
        nameLower: normalizeStudentNameLower(cleanName),
        gender: input.gender,
        birthDate: cleanBirthDate,
        classId: classDoc.id,
        className: classDoc.name,
        academicYear: settings.academicYear,
        active: input.active,
        parentWhatsapp,
        parentName,
        address,
        activePeriods,
        lastAttendanceDate: null,
        photoUpdatedAt: null,
        createdAt: nowIso,
        updatedAt: nowIso,
        createdBy: authStaff.uid,
        updatedBy: authStaff.uid,
      };

      try {
        let classMissing = false;
        await firestore.runTransaction(async (tx) => {
          const [txClassSnap, nisnSnap] = await Promise.all([
            tx.get<Partial<ClassRecord>>(`classes/${input.classId}`),
            tx.get<Partial<StudentNisnIndexDoc>>(`studentNisns/${cleanNisn}`),
          ]);

          if (!txClassSnap.exists || !txClassSnap.data) {
            classMissing = true;
            return;
          }

          if (nisnSnap.exists) {
            throw new FirestoreConflictError(
              `NISN ${cleanNisn} sudah terdaftar pada siswa lain di sekolah.`,
            );
          }

          const latestClass = hydrateClassRecord(input.classId, txClassSnap.data);
          studentDoc = {
            ...studentDoc,
            classId: latestClass.id,
            className: latestClass.name,
          };

          tx.create(`studentNisns/${cleanNisn}`, {
            nisn: cleanNisn,
            studentId,
            createdAt: nowIso,
            updatedAt: nowIso,
          });
          tx.create(`students/${studentId}`, studentDoc as unknown as Record<string, unknown>);
        });

        if (classMissing) {
          return context.json({ message: "Kelas yang dipilih tidak ditemukan." }, 404);
        }
      } catch (error) {
        if (error instanceof FirestoreConflictError) {
          return context.json({ message: error.message }, 409);
        }
        throw error;
      }

      return context.json({ student: studentDoc }, 201);
    },
  )
  .put("/:id/photo", async (context) => {
    const firestore = createWorkerFirestore(context.env);
    if (!firestore) {
      return context.json({ message: "Koneksi database Firestore belum terkonfigurasi." }, 503);
    }

    const storage = context.env.STORAGE;
    if (!storage) {
      return context.json({ message: "Penyimpanan foto siswa belum siap. Coba lagi nanti." }, 503);
    }

    const studentId = context.req.param("id");
    try {
      studentPhotoKey(studentId);
    } catch {
      return context.json({ message: "Kode siswa tidak valid." }, 400);
    }

    const existing = await findStudentById(firestore, studentId);
    if (!existing) {
      return context.json({ message: "Data siswa tidak ditemukan." }, 404);
    }

    const upload = await readStudentPhotoUpload(context);
    if (!upload.ok) {
      return context.json({ message: upload.message }, upload.status);
    }

    const validated = validateStudentPhotoUpload({
      bytes: upload.bytes,
      declaredContentType: upload.declaredContentType,
    });
    if (!validated.ok) {
      return context.json({ message: validated.message }, validated.status);
    }

    const authStaff = context.get("authStaff");
    const nowIso = new Date().toISOString();
    await Promise.all([
      putStudentPhoto(storage, existing.id, validated.bytes, validated.contentType),
      putStudentPhotoBackupCopy(
        storage,
        existing.id,
        nowIso,
        validated.bytes,
        validated.contentType,
      ),
    ]);

    const updatedStudent: StudentRecord = {
      ...existing,
      photoUpdatedAt: nowIso,
      updatedAt: nowIso,
      updatedBy: authStaff.uid,
    };

    await firestore.runTransaction(async (tx) => {
      const snap = await tx.get<Partial<StudentRecord>>(`students/${existing.id}`);
      if (!snap.exists || !snap.data) {
        return;
      }
      tx.update(`students/${existing.id}`, {
        photoUpdatedAt: nowIso,
        updatedAt: nowIso,
        updatedBy: authStaff.uid,
      });
    });

    const saved = await findStudentById(firestore, existing.id);
    return context.json({ student: saved ?? updatedStudent });
  })
  .delete("/:id/photo", async (context) => {
    const firestore = createWorkerFirestore(context.env);
    if (!firestore) {
      return context.json({ message: "Koneksi database Firestore belum terkonfigurasi." }, 503);
    }

    const storage = context.env.STORAGE;
    if (!storage) {
      return context.json({ message: "Penyimpanan foto siswa belum siap. Coba lagi nanti." }, 503);
    }

    const studentId = context.req.param("id");
    try {
      studentPhotoKey(studentId);
    } catch {
      return context.json({ message: "Kode siswa tidak valid." }, 400);
    }

    const existing = await findStudentById(firestore, studentId);
    if (!existing) {
      return context.json({ message: "Data siswa tidak ditemukan." }, 404);
    }

    await deleteStudentPhoto(storage, existing.id);

    const authStaff = context.get("authStaff");
    const nowIso = new Date().toISOString();
    await firestore.runTransaction(async (tx) => {
      const snap = await tx.get<Partial<StudentRecord>>(`students/${existing.id}`);
      if (!snap.exists || !snap.data) {
        return;
      }
      tx.update(`students/${existing.id}`, {
        photoUpdatedAt: null,
        updatedAt: nowIso,
        updatedBy: authStaff.uid,
      });
    });

    const saved = await findStudentById(firestore, existing.id);
    return context.json({
      student:
        saved ??
        ({
          ...existing,
          photoUpdatedAt: null,
          updatedAt: nowIso,
          updatedBy: authStaff.uid,
        } satisfies StudentRecord),
    });
  })
  .patch(
    "/:id",
    zValidator("json", UpdateStudentInputSchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: formatValidationMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: "Koneksi database Firestore belum terkonfigurasi." }, 503);
      }

      const studentId = context.req.param("id");
      const authStaff = context.get("authStaff");
      const input = context.req.valid("json");
      const settings = await loadSchoolSettings(firestore);

      let targetClassDoc: ClassRecord | null = null;
      if (input.classId !== undefined) {
        const classSnap = await firestore.getDocument<Partial<ClassRecord>>(
          `classes/${input.classId}`,
        );
        if (!classSnap.exists || !classSnap.data) {
          return context.json({ message: "Kelas tujuan tidak ditemukan." }, 404);
        }
        targetClassDoc = hydrateClassRecord(input.classId, classSnap.data);
        if (targetClassDoc.academicYear !== settings.academicYear) {
          return context.json(
            { message: "Kelas tujuan tidak berada pada tahun ajaran aktif." },
            400,
          );
        }
      }

      const now = new Date();
      const nowIso = now.toISOString();
      const todayDateKey = formatSchoolDateKey(now, settings.timezone);
      type PatchTxOutcome =
        | { status: "not_found" }
        | { status: "class_missing" }
        | { status: "ok"; student: StudentRecord };

      let txOutcome: PatchTxOutcome;
      try {
        txOutcome = await firestore.runTransaction<PatchTxOutcome>(async (tx) => {
          const existingSnap = await tx.get<Partial<StudentRecord>>(`students/${studentId}`);
          if (!existingSnap.exists || !existingSnap.data) {
            return { status: "not_found" };
          }

          const current = hydrateStudentRecord(studentId, existingSnap.data);

          let nextClassId = current.classId;
          let nextClassName = current.className;
          if (targetClassDoc) {
            const txClassSnap = await tx.get<Partial<ClassRecord>>(`classes/${targetClassDoc.id}`);
            if (!txClassSnap.exists || !txClassSnap.data) {
              return { status: "class_missing" };
            }
            const latestClass = hydrateClassRecord(targetClassDoc.id, txClassSnap.data);
            nextClassId = latestClass.id;
            nextClassName = latestClass.name;
          }

          const nextNisn = input.nisn !== undefined ? input.nisn.trim() : current.nisn;
          if (nextNisn !== current.nisn) {
            const nisnCheck = await tx.get<Partial<StudentNisnIndexDoc>>(
              `studentNisns/${nextNisn}`,
            );
            if (nisnCheck.exists) {
              throw new FirestoreConflictError(
                `NISN ${nextNisn} sudah terdaftar pada siswa lain di sekolah.`,
              );
            }
            tx.delete(`studentNisns/${current.nisn}`);
            tx.create(`studentNisns/${nextNisn}`, {
              nisn: nextNisn,
              studentId,
              createdAt: current.createdAt,
              updatedAt: nowIso,
            });
          }

          const nextNis =
            input.nis !== undefined
              ? input.nis && input.nis.trim().length > 0
                ? input.nis.trim()
                : null
              : current.nis;
          const nextName =
            input.name !== undefined ? normalizeStudentName(input.name) : current.name;
          const nextNameLower = normalizeStudentNameLower(nextName);
          const nextGender = input.gender ?? current.gender;
          const nextBirthDate =
            input.birthDate !== undefined
              ? input.birthDate && input.birthDate.trim().length > 0
                ? input.birthDate.trim()
                : null
              : current.birthDate;
          const nextActive = input.active !== undefined ? input.active : current.active;
          const nextParentWhatsapp =
            input.parentWhatsapp !== undefined
              ? input.parentWhatsapp
              : (current.parentWhatsapp ?? null);
          const nextParentName =
            input.parentName !== undefined ? input.parentName : (current.parentName ?? null);
          const nextAddress =
            input.address !== undefined ? input.address : (current.address ?? null);
          const currentPeriods =
            current.activePeriods ??
            resolveStudentActivePeriods({
              active: current.active,
              createdAt: current.createdAt,
              updatedAt: current.updatedAt,
            });
          const nextActivePeriods = transitionStudentActivePeriods({
            currentActive: current.active,
            nextActive,
            currentPeriods,
            todayDateKey,
            explicitPeriods: input.activePeriods,
          });

          const updatedStudent: StudentRecord = {
            ...current,
            nisn: nextNisn,
            nis: nextNis,
            name: nextName,
            nameLower: nextNameLower,
            gender: nextGender,
            birthDate: nextBirthDate,
            classId: nextClassId,
            className: nextClassName,
            active: nextActive,
            parentWhatsapp: nextParentWhatsapp,
            parentName: nextParentName,
            address: nextAddress,
            activePeriods: nextActivePeriods,
            updatedAt: nowIso,
            updatedBy: authStaff.uid,
          };

          tx.update(`students/${studentId}`, {
            nisn: updatedStudent.nisn,
            nis: updatedStudent.nis,
            name: updatedStudent.name,
            nameLower: updatedStudent.nameLower,
            gender: updatedStudent.gender,
            birthDate: updatedStudent.birthDate,
            classId: updatedStudent.classId,
            className: updatedStudent.className,
            active: updatedStudent.active,
            parentWhatsapp: updatedStudent.parentWhatsapp,
            parentName: updatedStudent.parentName,
            address: updatedStudent.address,
            activePeriods: updatedStudent.activePeriods,
            updatedAt: updatedStudent.updatedAt,
            updatedBy: updatedStudent.updatedBy,
          });

          return { status: "ok", student: updatedStudent };
        });
      } catch (error) {
        if (error instanceof FirestoreConflictError) {
          return context.json({ message: error.message }, 409);
        }
        throw error;
      }

      if (txOutcome.status === "class_missing") {
        return context.json({ message: "Kelas tujuan tidak ditemukan." }, 404);
      }
      if (txOutcome.status === "not_found") {
        return context.json({ message: "Data siswa tidak ditemukan." }, 404);
      }

      return context.json({ student: txOutcome.student });
    },
  )
  .delete("/:id", async (context) => {
    const firestore = createWorkerFirestore(context.env);
    if (!firestore) {
      return context.json({ message: "Koneksi database Firestore belum terkonfigurasi." }, 503);
    }

    const studentId = context.req.param("id");
    let found: boolean;

    try {
      studentPhotoKey(studentId);
    } catch {
      return context.json({ message: "Kode siswa tidak valid." }, 400);
    }

    try {
      found = await firestore.runTransaction<boolean>(async (tx) => {
        const existingSnap = await tx.get<Partial<StudentRecord>>(`students/${studentId}`);
        if (!existingSnap.exists || !existingSnap.data) {
          return false;
        }

        const current = hydrateStudentRecord(studentId, existingSnap.data);
        if (current.lastAttendanceDate !== null) {
          throw new FirestoreConflictError(
            `Siswa "${current.name}" sudah memiliki riwayat kehadiran (terakhir ${current.lastAttendanceDate}) sehingga tidak dapat dihapus permanen. Nonaktifkan status siswa agar riwayat absensi tetap utuh.`,
          );
        }

        tx.delete(`students/${studentId}`);
        if (current.nisn) {
          tx.delete(`studentNisns/${current.nisn}`);
        }
        return true;
      });
    } catch (error) {
      if (error instanceof FirestoreConflictError) {
        return context.json({ message: error.message }, 409);
      }
      throw error;
    }

    if (!found) {
      return context.json({ message: "Data siswa tidak ditemukan." }, 404);
    }

    const storage = context.env.STORAGE;
    if (storage) {
      await deleteStudentPhoto(storage, studentId);
    }

    return context.json({ ok: true as const, id: studentId });
  });
