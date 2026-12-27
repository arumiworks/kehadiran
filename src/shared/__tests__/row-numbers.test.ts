import { describe, expect, it } from "vitest";
import { rowNumberForIndex } from "../row-numbers.ts";

describe("rowNumberForIndex (ABS-26)", () => {
  it("numbers pages 1 to 3 cleanly for page sizes 25, 50, and 100", () => {
    expect(rowNumberForIndex(0, 1, 25)).toBe(1);
    expect(rowNumberForIndex(24, 1, 25)).toBe(25);
    expect(rowNumberForIndex(0, 2, 25)).toBe(26);
    expect(rowNumberForIndex(0, 3, 25)).toBe(51);

    expect(rowNumberForIndex(0, 1, 50)).toBe(1);
    expect(rowNumberForIndex(0, 2, 50)).toBe(51);
    expect(rowNumberForIndex(49, 3, 50)).toBe(150);

    expect(rowNumberForIndex(0, 1, 100)).toBe(1);
    expect(rowNumberForIndex(0, 2, 100)).toBe(101);
    expect(rowNumberForIndex(99, 3, 100)).toBe(300);
  });
});
