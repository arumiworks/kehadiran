import { type ComponentProps, createContext, type ReactNode, useContext } from "react";
import { Legend, ResponsiveContainer, Tooltip } from "recharts";
import { cn } from "@/lib/utils";

export type ChartConfig = Record<
  string,
  {
    label: string;
    color?: string;
  }
>;

const ChartContext = createContext<ChartConfig>({});

export function useChartConfig(): ChartConfig {
  return useContext(ChartContext);
}

export function ChartContainer({
  config,
  className,
  children,
  "aria-label": ariaLabel,
}: {
  config: ChartConfig;
  className?: string;
  children: ComponentProps<typeof ResponsiveContainer>["children"];
  "aria-label"?: string;
}) {
  return (
    <ChartContext.Provider value={config}>
      <div
        data-slot="chart"
        role="img"
        aria-label={ariaLabel}
        className={cn("w-full min-w-0 text-xs", className)}
      >
        <ResponsiveContainer width="100%" height="100%">
          {children}
        </ResponsiveContainer>
      </div>
    </ChartContext.Provider>
  );
}

export const ChartTooltip = Tooltip;
export const ChartLegend = Legend;

interface TooltipPayloadEntry {
  dataKey?: string | number;
  name?: string;
  value?: number | string;
  color?: string;
}

export function ChartTooltipContent({
  active,
  payload,
  label,
  valueFormatter,
  labelFormatter,
}: {
  active?: boolean;
  payload?: readonly TooltipPayloadEntry[];
  label?: string | number;
  valueFormatter?: (value: number | string, key: string) => string;
  labelFormatter?: (label: string | number) => ReactNode;
}) {
  const config = useChartConfig();

  if (!active || !payload || payload.length === 0) {
    return null;
  }

  return (
    <div className="rounded-md border border-border bg-popover px-3 py-2 text-xs text-popover-foreground">
      {label !== undefined && label !== null && label !== "" ? (
        <p className="mb-1.5 font-medium text-foreground">
          {labelFormatter ? labelFormatter(label) : String(label)}
        </p>
      ) : null}
      <ul className="space-y-1">
        {payload.map((entry, index) => {
          const key = String(entry.dataKey ?? entry.name ?? index);
          const meta = config[key];
          const displayLabel = meta?.label ?? String(entry.name ?? key);
          const displayColor = entry.color ?? meta?.color ?? "var(--primary)";
          const rawValue = entry.value ?? "";
          return (
            <li key={key} className="flex items-center justify-between gap-4 tabular-nums">
              <span className="flex items-center gap-2 text-muted-foreground">
                <span
                  aria-hidden="true"
                  className="inline-block size-2.5 shrink-0"
                  style={{ backgroundColor: displayColor }}
                />
                {displayLabel}
              </span>
              <span className="font-medium text-foreground">
                {valueFormatter ? valueFormatter(rawValue, key) : String(rawValue)}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
