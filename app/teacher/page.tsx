"use client";

import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import "../../components/bits/bits.css";
import "./teacher.css";
import { LESSON_META } from "../../lib/lessons/lessons.meta";
import { LEVEL_LABELS, type Lesson } from "../../lib/lessons/types";
import type { LessonValidationIssue } from "../../lib/lessons/validation";
import type { ClassState } from "../../lib/classroom/types";
import { useStatusAnnouncer } from "../../components/liveAnnouncerContext";
import Button from "../../components/bits/Button";
import FormField from "../../components/bits/FormField";
import PageShell from "../../components/bits/PageShell";
import StatusBanner from "../../components/bits/StatusBanner";
import Wordmark from "../../components/bits/Wordmark";
import { useFocusTransition } from "../../lib/useFocusTransition";

// Lazy so it stays out of this route's eager JS budget (lib/perf-budget.test.ts).
const ThemeToggle = lazy(() => import("../../components/bits/ThemeToggle"));

type BannerError = {
  message: string;
  recovery?: string;
  fatal?: boolean;
};

/**
 * Teacher desk: host a class (picking the lesson students receive on join),
 * watch the roster update live, and export results. Runs entirely on the
 * teacher's machine against this app's own server — no accounts, no external
 * services; the class code is the join capability.
 */

type Hosting = { code: string; token: string };

function buildJoinUrl(origin: string, classCode: string): string {
  return `${origin}/?class=${encodeURIComponent(classCode)}`;
}

function isLoopbackUrl(url: string): boolean {
  return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(?:[/?#]|$)/i.test(
    url,
  );
}

function relativeTime(ts: number): string {
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  return `${Math.floor(s / 3600)}h ago`;
}

// Single shared lightweight tick so "Last seen" stays accurate during idle
// 304 polls without re-rendering TeacherPage or forcing server payloads.
const tickListeners = new Set<() => void>();
let tickTimer: ReturnType<typeof setInterval> | null = null;

function isDocumentHidden(): boolean {
  return typeof document !== "undefined" && document.hidden;
}

function stopTickTimer(): void {
  if (tickTimer !== null) {
    clearInterval(tickTimer);
    tickTimer = null;
  }
}

function startTickTimer(): void {
  if (tickTimer !== null || isDocumentHidden()) return;
  tickTimer = setInterval(() => {
    if (isDocumentHidden()) stopTickTimer();
    else tickListeners.forEach((fn) => fn());
  }, 5000);
}

function onTickVisibility(): void {
  if (isDocumentHidden()) stopTickTimer();
  else {
    tickListeners.forEach((fn) => fn());
    startTickTimer();
  }
}

function subscribeTimeTick(listener: () => void): () => void {
  const first = tickListeners.size === 0;
  tickListeners.add(listener);
  if (first && typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onTickVisibility);
  }
  startTickTimer();
  return () => {
    tickListeners.delete(listener);
    if (tickListeners.size === 0) {
      stopTickTimer();
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onTickVisibility);
      }
    }
  };
}

function RelativeTime({ ts }: { ts: number }) {
  const [label, setLabel] = useState(() => relativeTime(ts));

  useEffect(() => {
    const update = (): void => {
      const next = relativeTime(ts);
      setLabel((prev) => (prev === next ? prev : next));
    };
    update();
    return subscribeTimeTick(update);
  }, [ts]);

  return <>{label}</>;
}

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
  const [state, setState] = useState<ClassState | null>(null);
  const [bannerError, setBannerError] = useState<BannerError | null>(null);
  const [validationIssues, setValidationIssues] = useState<
    LessonValidationIssue[]
  >([]);
  const [hostError, setHostError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<
    "host" | "close" | "switch" | null
  >(null);
  const [pollStopped, setPollStopped] = useState(false);
  const busy = busyAction !== null;
  const [lessonChoice, setLessonChoice] = useState<string>(
    LESSON_META[0]?.id ?? "",
  );
  const [importedLesson, setImportedLesson] = useState<Lesson | null>(null);
  const [hostSecret, setHostSecret] = useState("");
  const [joinUrl, setJoinUrl] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const liveLessonId = useId();
  const lessonSelectRef = useRef<HTMLSelectElement>(null);
  const importBtnRef = useRef<HTMLButtonElement>(null);
  const hostBtnRef = useRef<HTMLButtonElement>(null);
  const liveSectionRef = useRef<HTMLElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const confirmCloseBtnRef = useRef<HTMLButtonElement>(null);
  const unbindBtnRef = useRef<HTMLButtonElement>(null);
  const requestFocus = useFocusTransition();
  const [copied, setCopied] = useState(false);
  const [ended, setEnded] = useState(false);
  const [pendingAction, setPendingAction] = useState<"close" | "unbind" | null>(
    null,
  );
  const { announce } = useStatusAnnouncer();
  const prevAssignedRef = useRef<string | null>(null);
  const prevEndedRef = useRef(false);
  const syncedStateLessonRef = useRef(false);
  const etagRef = useRef<string | null>(null);
  const errorRef = useRef<BannerError | null>(null);
  errorRef.current = bannerError;

  /** Show a server failure; returns true when the class is gone for good. */
  const applyClassroomError = useCallback(
    async (err: unknown): Promise<boolean> => {
      const { mapClassroomError } = await import(
        "../../lib/classroom/errorMessages"
      );
      const { message, recovery, stopPolling } = mapClassroomError(err);
      setBannerError({ message, recovery, fatal: stopPolling });
      if (stopPolling) setPollStopped(true);
      return stopPolling;
    },
    [],
  );

  const resetDesk = useCallback((): void => {
    // Unbinding must work with site data blocked too.
    try {
      localStorage.removeItem(HOSTING_KEY);
    } catch {
      /* nothing persisted to remove */
    }
    etagRef.current = null;
    syncedStateLessonRef.current = false;
    requestFocus(importedLesson ? importBtnRef : lessonSelectRef);
    setHosting(null);
    setState(null);
    setEnded(false);
    setPollStopped(false);
    setPendingAction(null);
    setBannerError(null);
    setValidationIssues([]);
    setHostError(null);
  }, [importedLesson, requestFocus]);

  const code = hosting?.code ?? "";
  // "localhost" resolves to each student's own device: a teacher who opened
  // the desk through it would copy an address nobody else can reach.
  const loopbackUrl = isLoopbackUrl(joinUrl);

  useEffect(() => {
    setHostSecret(readHostSecret());
  }, []);

  // The desk can bind from localStorage after a reload (mid-class refresh),
  // so the join URL is derived here rather than only when Host is pressed.
  useEffect(() => {
    if (hosting) {
      setJoinUrl(buildJoinUrl(window.location.origin, hosting.code));
    } else {
      setJoinUrl("");
    }
  }, [hosting]);

  // Roster poll while a class is live.
  useEffect(() => {
    if (!hosting || ended || pollStopped) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let controller: AbortController | null = null;
    etagRef.current = null;
    const clearTimer = (): void => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };

    const abortInFlight = (): void => {
      if (controller !== null) {
        controller.abort();
        controller = null;
      }
    };

    const scheduleNext = (): void => {
      if (cancelled || isDocumentHidden()) return;
      clearTimer();
      timer = setTimeout(() => {
        timer = null;
        void poll();
      }, 3000);
    };

    const poll = async (): Promise<void> => {
      if (cancelled || isDocumentHidden() || controller !== null) return;
      clearTimer();
      const nextController = new AbortController();
      controller = nextController;
      const { signal } = nextController;
      let shouldScheduleNext = true;

      try {
        const { fetchClassState } = await import("../../lib/classroom/client");
        const res = await fetchClassState(
          hosting.code,
          hosting.token,
          etagRef.current,
          signal,
        );
        if (cancelled || signal.aborted) return;
        if (res.etag) etagRef.current = res.etag;
        // A poll that succeeds again clears an earlier failure: one Wi-Fi
        // blip used to leave its error on screen for the rest of the class.
        if (errorRef.current !== null) setBannerError(null);
        if (!res.modified) return;
        setState(res.state);
        if (!syncedStateLessonRef.current && res.state.lesson) {
          syncedStateLessonRef.current = true;
          if (LESSON_META.some(({ id }) => id === res.state.lesson?.id)) {
            setLessonChoice(res.state.lesson.id);
          }
        }
        if (res.state.closed) {
          shouldScheduleNext = false;
          if (
            document.activeElement === closeBtnRef.current ||
            document.activeElement === confirmCloseBtnRef.current
          ) {
            requestFocus(unbindBtnRef);
          }
          setEnded(true);
        }
      } catch (err: unknown) {
        if (cancelled || signal.aborted) return;
        if (await applyClassroomError(err)) shouldScheduleNext = false;
      } finally {
        if (controller === nextController) {
          controller = null;
        }
        if (
          !cancelled &&
          !signal.aborted &&
          shouldScheduleNext &&
          !isDocumentHidden()
        ) {
          scheduleNext();
        }
      }
    };

    const onVisibilityChange = (): void => {
      if (cancelled) return;
      if (isDocumentHidden()) {
        clearTimer();
        abortInFlight();
        return;
      }
      void poll();
    };

    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibilityChange);
    }

    if (!isDocumentHidden()) {
      void poll();
    }

    return () => {
      cancelled = true;
      clearTimer();
      abortInFlight();
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibilityChange);
      }
    };
  }, [hosting, ended, pollStopped, requestFocus, applyClassroomError]);

  const resolveSelectedLesson =
    useCallback(async (): Promise<Lesson | null> => {
      if (importedLesson) return importedLesson;
      const { LESSONS } = await import("../../lib/lessons/lessons.geometry");
      return LESSONS.find(({ id }) => id === lessonChoice) ?? null;
    }, [importedLesson, lessonChoice]);

  const host = useCallback(async (): Promise<void> => {
    const trimmedSecret = hostSecret.trim();
    if (!trimmedSecret) {
      setHostError(
        "Enter the host passcode from the server terminal or HANDLAB_HOST_SECRET.",
      );
      return;
    }
    const returnFocusToHost = document.activeElement === hostBtnRef.current;
    setBusyAction("host");
    setValidationIssues([]);
    setHostError(null);
    setBannerError(null);
    setPollStopped(false);
    try {
      const lesson = await resolveSelectedLesson();
      const { hostClass } = await import("../../lib/classroom/client");
      const res = await hostClass(lesson, trimmedSecret);
      try {
        localStorage.setItem(HOSTING_KEY, JSON.stringify(res));
      } catch {
        /* private mode — hosting just won't survive a reload */
      }
      requestFocus(liveSectionRef);
      setBannerError(null);
      setHosting(res);
      setJoinUrl(buildJoinUrl(window.location.origin, res.code));
    } catch (err) {
      const issues = extractValidationIssues(err);
      if (issues.length > 0) {
        setValidationIssues(issues);
      } else {
        setHostError(err instanceof Error ? err.message : "could not host");
      }
      if (
        returnFocusToHost &&
        (document.activeElement === document.body ||
          document.activeElement === hostBtnRef.current)
      ) {
        requestFocus(hostBtnRef);
      }
    } finally {
      setBusyAction(null);
    }
  }, [hostSecret, requestFocus, resolveSelectedLesson]);

  const switchLesson = useCallback(async (): Promise<void> => {
    if (!hosting || ended) return;
    setBusyAction("switch");
    setBannerError(null);
    try {
      const lesson = await resolveSelectedLesson();
      const { updateClassLesson } = await import("../../lib/classroom/client");
      const res = await updateClassLesson(hosting.code, hosting.token, lesson);
      etagRef.current = null;
      setState((prev) => (prev ? { ...prev, lesson: res.lesson } : prev));
      const title = res.lesson?.title ?? lesson?.title ?? "None";
      announce(`Assigned lesson switched to ${title}.`, "polite");
    } catch (err) {
      await applyClassroomError(err);
    } finally {
      setBusyAction(null);
    }
  }, [hosting, ended, resolveSelectedLesson, announce, applyClassroomError]);

  const close = useCallback(async (): Promise<void> => {
    if (!hosting) return;
    const returnFocusToConfirm =
      document.activeElement === confirmCloseBtnRef.current;
    setBusyAction("close");
    try {
      const { closeClass } = await import("../../lib/classroom/client");
      await closeClass(hosting.code, hosting.token);
      requestFocus(unbindBtnRef);
      setEnded(true);
      setPendingAction(null);
    } catch (err) {
      await applyClassroomError(err);
      if (
        returnFocusToConfirm &&
        (document.activeElement === document.body ||
          document.activeElement === confirmCloseBtnRef.current)
      ) {
        requestFocus(confirmCloseBtnRef);
      }
    } finally {
      setBusyAction(null);
    }
  }, [hosting, requestFocus, applyClassroomError]);

  const onImportLesson = async (f: File): Promise<void> => {
    setBannerError(null);
    let parsed: unknown;
    try {
      parsed = JSON.parse(await f.text());
    } catch {
      setValidationIssues([
        {
          path: "",
          label: "Lesson file",
          reason:
            "Could not read this file as JSON. Check for missing commas or quotes.",
        },
      ]);
      return;
    }
    try {
      const { validateLesson } = await import("../../lib/lessons/validation");
      const result = validateLesson(parsed);
      if (!result.ok) {
        setValidationIssues(result.issues);
        return;
      }
      setImportedLesson(result.lesson);
      setValidationIssues([]);
      setBannerError(null);
    } catch {
      setValidationIssues([]);
      setBannerError({
        message: "Could not validate the selected lesson file.",
      });
    }
  };

  const copyJoinLink = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(joinUrl);
      setCopied(true);
      announce("Join link copied to clipboard.", "polite");
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard unavailable — the URL is on screen anyway */
    }
  };

  const downloadCsv = async (): Promise<void> => {
    if (!state) return;
    try {
      const { rosterCsv } = await import("../../lib/classroom/csv");
      const blob = new Blob([rosterCsv(state)], { type: "text/csv" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `handlab-class-${state.code}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch {
      setBannerError({
        message: "Could not export the roster CSV.",
        recovery: "Try exporting again once the roster finishes loading.",
      });
    }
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

  useEffect(() => {
    if (ended && !prevEndedRef.current) {
      announce("Class ended — students can no longer join.", "polite");
    }
    prevEndedRef.current = ended;
  }, [announce, ended]);

  const live = !ended && !pollStopped;
  const togglePending = (action: "close" | "unbind"): void =>
    setPendingAction((cur) => (cur === action ? null : action));

  const errorBanner = bannerError ? (
    <StatusBanner
      tone="error"
      className="teacher-banner"
      message={bannerError.message}
      detail={bannerError.recovery}
      action={
        bannerError.fatal
          ? { label: "Start a new class", onClick: resetDesk }
          : undefined
      }
      onDismiss={bannerError.fatal ? undefined : () => setBannerError(null)}
    />
  ) : null;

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

  const renderLessonRow = (live: boolean) => (
    <div className="teacher-row">
      <select
        id={live ? liveLessonId : undefined}
        ref={live ? undefined : lessonSelectRef}
        className="teacher-select"
        value={lessonChoice}
        onChange={(e) => setLessonChoice(e.target.value)}
        aria-label={live ? undefined : "Lesson to assign"}
        disabled={(live && busy) || !!importedLesson}
      >
        {LESSON_META.map((l) => (
          <option key={l.id} value={l.id}>
            {l.title} · {LEVEL_LABELS[l.level]}
          </option>
        ))}
      </select>
      <Button
        ref={live ? undefined : importBtnRef}
        variant="secondary"
        disabled={live && busy}
        onClick={() => fileRef.current?.click()}
      >
        Upload lesson file
      </Button>
      {importedLesson && (
        <Button
          variant="secondary"
          disabled={live && busy}
          onClick={() => {
            if (!live) requestFocus(lessonSelectRef);
            setImportedLesson(null);
            setValidationIssues([]);
          }}
        >
          Use built-in
        </Button>
      )}
      {live && (
        <Button
          variant="primary"
          disabled={busy}
          onClick={() => void switchLesson()}
        >
          Switch lesson
        </Button>
      )}
    </div>
  );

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
          {renderLessonRow(false)}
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
              ref={hostBtnRef}
              type="submit"
              variant="primary"
              className="teacher-host-btn"
              disabled={busy}
              aria-busy={busyAction === "host"}
            >
              {busyAction === "host" ? "Hosting class…" : "Host a class"}
            </Button>
          </form>
          {errorBanner}
        </section>
      )}

      {hosting && (
        <section
          ref={liveSectionRef}
          tabIndex={-1}
          className="teacher-card"
          aria-label="Live class"
        >
          <div className="teacher-join">
            <div className="teacher-join__codebox">
              <span className="teacher-card__label">Class code</span>
              <b className="teacher-code">{code}</b>
            </div>
            <div className="teacher-join__linkbox">
              <span className="teacher-card__label">Students join here</span>
              {loopbackUrl ? (
                <p className="teacher-note">
                  Students can&apos;t reach a localhost address. Open this desk
                  at this computer&apos;s network address instead
                  (http://192.168.x.x:3000) and copy that link.
                </p>
              ) : (
                <div className="teacher-join__urlrow">
                  <code className="teacher-url">{joinUrl}</code>
                  <Button
                    variant="secondary"
                    onClick={() => void copyJoinLink()}
                  >
                    {copied ? "Copied" : "Copy link"}
                  </Button>
                </div>
              )}
            </div>
          </div>
          <p className="teacher-note">
            Share this link so students open the <b>Lessons</b> drawer with the
            code prefilled and enter only their name.
            {ended && (
              <>
                {" "}
                Assigned lesson: <b>
                  {state?.lesson?.title ?? assignedTitle}
                </b>. <b>Class ended — students can no longer join.</b>
              </>
            )}
          </p>

          {!ended && (
            <div className="teacher-switcher">
              <label className="teacher-card__label" htmlFor={liveLessonId}>
                Assigned lesson
              </label>
              {renderLessonRow(true)}
              <p className="teacher-note">
                Active: <b>{state?.lesson?.title ?? assignedTitle}</b>
                {importedLesson && (
                  <>
                    {" "}
                    · Ready to switch: <b>{importedLesson.title}</b> (imported)
                  </>
                )}
              </p>
              {validationCallout}
            </div>
          )}

          <div
            className="teacher-table-wrap"
            tabIndex={0}
            role="region"
            aria-label="Student roster"
          >
            <table className="teacher-table">
              <caption className="sr-only">Student progress roster</caption>
              <thead>
                <tr>
                  <th scope="col">Student</th>
                  <th scope="col">Step</th>
                  <th scope="col">Score</th>
                  <th scope="col">Hints</th>
                  <th scope="col">Last seen</th>
                </tr>
              </thead>
              <tbody>
                {state === null ? (
                  <tr aria-busy={!pollStopped}>
                    <td colSpan={5} className="teacher-table__status">
                      {pollStopped
                        ? "Session unavailable — start a new class below."
                        : "Loading student roster…"}
                    </td>
                  </tr>
                ) : state.students.length === 0 ? (
                  <tr>
                    <td colSpan={5}>No students yet — share the code.</td>
                  </tr>
                ) : (
                  state.students.map((st) => {
                    const p =
                      state.lesson &&
                      Object.hasOwn(st.progress, state.lesson.id)
                        ? st.progress[state.lesson.id]
                        : undefined;
                    return (
                      <tr key={st.id}>
                        <th scope="row">{st.name}</th>
                        <td>{p ? p.stepIdx + 1 : "—"}</td>
                        <td>{p ? `${Math.round(p.score * 100)}%` : "—"}</td>
                        <td>{p?.hintsUsed ?? 0}</td>
                        <td>
                          <RelativeTime ts={st.updatedAt} />
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <div className="teacher-actions">
            <Button
              variant="secondary"
              onClick={() => void downloadCsv()}
              disabled={!state}
            >
              Export CSV
            </Button>
            <div className="teacher-actions__danger">
              {live && (
                <button
                  ref={closeBtnRef}
                  type="button"
                  className="btn danger"
                  disabled={busy}
                  aria-expanded={pendingAction === "close"}
                  onClick={() => togglePending("close")}
                >
                  Close class
                </button>
              )}
              <button
                ref={unbindBtnRef}
                type="button"
                className={live ? "btn danger" : "btn ghost"}
                disabled={live && busy}
                aria-expanded={live ? pendingAction === "unbind" : undefined}
                onClick={live ? () => togglePending("unbind") : resetDesk}
              >
                {live ? "Leave this class view" : "Start a new class"}
              </button>
            </div>
          </div>
          {live && pendingAction && (
            <div
              className="teacher-confirm"
              role="region"
              aria-label={
                pendingAction === "close"
                  ? "Confirm close class"
                  : "Confirm unbind desk"
              }
            >
              {pendingAction === "close" ? (
                <p className="teacher-confirm__text">
                  <b>Close this live class?</b> Students will no longer be able
                  to join or submit progress. You can still export the CSV
                  afterward.
                </p>
              ) : (
                <p className="teacher-confirm__text">
                  <b>Unbind this desk from the live class?</b> Unbinding removes
                  the local host token from this browser and cannot be
                  recovered, which strands the live session unless you close the
                  class first.
                </p>
              )}
              <div className="teacher-confirm__actions">
                {pendingAction === "close" ? (
                  <button
                    ref={confirmCloseBtnRef}
                    type="button"
                    className="btn danger-solid"
                    disabled={busy}
                    aria-busy={busyAction === "close"}
                    onClick={() => void close()}
                  >
                    {busyAction === "close"
                      ? "Closing class…"
                      : "Confirm close"}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn danger-solid"
                    disabled={busy}
                    onClick={resetDesk}
                  >
                    Confirm unbind
                  </button>
                )}
                <button
                  type="button"
                  className="btn ghost"
                  disabled={busy}
                  onClick={() => setPendingAction(null)}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
          {errorBanner}
        </section>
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
