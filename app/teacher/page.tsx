"use client";

import { lazy, Suspense, useEffect, useRef, useState } from "react";
import "../../components/bits/bits.css";
import "./teacher.css";
import { LESSON_META } from "../../lib/lessons/lessons.meta";
import { LEVEL_LABELS, type Lesson } from "../../lib/lessons/types";
import type { LessonValidationIssue } from "../../lib/lessons/validation";
import { useStatusAnnouncer } from "../../components/liveAnnouncerContext";
import Button from "../../components/bits/Button";
import FormField from "../../components/bits/FormField";
import PageShell from "../../components/bits/PageShell";
import Wordmark from "../../components/bits/Wordmark";
import { useFocusTransition } from "../../lib/useFocusTransition";
import type {
  BannerError,
  Hosting,
  LiveLessonRowOptions,
} from "./LiveClassDesk";

// Lazy so they stay out of this route's eager JS budget (lib/perf-budget.test.ts).
const ThemeToggle = lazy(() => import("../../components/bits/ThemeToggle"));
const StatusBanner = lazy(() => import("../../components/bits/StatusBanner"));
const LiveClassDesk = lazy(() => import("./LiveClassDesk"));

/**
 * Teacher desk: host a class (picking the lesson students receive on join),
 * watch the roster update live, and export results. Runs entirely on the
 * teacher's machine against this app's own server — no accounts, no external
 * services; the class code is the join capability.
 */

const MAX_VISIBLE_VALIDATION_ISSUES = 5;

function extractValidationIssues(err: unknown): LessonValidationIssue[] {
  if (!err || typeof err !== "object" || !("issues" in err)) return [];
  const raw = (err as { issues: unknown }).issues;
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (item): item is LessonValidationIssue =>
      !!item &&
      typeof item === "object" &&
      typeof (item as LessonValidationIssue).path === "string" &&
      typeof (item as LessonValidationIssue).label === "string" &&
      typeof (item as LessonValidationIssue).reason === "string",
  );
}
export default function TeacherPage() {
  const [hosting, setHosting] = useState<Hosting | null>(() => readHosting());
  const focusLiveOnMountRef = useRef(false);
  const [bannerError, setBannerError] = useState<BannerError | null>(null);
  const [validationIssues, setValidationIssues] = useState<
    LessonValidationIssue[]
  >([]);
  const [hostError, setHostError] = useState<string | null>(null);
  const [isHosting, setIsHosting] = useState(false);
  const [lessonChoice, setLessonChoice] = useState<string>(
    LESSON_META[0]?.id ?? "",
  );
  const [importedLesson, setImportedLesson] = useState<Lesson | null>(null);
  const [hostSecret, setHostSecret] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const lessonSelectRef = useRef<HTMLSelectElement>(null);
  const importBtnRef = useRef<HTMLButtonElement>(null);
  const requestFocus = useFocusTransition();
  const { announce } = useStatusAnnouncer();
  const prevAssignedRef = useRef<string | null>(null);

  const resetDesk = (): void => {
    // Unbinding must work with site data blocked too.
    try {
      localStorage.removeItem(HOSTING_KEY);
    } catch {
      /* nothing persisted to remove */
    }
    requestFocus(importedLesson ? importBtnRef : lessonSelectRef);
    focusLiveOnMountRef.current = false;
    setHosting(null);
    setBannerError(null);
    setValidationIssues([]);
    setHostError(null);
  };

  useEffect(() => {
    setHostSecret(readHostSecret());
  }, []);

  const host = async (): Promise<void> => {
    if (isHosting) return;
    const trimmedSecret = hostSecret.trim();
    if (!trimmedSecret) {
      setHostError(
        "Enter the host passcode from the server terminal or HANDLAB_HOST_SECRET.",
      );
      return;
    }
    setIsHosting(true);
    setValidationIssues([]);
    setHostError(null);
    setBannerError(null);
    try {
      const { startHostedClass } = await import("./teacherActions");
      const res = await startHostedClass(
        importedLesson,
        lessonChoice,
        trimmedSecret,
        HOSTING_KEY,
      );
      setBannerError(null);
      focusLiveOnMountRef.current = true;
      setHosting(res);
    } catch (err) {
      const issues = extractValidationIssues(err);
      if (issues.length > 0) {
        setValidationIssues(issues);
      } else {
        setHostError(err instanceof Error ? err.message : "could not host");
      }
    } finally {
      setIsHosting(false);
    }
  };

  const onImportLesson = async (f: File): Promise<void> => {
    setBannerError(null);
    const { importLessonFile } = await import("./teacherActions");
    const result = await importLessonFile(f);
    if (!result.ok) {
      if ("issues" in result) {
        setValidationIssues(result.issues);
      } else {
        setValidationIssues([]);
        setBannerError(result.error);
      }
      return;
    }
    setImportedLesson(result.lesson);
    setValidationIssues([]);
    setBannerError(null);
  };

  const assignedTitle =
    importedLesson?.title ??
    LESSON_META.find(({ id }) => id === lessonChoice)?.title ??
    "—";

  const assignedLabel = `${assignedTitle}${importedLesson ? " (imported)" : ""}`;

  useEffect(() => {
    if (prevAssignedRef.current === null) {
      prevAssignedRef.current = assignedLabel;
      return;
    }
    if (prevAssignedRef.current !== assignedLabel) {
      prevAssignedRef.current = assignedLabel;
      announce(`Assigned lesson: ${assignedLabel}`, "polite");
    }
  }, [announce, assignedLabel]);

  const validationCallout =
    validationIssues.length > 0 ? (
      <div className="teacher-validation" role="alert">
        <p className="teacher-validation__title">Could not load lesson file</p>
        <ul className="teacher-validation__list">
          {validationIssues
            .slice(0, MAX_VISIBLE_VALIDATION_ISSUES)
            .map((issue, index) => (
              <li key={`${issue.path}-${index}`}>
                {issue.label ? `${issue.label}: ${issue.reason}` : issue.reason}
              </li>
            ))}
        </ul>
        {validationIssues.length > MAX_VISIBLE_VALIDATION_ISSUES && (
          <p className="teacher-validation__more">
            and {validationIssues.length - MAX_VISIBLE_VALIDATION_ISSUES} more{" "}
            {validationIssues.length - MAX_VISIBLE_VALIDATION_ISSUES === 1
              ? "issue"
              : "issues"}
            .
          </p>
        )}
      </div>
    ) : null;

  const renderLessonRow = (liveOpts?: LiveLessonRowOptions) => {
    const disabled = liveOpts?.disabled ?? false;
    return (
      <div className="teacher-row">
        <select
          id={liveOpts?.id}
          ref={liveOpts ? undefined : lessonSelectRef}
          className="teacher-select"
          value={lessonChoice}
          onChange={(e) => setLessonChoice(e.target.value)}
          aria-label={liveOpts ? undefined : "Lesson to assign"}
          disabled={disabled || !!importedLesson}
        >
          {LESSON_META.map((l) => (
            <option key={l.id} value={l.id}>
              {l.title} · {LEVEL_LABELS[l.level]}
            </option>
          ))}
        </select>
        <Button
          ref={liveOpts ? undefined : importBtnRef}
          variant="secondary"
          aria-disabled={disabled || undefined}
          onClick={() => fileRef.current?.click()}
        >
          Upload lesson file
        </Button>
        {importedLesson && (
          <Button
            variant="secondary"
            aria-disabled={disabled || undefined}
            onClick={() => {
              if (!liveOpts) requestFocus(lessonSelectRef);
              setImportedLesson(null);
              setValidationIssues([]);
            }}
          >
            Use built-in
          </Button>
        )}
        {liveOpts?.trailing}
      </div>
    );
  };

  return (
    <PageShell
      rootClassName="teacher-root"
      mainClassName="teacher-main"
      banner={
        <header className="teacher-head">
          <div className="hl-header-row">
            <Wordmark suffix="· teacher" />
            <div className="hl-header-actions">
              <Button variant="secondary" href="/" className="teacher-back">
                ← Desktop lab
              </Button>
              <Suspense fallback={null}>
                <ThemeToggle />
              </Suspense>
            </div>
          </div>
          <p className="teacher-sub">
            Host a class, share the code, watch progress live. Runs on this
            app&apos;s own server — keep the app running during class.
          </p>
        </header>
      }
    >
      <input
        ref={fileRef}
        type="file"
        accept="application/json,.json"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void onImportLesson(f);
          e.target.value = "";
        }}
      />
      {!hosting && (
        <section className="teacher-card" aria-label="Host a class">
          <h2 className="teacher-card__label">1 · Assign a lesson</h2>
          {renderLessonRow()}
          <p className="teacher-note">
            Assigned: <b>{assignedTitle}</b>
            {importedLesson && " (imported)"}
          </p>

          {validationCallout}

          <h2 className="teacher-card__label">2 · Host</h2>
          <form
            className="teacher-host-form"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void host();
            }}
          >
            <FormField
              label="Host passcode"
              hint="From the server terminal or HANDLAB_HOST_SECRET."
              error={hostError}
            >
              {(controlProps) => (
                <input
                  {...controlProps}
                  type="password"
                  className="teacher-input"
                  value={hostSecret}
                  onChange={(e) => {
                    const next = e.target.value;
                    setHostSecret(next);
                    saveHostSecret(next);
                    setHostError(null);
                  }}
                  aria-required="true"
                  autoComplete="off"
                  spellCheck={false}
                />
              )}
            </FormField>
            <Button
              type="submit"
              variant="primary"
              className="teacher-host-btn"
              loading={isHosting}
            >
              {isHosting ? "Hosting class…" : "Host a class"}
            </Button>
          </form>
          {bannerError && (
            <Suspense fallback={null}>
              <StatusBanner
                tone="error"
                className="teacher-banner"
                message={bannerError.message}
                detail={bannerError.recovery}
                onDismiss={() => setBannerError(null)}
              />
            </Suspense>
          )}
        </section>
      )}

      {hosting && (
        <Suspense
          fallback={
            <section
              className="teacher-card"
              aria-label="Loading live class"
              aria-busy="true"
            >
              <p className="teacher-note">Loading live class…</p>
            </section>
          }
        >
          <LiveClassDesk
            key={hosting.code}
            hosting={hosting}
            lessonChoice={lessonChoice}
            onLessonChange={setLessonChoice}
            importedLesson={importedLesson}
            assignedTitle={assignedTitle}
            renderLessonRow={renderLessonRow}
            validationCallout={validationCallout}
            bannerError={bannerError}
            onBannerError={setBannerError}
            onResetDesk={resetDesk}
            focusOnMount={focusLiveOnMountRef.current}
          />
        </Suspense>
      )}
    </PageShell>
  );
}

const HOSTING_KEY = "handlab.teacher.v1";
const HOST_SECRET_KEY = "handlab.hostSecret.v1";

function readHostSecret(): string {
  try {
    return sessionStorage.getItem(HOST_SECRET_KEY) ?? "";
  } catch {
    return "";
  }
}

function saveHostSecret(value: string): void {
  try {
    if (value) sessionStorage.setItem(HOST_SECRET_KEY, value);
    else sessionStorage.removeItem(HOST_SECRET_KEY);
  } catch {
    /* private mode */
  }
}

function readHosting(): Hosting | null {
  try {
    const raw = localStorage.getItem(HOSTING_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed === "object" &&
      typeof (parsed as Hosting).code === "string" &&
      typeof (parsed as Hosting).token === "string"
    ) {
      return parsed as Hosting;
    }
    return null;
  } catch {
    return null;
  }
}
