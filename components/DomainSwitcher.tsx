"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { memo } from "react";
import type { SubjectDomain } from "../lib/lessons/types";

const DOMAINS: {
  id: SubjectDomain;
  href: string;
  code: string;
  label: string;
}[] = [
  { id: "geometry", href: "/", code: "GEO", label: "Geometry" },
  // TEMPORARY: physics + chemistry disabled — uncomment to re-enable.
  // { id: "physics", href: "/physics", code: "PHY", label: "Physics" },
  // { id: "chemistry", href: "/chemistry", code: "CHE", label: "Chemistry" },
];

function DomainSwitcher({ active }: { active?: SubjectDomain }) {
  const pathname = usePathname();
  const resolved: SubjectDomain =
    active ??
    (pathname === "/physics"
      ? "physics"
      : pathname === "/chemistry"
        ? "chemistry"
        : "geometry");

  const showDomains = DOMAINS.length > 1;

  return (
    <nav
      className="domain-switch"
      aria-label={showDomains ? "Subject domain" : "Workspace navigation"}
    >
      {showDomains &&
        DOMAINS.map(({ id, href, code, label }) => {
          const current = resolved === id;
          return (
            <Link
              key={id}
              href={href}
              className={"domain-btn" + (current ? " active" : "")}
              aria-current={current ? "page" : undefined}
            >
              <span>
                <span>{code}</span> {label}
              </span>
            </Link>
          );
        })}
      <Link href="/vr" className="domain-btn ghost">
        <span>VR</span> Immersive
      </Link>
      <Link href="/teacher" className="domain-btn ghost">
        Teacher desk
      </Link>
    </nav>
  );
}

export default memo(DomainSwitcher);
