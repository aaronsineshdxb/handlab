export interface AccessibleLabelProps {
  /** Visible label text, always placed first so the accessible name starts with it (WCAG 2.5.3). */
  visible: string;
  /** Optional purely visual glyph (e.g. "−", "+", "←") hidden from assistive tech when paired with srText. */
  symbol?: string;
  /** Optional additional screen-reader context appended via `.sr-only`. */
  srText?: string;
}

/**
 * Pairs compact visible button text (and optional visual glyph) with
 * screen-reader-only context so the computed accessible name begins with
 * the exact visible label text (WCAG 2.2 SC 2.5.3 / Technique G208).
 */
export default function AccessibleLabel({
  visible,
  symbol,
  srText,
}: AccessibleLabelProps) {
  return (
    <>
      <span>
        {visible}
        {symbol ? (
          <>
            {" "}
            <span aria-hidden="true">{symbol}</span>
          </>
        ) : null}
      </span>
      {srText ? <span className="sr-only"> {srText}</span> : null}
    </>
  );
}
