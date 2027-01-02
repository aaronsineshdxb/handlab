"use client";

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { LESSON_META } from "../../lib/lessons/lessons.meta";
import type { Lesson } from "../../lib/lessons/types";
import type { ClassState } from "../../lib/classroom/types";
import { mapClassroomError } from "../../lib/classroom/errorMessages";
import { useStatusAnnouncer } from "../../components/liveAnnouncerContext";
import Button from "../../components/bits/Button";
import StatusBanner from "../../components/bits/StatusBanner";
import { useFocusTransition } from "../../lib/useFocusTransition";

export type Hosting = { code: string; token: string };

export type BannerError = {
  message: string;
  recovery?: string;
  fatal?: boolean;
};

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

export interface LiveLessonRowOptions {
  id: string;
  disabled: boolean;
  trailing: ReactNode;
}

export interface LiveClassDeskProps {
  hosting: Hosting;
  lessonChoice: string;
  onLessonChange: (lessonId: string) => void;
  importedLesson: Lesson | null;
  assignedTitle: string;
  renderLessonRow: (liveOpts?: LiveLessonRowOptions) => ReactNode;
  validationCallout?: ReactNode;
  bannerError: BannerError | null;
  onBannerError: (err: BannerError | null) => void;
  onResetDesk: () => void;
  focusOnMount: boolean;
}

export default function LiveClassDesk({
  hosting,
  lessonChoice,
  onLessonChange,
  importedLesson,
  assignedTitle,
  renderLessonRow,
  validationCallout,
  bannerError,
  onBannerError,
  onResetDesk,
  focusOnMount,
}: LiveClassDeskProps) {
  const [state, setState] = useState<ClassState | null>(null);
  const [busyAction, setBusyAction] = useState<"close" | "switch" | null>(null);
  const [pollStopped, setPollStopped] = useState(false);
  const busy = busyAction !== null;
  const [joinUrl, setJoinUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const [ended, setEnded] = useState(false);
  const [pendingAction, setPendingAction] = useState<"close" | "unbind" | null>(
    null,
  );
  const liveLessonId = useId();
  const liveSectionRef = useRef<HTMLElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const confirmRegionRef = useRef<HTMLDivElement>(null);
  const confirmCloseBtnRef = useRef<HTMLButtonElement>(null);
  const unbindBtnRef = useRef<HTMLButtonElement>(null);
  const requestFocus = useFocusTransition();
  const { announce } = useStatusAnnouncer();
  const prevEndedRef = useRef(false);
  const syncedStateLessonRef = useRef(false);
  const etagRef = useRef<string | null>(null);
  const errorRef = useRef<BannerError | null>(null);
  errorRef.current = bannerError;
  const initialFocusRef = useRef(focusOnMount);

  useEffect(() => {
    if (initialFocusRef.current) {
      initialFocusRef.current = false;
      liveSectionRef.current?.focus();
    }
  }, []);

  /** Show a server failure; returns true when the class is gone for good. */
  const applyClassroomError = useCallback(
    (err: unknown): boolean => {
      const { message, recovery, stopPolling } = mapClassroomError(err);
      onBannerError({ message, recovery, fatal: stopPolling });
      if (stopPolling) setPollStopped(true);
      return stopPolling;
    },
    [onBannerError],
  );

  // The desk can bind from localStorage after a reload (mid-class refresh),
  // so the join URL is derived here rather than only when Host is pressed.
  useEffect(() => {
    setJoinUrl(buildJoinUrl(window.location.origin, hosting.code));
  }, [hosting.code]);

  // Roster poll while a class is live.
  useEffect(() => {
    if (ended || pollStopped) return;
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
        if (errorRef.current !== null) onBannerError(null);
        if (!res.modified) return;
        setState(res.state);
        if (!syncedStateLessonRef.current && res.state.lesson) {
          syncedStateLessonRef.current = true;
          if (LESSON_META.some(({ id }) => id === res.state.lesson?.id)) {
            onLessonChange(res.state.lesson.id);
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
        if (applyClassroomError(err)) shouldScheduleNext = false;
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
  }, [
    hosting,
    ended,
    pollStopped,
    requestFocus,
    applyClassroomError,
    onBannerError,
    onLessonChange,
  ]);

  const switchLesson = useCallback(async (): Promise<void> => {
    if (ended || busy) return;
    setBusyAction("switch");
    onBannerError(null);
    try {
      let lesson = importedLesson;
      if (!lesson) {
        const { LESSONS } = await import("../../lib/lessons/lessons.geometry");
        lesson = LESSONS.find(({ id }) => id === lessonChoice) ?? null;
      }
      const { updateClassLesson } = await import("../../lib/classroom/client");
      const res = await updateClassLesson(hosting.code, hosting.token, lesson);
      etagRef.current = null;
      setState((prev) => (prev ? { ...prev, lesson: res.lesson } : prev));
      const title = res.lesson?.title ?? lesson?.title ?? "None";
      announce(`Assigned lesson switched to ${title}.`, "polite");
    } catch (err) {
      applyClassroomError(err);
    } finally {
      setBusyAction(null);
    }
  }, [
    hosting,
    ended,
    busy,
    importedLesson,
    lessonChoice,
    announce,
    applyClassroomError,
    onBannerError,
  ]);

  const close = useCallback(async (): Promise<void> => {
    if (busy) return;
    setBusyAction("close");
    try {
      const { closeClass } = await import("../../lib/classroom/client");
      await closeClass(hosting.code, hosting.token);
      requestFocus(unbindBtnRef);
      setEnded(true);
      setPendingAction(null);
    } catch (err) {
      applyClassroomError(err);
    } finally {
      setBusyAction(null);
    }
  }, [hosting, busy, requestFocus, applyClassroomError]);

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
      onBannerError({
        message: "Could not export the roster CSV.",
        recovery: "Try exporting again once the roster finishes loading.",
      });
    }
  };

  useEffect(() => {
    if (ended && !prevEndedRef.current) {
      announce("Class ended — students can no longer join.", "polite");
    }
    prevEndedRef.current = ended;
  }, [announce, ended]);

  // "localhost" resolves to each student's own device: a teacher who opened
  // the desk through it would copy an address nobody else can reach.
  const loopbackUrl = isLoopbackUrl(joinUrl);
  const live = !ended && !pollStopped;
  const busyAttr = busy || undefined;
  const setConfirm = (next: "close" | "unbind" | null): void => {
    if (busy) return;
    if (next === null) {
      if (pendingAction) {
        requestFocus(pendingAction === "close" ? closeBtnRef : unbindBtnRef);
        setPendingAction(null);
      }
      return;
    }
    if (pendingAction !== next) requestFocus(confirmRegionRef);
    setPendingAction(pendingAction === next ? null : next);
  };

  const renderConfirm = (action: "close" | "unbind") => {
    const isClose = action === "close";
    return (
      <div
        ref={confirmRegionRef}
        tabIndex={-1}
        className="teacher-confirm"
        role="region"
        aria-label={isClose ? "Confirm close class" : "Confirm unbind desk"}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            setConfirm(null);
          }
        }}
      >
        <p className="teacher-confirm__text">
          {isClose ? (
            <>
              <b>Close this live class?</b> Students will no longer be able to
              join or submit progress. You can still export the CSV afterward.
            </>
          ) : (
            <>
              <b>Unbind this desk from the live class?</b> Unbinding removes the
              local host token from this browser and cannot be recovered, which
              strands the live session unless you close the class first.
            </>
          )}
        </p>
        <div className="teacher-confirm__actions">
          <button
            ref={isClose ? confirmCloseBtnRef : undefined}
            type="button"
            className="btn danger-solid"
            aria-disabled={busyAttr}
            aria-busy={isClose ? busyAction === "close" : undefined}
            onClick={() => {
              if (busy) return;
              if (isClose) void close();
              else onResetDesk();
            }}
          >
            {isClose
              ? busyAction === "close"
                ? "Closing class…"
                : "Confirm close"
              : "Confirm unbind"}
          </button>
          <button
            type="button"
            className="btn ghost"
            aria-disabled={busyAttr}
            onClick={() => setConfirm(null)}
          >
            Cancel
          </button>
        </div>
      </div>
    );
  };

  return (
    <section
      ref={liveSectionRef}
      tabIndex={-1}
      className="teacher-card"
      aria-label="Live class"
    >
      <div className="teacher-join">
        <div className="teacher-join__codebox">
          <span className="teacher-card__label">Class code</span>
          <b className="teacher-code">{hosting.code}</b>
        </div>
        <div className="teacher-join__linkbox">
          <span className="teacher-card__label">Students join here</span>
          {loopbackUrl ? (
            <p className="teacher-note">
              Students can&apos;t reach a localhost address. Open this desk at
              this computer&apos;s network address instead
              (http://192.168.x.x:3000) and copy that link.
            </p>
          ) : (
            <div className="teacher-join__urlrow">
              <code className="teacher-url">{joinUrl}</code>
              <Button variant="secondary" onClick={() => void copyJoinLink()}>
                {copied ? "Copied" : "Copy link"}
              </Button>
            </div>
          )}
        </div>
      </div>
      <p className="teacher-note">
        Share this link so students open the <b>Lessons</b> drawer with the code
        prefilled and enter only their name.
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
          {renderLessonRow({
            id: liveLessonId,
            disabled: busy,
            trailing: (
              <Button
                variant="primary"
                loading={busyAction === "switch"}
                aria-disabled={busyAttr}
                onClick={() => void switchLesson()}
              >
                Switch lesson
              </Button>
            ),
          })}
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
                  state.lesson && Object.hasOwn(st.progress, state.lesson.id)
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
            <>
              <button
                ref={closeBtnRef}
                type="button"
                className="btn danger"
                aria-disabled={busyAttr}
                aria-expanded={pendingAction === "close"}
                onClick={() => setConfirm("close")}
              >
                Close class
              </button>
              {pendingAction === "close" && renderConfirm("close")}
            </>
          )}
          <button
            ref={unbindBtnRef}
            type="button"
            className={live ? "btn danger" : "btn ghost"}
            aria-disabled={live ? busyAttr : undefined}
            aria-expanded={live ? pendingAction === "unbind" : undefined}
            onClick={live ? () => setConfirm("unbind") : onResetDesk}
          >
            {live ? "Leave this class view" : "Start a new class"}
          </button>
          {live && pendingAction === "unbind" && renderConfirm("unbind")}
        </div>
      </div>
      {bannerError && (
        <StatusBanner
          tone="error"
          className="teacher-banner"
          message={bannerError.message}
          detail={bannerError.recovery}
          action={
            bannerError.fatal
              ? { label: "Start a new class", onClick: onResetDesk }
              : undefined
          }
          onDismiss={bannerError.fatal ? undefined : () => onBannerError(null)}
        />
      )}
    </section>
  );
}
