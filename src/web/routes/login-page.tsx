import { zodResolver } from "@hookform/resolvers/zod";
import {
  type BootstrapAdminInput,
  BootstrapAdminInputSchema,
  DEFAULT_PRIVACY_NOTICE_TEXT,
  type UsernameLoginInput,
  UsernameLoginInputSchema,
} from "@shared/schemas";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useId, useState } from "react";
import { useForm } from "react-hook-form";
import { BrandMark } from "@/components/brand-mark";
import { PasswordField, TextField } from "@/components/form-fields";
import { Notice } from "@/components/notice";
import { toast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { FieldSkeleton } from "@/components/ui/skeleton";
import { apiClient, readApiErrorMessage, setCsrfToken } from "@/lib/api";
import {
  fetchMe,
  getDefaultRouteForRoles,
  meQueryOptions,
  setupStatusQueryOptions,
} from "@/lib/auth";
import { isGoogleAuthConfigured } from "@/lib/env";
import { signInWithGoogleForIdToken, signOutFirebaseClient } from "@/lib/firebase-auth";

/** Warna resmi logo Google dipertahankan lewat style inline. */
const GOOGLE_PATHS = [
  [
    "#4285F4",
    "M23.52 12.27c0-.85-.08-1.68-.22-2.48H12v4.69h6.46a5.52 5.52 0 0 1-2.39 3.62v3.01h3.87c2.26-2.08 3.58-5.15 3.58-8.84Z",
  ],
  [
    "#34A853",
    "M12 24c3.24 0 5.95-1.07 7.94-2.9l-3.87-3.01c-1.07.72-2.45 1.15-4.07 1.15-3.13 0-5.78-2.11-6.73-4.96H1.28v3.1A12 12 0 0 0 12 24Z",
  ],
  [
    "#FBBC05",
    "M5.27 14.28A7.2 7.2 0 0 1 4.89 12c0-.79.14-1.56.38-2.28v-3.1H1.28A12 12 0 0 0 0 12c0 1.94.46 3.77 1.28 5.38l3.99-3.1Z",
  ],
  [
    "#EA4335",
    "M12 4.76c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.62l3.99 3.1c.95-2.85 3.6-4.96 6.73-4.96Z",
  ],
] as const;

function GoogleButton({
  busy,
  disabled,
  label,
  onClick,
}: {
  busy: boolean;
  disabled?: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <Button variant="outline" className="w-full" disabled={busy || disabled} onClick={onClick}>
      <svg width="18" height="18" viewBox="0 0 24 24" className="size-4.5" aria-hidden="true">
        {GOOGLE_PATHS.map(([fill, d]) => (
          <path key={fill} d={d} style={{ fill }} />
        ))}
      </svg>
      {busy ? "Menghubungkan Google…" : label}
    </Button>
  );
}

function BootstrapAdminForm({ onSuccess }: { onSuccess: () => Promise<void> }) {
  const [formError, setFormError] = useState<string | null>(null);
  const [verifyingGoogle, setVerifyingGoogle] = useState(false);
  const [verifiedGoogleToken, setVerifiedGoogleToken] = useState<string>("");
  const baseId = useId();

  const form = useForm<BootstrapAdminInput>({
    resolver: zodResolver(BootstrapAdminInputSchema),
    mode: "onTouched",
    defaultValues: {
      schoolName: "SMP Negeri 1 Dawe Kudus",
      adminName: "",
      username: "",
      password: "",
      allowedGoogleEmail: "",
      googleIdToken: "",
    },
  });

  async function handlePickGoogleEmail() {
    setFormError(null);
    setVerifyingGoogle(true);
    try {
      const result = await signInWithGoogleForIdToken();
      if (result.email) {
        form.setValue("allowedGoogleEmail", result.email, { shouldValidate: true });
      }
      setVerifiedGoogleToken(result.idToken);
      form.setValue("googleIdToken", result.idToken);
      toast.success("Email Google sudah diambil.");
    } catch (error) {
      setFormError(
        error instanceof Error ? error.message : "Akun Google gagal diperiksa. Coba lagi.",
      );
    } finally {
      setVerifyingGoogle(false);
    }
  }

  async function onSubmit(values: BootstrapAdminInput) {
    setFormError(null);
    const response = await apiClient.api.auth.setup.$post({
      json: {
        ...values,
        googleIdToken: verifiedGoogleToken || undefined,
      },
    });

    if (!response.ok) {
      setFormError(
        await readApiErrorMessage(
          response,
          "Akun admin belum dibuat. Periksa isian, lalu coba lagi.",
        ),
      );
      return;
    }

    const data = await response.json();
    setCsrfToken(data.csrfToken);
    toast.success("Akun admin sudah dibuat.");
    await onSuccess();
  }

  const { errors, isSubmitting } = form.formState;

  return (
    <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6" noValidate>
      {formError ? <Notice kind="error" title={formError} /> : null}

      <TextField
        id={`${baseId}-school`}
        label="Nama sekolah"
        autoComplete="organization"
        error={errors.schoolName?.message}
        {...form.register("schoolName")}
      />
      <TextField
        id={`${baseId}-name`}
        label="Nama lengkap admin"
        autoComplete="name"
        error={errors.adminName?.message}
        {...form.register("adminName")}
      />
      <TextField
        id={`${baseId}-username`}
        label="Username"
        helperText="3 sampai 32 karakter: huruf kecil, angka, titik, garis bawah, atau tanda hubung."
        autoComplete="username"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        error={errors.username?.message}
        {...form.register("username")}
      />
      <PasswordField
        id={`${baseId}-password`}
        label="Kata sandi"
        helperText="Minimal 8 karakter."
        autoComplete="new-password"
        showPasswordLabel="Tampilkan sandi"
        hidePasswordLabel="Sembunyikan sandi"
        error={errors.password?.message}
        {...form.register("password")}
      />
      <div className="space-y-2">
        <TextField
          id={`${baseId}-google`}
          type="email"
          label="Email Google (opsional)"
          autoComplete="email"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          error={errors.allowedGoogleEmail?.message}
          {...form.register("allowedGoogleEmail")}
        />
        {isGoogleAuthConfigured ? (
          <GoogleButton
            busy={verifyingGoogle}
            label="Ambil email dari Google"
            onClick={() => void handlePickGoogleEmail()}
          />
        ) : null}
      </div>

      <Button type="submit" className="w-full" disabled={isSubmitting}>
        {isSubmitting ? "Menyimpan akun…" : "Simpan akun admin"}
      </Button>
    </form>
  );
}

export function LoginPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const baseId = useId();
  const [authError, setAuthError] = useState<string | null>(null);
  const [googleLoading, setGoogleLoading] = useState(false);

  const meQuery = useQuery(meQueryOptions);
  const setupQuery = useQuery(setupStatusQueryOptions);

  const loginForm = useForm<UsernameLoginInput>({
    resolver: zodResolver(UsernameLoginInputSchema),
    mode: "onTouched",
    defaultValues: {
      username: "",
      password: "",
    },
  });

  async function completeSignIn() {
    const me = await fetchMe();
    queryClient.setQueryData(["me"], me);
    await queryClient.invalidateQueries({ queryKey: ["setup-status"] });
    const destination = me ? getDefaultRouteForRoles(me.user.roles) : "/";
    await navigate({ to: destination, replace: true });
  }

  async function onSubmitUsername(values: UsernameLoginInput) {
    setAuthError(null);
    const response = await apiClient.api.auth.username.$post({
      json: values,
    });

    if (!response.ok) {
      setAuthError(
        await readApiErrorMessage(response, "Anda belum masuk. Periksa username dan kata sandi."),
      );
      return;
    }

    const data = await response.json();
    setCsrfToken(data.csrfToken);
    toast.success(`Selamat datang, ${data.user.name.replace(/\.+$/, "")}.`);
    await completeSignIn();
  }

  async function handleGoogleLogin() {
    setAuthError(null);
    setGoogleLoading(true);
    try {
      const { idToken } = await signInWithGoogleForIdToken();
      const response = await apiClient.api.auth.google.$post({
        json: { idToken },
      });

      if (!response.ok) {
        await signOutFirebaseClient();
        setAuthError(
          await readApiErrorMessage(
            response,
            "Akun Google ini belum diizinkan. Minta admin sekolah menambahkannya.",
          ),
        );
        return;
      }

      const data = await response.json();
      setCsrfToken(data.csrfToken);
      toast.success(`Selamat datang, ${data.user.name.replace(/\.+$/, "")}.`);
      await completeSignIn();
    } catch (error) {
      setAuthError(
        error instanceof Error ? error.message : "Anda belum masuk dengan Google. Coba lagi.",
      );
    } finally {
      setGoogleLoading(false);
    }
  }

  useEffect(() => {
    if (meQuery.isSuccess && meQuery.data) {
      void navigate({ to: getDefaultRouteForRoles(meQuery.data.user.roles), replace: true });
    }
  }, [meQuery.isSuccess, meQuery.data, navigate]);

  if (meQuery.isSuccess && meQuery.data) {
    return null;
  }

  const needsBootstrap = setupQuery.data?.needsBootstrap === true;
  const serverConfigured = setupQuery.data ? setupQuery.data.configured : true;
  const privacyNoticeText =
    setupQuery.data?.privacyNoticeText?.trim() || DEFAULT_PRIVACY_NOTICE_TEXT;

  const { errors, isSubmitting } = loginForm.formState;

  return (
    <main className="grid min-h-dvh lg:grid-cols-2">
      <div className="mx-auto flex w-full max-w-md flex-col justify-center gap-8 px-4 py-10">
        <BrandMark variant="landscape" schoolName="SMP Negeri 1 Dawe Kudus" />
        <h1 className="type-page">
          {needsBootstrap ? "Buat akun admin pertama" : "Masuk untuk mencatat kedatangan siswa"}
        </h1>

        {setupQuery.isPending ? (
          <div className="space-y-6" aria-busy="true">
            <FieldSkeleton />
            <FieldSkeleton />
          </div>
        ) : null}

        {setupQuery.isSuccess && !serverConfigured ? (
          <Notice kind="warning" title="Aplikasi belum siap dipakai">
            Minta pengelola aplikasi melengkapi pengaturan server, lalu muat ulang halaman ini.
          </Notice>
        ) : null}

        {setupQuery.isError || setupQuery.data?.backendError ? (
          <Notice
            kind="error"
            title="Data sekolah belum bisa dibuka"
            retry={{ busy: setupQuery.isFetching, onClick: () => void setupQuery.refetch() }}
          >
            Coba lagi. Jika masih gagal, minta pengelola aplikasi memeriksa koneksi.
          </Notice>
        ) : null}

        {!setupQuery.isPending && needsBootstrap ? (
          <BootstrapAdminForm onSuccess={completeSignIn} />
        ) : null}

        {!setupQuery.isPending && !needsBootstrap ? (
          <div className="space-y-6">
            {authError ? <Notice kind="error" title={authError} /> : null}

            <form
              onSubmit={loginForm.handleSubmit(onSubmitUsername)}
              className="space-y-6"
              noValidate
            >
              <TextField
                id={`${baseId}-username`}
                label="Username"
                autoComplete="username"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                enterKeyHint="next"
                error={errors.username?.message}
                {...loginForm.register("username")}
              />
              <PasswordField
                id={`${baseId}-password`}
                label="Kata sandi"
                autoComplete="current-password"
                enterKeyHint="done"
                showPasswordLabel="Tampilkan sandi"
                hidePasswordLabel="Sembunyikan sandi"
                error={errors.password?.message}
                {...loginForm.register("password")}
              />
              <Button type="submit" className="w-full" disabled={isSubmitting || googleLoading}>
                {isSubmitting ? "Memeriksa akun…" : "Masuk"}
              </Button>
            </form>

            {isGoogleAuthConfigured ? (
              <GoogleButton
                busy={googleLoading}
                disabled={isSubmitting}
                label="Masuk dengan Google"
                onClick={() => void handleGoogleLogin()}
              />
            ) : null}

            <p className="type-body text-muted-foreground">
              Belum punya akun? Minta admin sekolah membuatnya.
            </p>
          </div>
        ) : null}

        {!setupQuery.isPending ? (
          <div className="space-y-4">
            <Button asChild variant="outline" className="w-full">
              <Link to="/publik">Lihat info sekolah dan jadwal</Link>
            </Button>
            <section aria-label="Pemberitahuan privasi" className="border-t border-border pt-4">
              <p className="type-help text-muted-foreground">{privacyNoticeText}</p>
            </section>
          </div>
        ) : null}
      </div>

      <img
        src="/illustrations/login-scene.png"
        alt=""
        className="hidden h-dvh w-full object-cover lg:sticky lg:top-0 lg:block"
      />
    </main>
  );
}
