// @vitest-environment jsdom
/**
 * Shared Hugeicons Pro icon base, accessibility attributes, distinct attendance status icons, and unused-icon guard (D-131).
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { AttendanceStatus as Status } from "@shared/domain";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AttendanceStatus } from "@/components/attendance-status";
import { Add01Icon, InformationCircleIcon, Tick02Icon } from "@/components/icons";

afterEach(() => {
  cleanup();
});

function walkTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkTsFiles(full));
    } else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
      results.push(full);
    }
  }
  return results;
}

describe("Hugeicons Pro icon system", () => {
  it("hides decorative icons by default and exposes labelled icons to assistive tech", () => {
    const { container } = render(
      <div>
        <Add01Icon className="size-5 text-foreground" />
        <Tick02Icon strokeWidth={2.5} data-testid="thick-check" />
        <InformationCircleIcon aria-label="Keterangan" />
      </div>,
    );

    const decorative = container.querySelector("svg.size-5");
    expect(decorative?.getAttribute("aria-hidden")).toBe("true");
    expect(decorative?.getAttribute("viewBox")).toBe("0 0 24 24");
    expect(decorative?.getAttribute("stroke")).toBe("currentColor");
    expect(decorative?.getAttribute("stroke-width")).toBe("1.5");

    const thickCheck = screen.getByTestId("thick-check");
    expect(thickCheck.getAttribute("aria-hidden")).toBe("true");
    expect(thickCheck.getAttribute("stroke-width")).toBe("2.5");

    const labelled = screen.getByLabelText("Keterangan");
    expect(labelled.getAttribute("aria-hidden")).toBeNull();
  });

  it("gives every attendance status its own distinct icon, label, and color class", () => {
    const cases: Array<{
      status: Status | null;
      expectedLabel: string;
      expectedColor: string;
    }> = [
      { status: "present", expectedLabel: "Hadir", expectedColor: "text-status-present" },
      { status: "late", expectedLabel: "Terlambat", expectedColor: "text-status-late" },
      { status: "excused", expectedLabel: "Izin", expectedColor: "text-status-excused" },
      { status: "sick", expectedLabel: "Sakit", expectedColor: "text-status-sick" },
      {
        status: "dispensasi",
        expectedLabel: "Dispensasi",
        expectedColor: "text-status-dispensasi",
      },
      { status: "absent", expectedLabel: "Alfa", expectedColor: "text-status-reject" },
      {
        status: null,
        expectedLabel: "Belum hadir",
        expectedColor: "text-muted-foreground",
      },
    ];

    const svgShapes = new Set<string>();
    for (const item of cases) {
      const { container, unmount } = render(
        <AttendanceStatus status={item.status} pendingLabel="Belum hadir" />,
      );
      expect(container.textContent).toContain(item.expectedLabel);
      const svg = container.querySelector("svg");
      expect(svg).not.toBeNull();
      expect(svg?.getAttribute("aria-hidden")).toBe("true");
      expect(svg?.getAttribute("class")).toContain(item.expectedColor);
      svgShapes.add(svg?.innerHTML ?? "");
      unmount();
    }

    expect(svgShapes.size).toBe(cases.length);
  });

  it("keeps only used icon components in src/web/components/icons", () => {
    const webDir = path.resolve(process.cwd(), "src/web");
    const iconsDir = path.join(webDir, "components/icons");
    const indexSource = readFileSync(path.join(iconsDir, "index.ts"), "utf-8");

    const iconFiles = readdirSync(iconsDir).filter(
      (file) => file.endsWith(".tsx") && file !== "icon-base.tsx",
    );
    expect(iconFiles.length).toBeGreaterThan(0);

    const consumerSources = walkTsFiles(webDir)
      .filter((file) => !file.startsWith(iconsDir) && !file.endsWith("icons.test.tsx"))
      .map((file) => readFileSync(file, "utf-8"))
      .join("\n");

    for (const file of iconFiles) {
      const source = readFileSync(path.join(iconsDir, file), "utf-8");
      const match = source.match(/export function (\w+)\(/);
      expect(match?.[1], `Missing exported component in ${file}`).toBeTruthy();
      const componentName = match?.[1] ?? "";
      expect(indexSource).toContain(componentName);
      expect(consumerSources, `Unused icon component ${componentName} (${file})`).toContain(
        componentName,
      );
    }
  });
});
