import type { ComponentType, ReactNode, SVGProps } from "react";

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, "children"> {
  size?: number | string;
  strokeWidth?: number | string;
}

export type AppIcon = ComponentType<IconProps>;

interface IconBaseProps extends IconProps {
  viewBox?: string;
  children: ReactNode;
}

function isDecorative(props: Record<string, unknown>): boolean {
  if (props["aria-hidden"] === true || props["aria-hidden"] === "true") {
    return true;
  }
  if (props["aria-hidden"] === false || props["aria-hidden"] === "false") {
    return false;
  }
  for (const key in props) {
    if (
      Object.hasOwn(props, key) &&
      (key.startsWith("aria-") || key === "role" || key === "title") &&
      props[key] != null
    ) {
      return false;
    }
  }
  return true;
}

export function IconBase({
  size = 24,
  strokeWidth = 1.5,
  viewBox = "0 0 24 24",
  width,
  height,
  className,
  role,
  children,
  ...props
}: IconBaseProps) {
  const decorative = isDecorative({ role, ...props });
  return (
    // biome-ignore lint/a11y/noSvgWithoutTitle: decorative icons set aria-hidden="true"; labelled icons set role="img" and pass aria-label/aria-labelledby
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={width ?? size}
      height={height ?? size}
      viewBox={viewBox}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      role={role ?? (decorative ? undefined : "img")}
      aria-hidden={decorative ? "true" : undefined}
      {...props}
    >
      {children}
    </svg>
  );
}
