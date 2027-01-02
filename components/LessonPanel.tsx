"use client";

import { memo, useEffect, useRef, useState } from "react";
import NumericCard from "./NumericCard";
import QuizCard from "./QuizCard";
import SegmentedControl from "./bits/SegmentedControl";
import AnimatedList from "./bits/AnimatedList";
import Button from "./bits/Button";
import { ArrowLeftIcon, CheckIcon, SHAPE_LABELS } from "./icons";
import { useStatusAnnouncer } from "./LiveAnnouncer";
import type { ShapeName } from "../lib/engine";
import {
  LEVEL_LABELS,
  type CheckKind,
  type Lesson,
  type NumericCheck,
  type Progress,
  type QuizCheck,
} from "../lib/lessons/types";
import { evalCheck, type SceneSnap } from "../lib/lessons/checks";
import {
  firstLockedIndex,
  isPlaylistComplete,
  type Playlist,
} from "../lib/lessons/playlists";
import { useFocusTransition } from "../lib/useFocusTransition";

export type LessonLevelMode = "intro" | "advanced" | "both";

/** Which list the panel browses: every lesson, or the ordered courses. */
export type LessonPanelView = "lessons" | "courses";

/** Plain-language description of a scene check, shown as a live checklist so
 *  a blocked step explains what the student still has to do. */
export function describeCheck(check: CheckKind): string {
  switch (check.kind) {
    case "place-count": {
      const shapeLabel = Object.hasOwn(SHAPE_LABELS, check.shape)
        ? SHAPE_LABELS[check.shape as ShapeName]
        : check.shape;
      return `Place ${check.count} × ${shapeLabel}`;
    }
    case "chain-closed":
      return `Close a loop of ${check.minPoints}+ points`;
    case "area-gt":
      return `Enclose an area greater than ${check.min} m²`;
    case "angle-at":
      return `Turn an angle between ${check.min}° and ${check.max}°`;
    case "length-range":
      return `Draw a chain between ${check.min} m and ${check.max} m long`;
    case "numeric":
      // Templates resolve to numbers before display; Number() keeps template
      // strings from taking the "±" branch.
      return Number(check.tolerance) > 0
        ? `Type the value of ${check.question} (± ${check.tolerance})`
        : `Type the value of ${check.question}`;
    default:
      return "Answer the question";
  }
}

export function getVisibleStepIndexes(
  lesson: Lesson,
  levelMode: LessonLevelMode,
): number[] {
  return lesson.steps.reduce<number[]>((indexes, step, index) => {
    if (levelMode === "both" || step.level === levelMode) indexes.push(index);
    return indexes;
  }, []);
}

export function matchesLevelMode(
  lesson: Lesson,
  levelMode: LessonLevelMode,
): boolean {
  return (
    levelMode === "both" || getVisibleStepIndexes(lesson, levelMode).length > 0
  );
}

function levelModeLabel(levelMode: LessonLevelMode): string {
  switch (levelMode) {
    case "intro":
      return "Easy";
    case "advanced":
      return "Advanced";
    default:
      return "Both";
  }
}

interface NextLessonCandidate {
  lesson: Lesson;
  unlocked: boolean;
}

function getNextLessonCandidate(
  lesson: Lesson,
  lessons: readonly Lesson[],
  playlists: readonly Playlist[] | undefined,
  progressAll: Record<string, Progress> | undefined,
  view: LessonPanelView,
): NextLessonCandidate | null {
  const activePlaylist = playlists?.find((pl) =>
    pl.lessonIds.includes(lesson.id),
  );
  if (activePlaylist) {
    const unlockedUpTo = firstLockedIndex(
      activePlaylist,
      lessons,
      progressAll ?? {},
    );
    const currentPlaylistIdx = activePlaylist.lessonIds.indexOf(lesson.id);
    for (
      let i = currentPlaylistIdx + 1;
      i < activePlaylist.lessonIds.length;
      i++
    ) {
      const candidateId = activePlaylist.lessonIds[i]!;
      const candidate = lessons.find(({ id }) => id === candidateId);
      if (candidate) {
        return { lesson: candidate, unlocked: i < unlockedUpTo };
      }
    }
    if (view === "courses") return null;
  }

  const currentIdx = lessons.findIndex(({ id }) => id === lesson.id);
  if (currentIdx >= 0 && currentIdx + 1 < lessons.length) {
    return { lesson: lessons[currentIdx + 1]!, unlocked: true };
  }
  return null;
}

export interface LessonPanelProps {
  lessons: Lesson[];
  active: string | null;
  stepIdx: number;
  onSelect: (lessonId: string) => void;
  onNext: (nextStepIdx: number) => void;
  onBack: (previousStepIdx: number) => void;
  progress?: Progress;
  onQuizAnswer?: (check: QuizCheck, answerIndex: number) => void;
  /** Fires when the student submits a numeric answer (NaN-guarded upstream). */
  onNumericAnswer?: (check: NumericCheck, value: number) => void;
  /** Live scene snapshot. When provided, scene-based checks (place-count,
   *  chain-closed, area-gt) gate progression instead of being ignored. */
  snap?: SceneSnap;
  /** When true, renders inside an existing drawer without a nested <aside> or duplicate heading. */
  embedded?: boolean;
  /** Ordered courses for the Courses tab; empty/undefined hides the tab. */
  playlists?: Playlist[];
  /** Progress for every lesson — courses unlock-gating reads this. */
  progressAll?: Record<string, Progress>;
  /** True when the active lesson is a randomized template (shows "New numbers"). */
  showReroll?: boolean;
  /** Re-rolls the template variables for the active lesson. */
  onReroll?: () => void;
  /** Renders the step's solution scene as a ghost overlay (null clears).
   *  Returns false when the engine could not render it (e.g. the 2D
   *  fallback has no ghost overlay) so the ladder doesn't claim success. */
  onShowSolution?: (json: string | null) => boolean | void;
  /** Fires whenever the student reveals a hint or a solution ghost. */
  onHintUsed?: () => void;
  /** Lessons/Courses tab. Uncontrolled unless `view` is given: the lab
   *  owns it because closing its drawer unmounts this panel, which would
   *  otherwise reset the tab to "lessons" every time it reopens. */
  view?: LessonPanelView;
  onViewChange?: (view: LessonPanelView) => void;
  /** Difficulty level filter. Uncontrolled unless `levelMode` is given: the
   *  lab owns it because closing its drawer unmounts this panel, which would
   *  otherwise reset the filter to "both" every time it reopens. */
  levelMode?: LessonLevelMode;
  onLevelModeChange?: (levelMode: LessonLevelMode) => void;
}

function LessonPanel({
  lessons,
  active,
  stepIdx,
  onSelect,
  onNext,
  onBack,
  progress,
  onQuizAnswer,
  onNumericAnswer,
  snap,
  embedded = false,
  playlists,
  progressAll,
  showReroll = false,
  onReroll,
  onShowSolution,
  onHintUsed,
  view: viewProp,
  onViewChange,
  levelMode: levelModeProp,
  onLevelModeChange,
}: LessonPanelProps) {
  const lesson = lessons.find(({ id }) => id === active);
  const [ownLevelMode, setOwnLevelMode] = useState<LessonLevelMode>("both");
  const levelMode = levelModeProp ?? ownLevelMode;
  const setLevelMode = (next: LessonLevelMode) => {
    if (levelModeProp === undefined) setOwnLevelMode(next);
    onLevelModeChange?.(next);
  };
  const [ownView, setOwnView] = useState<LessonPanelView>("lessons");
  const view = viewProp ?? ownView;
  const setView = onViewChange ?? setOwnView;
  const [completedQuizKey, setCompletedQuizKey] = useState<string | null>(null);
  const [completedNumericKey, setCompletedNumericKey] = useState<string | null>(
    null,
  );
  const [quizRun, setQuizRun] = useState(0);
  // ---- hint ladder (#9): fails → hint → solution ghost ----
  const [fails, setFails] = useState(0);
  const [hintRevealed, setHintRevealed] = useState(false);
  const [ghostOn, setGhostOn] = useState(false);
  const ghostRef = useRef(false);
  const hintTextRef = useRef<HTMLParagraphElement>(null);
  const stepHeadingRef = useRef<HTMLHeadingElement>(null);
  const backBtnRef = useRef<HTMLButtonElement>(null);
  const nextBtnRef = useRef<HTMLButtonElement>(null);
  const allLessonsBtnRef = useRef<HTMLButtonElement>(null);
  const returnLessonIdRef = useRef<string | null>(null);
  const returnLessonBtnRef = useRef<HTMLButtonElement>(null);
  const lessonBtnMapRef = useRef(new Map<string, HTMLButtonElement>());
  const activeLessonBtnRef = useRef<HTMLButtonElement | null>(null);
  const firstLessonBtnRef = useRef<HTMLButtonElement | null>(null);
  const requestFocus = useFocusTransition();
  const { announce } = useStatusAnnouncer();
  const visibleStepIndexes = lesson
    ? getVisibleStepIndexes(lesson, levelMode)
    : [];
  const activeStepPosition = visibleStepIndexes.indexOf(stepIdx);
  const step = activeStepPosition >= 0 ? lesson?.steps[stepIdx] : undefined;
  const nextStepIdx =
    activeStepPosition >= 0
      ? visibleStepIndexes[activeStepPosition + 1]
      : undefined;
  const previousStepIdx =
    activeStepPosition >= 0
      ? visibleStepIndexes[activeStepPosition - 1]
      : undefined;
  const quizCheck = step?.checks.find((check) => check.kind === "quiz");
  const numericCheck = step?.checks.find(
    (check): check is NumericCheck => check.kind === "numeric",
  );
  const maxResumeStepIdx = Math.max((lesson?.steps.length ?? 1) - 1, 0);
  const resumeStepIdx = Math.min(
    Math.max(Math.floor(progress?.stepIdx ?? 0), 0),
    maxResumeStepIdx,
  );
  const scorePercent = Math.round(
    Math.max(0, Math.min(1, progress?.score ?? 0)) * 100,
  );
  const quizKey =
    quizCheck?.kind === "quiz"
      ? `${active ?? ""}:${step?.id ?? ""}:${quizCheck.question}`
      : null;
  const numericKey =
    numericCheck?.kind === "numeric"
      ? `${active ?? ""}:${step?.id ?? ""}:${numericCheck.question}`
      : null;
  const firstVisibleStepIdx = visibleStepIndexes[0];

  useEffect(() => {
    if (!lesson || firstVisibleStepIdx === undefined || activeStepPosition >= 0)
      return;

    if (firstVisibleStepIdx > stepIdx) onNext(firstVisibleStepIdx);
    else onBack(firstVisibleStepIdx);
  }, [
    activeStepPosition,
    firstVisibleStepIdx,
    lesson,
    onBack,
    onNext,
    stepIdx,
  ]);

  useEffect(() => {
    setCompletedQuizKey(null);
    setCompletedNumericKey(null);
    setFails(0);
    setHintRevealed(false);
    setGhostOn(false);
  }, [active, stepIdx, step?.id, quizCheck?.question, quizRun]);

  useEffect(() => {
    ghostRef.current = ghostOn;
  }, [ghostOn]);

  // Ghost overlay cleanup: leaving a step (or the lesson) that had the
  // solution ghost showing clears it in the engine.
  useEffect(() => {
    return () => {
      if (ghostRef.current) {
        ghostRef.current = false;
        onShowSolution?.(null);
      }
    };
  }, [active, stepIdx, step?.id, onShowSolution]);

  // A wrong attempt reveals the hint, so it is a hint used exactly as if
  // "Show hint" was pressed — and like it, counted once per step. Only when
  // the step has one: the ladder shows nothing otherwise.
  const countRevealedHint = (): void => {
    if (!step?.hint || hintRevealed) return;
    setHintRevealed(true);
    onHintUsed?.();
  };

  const handleQuizAnswer = (answerIndex: number) => {
    if (quizCheck?.kind !== "quiz") return;
    const correct = answerIndex === quizCheck.answer;
    setCompletedQuizKey(correct ? quizKey : null);
    if (!correct) {
      setFails((f) => f + 1);
      countRevealedHint();
    }
    onQuizAnswer?.(quizCheck, answerIndex);
  };

  const handleNumericAnswer = (value: number) => {
    if (numericCheck?.kind !== "numeric" || !Number.isFinite(value)) return;
    // Checks arrive instantiated (plain numbers); Number() only satisfies
    // the NumVal authoring type.
    const correct =
      Math.abs(value - Number(numericCheck.answer)) <=
      Number(numericCheck.tolerance);
    setCompletedNumericKey(correct ? numericKey : null);
    if (!correct) {
      setFails((f) => f + 1);
      countRevealedHint();
    }
    onNumericAnswer?.(numericCheck, value);
  };

  // Furthest step reached, so this step was completed on an earlier visit.
  // `done` is lesson-wide (lib/lessons/progress.ts) and says nothing about
  // the step itself.
  const isPreviouslyCompleted = !!progress && progress.stepIdx >= stepIdx;
  const quizComplete =
    (quizCheck?.kind === "quiz" && completedQuizKey === quizKey) ||
    isPreviouslyCompleted;
  const quizIncomplete = quizCheck?.kind === "quiz" && !quizComplete;
  const numericComplete =
    (numericCheck?.kind === "numeric" && completedNumericKey === numericKey) ||
    isPreviouslyCompleted;
  const numericIncomplete =
    numericCheck?.kind === "numeric" && !numericComplete;

  // Scene checks are evaluated against the live scene. Without a snapshot
  // (e.g. the standalone physics/chemistry labs) they can't be verified, so
  // they're treated as satisfied rather than silently blocking the student.
  // quiz/numeric are excluded: they're answered in their own cards, not by
  // placing objects.
  const sceneChecks = (step?.checks ?? []).filter(
    (c) => c.kind !== "quiz" && c.kind !== "numeric",
  );
  const checkStatus = sceneChecks.map((check) => ({
    check,
    label: describeCheck(check),
    passed: snap ? evalCheck(check, snap) : true,
  }));
  const sceneIncomplete = checkStatus.some((c) => !c.passed);
  const stepBlocked = quizIncomplete || numericIncomplete || sceneIncomplete;
  const isFinalStepComplete = Boolean(
    lesson && step && nextStepIdx === undefined && !stepBlocked,
  );
  const filteredLessons = lessons.filter((entry) =>
    matchesLevelMode(entry, levelMode),
  );
  const visiblePlaylists = (playlists ?? [])
    .map((playlist) => {
      const entries = playlist.lessonIds.flatMap((id, index) => {
        const entry = lessons.find(({ id: lid }) => lid === id);
        if (!entry || !matchesLevelMode(entry, levelMode)) return [];
        return [{ id, entry, index }];
      });
      return { playlist, entries };
    })
    .filter(({ entries }) => entries.length > 0);
  const nextLessonCandidate =
    lesson && isFinalStepComplete
      ? getNextLessonCandidate(
          lesson,
          filteredLessons,
          playlists,
          progressAll,
          view,
        )
      : null;
  const totalVisibleSteps = visibleStepIndexes.length;
  const activeStepNumber =
    activeStepPosition >= 0 ? activeStepPosition + 1 : stepIdx + 1;
  const resumeVisiblePosition = visibleStepIndexes.indexOf(resumeStepIdx);
  const progressLabel = progress?.done
    ? "Completed"
    : totalVisibleSteps === 0
      ? "0 steps at this level"
      : resumeVisiblePosition >= 0 && resumeStepIdx !== stepIdx
        ? `Resume · Step ${resumeVisiblePosition + 1}`
        : `Step ${activeStepNumber} of ${totalVisibleSteps}`;
  const hasIntroSteps = lesson?.steps.some((s) => s.level === "intro") ?? false;
  const hasAdvancedSteps =
    lesson?.steps.some((s) => s.level === "advanced") ?? false;
  const availableLevel: LessonLevelMode | null =
    hasIntroSteps && !hasAdvancedSteps
      ? "intro"
      : !hasIntroSteps && hasAdvancedSteps
        ? "advanced"
        : hasIntroSteps && hasAdvancedSteps
          ? "both"
          : null;
  const completionScorePercent = progress ? scorePercent : 100;
  const prevFinalStepCompleteRef = useRef(isFinalStepComplete);

  useEffect(() => {
    if (isFinalStepComplete && !prevFinalStepCompleteRef.current && lesson) {
      announce(
        `${lesson.title} complete. Score: ${completionScorePercent}%.`,
        "polite",
      );
    }
    prevFinalStepCompleteRef.current = isFinalStepComplete;
  }, [announce, completionScorePercent, isFinalStepComplete, lesson]);

  const primeLessonListRefs = (targetLessonId: string): void => {
    activeLessonBtnRef.current =
      lessonBtnMapRef.current.get(targetLessonId) ?? null;
    firstLessonBtnRef.current = null;
    for (const el of lessonBtnMapRef.current.values()) {
      if (el.isConnected && !el.disabled) {
        firstLessonBtnRef.current = el;
        break;
      }
    }
  };

  const resetQuiz = () => {
    setCompletedQuizKey(null);
    setCompletedNumericKey(null);
    setQuizRun((run) => run + 1);
  };

  // Hint ladder: prompt always visible; hint text unlocks on demand or
  // automatically after the first failed attempt; the solution ghost unlocks
  // after a failed attempt (or after the hint was revealed).
  const hintShown = hintRevealed || fails >= 1;
  const ghostAvailable = fails >= 1 || hintRevealed;
  const hasVars = !!lesson?.vars && Object.keys(lesson.vars).length > 0;
  const focusedEmbedded = embedded && Boolean(lesson);
  const showBrowseView = !focusedEmbedded;

  const bindLessonBtnRef =
    (id: string) =>
    (el: HTMLButtonElement | null): void => {
      if (el) lessonBtnMapRef.current.set(id, el);
      else lessonBtnMapRef.current.delete(id);
      if (el && id === returnLessonIdRef.current) {
        returnLessonBtnRef.current = el;
      } else if (!el && id === returnLessonIdRef.current) {
        returnLessonBtnRef.current = null;
      }
    };

  const handleSelectLesson = (id: string) => {
    if (embedded && id !== active) {
      requestFocus([stepHeadingRef, allLessonsBtnRef]);
    }
    onSelect(id);
  };

  const handleBackToLessons = () => {
    if (!lesson) return;
    if (embedded) {
      returnLessonIdRef.current = lesson.id;
      requestFocus(returnLessonBtnRef);
    } else {
      primeLessonListRefs(lesson.id);
      requestFocus([
        activeLessonBtnRef,
        firstLessonBtnRef,
        stepHeadingRef,
        backBtnRef,
      ]);
    }
    resetQuiz();
    onSelect(lesson.id);
  };

  const Container = embedded ? "div" : "aside";
  const containerProps = embedded
    ? { className: "lesson-panel" }
    : { className: "hint lesson-panel", "aria-label": "Lessons" };

  return (
    <Container {...containerProps}>
      {!embedded && <h2>LESSONS</h2>}

      {focusedEmbedded && lesson && (
        <div className="lesson-panel__active-top">
          <div className="lesson-panel__active-bar">
            <Button
              ref={allLessonsBtnRef}
              variant="secondary"
              className="lesson-panel__all-btn"
              onClick={handleBackToLessons}
            >
              <ArrowLeftIcon size={13} />
              <span>All lessons</span>
            </Button>
            <span
              role="progressbar"
              aria-label="Lesson score"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={scorePercent}
              className="lesson-panel__ring"
              style={{
                background: `conic-gradient(var(--color-good) ${scorePercent}%, var(--color-rule) 0)`,
              }}
            >
              <span className="lesson-panel__ring-inner">{scorePercent}%</span>
            </span>
          </div>
          <div className="lesson-panel__active-head">
            <h3 className="lesson-panel__active-title">{lesson.title}</h3>
            <span className="lesson-panel__level-badge">{lesson.level}</span>
            {showReroll && hasVars && (
              <Button
                variant="compact"
                className="lesson-panel__reroll-btn"
                onClick={onReroll}
              >
                New numbers
              </Button>
            )}
          </div>
        </div>
      )}

      {showBrowseView && (
        <>
          <div className="lesson-panel__seg">
            <SegmentedControl
              label="Lesson level mode"
              value={levelMode}
              onChange={setLevelMode}
              options={[
                { id: "intro", label: "Easy" },
                { id: "advanced", label: "Advanced" },
                { id: "both", label: "Both" },
              ]}
            />
          </div>
          {playlists && playlists.length > 0 && (
            <div className="lesson-panel__seg">
              <SegmentedControl
                label="Browse mode"
                value={view}
                onChange={setView}
                options={[
                  { id: "lessons", label: "Lessons" },
                  { id: "courses", label: "Courses" },
                ]}
              />
            </div>
          )}
          {showReroll && hasVars && (
            <div className="lesson-panel__seg">
              <Button variant="secondary" onClick={onReroll}>
                New numbers
              </Button>
            </div>
          )}
          {lesson && progress && (
            <div className="lesson-panel__progress">
              <span className="m-sub">
                {progress.done ? (
                  <>
                    Completed · <strong>{lesson.title}</strong>
                  </>
                ) : (
                  progressLabel
                )}
              </span>
              <span
                role="progressbar"
                aria-label="Lesson score"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={scorePercent}
                className="lesson-panel__ring"
                style={{
                  background: `conic-gradient(var(--color-good) ${scorePercent}%, var(--color-rule) 0)`,
                }}
              >
                <span className="lesson-panel__ring-inner">
                  {scorePercent}%
                </span>
              </span>
            </div>
          )}
          {view === "lessons" ? (
            <nav aria-label="Lesson list">
              {levelMode !== "both" && (
                <p
                  className="m-sub lesson-panel__filter-count"
                  aria-live="polite"
                >
                  Showing {filteredLessons.length} {levelModeLabel(levelMode)}{" "}
                  {filteredLessons.length === 1 ? "lesson" : "lessons"}
                </p>
              )}
              {filteredLessons.length > 0 ? (
                <AnimatedList>
                  {filteredLessons.map(({ id, title, level }) => (
                    <Button
                      key={id}
                      ref={bindLessonBtnRef(id)}
                      variant="compact"
                      active={active === id}
                      aria-pressed={active === id}
                      onClick={() => handleSelectLesson(id)}
                    >
                      {title} · {LEVEL_LABELS[level]}
                    </Button>
                  ))}
                </AnimatedList>
              ) : (
                levelMode !== "both" && (
                  <div className="lesson-recovery" role="status">
                    <p className="m-sub lesson-recovery__text">
                      No {levelModeLabel(levelMode)} lessons match this filter.
                    </p>
                    <div className="lesson-recovery__actions">
                      <Button
                        variant="primary"
                        onClick={() => setLevelMode("both")}
                      >
                        Switch to Both
                      </Button>
                    </div>
                  </div>
                )
              )}
            </nav>
          ) : (
            <div className="lesson-playlists">
              {levelMode !== "both" && (
                <p
                  className="m-sub lesson-panel__filter-count"
                  aria-live="polite"
                >
                  Showing {visiblePlaylists.length} {levelModeLabel(levelMode)}{" "}
                  {visiblePlaylists.length === 1 ? "course" : "courses"}
                </p>
              )}
              {visiblePlaylists.length > 0
                ? visiblePlaylists.map(({ playlist, entries }) => {
                    const unlockedUpTo = firstLockedIndex(
                      playlist,
                      lessons,
                      progressAll ?? {},
                    );
                    const complete = isPlaylistComplete(
                      playlist,
                      lessons,
                      progressAll ?? {},
                    );
                    return (
                      <section
                        key={playlist.id}
                        className="lesson-playlist"
                        aria-label={playlist.title}
                      >
                        <h3 className="solid-math__h lesson-playlist__title">
                          {playlist.title}
                          {complete && (
                            <span className="lesson-playlist__badge">
                              <CheckIcon size={13} aria-hidden="true" />
                              <span className="sr-only">Course complete</span>
                            </span>
                          )}
                        </h3>
                        <ol className="lesson-playlist__list">
                          {entries.map(({ id, entry, index }) => {
                            const locked = index >= unlockedUpTo;
                            const done = progressAll?.[id]?.done === true;
                            return (
                              <li key={id}>
                                <Button
                                  ref={bindLessonBtnRef(id)}
                                  variant="compact"
                                  active={active === id}
                                  aria-pressed={active === id}
                                  disabled={locked}
                                  title={
                                    locked
                                      ? "Finish the previous lesson to unlock"
                                      : undefined
                                  }
                                  onClick={() => handleSelectLesson(id)}
                                >
                                  {done ? "✓ " : ""}
                                  {entry.title}
                                  {locked ? " · locked" : ""}
                                </Button>
                              </li>
                            );
                          })}
                        </ol>
                      </section>
                    );
                  })
                : levelMode !== "both" && (
                    <div className="lesson-recovery" role="status">
                      <p className="m-sub lesson-recovery__text">
                        No {levelModeLabel(levelMode)} courses match this
                        filter.
                      </p>
                      <div className="lesson-recovery__actions">
                        <Button
                          variant="primary"
                          onClick={() => setLevelMode("both")}
                        >
                          Switch to Both
                        </Button>
                      </div>
                    </div>
                  )}
            </div>
          )}
        </>
      )}

      {/* Persistent live region mounted before text updates */}
      <div aria-live="polite" aria-atomic="true" className="sr-only">
        {step ? `Step ${activeStepPosition + 1}: ${step.title}` : ""}
      </div>

      {!lesson && (
        <p className="m-sub lesson-panel__empty">
          Choose a lesson above to start a guided exercise.
        </p>
      )}

      {lesson && (
        <>
          <h3 className="solid-math__h lesson-panel__h">Objectives</h3>
          <ul className="m-sub lesson-panel__objectives">
            {lesson.objectives.map((objective, index) => (
              <li key={`${objective}-${index}`}>{objective}</li>
            ))}
          </ul>

          {visibleStepIndexes.length === 0 &&
            (lesson.steps.length === 0 ? (
              <p className="m-sub" role="status">
                No steps are available for this lesson at the selected level.
              </p>
            ) : (
              <section
                className="lesson-recovery"
                role="status"
                aria-label="No matching steps"
              >
                <p className="lesson-recovery__text">
                  {availableLevel === "intro" || availableLevel === "advanced"
                    ? `${lesson.title} only has ${levelModeLabel(availableLevel)} steps.`
                    : `${lesson.title} has no steps at the ${levelModeLabel(levelMode)} level.`}
                </p>
                <div className="lesson-recovery__actions">
                  <Button
                    variant="primary"
                    onClick={() => setLevelMode("both")}
                  >
                    Switch to Both
                  </Button>
                  {(availableLevel === "intro" ||
                    availableLevel === "advanced") && (
                    <Button
                      variant="secondary"
                      onClick={() => setLevelMode(availableLevel)}
                    >
                      Show {levelModeLabel(availableLevel)} steps
                    </Button>
                  )}
                </div>
              </section>
            ))}

          {step && (
            <>
              <div>
                <h3
                  ref={stepHeadingRef}
                  tabIndex={-1}
                  className="solid-math__h lesson-panel__h"
                >
                  Step {activeStepPosition + 1} of {visibleStepIndexes.length}
                </h3>
                <p className="lesson-panel__step-title">{step.title}</p>
              </div>
              <p className="lesson-panel__prompt lesson-panel__text">
                {step.prompt}
              </p>
              {step.hint && !hintShown && (
                <Button
                  variant="secondary"
                  className="lesson-panel__ladder-btn"
                  onClick={() => {
                    requestFocus(hintTextRef);
                    setHintRevealed(true);
                    onHintUsed?.();
                    if (step.hint) announce(`Hint: ${step.hint}`, "polite");
                  }}
                >
                  Show hint
                </Button>
              )}
              {step.hint && hintShown && (
                <p
                  ref={hintTextRef}
                  tabIndex={-1}
                  className="m-sub lesson-panel__text"
                >
                  Hint: {step.hint}
                </p>
              )}
              {step.solution && ghostAvailable && (
                <Button
                  variant="secondary"
                  className="lesson-panel__ladder-btn"
                  aria-pressed={ghostOn}
                  onClick={() => {
                    if (ghostOn) {
                      ghostRef.current = false;
                      onShowSolution?.(null);
                      setGhostOn(false);
                      announce("Solution guide hidden.", "polite");
                      return;
                    }
                    const accepted = onShowSolution?.(
                      JSON.stringify(step.solution),
                    );
                    if (accepted === false) return;
                    ghostRef.current = true;
                    setGhostOn(true);
                    onHintUsed?.();
                    announce("Solution guide showing.", "polite");
                  }}
                >
                  {ghostOn ? "Hide guide" : "Show me"}
                </Button>
              )}
              {checkStatus.length > 0 && (
                <ul
                  className="m-sub lesson-checks"
                  aria-label="Step requirements"
                >
                  {checkStatus.map(({ check, label, passed }, index) => (
                    <li
                      key={`${check.kind}-${index}`}
                      className={
                        "lesson-checks__item" + (passed ? " is-passed" : "")
                      }
                    >
                      <span className="lesson-checks__icon" aria-hidden="true">
                        {passed ? <CheckIcon size={13} /> : "○"}
                      </span>
                      <span>
                        <span className="sr-only">
                          {passed ? "Done: " : "Not done: "}
                        </span>
                        {label}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {quizCheck?.kind === "quiz" && (
                <QuizCard
                  key={`${active}:${step.id}:${quizCheck.question}:${quizRun}`}
                  question={quizCheck.question}
                  options={quizCheck.options}
                  answerIndex={quizCheck.answer}
                  hint={step.hint}
                  onAnswer={handleQuizAnswer}
                />
              )}
              {numericCheck?.kind === "numeric" && (
                <NumericCard
                  key={`${active}:${step.id}:${numericCheck.question}:${quizRun}`}
                  question={numericCheck.question}
                  answer={Number(numericCheck.answer)}
                  tolerance={Number(numericCheck.tolerance)}
                  hint={step.hint}
                  onAnswer={handleNumericAnswer}
                />
              )}
            </>
          )}

          {!(visibleStepIndexes.length === 0 && lesson.steps.length > 0) &&
            (!isFinalStepComplete || previousStepIdx !== undefined) && (
              <div className="tool-row lesson-panel__nav">
                <Button
                  ref={backBtnRef}
                  variant="secondary"
                  disabled={previousStepIdx === undefined}
                  onClick={() => {
                    if (previousStepIdx === undefined) return;
                    requestFocus([nextBtnRef, stepHeadingRef]);
                    resetQuiz();
                    onBack(previousStepIdx);
                  }}
                >
                  Back
                </Button>
                {!isFinalStepComplete && (
                  <Button
                    ref={nextBtnRef}
                    variant="primary"
                    disabled={nextStepIdx === undefined || stepBlocked}
                    aria-describedby={
                      nextStepIdx !== undefined && stepBlocked
                        ? "next-blocked"
                        : undefined
                    }
                    onClick={() => {
                      if (nextStepIdx === undefined) return;
                      requestFocus([stepHeadingRef, backBtnRef]);
                      resetQuiz();
                      onNext(nextStepIdx);
                    }}
                  >
                    Next
                  </Button>
                )}
              </div>
            )}
          {isFinalStepComplete && lesson && (
            <section
              className="lesson-complete"
              aria-label={`${lesson.title} complete`}
            >
              <div className="lesson-complete__head">
                <div className="lesson-complete__title-wrap">
                  <span className="lesson-complete__badge" aria-hidden="true">
                    <CheckIcon size={13} aria-hidden="true" />
                  </span>
                  <p className="lesson-complete__title">
                    {lesson.title} complete
                  </p>
                </div>
                <span
                  role="progressbar"
                  aria-label="Lesson completion score"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={completionScorePercent}
                  className="lesson-panel__ring"
                  style={{
                    background: `conic-gradient(var(--color-good) ${completionScorePercent}%, var(--color-rule) 0)`,
                  }}
                >
                  <span className="lesson-panel__ring-inner">
                    {completionScorePercent}%
                  </span>
                </span>
              </div>
              <div className="lesson-complete__actions">
                {nextLessonCandidate && (
                  <Button
                    variant="primary"
                    disabled={!nextLessonCandidate.unlocked}
                    title={
                      nextLessonCandidate.unlocked
                        ? undefined
                        : "Finish the previous lesson to unlock"
                    }
                    onClick={() => {
                      if (!nextLessonCandidate.unlocked) return;
                      primeLessonListRefs(nextLessonCandidate.lesson.id);
                      requestFocus([
                        stepHeadingRef,
                        backBtnRef,
                        activeLessonBtnRef,
                        firstLessonBtnRef,
                      ]);
                      resetQuiz();
                      onSelect(nextLessonCandidate.lesson.id);
                    }}
                  >
                    Next lesson: {nextLessonCandidate.lesson.title}
                  </Button>
                )}
                <Button variant="secondary" onClick={handleBackToLessons}>
                  Back to lessons
                </Button>
              </div>
            </section>
          )}
          {nextStepIdx !== undefined && stepBlocked && (
            <p
              id="next-blocked"
              className="m-sub lesson-panel__blocked"
              role="status"
            >
              {sceneIncomplete
                ? "Finish the step requirements above to continue."
                : "Answer the question correctly to continue."}
            </p>
          )}
        </>
      )}
    </Container>
  );
}

export default memo(LessonPanel);
