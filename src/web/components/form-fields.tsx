import { type ComponentProps, type ReactNode, useRef, useState } from "react";
import { Cancel01Icon, SearchIcon, ViewIcon, ViewOffIcon } from "@/components/icons";
import { cn } from "@/lib/utils";
import { Button, type ButtonProps } from "./ui/button";
import { Checkbox } from "./ui/checkbox";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { NativeSelect, type NativeSelectProps } from "./ui/native-select";
import { Textarea } from "./ui/textarea";

function buildDescribedBy(id: string, error?: string, helperText?: string): string | undefined {
  const ids: string[] = [];
  if (helperText) {
    ids.push(`${id}-help`);
  }
  if (error) {
    ids.push(`${id}-error`);
  }
  return ids.length > 0 ? ids.join(" ") : undefined;
}

export interface TextFieldProps extends ComponentProps<typeof Input> {
  id: string;
  label: string;
  error?: string;
  helperText?: string;
  wrapperClassName?: string;
}

export function TextField({
  id,
  label,
  error,
  helperText,
  wrapperClassName,
  className,
  "aria-describedby": ariaDescribedBy,
  ...props
}: TextFieldProps) {
  const describedBy = [ariaDescribedBy, buildDescribedBy(id, error, helperText)]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={cn("flex flex-col gap-1.5", wrapperClassName)}>
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy || undefined}
        className={className}
        {...props}
      />
      {helperText && !error ? (
        <p id={`${id}-help`} className="type-help text-muted-foreground">
          {helperText}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} role="alert" className="type-help text-status-reject">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export interface PasswordFieldProps extends Omit<TextFieldProps, "type"> {
  showPasswordLabel?: string;
  hidePasswordLabel?: string;
}

export function PasswordField({
  id,
  label,
  error,
  helperText,
  wrapperClassName,
  className,
  showPasswordLabel = "Tampilkan sandi",
  hidePasswordLabel = "Sembunyikan sandi",
  "aria-describedby": ariaDescribedBy,
  ...props
}: PasswordFieldProps) {
  const [visible, setVisible] = useState(false);
  const describedBy = [ariaDescribedBy, buildDescribedBy(id, error, helperText)]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={cn("flex flex-col gap-1.5", wrapperClassName)}>
      <Label htmlFor={id}>{label}</Label>
      <div className="relative">
        <Input
          id={id}
          type={visible ? "text" : "password"}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy || undefined}
          className={cn("pr-11", className)}
          {...props}
        />
        <button
          type="button"
          aria-pressed={visible}
          aria-label={visible ? hidePasswordLabel : showPasswordLabel}
          onClick={() => setVisible((prev) => !prev)}
          className="absolute top-1/2 right-1 inline-flex size-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {visible ? (
            <ViewOffIcon className="size-4" aria-hidden="true" />
          ) : (
            <ViewIcon className="size-4" aria-hidden="true" />
          )}
        </button>
      </div>
      {helperText && !error ? (
        <p id={`${id}-help`} className="type-help text-muted-foreground">
          {helperText}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} role="alert" className="type-help text-status-reject">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export interface SearchFieldProps extends Omit<ComponentProps<typeof Input>, "type"> {
  id: string;
  label: string;
  onClear?: () => void;
  clearLabel?: string;
  wrapperClassName?: string;
}

export function SearchField({
  id,
  label,
  value,
  onClear,
  clearLabel = "Hapus pencarian",
  wrapperClassName,
  className,
  ...props
}: SearchFieldProps) {
  const hasValue = typeof value === "string" ? value.length > 0 : Boolean(value);

  return (
    <div className={cn("flex flex-col gap-1.5", wrapperClassName)}>
      <Label htmlFor={id}>{label}</Label>
      <div className="relative">
        <SearchIcon
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          id={id}
          type="search"
          value={value}
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          className={cn("pl-9", hasValue && onClear ? "pr-10" : "", className)}
          {...props}
        />
        {hasValue && onClear ? (
          <button
            type="button"
            aria-label={clearLabel}
            onClick={onClear}
            className="absolute top-1/2 right-1 inline-flex size-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <Cancel01Icon className="size-4" aria-hidden="true" />
          </button>
        ) : null}
      </div>
    </div>
  );
}

export interface SelectFieldProps extends NativeSelectProps {
  id: string;
  label: string;
  error?: string;
  helperText?: string;
  children: ReactNode;
}

export function SelectField({
  id,
  label,
  error,
  helperText,
  wrapperClassName,
  className,
  children,
  "aria-describedby": ariaDescribedBy,
  ...props
}: SelectFieldProps) {
  const describedBy = [ariaDescribedBy, buildDescribedBy(id, error, helperText)]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={cn("flex flex-col gap-1.5", wrapperClassName)}>
      <Label htmlFor={id}>{label}</Label>
      <NativeSelect
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy || undefined}
        className={className}
        {...props}
      >
        {children}
      </NativeSelect>
      {helperText && !error ? (
        <p id={`${id}-help`} className="type-help text-muted-foreground">
          {helperText}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} role="alert" className="type-help text-status-reject">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export interface TextareaFieldProps extends ComponentProps<typeof Textarea> {
  id: string;
  label: string;
  error?: string;
  helperText?: string;
  wrapperClassName?: string;
}

export function TextareaField({
  id,
  label,
  error,
  helperText,
  wrapperClassName,
  className,
  "aria-describedby": ariaDescribedBy,
  ...props
}: TextareaFieldProps) {
  const describedBy = [ariaDescribedBy, buildDescribedBy(id, error, helperText)]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={cn("flex flex-col gap-1.5", wrapperClassName)}>
      <Label htmlFor={id}>{label}</Label>
      <Textarea
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy || undefined}
        className={className}
        {...props}
      />
      {helperText && !error ? (
        <p id={`${id}-help`} className="type-help text-muted-foreground">
          {helperText}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} role="alert" className="type-help text-status-reject">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function CheckboxField({
  id,
  label,
  checked,
  onCheckedChange,
  disabled,
  className,
}: {
  id: string;
  label: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("flex min-h-10 items-center gap-2.5", className)}>
      <Checkbox
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(state) => onCheckedChange(state === true)}
      />
      <Label htmlFor={id} className="cursor-pointer font-normal">
        {label}
      </Label>
    </div>
  );
}

export interface FilePickerButtonProps {
  id?: string;
  label: string;
  accept?: string;
  multiple?: boolean;
  disabled?: boolean;
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  className?: string;
  onFiles: (files: FileList | null) => void;
  /** Allows directory pickers (e.g. webkitdirectory) when needed. */
  directory?: boolean;
}

export function FilePickerButton({
  id,
  label,
  accept,
  multiple = false,
  disabled = false,
  variant = "outline",
  size = "default",
  className,
  onFiles,
  directory = false,
}: FilePickerButtonProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <div className={cn("inline-flex", className)}>
      <input
        ref={inputRef}
        id={id}
        type="file"
        accept={accept}
        multiple={multiple}
        disabled={disabled}
        className="sr-only"
        aria-label={label}
        {...(directory ? ({ webkitdirectory: "", directory: "" } as Record<string, string>) : {})}
        onChange={(event) => {
          onFiles(event.target.files);
          event.target.value = "";
        }}
      />
      <Button
        variant={variant}
        size={size}
        disabled={disabled}
        onClick={() => inputRef.current?.click()}
      >
        {label}
      </Button>
    </div>
  );
}
