import type { Metadata } from "next";
import Link from "next/link";
import "../components/bits/bits.css";
import Wordmark from "../components/bits/Wordmark";

export const metadata: Metadata = {
  title: "404 — Out of tracking range | HANDLAB",
  description: "This route is outside the workspace. Head back to the lab.",
};

export default function NotFound() {
  return (
    <main id="main-content" tabIndex={-1} className="nf-wrap">
      <div className="nf-grid" aria-hidden="true" />
      <div className="nf-card">
        <Wordmark as="p" />
        <div className="nf-ring" aria-hidden="true">
          <span className="nf-core" />
        </div>
        <h1 className="nf-code">404</h1>
        <p className="nf-title">Out of tracking range</p>
        <p className="nf-sub">This route is outside the workspace.</p>
        <p className="nf-status" aria-hidden="true">
          ERR 404 · cursor xyz: —, —, — · pinch: open
        </p>
        <div className="nf-actions">
          <Link className="btn nf-btn" href="/">
            Back to the lab
          </Link>
        </div>
      </div>
    </main>
  );
}
