import { useState } from "react";
import { PageHeader } from "@/components/page-header";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { MePayload } from "@/lib/auth";
import { ActivityLogsTab } from "./admin/activity-logs-tab";
import { AttachmentLogsTab } from "./admin/attachment-logs-tab";
import { BackupsTab } from "./admin/backups-tab";
import { SettingsTab } from "./admin/settings-tab";
import { StaffTab } from "./admin/staff-tab";

type AdminTab = "settings" | "staff" | "backups" | "activityLogs" | "attachmentLogs";

interface AdminPageProps {
  session: MePayload;
}

export function AdminPage({ session }: AdminPageProps) {
  const [activeTab, setActiveTab] = useState<AdminTab>("settings");

  return (
    <>
      <PageHeader title="Administrasi" />
      <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as AdminTab)}>
        <TabsList aria-label="Bagian administrasi">
          <TabsTrigger value="settings">Pengaturan</TabsTrigger>
          <TabsTrigger value="staff">Akun staf</TabsTrigger>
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
