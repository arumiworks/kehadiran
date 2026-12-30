import { useEffect, useState } from "react";
import { PageHeader } from "@/components/page-header";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { MePayload } from "@/lib/auth";
import { ActivityLogsTab } from "./admin/activity-logs-tab";
import { AnnouncementsTab } from "./admin/announcements-tab";
import { AttachmentLogsTab } from "./admin/attachment-logs-tab";
import { BackupsTab } from "./admin/backups-tab";
import { ClassSchedulesTab } from "./admin/class-schedules-tab";
import { SettingsTab } from "./admin/settings-tab";
import { StaffTab } from "./admin/staff-tab";
import { SubjectsTab } from "./admin/subjects-tab";
import { WhatsappTab } from "./admin/whatsapp-tab";

export const ADMIN_TABS = [
  "settings",
  "staff",
  "announcements",
  "subjects",
  "classSchedules",
  "whatsapp",
  "backups",
  "activityLogs",
  "attachmentLogs",
] as const;

export type AdminTab = (typeof ADMIN_TABS)[number];

interface AdminPageProps {
  session: MePayload;
  initialTab?: AdminTab;
}

export function AdminPage({ session, initialTab }: AdminPageProps) {
  const [activeTab, setActiveTab] = useState<AdminTab>(initialTab ?? "settings");

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);

  return (
    <>
      <PageHeader title="Administrasi" />
      <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as AdminTab)}>
        <TabsList aria-label="Bagian administrasi">
          <TabsTrigger value="settings">Pengaturan</TabsTrigger>
          <TabsTrigger value="staff">Akun staf</TabsTrigger>
          <TabsTrigger value="announcements">Pengumuman</TabsTrigger>
          <TabsTrigger value="subjects">Mata pelajaran</TabsTrigger>
          <TabsTrigger value="classSchedules">Jadwal kelas</TabsTrigger>
          <TabsTrigger value="whatsapp">Notifikasi WhatsApp</TabsTrigger>
          <TabsTrigger value="backups">Cadangan data</TabsTrigger>
          <TabsTrigger value="activityLogs">Log aktivitas</TabsTrigger>
          <TabsTrigger value="attachmentLogs">Log lampiran</TabsTrigger>
        </TabsList>
        <TabsContent value="settings" className="pt-2">
          {/* Hanya panel yang dibuka yang memuat datanya. */}
          {activeTab === "settings" ? <SettingsTab /> : null}
        </TabsContent>
        <TabsContent value="staff" className="pt-2">
          {activeTab === "staff" ? <StaffTab currentAdminUid={session.user.uid} /> : null}
        </TabsContent>
        <TabsContent value="announcements" className="pt-2">
          {activeTab === "announcements" ? <AnnouncementsTab /> : null}
        </TabsContent>
        <TabsContent value="subjects" className="pt-2">
          {activeTab === "subjects" ? <SubjectsTab /> : null}
        </TabsContent>
        <TabsContent value="classSchedules" className="pt-2">
          {activeTab === "classSchedules" ? <ClassSchedulesTab /> : null}
        </TabsContent>
        <TabsContent value="whatsapp" className="pt-2">
          {activeTab === "whatsapp" ? <WhatsappTab timeZone={session.school.timezone} /> : null}
        </TabsContent>
        <TabsContent value="backups" className="pt-2">
          {activeTab === "backups" ? <BackupsTab timeZone={session.school.timezone} /> : null}
        </TabsContent>
        <TabsContent value="activityLogs" className="pt-2">
          {activeTab === "activityLogs" ? (
            <ActivityLogsTab timeZone={session.school.timezone} />
          ) : null}
        </TabsContent>
        <TabsContent value="attachmentLogs" className="pt-2">
          {activeTab === "attachmentLogs" ? (
            <AttachmentLogsTab timeZone={session.school.timezone} />
          ) : null}
        </TabsContent>
      </Tabs>
    </>
  );
}
