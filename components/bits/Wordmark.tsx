export interface WordmarkProps {
  /** Optional muted route suffix (e.g. "· geometry", "· vr", "· teacher"). */
  suffix?: string;
  /** HTML element tag to render ("h1" for route headers, "p" for 404/500 cards). */
  as?: "h1" | "p";
  /** Optional additional CSS class name. */
  className?: string;
}

/**
 * Shared brand wordmark: lowercase Geist 600 with -0.01em tracking and an
 * optional muted route suffix, enforcing one brand voice across all routes.
 */
export default function Wordmark({
  suffix,
  as = "h1",
  className,
}: WordmarkProps) {
  const Tag = as;
  return (
    <Tag className={className ? `hl-wordmark ${className}` : "hl-wordmark"}>
      handlab
      {suffix ? (
        <>
          {" "}
          <span className="hl-wordmark__suffix">{suffix}</span>
        </>
      ) : null}
    </Tag>
  );
}
