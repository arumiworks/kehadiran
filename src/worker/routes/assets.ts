import { Hono } from "hono";
import { createWorkerFirestore, requireAuth, type WorkerAppEnv } from "../lib/auth.ts";
import { buildR2Key, getCacheControlForPrefix } from "../lib/r2.ts";
import {
  getStudentPhoto,
  studentPhotoKey,
  studentPhotoResponseHeaders,
} from "../lib/student-photo.ts";
import { findStudentById } from "../lib/students.ts";

export const assetsRoutes = new Hono<WorkerAppEnv>()
  .get("/school/:filename", async (context) => {
    const storage = context.env.STORAGE;
    if (!storage) {
      return context.json({ message: "Penyimpanan Cloudflare R2 belum terikat." }, 503);
    }

    const filename = context.req.param("filename");
    let key: string;
    try {
      key = buildR2Key("schoolAssets", filename);
    } catch {
      return context.json({ message: "Nama berkas aset sekolah tidak valid." }, 400);
    }

    const object = await storage.get(key);
    if (!object) {
      return context.json({ message: "Aset sekolah tidak ditemukan." }, 404);
    }

    const headers = new Headers();
    headers.set("Content-Type", object.httpMetadata?.contentType ?? "application/octet-stream");
    headers.set("Cache-Control", getCacheControlForPrefix("schoolAssets"));
    headers.set("X-Content-Type-Options", "nosniff");
    if (object.httpEtag) {
      headers.set("ETag", object.httpEtag);
    }

    return new Response(object.body, {
      status: 200,
      headers,
    });
  })
  .get("/students/:studentId", requireAuth, async (context) => {
    const storage = context.env.STORAGE;
    if (!storage) {
      return context.json({ message: "Penyimpanan foto siswa belum siap. Coba lagi nanti." }, 503);
    }

    const firestore = createWorkerFirestore(context.env);
    if (!firestore) {
      return context.json({ message: "Koneksi database Firestore belum terkonfigurasi." }, 503);
    }

    const studentId = context.req.param("studentId");
    try {
      studentPhotoKey(studentId);
    } catch {
      return context.json({ message: "Kode siswa tidak valid." }, 400);
    }

    const student = await findStudentById(firestore, studentId);
    if (!student) {
      return context.json({ message: "Data siswa tidak ditemukan." }, 404);
    }
    if (!student.photoUpdatedAt) {
      return context.json({ message: "Siswa ini belum memiliki foto." }, 404);
    }

    const photo = await getStudentPhoto(storage, student.id);
    if (!photo) {
      return context.json({ message: "Foto siswa tidak ditemukan." }, 404);
    }

    return new Response(photo.body, {
      status: 200,
      headers: studentPhotoResponseHeaders(photo.contentType, photo.etag),
    });
  });
