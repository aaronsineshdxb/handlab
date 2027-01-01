"use client";

import { useEffect } from "react";
import Link from "next/link";
import { mapRuntimeError } from "../lib/errorMessages";
import "../components/bits/bits.css";
import Wordmark from "../components/bits/Wordmark";

export default function ErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const mapped = mapRuntimeError(error);

  useEffect(() => {
    const prevTitle = document.title;
    document.title = `${mapped.title} | HANDLAB`;
    return () => {
      document.title = prevTitle;
    };
  }, [mapped.title]);

  return (
    <main id="main-content" tabIndex={-1} className="nf-wrap">
      <div className="nf-grid" aria-hidden="true" />
      <div className="nf-card" role="alert">
        <Wordmark as="p" />
        <div className="nf-ring" aria-hidden="true">
          <span className="nf-core" />
        </div>
        <h1 className="nf-title">{mapped.title}</h1>
        <p className="nf-sub">{mapped.message}</p>
        {mapped.recovery && <p className="nf-sub">{mapped.recovery}</p>}
        {error.digest && <p className="nf-status">Reference: {error.digest}</p>}
        <div className="nf-actions">
          <button type="button" className="btn nf-btn" onClick={() => reset()}>
            Try again
          </button>
          <Link className="btn ghost nf-btn" href="/">
            Back to the lab
          </Link>
        </div>
      </div>
    </main>
  );
}
