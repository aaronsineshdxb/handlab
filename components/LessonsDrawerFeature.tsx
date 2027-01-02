"use client";

import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import type { LabEngine } from "../lib/engine";
import LessonPanel, {
  type LessonLevelMode,
  type LessonPanelView,
} from "./LessonPanel";
import ClassCard from "./ClassCard";
import Button from "./bits/Button";
import { DownloadIcon, UploadIcon } from "./icons";
import { LESSONS } from "../lib/lessons/lessons.geometry";
import { clearStep, loadProgress, saveStep } from "../lib/lessons/store";
import { PLAYLISTS } from "../lib/lessons/playlists";
import { progressAt, progressWithHints } from "../lib/lessons/progress";
import {
  ensureRolls,
  instantiateLesson,
  rerollLesson,
} from "../lib/lessons/vars";
import type {
  Lesson,
  NumericCheck,
  Progress,
  QuizCheck,
} from "../lib/lessons/types";
import { evalChecks, type SceneSnap } from "../lib/lessons/checks";
import {
  clearJoinState,
  fetchStudentState,
  loadJoinState,
  postProgress,
  saveJoinState,
  type JoinState,
  type PostProgressCallbacks,
} from "../lib/classroom/client";
import type { ClassLessonMeta } from "../lib/classroom/types";
import { useStatusAnnouncer } from "./LiveAnnouncer";

const STUDENT_POLL_INTERVAL_MS = 5_000;
const CLASS_ENDED_MESSAGE = "class ended — ask your teacher for a new code";

function isDocumentHidden(): boolean {
  return (
    typeof document !== "undefined" &&
    (document.visibilityState === "hidden" || document.hidden)
  );
}

interface PendingAssignment {
  lessonMeta: ClassLessonMeta;
  lesson: Lesson | null;
}

export interface ClassSyncStatus {
  joined: boolean;
  hasUpdate: boolean;
}

export interface LessonsDrawerFeatureProps {
  isOpen: boolean;
  portalTarget: HTMLElement | null;
  engineRef: RefObject<LabEngine | null>;
  engineRev: number;
  sceneTick: number;
  showToast: (msg: string) => void;
  onActiveLessonChange: (active: boolean) => void;
  onReady: () => void;
  initialClassCode?: string;
  autoFocusJoinName?: boolean;
  onClassJoined?: () => void;
  onClassStatusChange?: (status: ClassSyncStatus) => void;
}

function downloadFile(name: string, url: string) {
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

function restoredStepFor(
  lesson: Lesson,
  progressMap: Record<string, Progress>,
): number {
  const last = Math.max((lesson.steps.length ?? 1) - 1, 0);
  const stored = progressMap[lesson.id]?.stepIdx ?? 0;
  return Math.min(Math.max(Math.floor(stored), 0), last);
}

function LessonsDrawerFeature({
  isOpen,
  portalTarget,
  engineRef,
  engineRev,
  sceneTick,
  showToast,
  onActiveLessonChange,
  onReady,
  initialClassCode,
  autoFocusJoinName,
  onClassJoined,
  onClassStatusChange,
}: LessonsDrawerFeatureProps) {
  const { announce } = useStatusAnnouncer();
  // ---- lessons: seed data, active lesson/step, persisted progress ----
  const [lessons, setLessons] = useState<Lesson[]>(LESSONS);
  const lessonsRef = useRef<Lesson[]>(LESSONS);
  const [lessonId, setLessonId] = useState<string | null>(null);
  const [lessonStep, setLessonStep] = useState(0);
  const [progressMap, setProgressMap] = useState<Record<string, Progress>>({});
  const lessonFileRef = useRef<HTMLInputElement>(null);
  const quizRef = useRef<Record<string, number>>({});
  const [quizTick, setQuizTick] = useState(0);
  // Randomized template vars (#5): one roll per templated lesson, persisted
  // per browser; rollsVersion re-renders instantiated lessons after re-roll.
  const [rollsVersion, setRollsVersion] = useState(0);
  // Classroom (#13): joined class + per-lesson hint-ladder usage that rides
  // along with classroom progress uploads.
  const [classState, setClassState] = useState<JoinState | null>(() =>
    loadJoinState(),
  );
  const classStateRef = useRef<JoinState | null>(classState);
  classStateRef.current = classState;
  const [classNoticeError, setClassNoticeError] = useState<string | null>(null);
  const [pendingAssignment, setPendingAssignment] =
    useState<PendingAssignment | null>(null);
  const hintsRef = useRef<Record<string, number>>({});
  // The class assignment already started on this page (`code:lessonId`).
  const appliedClassRef = useRef<string | null>(null);
  // Whether we have completed the initial sync for the current class session.
  const hasSyncedClassRef = useRef(false);
  const lastAnnouncedPendingIdRef = useRef<string | null>(null);
  const etagRef = useRef<string | null>(null);
  const triggerImmediatePollRef = useRef<(() => void) | null>(null);
  const isOpenRef = useRef(isOpen);
  isOpenRef.current = isOpen;
  const joinSeqRef = useRef(0);
  const mountedRef = useRef(true);
  // Lessons/Courses tab and level filter. The drawer unmounts LessonPanel
  // whenever it closes, so both live here or they snap back on every reopen.
  const [lessonView, setLessonView] = useState<LessonPanelView>("lessons");
  const [levelMode, setLevelMode] = useState<LessonLevelMode>("both");

  useEffect(() => {
    mountedRef.current = true;
    onReady();
    return () => {
      mountedRef.current = false;
    };
  }, [onReady]);

  // Lessons progress (handlab.progress.v1) — persisted in this browser only.
  useEffect(() => {
    setProgressMap(loadProgress());
  }, []);

  useEffect(() => {
    onActiveLessonChange(Boolean(lessonId));
  }, [lessonId, onActiveLessonChange]);

  useEffect(() => {
    onClassStatusChange?.({
      joined: Boolean(classState),
      hasUpdate: Boolean(pendingAssignment),
    });
  }, [classState, pendingAssignment, onClassStatusChange]);

  const handleClassEnded = useCallback(() => {
    if (!classStateRef.current) return;
    joinSeqRef.current += 1;
    appliedClassRef.current = null;
    hasSyncedClassRef.current = false;
    lastAnnouncedPendingIdRef.current = null;
    etagRef.current = null;
    classStateRef.current = null;
    clearJoinState();
    setPendingAssignment(null);
    setClassState(null);
    setClassNoticeError(CLASS_ENDED_MESSAGE);
    showToast("Class ended — ask your teacher for a new code");
    announce("Class ended. Ask your teacher for a new code.", "assertive");
  }, [showToast, announce]);

  const progressCallbacks = useMemo<PostProgressCallbacks>(
    () => ({
      onClassEnded: () => {
        handleClassEnded();
      },
      onLessonMismatch: () => {
        etagRef.current = null;
        triggerImmediatePollRef.current?.();
      },
    }),
    [handleClassEnded],
  );

  // ---- lessons: live scene snapshot + step flow handlers ----
  const engineSnap = useMemo<SceneSnap | undefined>(() => {
    void sceneTick;
    void quizTick;
    void engineRev;
    if (!lessonId) return undefined;
    const eng = engineRef.current;
    if (!eng) return undefined;
    return eng.exportCheckSnap({ ...quizRef.current });
  }, [lessonId, sceneTick, quizTick, engineRev, engineRef]);

  // Lessons the panel sees: templated lessons are instantiated with the
  // browser's persisted roll; plain lessons pass through unchanged.
  const rolledLessons = useMemo<Lesson[]>(() => {
    void rollsVersion;
    return lessons.map((l) => {
      if (!l.vars || Object.keys(l.vars).length === 0) return l;
      return instantiateLesson(l, ensureRolls(l));
    });
  }, [lessons, rollsVersion]);

  const handleReroll = useCallback(() => {
    if (!lessonId) return;
    const template = lessonsRef.current.find(({ id }) => id === lessonId);
    if (!template?.vars) return;
    rerollLesson(template);
    quizRef.current = {};
    // A new roll is a new attempt: every question changed, so the record of
    // the last attempt must not let the steps pass unanswered.
    clearStep(lessonId);
    hintsRef.current[lessonId] = 0;
    setProgressMap((cur) => {
      const next = { ...cur };
      delete next[lessonId];
      return next;
    });
    setLessonStep(0);
    setRollsVersion((v) => v + 1);
  }, [lessonId]);

  const handleShowSolution = useCallback(
    (json: string | null): boolean | void => {
      const eng = engineRef.current;
      if (!eng) return false;
      if (json === null) {
        eng.clearGhost?.();
        return;
      }
      if (typeof eng.setGhostScene !== "function") {
        showToast("Ghost overlay needs the 3D engine");
        return false;
      }
      return eng.setGhostScene(json);
    },
    [engineRef, showToast],
  );

  const handleHintUsed = useCallback(() => {
    if (!lessonId) return;
    const hints = (hintsRef.current[lessonId] ?? 0) + 1;
    hintsRef.current[lessonId] = hints;
    const cls = classState;
    if (cls && cls.lessonId === lessonId) {
      postProgress(
        cls.code,
        cls.studentId,
        progressWithHints(lessonId, progressMap[lessonId], hints),
        progressCallbacks,
      );
    }
  }, [lessonId, classState, progressMap, progressCallbacks]);

  const applyAssignedLesson = useCallback(
    (state: JoinState, lesson: Lesson | null, forceApply = false) => {
      const seq = ++joinSeqRef.current;
      if (!lesson) {
        appliedClassRef.current = null;
        return;
      }
      void (async () => {
        const { addImportedLesson } = await import("../lib/lessons/validation");
        if (!mountedRef.current || joinSeqRef.current !== seq) return;
        const next = addImportedLesson(lessonsRef.current, lesson);
        if (next !== lessonsRef.current) {
          lessonsRef.current = next;
          setLessons(next);
        }
        // A step already recorded in this browser is never recorded again, so
        // without this the roster would miss work done before joining or offline.
        const savedProgress = loadProgress();
        const recorded = savedProgress[lesson.id];
        if (recorded) {
          postProgress(
            state.code,
            state.studentId,
            recorded,
            progressCallbacks,
          );
        }
        const key = `${state.code}:${lesson.id}`;
        if (!forceApply && appliedClassRef.current === key) return;
        appliedClassRef.current = key;
        quizRef.current = {};
        onActiveLessonChange(true);
        setLessonId(lesson.id);
        setLessonStep(restoredStepFor(lesson, savedProgress));
      })();
    },
    [onActiveLessonChange, progressCallbacks],
  );

  const handleClassJoined = useCallback(
    (state: JoinState, lesson: Lesson | null) => {
      hasSyncedClassRef.current = true;
      lastAnnouncedPendingIdRef.current = null;
      etagRef.current = null;
      setClassNoticeError(null);
      setPendingAssignment(null);
      setClassState(state);
      classStateRef.current = state;
      onClassJoined?.();
      applyAssignedLesson(state, lesson);
    },
    [onClassJoined, applyAssignedLesson],
  );

  const handleClassLeft = useCallback(() => {
    joinSeqRef.current += 1;
    appliedClassRef.current = null;
    hasSyncedClassRef.current = false;
    lastAnnouncedPendingIdRef.current = null;
    etagRef.current = null;
    classStateRef.current = null;
    setPendingAssignment(null);
    setClassNoticeError(null);
    setClassState(null);
    clearJoinState();
  }, []);

  const handleSwitchToAssignedLesson = useCallback(() => {
    const pending = pendingAssignment;
    const cls = classStateRef.current;
    if (!pending || !cls) return;
    const updatedState: JoinState = {
      ...cls,
      lessonId: pending.lessonMeta.id,
    };
    setPendingAssignment(null);
    lastAnnouncedPendingIdRef.current = null;
    saveJoinState(updatedState);
    classStateRef.current = updatedState;
    setClassState(updatedState);
    const resolvedLesson =
      pending.lesson ??
      lessonsRef.current.find(({ id }) => id === pending.lessonMeta.id) ??
      null;
    applyAssignedLesson(updatedState, resolvedLesson, true);
    announce(`Switched to ${pending.lessonMeta.title}.`, "polite");
  }, [pendingAssignment, applyAssignedLesson, announce]);

  // Visibility-aware student sync: poll GET /api/class/student-state every 5s
  // while the tab is visible, pause when hidden, and sync immediately on focus.
  const classCode = classState?.code ?? null;
  useEffect(() => {
    if (!classCode) {
      triggerImmediatePollRef.current = null;
      return;
    }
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
      }, STUDENT_POLL_INTERVAL_MS);
    };

    const poll = async (): Promise<void> => {
      if (cancelled || isDocumentHidden() || controller !== null) return;
      clearTimer();
      const nextController = new AbortController();
      controller = nextController;
      const { signal } = nextController;
      let shouldScheduleNext = true;

      try {
        const res = await fetchStudentState(classCode, etagRef.current, signal);
        if (cancelled || signal.aborted) return;
        if (res.etag) etagRef.current = res.etag;
        if (!res.modified) return;

        const { closed, lessonMeta, lesson } = res.state;
        if (closed) {
          shouldScheduleNext = false;
          handleClassEnded();
          return;
        }

        const current = classStateRef.current;
        if (!current || current.code !== classCode) return;
        const nextLessonId = lessonMeta?.id ?? "";

        if (!hasSyncedClassRef.current) {
          // Initial reconnect after page reload: apply current server assignment
          // without showing a mid-class switch banner.
          hasSyncedClassRef.current = true;
          const syncedState: JoinState =
            current.lessonId === nextLessonId
              ? current
              : { ...current, lessonId: nextLessonId };
          if (syncedState !== current) {
            saveJoinState(syncedState);
            classStateRef.current = syncedState;
            setClassState(syncedState);
          }
          if (lesson) {
            applyAssignedLesson(syncedState, lesson);
          }
          return;
        }

        if (nextLessonId && nextLessonId !== current.lessonId) {
          // Mid-class lesson switch: never silently reset the student's active
          // work; show the inline Switch now banner (and toast if drawer closed).
          setPendingAssignment({ lessonMeta: lessonMeta!, lesson });
          if (lastAnnouncedPendingIdRef.current !== nextLessonId) {
            lastAnnouncedPendingIdRef.current = nextLessonId;
            announce(
              `New assignment from teacher: ${lessonMeta!.title}.`,
              "polite",
            );
            if (!isOpenRef.current) {
              showToast(`New lesson from teacher: ${lessonMeta!.title}`);
            }
          }
        } else if (!nextLessonId && current.lessonId) {
          setPendingAssignment(null);
          lastAnnouncedPendingIdRef.current = null;
          const clearedState: JoinState = { ...current, lessonId: "" };
          saveJoinState(clearedState);
          classStateRef.current = clearedState;
          setClassState(clearedState);
        } else if (nextLessonId === current.lessonId) {
          setPendingAssignment(null);
          lastAnnouncedPendingIdRef.current = null;
        }
      } catch (err: unknown) {
        if (cancelled || signal.aborted) return;
        const status = (err as { status?: unknown } | null)?.status;
        if (status === 404 || status === 410) {
          shouldScheduleNext = false;
          handleClassEnded();
        }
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

    triggerImmediatePollRef.current = () => {
      if (cancelled || isDocumentHidden()) return;
      clearTimer();
      void poll();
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
      triggerImmediatePollRef.current = null;
      clearTimer();
      abortInFlight();
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibilityChange);
      }
    };
  }, [classCode, handleClassEnded, applyAssignedLesson, announce, showToast]);

  const selectLesson = useCallback(
    (nextId: string) => {
      quizRef.current = {};
      if (lessonId === nextId) {
        onActiveLessonChange(false);
        setLessonId(null);
        setLessonStep(0);
        return;
      }
      onActiveLessonChange(true);
      setLessonId(nextId);
      const lesson = lessons.find(({ id }) => id === nextId);
      const last = Math.max((lesson?.steps.length ?? 1) - 1, 0);
      const stored = progressMap[nextId]?.stepIdx ?? 0;
      setLessonStep(Math.min(Math.max(Math.floor(stored), 0), last));
    },
    [lessonId, lessons, progressMap, onActiveLessonChange],
  );

  /** A step's checks just passed: persist the record and let the class know. */
  const bumpProgress = useCallback(
    (stepIdx: number) => {
      if (!lessonId) return;
      const steps =
        lessonsRef.current.find(({ id }) => id === lessonId)?.steps.length ?? 1;
      const next = progressAt(
        lessonId,
        steps,
        stepIdx,
        progressMap[lessonId],
        hintsRef.current[lessonId] ?? 0,
      );
      saveStep(next);
      setProgressMap((cur) => ({ ...cur, [lessonId]: next }));
      const cls = classState;
      if (cls && cls.lessonId === lessonId) {
        postProgress(cls.code, cls.studentId, next, progressCallbacks);
      }
    },
    [lessonId, classState, progressMap, progressCallbacks],
  );

  // A step is recorded the moment all of its checks pass against the live
  // scene. Quiz and numeric answers ride in the snapshot, so answered steps
  // record exactly as before — and scene-driven steps (place-count,
  // chain-closed, …) now record too.
  useEffect(() => {
    if (!lessonId || !engineSnap) return;
    const step = rolledLessons.find(({ id }) => id === lessonId)?.steps[
      lessonStep
    ];
    if (!step || step.checks.length === 0) return;
    // Already at or past this step (resumed, or revisited via Back).
    if ((progressMap[lessonId]?.stepIdx ?? -1) >= lessonStep) return;
    if (!evalChecks(step.checks, engineSnap)) return;
    bumpProgress(lessonStep);
  }, [
    lessonId,
    lessonStep,
    engineSnap,
    rolledLessons,
    progressMap,
    bumpProgress,
  ]);

  // Answers only land in the snapshot; the effect above records the step.
  const handleQuizAnswer = useCallback(
    (check: QuizCheck, answerIndex: number) => {
      if (answerIndex !== check.answer || !lessonId) return;
      quizRef.current[check.question] = answerIndex;
      setQuizTick((t) => t + 1);
    },
    [lessonId],
  );

  const handleNumericAnswer = useCallback(
    (check: NumericCheck, value: number) => {
      quizRef.current[check.question] = value;
      setQuizTick((t) => t + 1);
    },
    [],
  );

  const onLessonExport = useCallback(() => {
    const lesson = lessons.find(({ id }) => id === lessonId);
    if (!lesson) return;
    const blob = new Blob([JSON.stringify(lesson, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    downloadFile(`handlab-lesson-${lesson.id}.json`, url);
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }, [lessonId, lessons]);

  const onLessonImport = useCallback(
    async (f: File) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(await f.text()) as unknown;
      } catch {
        showToast("Invalid lesson JSON file");
        return;
      }
      const { addImportedLesson } = await import("../lib/lessons/validation");
      const cur = lessonsRef.current;
      const next = addImportedLesson(cur, parsed);
      if (next === cur) {
        showToast("Lesson file was invalid or already imported");
        return;
      }
      lessonsRef.current = next;
      setLessons(next);
      showToast("Lesson imported");
    },
    [showToast],
  );

  const showClassCard =
    !lessonId ||
    Boolean(classState) ||
    Boolean(initialClassCode) ||
    Boolean(classNoticeError);

  if (!isOpen || !portalTarget) return null;

  return createPortal(
    <>
      {showClassCard && (
        <ClassCard
          classState={classState}
          initialCode={initialClassCode}
          autoFocusName={autoFocusJoinName}
          externalError={classNoticeError}
          onClearExternalError={() => setClassNoticeError(null)}
          onJoined={handleClassJoined}
          onLeft={handleClassLeft}
        />
      )}
      {classState && pendingAssignment && (
        <section
          className="class-update-banner"
          aria-label="New assignment from teacher"
        >
          <span className="class-update-banner__label">
            New assignment from teacher
          </span>
          <div className="class-update-banner__row">
            <strong className="class-update-banner__title">
              {pendingAssignment.lessonMeta.title}
            </strong>
            <Button
              variant="primary"
              className="class-update-banner__btn"
              onClick={handleSwitchToAssignedLesson}
            >
              Switch now
            </Button>
          </div>
        </section>
      )}
      <LessonPanel
        embedded
        lessons={rolledLessons}
        active={lessonId}
        stepIdx={lessonStep}
        onSelect={selectLesson}
        onNext={setLessonStep}
        onBack={setLessonStep}
        progress={lessonId ? progressMap[lessonId] : undefined}
        onQuizAnswer={handleQuizAnswer}
        onNumericAnswer={handleNumericAnswer}
        snap={engineSnap}
        playlists={PLAYLISTS}
        progressAll={progressMap}
        showReroll={!!lessonId}
        onReroll={handleReroll}
        onShowSolution={handleShowSolution}
        onHintUsed={handleHintUsed}
        view={lessonView}
        onViewChange={setLessonView}
        levelMode={levelMode}
        onLevelModeChange={setLevelMode}
      />
      <div className="sc-chips sc-chips--lessons">
        <Button variant="compact" disabled={!lessonId} onClick={onLessonExport}>
          <DownloadIcon size={13} />
          <span>Export lesson</span>
        </Button>
        <Button
          variant="compact"
          onClick={() => lessonFileRef.current?.click()}
        >
          <UploadIcon size={13} />
          <span>Import lesson</span>
        </Button>
      </div>
      <input
        ref={lessonFileRef}
        type="file"
        accept="application/json,.json"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void onLessonImport(f);
          e.target.value = "";
        }}
      />
    </>,
    portalTarget,
  );
}

export default memo(LessonsDrawerFeature);
