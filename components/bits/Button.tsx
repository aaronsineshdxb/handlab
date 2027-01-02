import type {
  AnchorHTMLAttributes,
  ButtonHTMLAttributes,
  ReactNode,
  Ref,
} from "react";

export type ButtonVariant = "primary" | "secondary" | "compact" | "danger";

interface ButtonBaseProps {
  /** Visual hierarchy: primary (solid ink), secondary (paper-2 pill), compact (dense drawer pill), or danger (crimson-outlined stop/destructive pill). */
  variant?: ButtonVariant;
  /** Visual active/selected state (e.g. active lesson item). */
  active?: boolean;
  className?: string;
  children: ReactNode;
}

export type ButtonAsButtonProps = ButtonBaseProps &
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className" | "children"> & {
    href?: undefined;
    /** Focus-preserving busy state: sets aria-busy and aria-disabled, omits native disabled, and suppresses activation. */
    loading?: boolean;
    ref?: Ref<HTMLButtonElement>;
  };

export type ButtonAsLinkProps = ButtonBaseProps &
  Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "className" | "children"> & {
    href: string;
    ref?: Ref<HTMLAnchorElement>;
  };

export type ButtonProps = ButtonAsButtonProps | ButtonAsLinkProps;

export function buttonClassName(
  variant: ButtonVariant = "primary",
  active = false,
  className?: string,
): string {
  const classes = ["hl-btn", `hl-btn--${variant}`];
  if (active) classes.push("is-active");
  if (className) classes.push(className);
  return classes.join(" ");
}

/**
 * Shared pill Button primitive with primary, secondary, and compact variants
 * plus plain anchor link support (avoiding extra next/link overhead where a
 * lightweight anchor is preferred).
 */
export default function Button(props: ButtonProps) {
  const { variant = "primary", active = false, className, children } = props;
  const classes = buttonClassName(variant, active, className);

  if (props.href !== undefined) {
    const {
      variant: _variant,
      active: _active,
      className: _className,
      children: _children,
      ref,
      href,
      ...anchorProps
    } = props;
    return (
      <a ref={ref} href={href} className={classes} {...anchorProps}>
        {children}
      </a>
    );
  }

  const {
    variant: _variant,
    active: _active,
    className: _className,
    children: _children,
    loading,
    disabled,
    onClick,
    "aria-disabled": ariaDisabled,
    "aria-busy": ariaBusy,
    ref,
    type = "button",
    ...buttonProps
  } = props;
  const suppress = loading || ariaDisabled === true || ariaDisabled === "true";
  return (
    <button
      ref={ref}
      type={type}
      className={classes}
      disabled={loading ? undefined : disabled}
      aria-disabled={loading ? true : ariaDisabled}
      aria-busy={loading ? true : ariaBusy}
      onClick={suppress ? (e) => e.preventDefault() : onClick}
      {...buttonProps}
    >
      {children}
    </button>
  );
}
