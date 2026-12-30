import { Tabs as TabsPrimitive } from "radix-ui";
import { type ComponentProps, createContext, useContext } from "react";
import { cn } from "@/lib/utils";

interface TabsContextValue {
  onValueChange?: (value: string) => void;
}

const TabsContext = createContext<TabsContextValue>({});

export function Tabs({
  className,
  onValueChange,
  ...props
}: ComponentProps<typeof TabsPrimitive.Root>) {
  return (
    <TabsContext.Provider value={{ onValueChange }}>
      <TabsPrimitive.Root
        data-slot="tabs"
        onValueChange={onValueChange}
        className={cn("flex flex-col gap-6", className)}
        {...props}
      />
    </TabsContext.Provider>
  );
}

export function TabsList({ className, ...props }: ComponentProps<typeof TabsPrimitive.List>) {
  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      className={cn(
        "app-scroller inline-flex w-full max-w-full items-center gap-1 overflow-x-auto border-b border-border sm:w-fit sm:border-b-0 sm:rounded-md sm:bg-muted sm:p-1",
        className,
      )}
      {...props}
    />
  );
}

export function TabsTrigger({
  className,
  value,
  onClick,
  ...props
}: ComponentProps<typeof TabsPrimitive.Trigger>) {
  const { onValueChange } = useContext(TabsContext);

  return (
    <TabsPrimitive.Trigger
      data-slot="tabs-trigger"
      value={value}
      onClick={(event) => {
        onClick?.(event);
        // Ensures jsdom fireEvent.click switches controlled Radix tabs reliably alongside pointer events.
        if (!event.defaultPrevented && onValueChange) {
          onValueChange(value);
        }
      }}
      className={cn(
        "inline-flex min-h-10 shrink-0 cursor-pointer items-center justify-center whitespace-nowrap rounded-sm px-4 py-2 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:ring-1 data-[state=active]:ring-border",
        className,
      )}
      {...props}
    />
  );
}

export function TabsContent({ className, ...props }: ComponentProps<typeof TabsPrimitive.Content>) {
  return (
    <TabsPrimitive.Content
      data-slot="tabs-content"
      className={cn("outline-none focus-visible:outline-2 focus-visible:outline-ring", className)}
      {...props}
    />
  );
}
