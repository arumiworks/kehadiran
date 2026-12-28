import { BrandMark } from "@/components/brand-mark";
import { PasswordField, TextField } from "@/components/form-fields";
import { Button } from "@/components/ui/button";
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
          <TextField id="og-username" label="Username" readOnly value="rina.piket" />
          <PasswordField
            id="og-password"
            label="Kata sandi"
            showPasswordLabel="Tampilkan sandi"
            hidePasswordLabel="Sembunyikan sandi"
            readOnly
            value="contoh-sandi"
          />
          <Button variant="default" className="w-full">
            Masuk
          </Button>
        </div>
        <img src="/illustrations/login-scene.png" alt="" className="size-full object-cover" />
      </div>
    </ShareFrame>
  );
}
