import { Button, PasswordInput, TextInput } from "@carbon/react";
import { BrandMark } from "@/components/brand-mark";
import { ShareFrame } from "@/routes/share-frame";

export function OgLoginPage() {
  return (
    <ShareFrame documentTitle="Kartu bagikan PRIMA Absensi">
      <div className="grid h-full grid-cols-2">
        <div className="flex flex-col justify-center gap-4 px-16 py-8">
          <BrandMark
            variant="landscape"
            schoolName="SMP Negeri 1 Dawe Kudus"
            className="max-w-56"
          />
          <h1 className="type-student">Masuk untuk mencatat kedatangan siswa</h1>
          <TextInput id="og-username" labelText="Username" readOnly value="rina.piket" />
          <PasswordInput
            id="og-password"
            labelText="Kata sandi"
            showPasswordLabel="Tampilkan sandi"
            readOnly
            value="contoh-sandi"
          />
          <Button className="w-full max-w-none">Masuk</Button>
        </div>
        <img src="/illustrations/login-scene.png" alt="" className="size-full object-cover" />
      </div>
    </ShareFrame>
  );
}
