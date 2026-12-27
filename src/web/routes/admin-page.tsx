import { Tab, TabList, TabPanel, TabPanels, Tabs } from "@carbon/react";
import { useState } from "react";
import { PageHeader } from "@/components/page-header";
import type { MePayload } from "@/lib/auth";
import { BackupsTab } from "./admin/backups-tab";
import { SettingsTab } from "./admin/settings-tab";
import { StaffTab } from "./admin/staff-tab";

interface AdminPageProps {
  session: MePayload;
}

export function AdminPage({ session }: AdminPageProps) {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const panels = [
    { label: "Pengaturan", content: <SettingsTab /> },
    { label: "Akun staf", content: <StaffTab currentAdminUid={session.user.uid} /> },
    { label: "Cadangan data", content: <BackupsTab timeZone={session.school.timezone} /> },
  ];

  return (
    <>
      <PageHeader title="Administrasi" />
      <Tabs
        selectedIndex={selectedIndex}
        onChange={(state) => setSelectedIndex(state.selectedIndex)}
      >
        <TabList
          aria-label="Bagian administrasi"
          leftOverflowButtonProps={{ "aria-label": "Geser tab ke kiri" }}
          rightOverflowButtonProps={{ "aria-label": "Geser tab ke kanan" }}
        >
          {panels.map((panel) => (
            <Tab key={panel.label}>{panel.label}</Tab>
          ))}
        </TabList>
        <TabPanels>
          {panels.map((panel, index) => (
            <TabPanel key={panel.label} className="px-0 pt-8">
              {/* Hanya panel yang dibuka yang memuat datanya. */}
              {index === selectedIndex ? panel.content : null}
            </TabPanel>
          ))}
        </TabPanels>
      </Tabs>
    </>
  );
}
