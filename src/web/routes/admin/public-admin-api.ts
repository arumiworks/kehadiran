import type {
  AnnouncementRecord,
  ClassScheduleRecord,
  CreateAnnouncementInput,
  CreateSubjectInput,
  SubjectRecord,
  UpdateAnnouncementInput,
  UpdateSubjectInput,
  UpsertClassScheduleInput,
} from "@shared/public-info";
import { apiClient, readApiErrorMessage } from "@/lib/api";

export async function fetchAdminAnnouncements(): Promise<AnnouncementRecord[]> {
  const response = await apiClient.api.admin.announcements.$get();
  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(response, "Daftar pengumuman gagal dimuat. Coba lagi."),
    );
  }
  const data = (await response.json()) as { announcements: AnnouncementRecord[] };
  return data.announcements;
}

export async function createAnnouncementRequest(
  input: CreateAnnouncementInput,
): Promise<AnnouncementRecord> {
  const response = await apiClient.api.admin.announcements.$post({ json: input });
  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(response, "Pengumuman belum ditambahkan. Coba lagi."),
    );
  }
  const data = (await response.json()) as { announcement: AnnouncementRecord };
  return data.announcement;
}

export async function updateAnnouncementRequest(
  id: string,
  input: UpdateAnnouncementInput,
): Promise<AnnouncementRecord> {
  const response = await apiClient.api.admin.announcements[":id"].$patch({
    param: { id },
    json: input,
  });
  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(response, "Perubahan pengumuman belum tersimpan. Coba lagi."),
    );
  }
  const data = (await response.json()) as { announcement: AnnouncementRecord };
  return data.announcement;
}

export async function deleteAnnouncementRequest(id: string): Promise<void> {
  const response = await apiClient.api.admin.announcements[":id"].$delete({
    param: { id },
  });
  if (!response.ok) {
    throw new Error(await readApiErrorMessage(response, "Pengumuman belum terhapus. Coba lagi."));
  }
}

export async function fetchAdminSubjects(): Promise<SubjectRecord[]> {
  const response = await apiClient.api.admin.subjects.$get();
  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(response, "Daftar mata pelajaran gagal dimuat. Coba lagi."),
    );
  }
  const data = (await response.json()) as { subjects: SubjectRecord[] };
  return data.subjects;
}

export async function createSubjectRequest(input: CreateSubjectInput): Promise<SubjectRecord> {
  const response = await apiClient.api.admin.subjects.$post({ json: input });
  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(response, "Mata pelajaran belum ditambahkan. Coba lagi."),
    );
  }
  const data = (await response.json()) as { subject: SubjectRecord };
  return data.subject;
}

export async function updateSubjectRequest(
  id: string,
  input: UpdateSubjectInput,
): Promise<SubjectRecord> {
  const response = await apiClient.api.admin.subjects[":id"].$patch({
    param: { id },
    json: input,
  });
  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(response, "Perubahan mata pelajaran belum tersimpan. Coba lagi."),
    );
  }
  const data = (await response.json()) as { subject: SubjectRecord };
  return data.subject;
}

export async function deleteSubjectRequest(id: string): Promise<void> {
  const response = await apiClient.api.admin.subjects[":id"].$delete({
    param: { id },
  });
  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(response, "Mata pelajaran belum terhapus. Coba lagi."),
    );
  }
}

export async function saveClassScheduleRequest(
  classId: string,
  input: UpsertClassScheduleInput,
): Promise<ClassScheduleRecord> {
  const response = await apiClient.api.admin.schedules.classes[":classId"].$put({
    param: { classId },
    json: input,
  });
  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(response, "Jadwal kelas belum tersimpan. Coba lagi."),
    );
  }
  const data = (await response.json()) as { schedule: ClassScheduleRecord };
  return data.schedule;
}
