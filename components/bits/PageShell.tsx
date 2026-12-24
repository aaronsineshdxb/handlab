import type { ReactNode } from "react";

export interface PageShellProps {
  /** Optional top-level banner region rendered as a sibling before `<main>`. */
  banner?: ReactNode;
  /** Primary route content rendered inside `<main id="main-content" tabIndex={-1}>`. */
  children: ReactNode;
  /** Optional class name for an outer layout wrapper around the banner and `<main>`. */
  rootClassName?: string;
  /** Optional class name applied to `<main id="main-content" tabIndex={-1}>`. */
  mainClassName?: string;
}

/**
 * Shared landmark shell enforcing sibling `<header>` (banner) and
 * focusable `<main id="main-content" tabIndex={-1}>` structure across routes
 * so the global skip link and landmark navigation work consistently.
 */
export default function PageShell({
  banner,
  children,
  rootClassName,
  mainClassName,
}: PageShellProps) {
  const main = (
    <main id="main-content" tabIndex={-1} className={mainClassName}>
      {children}
    </main>
  );

  if (rootClassName) {
    return (
      <div className={rootClassName}>
        {banner}
        {main}
      </div>
    );
  }

  if (banner) {
    return (
      <>
        {banner}
        {main}
      </>
    );
  }

  return main;
}
