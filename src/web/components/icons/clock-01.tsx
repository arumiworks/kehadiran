import { IconBase, type IconProps } from "./icon-base";

export function Clock01Icon(props: IconProps) {
  return (
    <IconBase {...props}>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 8V12L14 14" />
    </IconBase>
  );
}
