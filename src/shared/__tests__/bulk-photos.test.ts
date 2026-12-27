import { describe, expect, it } from "vitest";
import { computeResizedDimensions, parseJpegExifOrientation } from "@/lib/student-bulk-photos";
import {
  classifyBulkPhotoFiles,
  isIgnoredBulkPhotoPath,
  mergeBulkPhotoMatches,
} from "../bulk-photos.ts";

describe("bulk student photo classification and image helpers (ABS-29)", () => {
  it("ignores macOS and Windows archive junk paths", () => {
    expect(isIgnoredBulkPhotoPath("__MACOSX/._0091234561.jpg")).toBe(true);
    expect(isIgnoredBulkPhotoPath("foto/.DS_Store")).toBe(true);
    expect(isIgnoredBulkPhotoPath("foto/Thumbs.db")).toBe(true);
    expect(isIgnoredBulkPhotoPath("foto/desktop.ini")).toBe(true);
    expect(isIgnoredBulkPhotoPath("foto/")).toBe(true);
    expect(isIgnoredBulkPhotoPath("foto/0091234561.JPG")).toBe(false);
  });

  it("classifies 9/10/11-digit names, letters, spaces, uppercase extensions, unsupported types, and duplicates", () => {
    const classified = classifyBulkPhotoFiles([
      {
        id: "1",
        fileName: "0091234561.JPG",
        relativePath: "0091234561.JPG",
        mimeType: "image/jpeg",
      },
      { id: "2", fileName: "009123456.jpg", relativePath: "009123456.jpg", mimeType: "image/jpeg" },
      {
        id: "3",
        fileName: "00912345610.png",
        relativePath: "00912345610.png",
        mimeType: "image/png",
      },
      { id: "4", fileName: "aisyah.jpg", relativePath: "aisyah.jpg", mimeType: "image/jpeg" },
      {
        id: "5",
        fileName: "0091234562 .jpg",
        relativePath: "0091234562 .jpg",
        mimeType: "image/jpeg",
      },
      {
        id: "6",
        fileName: "0091234563.svg",
        relativePath: "0091234563.svg",
        mimeType: "image/svg+xml",
      },
      {
        id: "7",
        fileName: "0091234564.jpg",
        relativePath: "0091234564.jpg",
        mimeType: "image/jpeg",
      },
      {
        id: "8",
        fileName: "0091234564.png",
        relativePath: "0091234564.png",
        mimeType: "image/png",
      },
    ]);

    expect(classified.map((item) => [item.id, item.nisn, item.issue])).toEqual([
      ["1", "0091234561", null],
      ["2", null, "invalid_name"],
      ["3", null, "invalid_name"],
      ["4", null, "invalid_name"],
      ["5", null, "invalid_name"],
      ["6", null, "unsupported_type"],
      ["7", "0091234564", "duplicate_nisn"],
      ["8", "0091234564", "duplicate_nisn"],
    ]);

    const merged = mergeBulkPhotoMatches(
      classified,
      new Map([
        [
          "0091234561",
          {
            nisn: "0091234561",
            studentId: "stu-1",
            name: "Aisyah Putri",
            className: "7A",
            hasPhoto: true,
          },
        ],
      ]),
    );
    expect(merged[0]?.status).toBe("replaces");
    expect(merged[6]?.status).toBe("duplicate_nisn");

    const notFoundMerged = mergeBulkPhotoMatches(classified.slice(0, 1), new Map());
    expect(notFoundMerged[0]?.status).toBe("not_found");
  });

  it("parses JPEG EXIF orientation tag 0x0112 and computes proportional downscale without cropping", () => {
    // Minimal JPEG with APP1 Exif TIFF header (big-endian) and Orientation = 6
    const jpegWithOri6 = Uint8Array.from([
      0xff,
      0xd8, // SOI
      0xff,
      0xe1,
      0x00,
      0x1e, // APP1 length 30
      0x45,
      0x78,
      0x69,
      0x66,
      0x00,
      0x00, // "Exif\0\0"
      0x4d,
      0x4d, // Big-endian "MM"
      0x00,
      0x2a, // TIFF magic
      0x00,
      0x00,
      0x00,
      0x08, // IFD0 offset
      0x00,
      0x01, // 1 entry
      0x01,
      0x12, // Orientation tag
      0x00,
      0x03, // SHORT
      0x00,
      0x00,
      0x00,
      0x01, // count = 1
      0x00,
      0x06,
      0x00,
      0x00, // value = 6
      0xff,
      0xd9, // EOI
    ]);
    expect(parseJpegExifOrientation(jpegWithOri6)).toBe(6);
    expect(parseJpegExifOrientation(Uint8Array.from([0x89, 0x50, 0x4e, 0x47]))).toBe(1);

    expect(computeResizedDimensions(3000, 4000, 600, 800)).toEqual({ width: 600, height: 800 });
    expect(computeResizedDimensions(4000, 2000, 600, 800)).toEqual({ width: 600, height: 300 });
    expect(computeResizedDimensions(300, 400, 600, 800)).toEqual({ width: 300, height: 400 });
  });
});
