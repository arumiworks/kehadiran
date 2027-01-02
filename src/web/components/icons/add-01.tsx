import { IconBase, type IconProps } from "./icon-base";

export function Add01Icon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M12 4V20" />
      <path d="M4 12H20" />
    </IconBase>
  );
}
