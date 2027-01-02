import { IconBase, type IconProps } from "./icon-base";

export function AlertCircleIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <circle cx="12" cy="12" r="10" />
      <path d="M11.992 15H12.001" strokeWidth={2} />
      <path d="M12 12L12 8" />
    </IconBase>
  );
}
