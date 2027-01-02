import type { ComponentProps } from "react";
import { ArrowDown01RoundIcon } from "@/components/icons";
import { cn } from "@/lib/utils";

export interface NativeSelectProps extends ComponentProps<"select"> {
  wrapperClassName?: string;
}

export function NativeSelect({
  className,
  wrapperClassName,
  children,
  ...props
}: NativeSelectProps) {
  return (
    <div className={cn("relative w-full", wrapperClassName)}>
      <select
        data-slot="native-select"
        className={cn(
          "flex min-h-11 w-full cursor-pointer appearance-none rounded-md border border-input bg-background py-2 pr-10 pl-3 text-[max(1rem,1em)] text-foreground transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-60 aria-invalid:border-destructive",
          className,
        )}
        {...props}
      >
        {children}
      </select>
      <ArrowDown01RoundIcon
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted-foreground"
      />
    </div>
  );
}
