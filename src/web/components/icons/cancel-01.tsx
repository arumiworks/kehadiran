import { IconBase, type IconProps } from "./icon-base";

export function Cancel01Icon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M19 5L5 19" />
      <path d="M5 5L19 19" />
    </IconBase>
  );
}
