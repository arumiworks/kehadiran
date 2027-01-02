import { Checkbox as CheckboxPrimitive } from "radix-ui";
import type { ComponentProps } from "react";
import { MinusSignIcon, Tick02Icon } from "@/components/icons";
import { cn } from "@/lib/utils";

export interface CheckboxProps
  extends Omit<ComponentProps<typeof CheckboxPrimitive.Root>, "checked"> {
  checked?: boolean | "indeterminate";
  indeterminate?: boolean;
}

export function Checkbox({ className, checked, indeterminate, ...props }: CheckboxProps) {
  const resolvedChecked = indeterminate ? "indeterminate" : checked;

  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
      checked={resolvedChecked}
      className={cn(
        "peer flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-sm border border-input bg-background text-primary-foreground transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=indeterminate]:border-primary data-[state=indeterminate]:bg-primary",
        className,
      )}
      {...props}
    >
      <CheckboxPrimitive.Indicator className="flex items-center justify-center text-current">
        {resolvedChecked === "indeterminate" ? (
          <MinusSignIcon className="size-3.5" strokeWidth={2.5} aria-hidden="true" />
        ) : (
          <Tick02Icon className="size-3.5" strokeWidth={2.5} aria-hidden="true" />
        )}
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}
