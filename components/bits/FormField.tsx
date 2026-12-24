"use client";

import { useId, type ReactNode } from "react";

export interface FormFieldControlProps {
  id: string;
  "aria-invalid"?: true;
  "aria-describedby"?: string;
}

export interface FormFieldProps {
  /** Visible label text bound to the control via htmlFor. */
  label: string;
  /** Optional format hint or helper text linked via aria-describedby. */
  hint?: string;
  /** Validation error message rendered with role="alert" (when announceError is true) and linked first in aria-describedby. */
  error?: string | null;
  /** Whether the error paragraph carries role="alert" (default true). Set false when LiveAnnouncer announces the error. */
  announceError?: boolean;
  /** Explicit invalid override (defaults to Boolean(error)). */
  invalid?: boolean;
  /** Optional external element ID(s) to include in aria-describedby (before hint). */
  describedBy?: string;
  /** Optional explicit control ID; defaults to React useId(). */
  id?: string;
  className?: string;
  labelClassName?: string;
  hintClassName?: string;
  errorClassName?: string;
  children: (controlProps: FormFieldControlProps) => ReactNode;
}

/**
 * Shared accessible form field primitive. Wires a visible <label>, optional
 * format hint, and alert error slot with React useId() so screen readers
 * announce error text before helper hints.
 */
export default function FormField({
  label,
  hint,
  error,
  announceError = true,
  invalid,
  describedBy,
  id,
  className,
  labelClassName,
  hintClassName,
  errorClassName,
  children,
}: FormFieldProps) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const hintId = hint ? `${inputId}-hint` : undefined;
  const errorId = error ? `${inputId}-error` : undefined;
  const isInvalid = invalid ?? Boolean(error);

  const describedByIds = [errorId, describedBy, hintId]
    .filter((part): part is string => Boolean(part))
    .join(" ");

  const controlProps: FormFieldControlProps = {
    id: inputId,
    ...(isInvalid ? { "aria-invalid": true as const } : {}),
    ...(describedByIds ? { "aria-describedby": describedByIds } : {}),
  };

  return (
    <div className={className ? `form-field ${className}` : "form-field"}>
      <label
        htmlFor={inputId}
        className={
          labelClassName
            ? `form-field__label ${labelClassName}`
            : "form-field__label"
        }
      >
        {label}
      </label>
      {children(controlProps)}
      {hint && (
        <p
          id={hintId}
          className={
            hintClassName
              ? `form-field__hint ${hintClassName}`
              : "form-field__hint"
          }
        >
          {hint}
        </p>
      )}
      {error && (
        <p
          id={errorId}
          role={announceError ? "alert" : undefined}
          className={
            errorClassName
              ? `form-field__error ${errorClassName}`
              : "form-field__error"
          }
        >
          {error}
        </p>
      )}
    </div>
  );
}
