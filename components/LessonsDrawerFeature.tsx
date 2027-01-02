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
  loadJoinState,
  postProgress,
  type JoinState,
} from "../lib/classroom/client";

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
}

function downloadFile(name: string, url: string) {
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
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
}: LessonsDrawerFeatureProps) {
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
  const hintsRef = useRef<Record<string, number>>({});
  // The class assignment already started on this page (`code:lessonId`).
  const appliedClassRef = useRef<string | null>(null);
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
      );
    }
  }, [lessonId, classState, progressMap]);

  const handleClassJoined = useCallback(
    (state: JoinState, lesson: Lesson | null) => {
      const seq = ++joinSeqRef.current;
      setClassState(state);
      onClassJoined?.();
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
        const recorded = loadProgress()[lesson.id];
        if (recorded) postProgress(state.code, state.studentId, recorded);
        // Start the assignment at step 0 only when it is new to this page — a
        // page load, or a lesson the teacher just reassigned. ClassCard
        // re-joins every time the Lessons drawer opens, and resetting there
        // threw the student back to step 1 in the middle of a lesson.
        const key = `${state.code}:${lesson.id}`;
        if (appliedClassRef.current === key) return;
        appliedClassRef.current = key;
        quizRef.current = {};
        onActiveLessonChange(true);
        setLessonId(lesson.id);
        setLessonStep(0);
      })();
    },
    [onActiveLessonChange, onClassJoined],
  );

  const handleClassLeft = useCallback(() => {
    joinSeqRef.current += 1;
    appliedClassRef.current = null;
    setClassState(null);
    clearJoinState();
  }, []);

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
        postProgress(cls.code, cls.studentId, next);
      }
    },
    [lessonId, classState, progressMap],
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
    !lessonId || Boolean(classState) || Boolean(initialClassCode);

  if (!isOpen || !portalTarget) return null;

  return createPortal(
    <>
      {showClassCard && (
        <ClassCard
          classState={classState}
          initialCode={initialClassCode}
          autoFocusName={autoFocusJoinName}
          onJoined={handleClassJoined}
          onLeft={handleClassLeft}
        />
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
