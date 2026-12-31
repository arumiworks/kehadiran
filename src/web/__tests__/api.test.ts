import { describe, expect, it } from "vitest";
import { sanitizeStaffMessage } from "@/lib/api";

describe("sanitizeStaffMessage", () => {
  it.each([
    ["Permintaan ditolak karena token keamanan (CSRF) tidak valid.", /Muat ulang halaman/],
    ["Parameter cursor paginasi tidak valid.", /Muat ulang halaman/],
    ["Koneksi database Firestore belum terkonfigurasi.", /Layanan sekolah sedang tidak bisa/],
    ["Penyimpanan Cloudflare R2 belum terikat.", /Layanan sekolah sedang tidak bisa/],
  ])("turns %s into a next step", (message, expected) => {
    expect(sanitizeStaffMessage(message)).toMatch(expected);
  });

  it("keeps a message that staff can act on", () => {
    const message = "Username sudah digunakan oleh staf lain.";
    expect(sanitizeStaffMessage(message)).toBe(message);
  });

  it("keeps the SUBREQUEST_LIMIT message unchanged", () => {
    const message =
      "Data yang diminta terlalu banyak untuk sekali muat. Pilih rentang yang lebih pendek.";
    expect(sanitizeStaffMessage(message)).toBe(message);
  });
});
