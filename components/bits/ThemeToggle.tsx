"use client";

import { memo, useEffect, useState } from "react";
import {
  applyTheme,
  currentTheme,
  observeThemeMode,
  type ThemeName,
} from "../../lib/themeMode";

function ThemeIcon({ dark }: { dark: boolean }) {
  return (
    <svg
      width={15}
      height={15}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {dark ? (
        <path d="M15.5 12.5A6.25 6.25 0 0 1 7.5 4.5A6.5 6.5 0 1 0 15.5 12.5Z" />
      ) : (
        <>
          <circle cx="10" cy="10" r="3.25" />
          <path d="M10 2.75V4.25M10 15.75V17.25M2.75 10H4.25M15.75 10H17.25M4.9 4.9L6 6M14 14L15.1 15.1M15.1 4.9L14 6M6 14L4.9 15.1" />
        </>
      )}
    </svg>
  );
}

/** Light/dark pill toggle. Writes `data-theme` on <html> (tokens + 3D scene
 *  follow) and persists to localStorage. */
function ThemeToggle() {
  const [theme, setTheme] = useState<ThemeName>("light");
  useEffect(() => {
    setTheme(currentTheme());
    return observeThemeMode((t) => setTheme(t));
  }, []);
  const next: ThemeName = theme === "dark" ? "light" : "dark";
  const isDark = theme === "dark";
  return (
    <button
      type="button"
      role="switch"
      className="theme-toggle"
      aria-checked={isDark}
      title="Toggle dark mode"
      onClick={() => {
        applyTheme(next);
        setTheme(next);
      }}
    >
      <span className="theme-toggle__icon" aria-hidden="true">
        <ThemeIcon dark={isDark} />
      </span>
      <span className="theme-toggle__label">Dark mode</span>
      <span
        className={"theme-toggle__track" + (isDark ? " is-dark" : "")}
        aria-hidden="true"
      >
        <span className="theme-toggle__thumb" />
      </span>
    </button>
  );
}

export default memo(ThemeToggle);
