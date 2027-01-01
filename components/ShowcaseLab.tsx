"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { AnimatePresence, useReducedMotion } from "motion/react";
import {
  HandLabEngine,
  SHAPES,
  initialUiState,
  type ClipAxis,
  type HudNodes,
  type LabEngine,
  type SceneObjectSummary,
  type ShapeName,
  type StudioMaterial,
  type UiState,
} from "../lib/engine";
import SceneController from "./SceneController";
import SolidMath, { mathIdFor, type StudioState } from "./SolidMath";
import { prefetchHandAssets } from "../lib/handAssets";
import { createWorkerTracker } from "../lib/handTracker";
import { isSoftwareWebGL } from "../lib/softwareGl";
import { clearToast, showToast as showToastEl } from "../lib/toast";
import {
  SHAPE_DEFS,
  spawnScaleFor,
  type ShapeDims,
} from "../lib/geometry/math";
import ThemeToggle from "./bits/ThemeToggle";
import { AccentSection } from "./bits/AccentPicker";
import ColorWell from "./bits/ColorWell";
import DrawerPanel from "./bits/DrawerPanel";
import PageShell from "./bits/PageShell";
import SegmentedControl from "./bits/SegmentedControl";
import DomainSwitcher from "./DomainSwitcher";
import LessonPanel, { type LessonPanelView } from "./LessonPanel";
import {
  CameraIcon,
  CrosshairIcon,
  DownloadIcon,
  FolderOpenIcon,
  GridIcon,
  HelpIcon,
  LessonsIcon,
  LineToolIcon,
  MathSigmaIcon,
  RotateCwIcon,
  SHAPE_LABELS,
  SaveIcon,
  SceneControlIcon,
  SettingsIcon,
  ShapeGlyph,
  ShapesIcon,
  UploadIcon,
} from "./icons";
import { LESSONS } from "../lib/lessons/lessons.geometry";
import { clearStep, loadProgress, saveStep } from "../lib/lessons/store";
import { addImportedLesson } from "../lib/lessons/validation";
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
import ClassCard from "./ClassCard";
import { useStatusAnnouncer } from "./LiveAnnouncer";
import { createSceneSync } from "../lib/sceneSync";
import { loadShortcutsEnabled, saveShortcutsEnabled } from "../lib/shortcuts";
import { useFocusTransition } from "../lib/useFocusTransition";

const FOUNDATIONS: ShapeName[] = [
  "cube",
  "prism",
  "sphere",
  "cylinder",
  "cone",
  "pyramid",
];

type DrawerId =
  "shapes" | "line" | "controls" | "settings" | "help" | "lessons";
type LabMode = "learn" | "studio";

const MODE_OPTIONS: readonly { id: LabMode; label: string }[] = [
  { id: "learn", label: "Simple · Learn" },
  { id: "studio", label: "Complex · Studio" },
];

const DEFAULT_STUDIO: StudioState = {
  wireframe: false,
  matMode: "standard",
  detail: 1,
  clipAxis: null,
  clipPos: 0,
};

const EMPTY_SCENE_OBJECTS: SceneObjectSummary[] = [];

const MOUSE_HINT_DISMISSED_KEY = "handlab.mouseHintDismissed.v1";

function loadMouseHintDismissed(): boolean {
  try {
    if (typeof localStorage !== "undefined") {
      return localStorage.getItem(MOUSE_HINT_DISMISSED_KEY) === "1";
    }
  } catch {
    /* private mode / sandboxed storage */
  }
  return false;
}

function saveMouseHintDismissed(): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(MOUSE_HINT_DISMISSED_KEY, "1");
    }
  } catch {
    /* private mode / sandboxed storage */
  }
}

function sliderTrackStyle(
  value: number,
  min: number,
  max: number,
): CSSProperties {
  const pct =
    max > min
      ? Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100))
      : 0;
  return { "--pct": `${pct.toFixed(1)}%` } as CSSProperties;
}

function defaultsFor(shape: ShapeName): ShapeDims {
  const mid = mathIdFor(shape);
  if (mid === "knot") return { a: 1 };
  return { ...SHAPE_DEFS[mid].defaults };
}

function isNarrowViewport(): boolean {
  return typeof window !== "undefined" && window.innerWidth <= 900;
}

function UnifiedLab() {
  const { announce } = useStatusAnnouncer();
  const announceRef = useRef(announce);
  announceRef.current = announce;
  const reduceMotion = useReducedMotion();
  const [narrow, setNarrow] = useState(() => isNarrowViewport());
  const [ui, setUi] = useState<UiState>(initialUiState);
  const [dims, setDims] = useState<ShapeDims>({
    ...SHAPE_DEFS.cylinder.defaults,
  });
  const [studio, setStudio] = useState(false);
  const [studioState, setStudioState] = useState<StudioState>(DEFAULT_STUDIO);
  const [shortcutsOn, setShortcutsOn] = useState(() => loadShortcutsEnabled());
  const [drawer, setDrawer] = useState<DrawerId | null>(null);
  const drawerRef = useRef<DrawerId | null>(drawer);
  drawerRef.current = drawer;
  // line-drawer chip states for the chain math label variants
  const [angleSumChip, setAngleSumChip] = useState(false);
  const [pythagChip, setPythagChip] = useState(false);
  // two-hand ruler chip + the student's real hand span used to calibrate it
  const [rulerChip, setRulerChip] = useState(false);
  const [spanCm, setSpanCm] = useState(18);
  const [mathOpen, setMathOpen] = useState(() => !isNarrowViewport());
  const [mathAutoFocus, setMathAutoFocus] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [hintDismissed, setHintDismissed] = useState(() =>
    loadMouseHintDismissed(),
  );
  const hintDismissedRef = useRef(hintDismissed);
  hintDismissedRef.current = hintDismissed;
  const initPlacedRef = useRef(false);
  const lastPlacedCountRef = useRef(0);
  const [is2D, setIs2D] = useState(false);
  const [fatal, setFatal] = useState<string | null>(null);
  const [engineRev, setEngineRev] = useState(0);
  const camLoadingAtRef = useRef(0);
  // ---- lessons: seed data, active lesson/step, persisted progress ----
  const [lessons, setLessons] = useState<Lesson[]>(LESSONS);
  const lessonsRef = useRef<Lesson[]>(LESSONS);
  const [lessonId, setLessonId] = useState<string | null>(null);
  const lessonIdRef = useRef<string | null>(lessonId);
  lessonIdRef.current = lessonId;
  const [lessonStep, setLessonStep] = useState(0);
  const [progressMap, setProgressMap] = useState<Record<string, Progress>>({});
  const lessonFileRef = useRef<HTMLInputElement>(null);
  const quizRef = useRef<Record<string, number>>({});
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
  // Lessons/Courses tab. The drawer unmounts LessonPanel whenever it closes,
  // so the tab lives here or it snaps back to "Lessons" on every reopen.
  const [lessonView, setLessonView] = useState<LessonPanelView>("lessons");
  const ghostFileRef = useRef<HTMLInputElement>(null);
  const [sceneTick, setSceneTick] = useState(0);
  const engineRef = useRef<LabEngine | null>(null);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const skelRef = useRef<HTMLCanvasElement>(null);
  const cursor2dRef = useRef<HTMLDivElement>(null);
  const toastRef = useRef<HTMLDivElement>(null);
  const drawerTriggerRefs = useRef<Record<DrawerId, HTMLButtonElement | null>>({
    shapes: null,
    line: null,
    controls: null,
    settings: null,
    help: null,
    lessons: null,
  });
  const mathTriggerRef = useRef<HTMLButtonElement | null>(null);
  const linePlaceShapeRef = useRef<HTMLButtonElement>(null);
  const requestFocus = useFocusTransition();
  const lastDrawerRef = useRef<DrawerId | null>(null);
  const dHandRef = useRef<HTMLSpanElement>(null);
  const tHandRef = useRef<HTMLSpanElement>(null);
  const tPinchRef = useRef<HTMLElement>(null);
  const tXyzRef = useRef<HTMLSpanElement>(null);
  const tCountRef = useRef<HTMLElement>(null);
  const tModelRef = useRef<HTMLSpanElement>(null);
  const tFpsRef = useRef<HTMLSpanElement>(null);
  const tDetectRef = useRef<HTMLSpanElement>(null);
  const tPrRef = useRef<HTMLSpanElement>(null);
  const tZRef = useRef<HTMLSpanElement>(null);
  const depthiRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 900px)");
    const sync = () => setNarrow(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  const showToast = useCallback((msg: string) => {
    showToastEl(toastRef.current, msg, 2600);
  }, []);

  const dismissHint = useCallback(() => {
    if (hintDismissedRef.current) return;
    hintDismissedRef.current = true;
    setHintDismissed(true);
    saveMouseHintDismissed();
  }, []);

  const handleWebcamAction = useCallback(() => {
    if (ui.cam === "loading") {
      // The label flips to "Cancel" the moment a start begins, so
      // the second click of a double-click cancelled its own start.
      if (performance.now() - camLoadingAtRef.current < 500) return;
      engineRef.current?.cancelWebcamLoad();
    } else {
      camLoadingAtRef.current = performance.now();
      void engineRef.current?.enableWebcam();
    }
  }, [ui.cam]);

  // ---- engine lifecycle (sandbox scene, hand tracking, lines, depth) ----
  useEffect(() => {
    if (
      !canvasRef.current ||
      !videoRef.current ||
      !skelRef.current ||
      !cursor2dRef.current ||
      !toastRef.current ||
      !dHandRef.current ||
      !tHandRef.current ||
      !tPinchRef.current ||
      !tXyzRef.current ||
      !tCountRef.current ||
      !tModelRef.current ||
      !tFpsRef.current ||
      !tDetectRef.current ||
      !tPrRef.current ||
      !tZRef.current ||
      !depthiRef.current
    )
      return;
    const toastEl = toastRef.current;
    const hud: HudNodes = {
      "d-hand": dHandRef.current,
      "t-hand": tHandRef.current,
      "t-pinch": tPinchRef.current,
      "t-xyz": tXyzRef.current,
      "t-count": tCountRef.current,
      "t-model": tModelRef.current,
      "t-fps": tFpsRef.current,
      "t-detect": tDetectRef.current,
      "t-pr": tPrRef.current,
      "t-z": tZRef.current,
      depthi: depthiRef.current,
    };
    let engine: LabEngine | null = null;
    let disposed = false;
    const sceneSync = createSceneSync(() => setSceneTick((t) => t + 1));
    const opts = {
      canvas: canvasRef.current,
      video: videoRef.current,
      skel: skelRef.current,
      cursor2d: cursor2dRef.current,
      toast: toastEl,
      hud,
      emit: setUi,
      onCamLive: () => {
        if (isNarrowViewport()) {
          setDrawer(null);
          setMathOpen(false);
        }
        setPreviewOpen(true);
      },
      // A fatal engine (lost WebGL context) is replaced by the fatal view:
      // stop its loops and listeners now rather than at unmount.
      onFatal: (msg: string) => {
        engine?.dispose();
        engine = null;
        engineRef.current = null;
        setFatal(msg);
      },
      onScene: (): void => {
        if (initPlacedRef.current && !hintDismissedRef.current) {
          const nextCount = Number(tCountRef.current?.textContent ?? 0);
          if (nextCount > lastPlacedCountRef.current) {
            hintDismissedRef.current = true;
            setHintDismissed(true);
            saveMouseHintDismissed();
          }
          lastPlacedCountRef.current = nextCount;
        }
        if (lessonIdRef.current || drawerRef.current === "controls") {
          sceneSync();
        }
      },
      onAnnounce: (msg: string, politeness?: "polite" | "assertive") => {
        announceRef.current(msg, politeness);
      },
      // Worker-backed MediaPipe: inference off the main thread. The engines
      // fall back to inline detection when the worker path is unavailable.
      trackerFactory: () => createWorkerTracker(),
      shortcutsEnabled: loadShortcutsEnabled(),
    };
    const finishInit = (readyEngine: LabEngine): void => {
      if (disposed) {
        readyEngine.dispose();
        return;
      }
      engine = readyEngine;
      engineRef.current = readyEngine;
      setEngineRev((r) => r + 1);
      // Showcase first paint: closer camera + hero solid at the centre.
      readyEngine.setCameraDistance?.(5.8);
      readyEngine.setShape("cylinder");
      if (readyEngine.exportScene().objects.length === 0) {
        readyEngine.placeCenter();
      }
      lastPlacedCountRef.current = Number(tCountRef.current?.textContent ?? 0);
      initPlacedRef.current = true;
    };

    const loadFallback = async (webglErr?: unknown): Promise<void> => {
      let fallbackEngine: LabEngine | null = null;
      try {
        const { HandLabFallbackEngine: Fallback } =
          await import("../lib/fallback2d");
        if (disposed) return;
        fallbackEngine = new Fallback(opts);
        if (disposed) {
          fallbackEngine.dispose();
          return;
        }
        setIs2D(true);
      } catch (err2) {
        if (disposed) return;
        if (webglErr !== undefined) console.error(webglErr);
        setFatal(err2 instanceof Error ? err2.message : String(err2));
        return;
      }
      finishInit(fallbackEngine);
    };

    if (isSoftwareWebGL()) {
      void loadFallback();
    } else {
      let webglEngine: LabEngine | null = null;
      try {
        webglEngine = new HandLabEngine(opts);
      } catch (webglErr) {
        void loadFallback(webglErr);
      }
      if (webglEngine) {
        finishInit(webglEngine);
      }
    }
    return () => {
      disposed = true;
      clearToast(toastEl);
      sceneSync.dispose();
      engine?.dispose();
      engineRef.current = null;
    };
  }, []);

  // Sync lifted Studio inspection state to both WebGL and Rust/WASM 3D engines.
  // Split per field so dragging the slice slider only calls setClip while
  // unrelated setters stay idle, and engineRev still pushes all values to new
  // engine instances after initialization or fallback switching.
  useEffect(() => {
    engineRef.current?.setWireframe?.(studioState.wireframe);
  }, [studioState.wireframe, engineRev]);

  useEffect(() => {
    engineRef.current?.setMaterialMode?.(studioState.matMode);
  }, [studioState.matMode, engineRev]);

  useEffect(() => {
    engineRef.current?.setDetail?.(studioState.detail);
  }, [studioState.detail, engineRev]);

  useEffect(() => {
    engineRef.current?.setClip?.(studioState.clipAxis, studioState.clipPos);
  }, [studioState.clipAxis, studioState.clipPos, engineRev]);

  // Sync single-key shortcut preference with persisted storage and active engine.
  useEffect(() => {
    setShortcutsOn(loadShortcutsEnabled());
  }, []);

  useEffect(() => {
    engineRef.current?.setShortcutsEnabled(shortcutsOn);
  }, [shortcutsOn, engineRev]);

  const toggleShortcuts = useCallback(() => {
    setShortcutsOn((prev) => {
      const next = !prev;
      saveShortcutsEnabled(next);
      engineRef.current?.setShortcutsEnabled(next);
      return next;
    });
  }, []);

  // Lessons progress (handlab.progress.v1) — persisted in this browser only.
  useEffect(() => setProgressMap(loadProgress()), []);

  const camPrefetchStartedRef = useRef(false);
  const prefetchOnCamIntent = useCallback(() => {
    if (camPrefetchStartedRef.current) return;
    if (ui.cam !== "idle" || engineRev <= 0) return;
    camPrefetchStartedRef.current = true;
    prefetchHandAssets();
  }, [ui.cam, engineRev]);

  const setDim = useCallback((key: keyof ShapeDims, value: number) => {
    setDims((d) => ({ ...d, [key]: value }));
  }, []);

  const resetDims = useCallback(() => {
    setDims(defaultsFor(ui.shape));
  }, [ui.shape]);

  const setWireframe = useCallback((wireframe: boolean) => {
    setStudioState((s) => ({ ...s, wireframe }));
  }, []);
  const setMatMode = useCallback((matMode: StudioMaterial) => {
    setStudioState((s) => ({ ...s, matMode }));
  }, []);
  const setDetail = useCallback((detail: number) => {
    setStudioState((s) => ({ ...s, detail }));
  }, []);
  const setClipAxis = useCallback((clipAxis: ClipAxis) => {
    setStudioState((s) => ({ ...s, clipAxis }));
  }, []);
  const setClipPos = useCallback((clipPos: number) => {
    setStudioState((s) => ({ ...s, clipPos }));
  }, []);

  // Live spawn size (ratios vs defaults keep legacy mesh sizes at defaults).
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng?.setSpawnScale) return;
    const mid = mathIdFor(ui.shape);
    if (mid === "knot") {
      const k = dims.a ?? 1;
      eng.setSpawnScale(k, k, k);
      return;
    }
    const [x, y, z] = spawnScaleFor(mid, dims);
    eng.setSpawnScale(x, y, z);
  }, [ui.shape, dims, engineRev]);

  // Switching solids resets the math panel to that solid's reference dims.
  const shapeRef = useRef<ShapeName>(initialUiState.shape);
  useEffect(() => {
    if (shapeRef.current === ui.shape) return;
    shapeRef.current = ui.shape;
    setDims(defaultsFor(ui.shape));
  }, [ui.shape]);

  const closeDrawer = useCallback((restoreFocus = false) => {
    const prev = lastDrawerRef.current;
    setDrawer(null);
    if (restoreFocus && prev) {
      queueMicrotask(() => drawerTriggerRefs.current[prev]?.focus());
    }
  }, []);

  const closeMath = useCallback((restoreFocus = false) => {
    setMathOpen(false);
    if (restoreFocus) {
      queueMicrotask(() => mathTriggerRef.current?.focus());
    }
  }, []);

  const handleCloseMath = useCallback(() => {
    closeMath(true);
  }, [closeMath]);

  const toggleDrawer = useCallback((id: DrawerId) => {
    setDrawer((cur) => {
      const next = cur === id ? null : id;
      if (next) {
        lastDrawerRef.current = next;
        if (isNarrowViewport()) {
          setMathOpen(false);
          setPreviewOpen(false);
        }
      }
      return next;
    });
  }, []);

  const toggleMath = useCallback(() => {
    setMathAutoFocus(true);
    setMathOpen((cur) => {
      const next = !cur;
      if (next && isNarrowViewport()) {
        setDrawer(null);
        setPreviewOpen(false);
      }
      return next;
    });
  }, []);

  const togglePreview = useCallback(() => {
    setPreviewOpen((cur) => {
      const next = !cur;
      if (next && isNarrowViewport()) {
        setDrawer(null);
        setMathOpen(false);
      }
      return next;
    });
  }, []);

  const selectShape = useCallback(
    (s: ShapeName) => {
      engineRef.current?.setShape(s);
      closeDrawer(true);
    },
    [closeDrawer],
  );

  const setMode = useCallback(
    (next: LabMode) => {
      const isStudio = next === "studio";
      setStudio(isStudio);
      const activeDrawerId = lastDrawerRef.current;
      const activeDrawerEl = activeDrawerId
        ? document.getElementById(`sc-drawer-${activeDrawerId}`)
        : null;
      const fromInsideDrawer =
        !!activeDrawerEl && activeDrawerEl.contains(document.activeElement);
      closeDrawer(fromInsideDrawer);
      if (!isStudio) {
        setStudioState(DEFAULT_STUDIO);
      }
    },
    [closeDrawer],
  );

  const download = (name: string, url: string) => {
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const onPhoto = useCallback(() => {
    const url = engineRef.current?.exportPNG();
    if (url) download(`geometry-${Date.now()}.png`, url);
  }, []);

  const onExportFile = useCallback(() => {
    const data = engineRef.current?.exportScene();
    if (!data) return;
    const blob = new Blob([JSON.stringify(data, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    download(`handlab-scene-${Date.now()}.json`, url);
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }, []);

  const onImportFile = useCallback(
    async (f: File) => {
      try {
        const text = await f.text();
        const ok = engineRef.current?.importSceneJson(text);
        if (ok === false) {
          showToast("Invalid scene JSON file");
        }
      } catch {
        showToast("Could not read selected scene file");
      }
    },
    [showToast],
  );

  // ---- ghost overlay (#8): translucent target-scene diff in the viewport ----
  const onGhostImport = useCallback(
    async (f: File) => {
      try {
        const text = await f.text();
        const eng = engineRef.current;
        if (!eng || typeof eng.setGhostScene !== "function") {
          showToast("Ghost overlay needs the 3D engine");
          return;
        }
        eng.setGhostScene(text);
      } catch {
        showToast("Could not read ghost scene file");
      }
    },
    [showToast],
  );

  const onGhostClear = useCallback(() => {
    engineRef.current?.clearGhost?.();
  }, []);

  // ---- lessons: live scene snapshot + step flow handlers ----
  const engineSnap = useMemo<SceneSnap | undefined>(() => {
    void sceneTick;
    void engineRev;
    if (!lessonId) return undefined;
    const eng = engineRef.current;
    if (!eng) return undefined;
    return eng.exportCheckSnap({ ...quizRef.current });
  }, [lessonId, sceneTick, engineRev]);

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
    [showToast],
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
      setClassState(state);
      if (!lesson) {
        appliedClassRef.current = null;
        return;
      }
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
      setLessonId(lesson.id);
      setLessonStep(0);
    },
    [],
  );

  const handleClassLeft = useCallback(() => {
    appliedClassRef.current = null;
    setClassState(null);
    clearJoinState();
  }, []);

  const selectLesson = useCallback(
    (nextId: string) => {
      quizRef.current = {};
      if (lessonId === nextId) {
        setLessonId(null);
        setLessonStep(0);
        return;
      }
      setLessonId(nextId);
      const lesson = lessons.find(({ id }) => id === nextId);
      const last = Math.max((lesson?.steps.length ?? 1) - 1, 0);
      const stored = progressMap[nextId]?.stepIdx ?? 0;
      setLessonStep(Math.min(Math.max(Math.floor(stored), 0), last));
    },
    [lessonId, lessons, progressMap],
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
  // chain-closed, …) now record too. They never did, so "Measure & Close" and
  // the last step of "Estimate Then Verify" could not be completed at all.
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
      setSceneTick((t) => t + 1);
    },
    [lessonId],
  );

  const handleNumericAnswer = useCallback(
    (check: NumericCheck, value: number) => {
      quizRef.current[check.question] = value;
      setSceneTick((t) => t + 1);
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
    download(`handlab-lesson-${lesson.id}.json`, url);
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

  const shapes = useMemo(() => (studio ? [...SHAPES] : FOUNDATIONS), [studio]);

  const mid = mathIdFor(ui.shape);
  const shapeLabel = SHAPE_LABELS[ui.shape];
  const params = mid === "knot" ? [] : SHAPE_DEFS[mid].params;
  const paramDefault = (key: keyof ShapeDims): number =>
    mid === "knot" ? 1 : Number(SHAPE_DEFS[mid].defaults[key] ?? 0);

  const drawerMotion = narrow
    ? {
        initial: reduceMotion ? false : { opacity: 0, y: 12 },
        animate: { opacity: 1, y: 0 },
        exit: reduceMotion ? { opacity: 0 } : { opacity: 0, y: 12 },
        transition: {
          duration: reduceMotion ? 0 : 0.18,
          ease: [0.16, 1, 0.3, 1] as const,
        },
      }
    : {
        initial: reduceMotion ? false : { opacity: 0, x: -12, scale: 0.985 },
        animate: { opacity: 1, x: 0, scale: 1 },
        exit: reduceMotion
          ? { opacity: 0 }
          : { opacity: 0, x: -12, scale: 0.985 },
        transition: {
          duration: reduceMotion ? 0 : 0.18,
          ease: [0.16, 1, 0.3, 1] as const,
        },
      };

  const drawerClass = "sc-drawer" + (previewOpen ? " sc-drawer--compact" : "");

  const controlsOpen = drawer === "controls";
  const sceneObjects: SceneObjectSummary[] = useMemo(() => {
    void sceneTick;
    if (!controlsOpen || engineRev === 0) return EMPTY_SCENE_OBJECTS;
    return engineRef.current?.getSceneObjects() ?? EMPTY_SCENE_OBJECTS;
  }, [controlsOpen, engineRev, sceneTick]);

  const handleSelectObject = useCallback((idx: number | null) => {
    engineRef.current?.selectObjectByIndex(idx);
  }, []);
  const handleCycleSelection = useCallback((d: number) => {
    engineRef.current?.cycleSelection(d);
  }, []);
  const handleNudge = useCallback((dx: number, dy: number, dz: number) => {
    engineRef.current?.nudgeSelectedOrCursor(dx, dy, dz);
  }, []);
  const handleDeleteSelected = useCallback(() => {
    engineRef.current?.deleteSelected();
  }, []);
  const handlePlaceShape = useCallback(() => {
    dismissHint();
    engineRef.current?.placeCurrentShape();
  }, [dismissHint]);
  const handleDropLinePoint = useCallback(() => {
    engineRef.current?.dropLinePointAtCursor();
  }, []);
  const handleFinishLine = useCallback(() => {
    engineRef.current?.finishLine();
  }, []);
  const handleOrbit = useCallback((da: number, dp: number) => {
    engineRef.current?.orbitCameraBy(da, dp);
  }, []);
  const handleZoom = useCallback((d: number) => {
    engineRef.current?.zoomCameraBy(d);
  }, []);
  const handleResetView = useCallback(() => {
    engineRef.current?.resetCameraView();
  }, []);

  if (fatal) {
    return (
      <PageShell mainClassName="vr-fatal">
        <div role="alert">
          <h1>
            hand<span>lab</span>
          </h1>
          <p>{fatal}</p>
          <p>
            <button
              type="button"
              className="btn"
              onClick={() => window.location.reload()}
            >
              Retry
            </button>
          </p>
        </div>
      </PageShell>
    );
  }

  return (
    <PageShell
      rootClassName="sc-root"
      mainClassName="sc-main"
      banner={
        <div className="sc-top-stack">
          <header className="sc-header">
            <div className="sc-brand">
              <h1>
                handlab <span>· geometry</span>
              </h1>
              <i>interactive 3D geometry workbench</i>
              <div className="sc-domains">
                <DomainSwitcher active="geometry" />
              </div>
            </div>
            <div className="sc-mode-slot">
              <SegmentedControl
                className="sc-mode seg"
                label="Learning mode"
                value={studio ? "studio" : "learn"}
                onChange={setMode}
                options={MODE_OPTIONS}
              />
            </div>
            <div className="sc-header__actions">
              <button
                type="button"
                className="sc-btn"
                // Every handler below is a no-op until the engine exists (it is
                // built after a dynamic import), so an early click was dropped.
                disabled={engineRev === 0}
                onPointerEnter={prefetchOnCamIntent}
                onFocus={prefetchOnCamIntent}
                onTouchStart={prefetchOnCamIntent}
                onClick={handleWebcamAction}
              >
                {ui.cam === "live"
                  ? "Restart camera"
                  : ui.cam === "loading"
                    ? "Cancel"
                    : "Enable hand tracking"}
              </button>
              <button type="button" className="sc-btn ghost" onClick={onPhoto}>
                Export PNG
              </button>
            </div>
          </header>

          <div
            className="sc-status-wrap"
            role="region"
            aria-label="Hand status"
          >
            <div className="sc-status">
              <span hidden={ui.cam === "live"}>Mouse mode</span>
              <span
                id="d-hand"
                className="dot off"
                ref={dHandRef}
                hidden={ui.cam !== "live"}
              ></span>
              <span id="t-hand" ref={tHandRef} hidden={ui.cam !== "live"}>
                none
              </span>
              <span aria-hidden="true" hidden={ui.cam !== "live"}>
                ·
              </span>
              <span id="t-pinch" ref={tPinchRef} hidden={ui.cam !== "live"}>
                open
              </span>
              <span aria-hidden="true">·</span>
              <span>
                <b id="t-count" ref={tCountRef}>
                  0
                </b>{" "}
                placed
              </span>
              {is2D && (
                <>
                  <span aria-hidden="true">·</span>
                  <span
                    className="sc-fallback-badge"
                    title="Running in 2D / software fallback mode (hardware WebGL unavailable)"
                  >
                    <span
                      className="sc-fallback-badge__dot"
                      aria-hidden="true"
                    />
                    2D fallback
                  </span>
                </>
              )}
            </div>
          </div>

          {(!hintDismissed || ui.lineMode) && (
            <div className="sc-stage-cues">
              {ui.lineMode && (
                <div className="sc-line-pill" role="status" aria-live="polite">
                  <span className="sc-line-pill__dot" aria-hidden="true" />
                  <span>Line mode · On</span>
                  <button
                    type="button"
                    className="sc-line-pill__exit"
                    onClick={() => engineRef.current?.setLineMode(false)}
                  >
                    Exit
                  </button>
                </div>
              )}
              {!hintDismissed && (
                <div className="sc-hint-pill" data-purpose="first-run-hint">
                  <span>
                    Click canvas to place · Drag to move · Open Learn for guided
                    lessons
                  </span>
                  <button
                    type="button"
                    className="sc-hint-pill__close"
                    aria-label="Dismiss hint"
                    onClick={dismissHint}
                  >
                    ×
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      }
    >
      <div className="sc-stage">
        <canvas
          ref={canvasRef}
          id="scene"
          className="sc-canvas"
          tabIndex={0}
          role="application"
          aria-roledescription="3D workspace"
          aria-label="Interactive 3D hand-lab workspace"
          aria-describedby="scene-description"
          onPointerDown={(e) => e.currentTarget.focus({ preventScroll: true })}
        />
        <p id="scene-description" className="sr-only">
          Interactive 3D geometry workspace. Focus this canvas to place shapes
          or drop line points with Space, cycle placed solids with left and
          right brackets, move with Arrow keys and PageUp or PageDown, delete
          with Delete or Backspace, and orbit, zoom, or reset the camera with W,
          A, S, D, plus, minus, and 0. Single-pointer buttons are also available
          in the Scene controller drawer.
        </p>
        <div className="sc-grid-overlay" aria-hidden="true" />
      </div>
      <div id="cursor2d" ref={cursor2dRef}></div>

      <div className="sc-hud-body">
        <AnimatePresence mode="wait">
          {drawer === "shapes" && (
            <DrawerPanel
              key="drawer-shapes"
              id="sc-drawer-shapes"
              className={drawerClass}
              ariaLabel="Shape library"
              title={studio ? "Full library" : "Foundations"}
              onClose={() => closeDrawer(true)}
              motionProps={drawerMotion}
            >
              <div className="sc-shape-grid">
                {shapes.map((id) => (
                  <button
                    key={id}
                    type="button"
                    className={"sc-shape" + (ui.shape === id ? " on" : "")}
                    aria-pressed={ui.shape === id}
                    onClick={() => selectShape(id)}
                  >
                    <b className="sc-shape__title">
                      <ShapeGlyph shape={id} size={16} />
                      <span>{SHAPE_LABELS[id]}</span>
                    </b>
                  </button>
                ))}
              </div>
              <h3 className="solid-math__h">Color</h3>
              <ColorWell
                color={ui.color}
                onChange={(c) => engineRef.current?.setColor(c)}
              />
              <h3 className="solid-math__h">View</h3>
              <div className="sc-chips">
                <button
                  type="button"
                  className={"sc-chip" + (ui.spin ? " on" : "")}
                  aria-pressed={ui.spin}
                  onClick={() => engineRef.current?.toggleSpin()}
                >
                  <RotateCwIcon size={13} />
                  <span>Spin</span>
                </button>
                <button
                  type="button"
                  className={"sc-chip" + (ui.grid ? " on" : "")}
                  aria-pressed={ui.grid}
                  onClick={() => engineRef.current?.toggleGrid()}
                >
                  <GridIcon size={13} />
                  <span>Grid</span>
                </button>
                <button
                  type="button"
                  className="sc-chip"
                  onClick={() => engineRef.current?.recenter()}
                >
                  <CrosshairIcon size={13} />
                  <span>Recenter</span>
                </button>
              </div>
            </DrawerPanel>
          )}

          {drawer === "controls" && (
            <DrawerPanel
              key="drawer-controls"
              id="sc-drawer-controls"
              className={drawerClass}
              ariaLabel="Scene controller"
              title="Scene controller"
              onClose={() => closeDrawer(true)}
              motionProps={drawerMotion}
            >
              <SceneController
                variant="showcase"
                objects={sceneObjects}
                lineMode={ui.lineMode}
                shapeLabel={shapeLabel}
                onSelectObject={handleSelectObject}
                onCycleSelection={handleCycleSelection}
                onNudge={handleNudge}
                onDeleteSelected={handleDeleteSelected}
                onPlaceShape={handlePlaceShape}
                onDropLinePoint={handleDropLinePoint}
                onFinishLine={handleFinishLine}
                onOrbit={handleOrbit}
                onZoom={handleZoom}
                onResetView={handleResetView}
              />
            </DrawerPanel>
          )}

          {drawer === "settings" && (
            <DrawerPanel
              key="drawer-settings"
              id="sc-drawer-settings"
              className={drawerClass}
              ariaLabel="Settings and scene"
              title="Settings & scene"
              onClose={() => closeDrawer(true)}
              motionProps={drawerMotion}
            >
              <h3 className="solid-math__h">Display</h3>
              <ThemeToggle />
              <AccentSection headingLevel={3} />
              <h3 className="solid-math__h">Keyboard</h3>
              <div className="sc-chips">
                <button
                  type="button"
                  className={"sc-chip" + (shortcutsOn ? " on" : "")}
                  aria-pressed={shortcutsOn}
                  onClick={toggleShortcuts}
                >
                  Single-key shortcuts: {shortcutsOn ? "On" : "Off"}
                </button>
              </div>
              <p className="sc-note">
                {shortcutsOn
                  ? "Single-key shortcuts (1–9, Shift+1–5, L, P, R) work when the canvas has focus."
                  : "Single-key shortcuts are off. Use the toolbar and drawers instead."}
              </p>
              <h3 className="solid-math__h">Scene</h3>
              <div className="sc-chips">
                <button
                  type="button"
                  className="sc-chip"
                  onClick={() => engineRef.current?.saveToStorage()}
                >
                  <SaveIcon size={13} />
                  <span>Save</span>
                </button>
                <button
                  type="button"
                  className="sc-chip"
                  onClick={() => engineRef.current?.loadFromStorage()}
                >
                  <FolderOpenIcon size={13} />
                  <span>Load</span>
                </button>
                <button
                  type="button"
                  className="sc-chip"
                  onClick={onExportFile}
                >
                  <DownloadIcon size={13} />
                  <span>Export JSON</span>
                </button>
                <button
                  type="button"
                  className="sc-chip"
                  onClick={() => fileRef.current?.click()}
                >
                  <UploadIcon size={13} />
                  <span>Import JSON</span>
                </button>
              </div>
              <input
                ref={fileRef}
                type="file"
                accept="application/json,.json"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void onImportFile(f);
                  e.target.value = "";
                }}
              />
              <h3 className="solid-math__h">Ghost overlay</h3>
              <div className="sc-chips">
                <button
                  type="button"
                  className="sc-chip"
                  onClick={() => ghostFileRef.current?.click()}
                >
                  Import ghost
                </button>
                <button
                  type="button"
                  className="sc-chip"
                  onClick={onGhostClear}
                >
                  Clear ghost
                </button>
              </div>
              <p className="sc-note">
                Load a target scene as a translucent ghost to match — ghosts
                ignore checks, picking, and exports.
              </p>
              <input
                ref={ghostFileRef}
                type="file"
                accept="application/json,.json"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void onGhostImport(f);
                  e.target.value = "";
                }}
              />
            </DrawerPanel>
          )}

          {drawer === "line" && (
            <DrawerPanel
              key="drawer-line"
              id="sc-drawer-line"
              className={drawerClass}
              ariaLabel="Lines and measure tools"
              title={<>Measure · lines {shortcutsOn && <kbd>L</kbd>}</>}
              onClose={() => closeDrawer(true)}
              motionProps={drawerMotion}
            >
              <div className="sc-chips">
                <button
                  type="button"
                  className={"sc-chip" + (ui.lineMode ? " on" : "")}
                  aria-pressed={ui.lineMode}
                  onClick={() => engineRef.current?.setLineMode(!ui.lineMode)}
                >
                  Line: {ui.lineMode ? "On" : "Off"}
                </button>
                <button
                  type="button"
                  className={"sc-chip" + (ui.snapOn ? " on" : "")}
                  aria-pressed={ui.snapOn}
                  onClick={() => engineRef.current?.toggleSnap()}
                >
                  Snap
                </button>
              </div>
              <div className="sc-chips">
                <button
                  type="button"
                  className="sc-chip"
                  onClick={() => engineRef.current?.undo()}
                >
                  Undo
                </button>
                <button
                  type="button"
                  className="sc-chip"
                  onClick={() => engineRef.current?.clearLines()}
                >
                  Clear lines
                </button>
                <button
                  type="button"
                  className="sc-chip"
                  onClick={() => engineRef.current?.clearAll()}
                >
                  Clear solids
                </button>
              </div>
              <div className="sc-chips">
                <button
                  type="button"
                  className={"sc-chip" + (angleSumChip ? " on" : "")}
                  aria-pressed={angleSumChip}
                  onClick={() => {
                    const on = !angleSumChip;
                    setAngleSumChip(on);
                    engineRef.current?.setChainMathMode?.("angleSum", on);
                  }}
                >
                  Σ angles
                </button>
                <button
                  type="button"
                  className={"sc-chip" + (pythagChip ? " on" : "")}
                  aria-pressed={pythagChip}
                  onClick={() => {
                    const on = !pythagChip;
                    setPythagChip(on);
                    engineRef.current?.setChainMathMode?.("pythag", on);
                  }}
                >
                  a²+b²=c²
                </button>
              </div>
              <div className="sc-chips">
                <button
                  type="button"
                  className={"sc-chip" + (rulerChip ? " on" : "")}
                  aria-pressed={rulerChip}
                  onClick={() => {
                    const on = !!engineRef.current?.toggleRuler();
                    setRulerChip(on);
                    if (on) engineRef.current?.setRulerSpanCm(spanCm);
                  }}
                >
                  Ruler
                </button>
              </div>
              {rulerChip && (
                <>
                  <label className="sc-slider">
                    <span className="sc-slider__head">
                      <span>Hand span</span>
                      <b>{spanCm.toFixed(0)} cm</b>
                    </span>
                    <input
                      type="range"
                      min={10}
                      max={30}
                      step={1}
                      value={spanCm}
                      style={sliderTrackStyle(spanCm, 10, 30)}
                      onChange={(e) => {
                        const cm = Number(e.target.value);
                        setSpanCm(cm);
                        engineRef.current?.setRulerSpanCm(cm);
                      }}
                      aria-label="My hand span in centimeters"
                    />
                  </label>
                  <p className="sc-note">
                    Ruler: pinch both hands to measure the distance between
                    pinch points. Set your real span above, then pinch that span
                    to calibrate readouts in ≈ cm.
                  </p>
                </>
              )}
              <div className="sc-chips">
                <button
                  ref={linePlaceShapeRef}
                  type="button"
                  className="sc-chip"
                  title={
                    shortcutsOn
                      ? "Place the current shape without leaving line mode (P when canvas is focused / Shift+click)"
                      : "Place the current shape without leaving line mode (Shift+click)"
                  }
                  onClick={() => engineRef.current?.placeCurrentShape()}
                >
                  <span>Place {shapeLabel}</span>
                  {shortcutsOn && <kbd>P</kbd>}
                </button>
                {ui.lineMode && (
                  <>
                    <button
                      type="button"
                      className="sc-chip on"
                      onClick={() => engineRef.current?.dropLinePointAtCursor()}
                    >
                      <span>Drop line point</span>
                      <kbd>Space</kbd>
                    </button>
                    <button
                      type="button"
                      className="sc-chip"
                      onClick={() => {
                        requestFocus(linePlaceShapeRef);
                        engineRef.current?.finishLine();
                      }}
                    >
                      <span>Finish</span>
                      <kbd>Enter</kbd>
                    </button>
                  </>
                )}
              </div>
              <p className="sc-note">
                Tap points, press <kbd>Space</kbd> on the canvas, or click Drop
                line point to measure — lengths, angles, and area update live.
                Finish with <kbd>Enter</kbd>. Solids stay creatable in line mode
                via Place
                {shortcutsOn ? (
                  <>
                    {" "}
                    / <kbd>P</kbd> (with canvas focus)
                  </>
                ) : null}
                {" / Shift+click. "}
                {shortcutsOn
                  ? "Single-key shortcuts require canvas focus and can be turned off in Settings."
                  : "Single-key shortcuts are off in Settings."}
              </p>
            </DrawerPanel>
          )}

          {drawer === "help" && (
            <DrawerPanel
              key="drawer-help"
              id="sc-drawer-help"
              className={drawerClass}
              ariaLabel="Controls and gestures"
              title="Controls & gestures"
              onClose={() => closeDrawer(true)}
              motionProps={drawerMotion}
            >
              <h3 className="solid-math__h">Mouse &amp; keyboard</h3>
              <p className="sc-note">
                <b>Mouse:</b> click canvas to place / select · drag solid to
                move · drag empty canvas to orbit · scroll to zoom ·{" "}
                <kbd>Shift+click</kbd> place shape (works in line mode)
              </p>
              <p className="sc-note">
                <kbd>1–0</kbd> select shapes 1–10 · <kbd>Shift+1–5</kbd> select
                shapes 11–15
              </p>
              <p className="sc-note">
                <kbd>P</kbd> place shape (works in line mode) · <kbd>L</kbd>{" "}
                line mode · <kbd>Esc</kbd> / <kbd>Enter</kbd> finish line chain
                / exit line mode · <kbd>R</kbd> recenter
              </p>
              <p className="sc-note">
                <kbd>Delete</kbd> / <kbd>Backspace</kbd> delete selected or
                hovered object
              </p>
              <p className="sc-note">
                <kbd>Tab</kbd> focus canvas · <kbd>Space</kbd> place solid /
                drop line point · <kbd>[</kbd> <kbd>]</kbd> select solid ·{" "}
                <kbd>Arrows</kbd> / <kbd>PgUp</kbd> <kbd>PgDn</kbd> move X/Y/Z (
                <kbd>Shift</kbd> fine) · <kbd>W</kbd>
                <kbd>A</kbd>
                <kbd>S</kbd>
                <kbd>D</kbd> orbit · <kbd>+</kbd> <kbd>-</kbd> zoom ·{" "}
                <kbd>0</kbd> reset view
              </p>
              <p className="sc-note">
                {shortcutsOn
                  ? "Single-key shortcuts (1–0, Shift+1–5, L, P, R) work when the canvas has focus and can be turned off in Settings."
                  : "Single-key shortcuts are turned off in Settings."}
              </p>
              <p className="sc-note">
                No dragging? Open the <b>Control</b> drawer for single-pointer
                object, nudge, line, and camera buttons.
              </p>
              <h3 className="solid-math__h">Webcam gestures</h3>
              <p className="sc-note">
                Move index finger to aim cursor · push hand in / out or use left
                hand height for depth (Z)
              </p>
              <p className="sc-note">
                <kbd>Pinch tap</kbd> place / select / drop line point ·{" "}
                <kbd>Pinch hold</kbd> grab + drag · <kbd>Fist 0.6s</kbd> delete
                hovered · <kbd>Two-hand pinch + spread/close</kbd> resize shape
              </p>
            </DrawerPanel>
          )}

          {drawer === "lessons" && (
            <DrawerPanel
              key="drawer-lessons"
              id="sc-drawer-lessons"
              className={`${drawerClass} sc-lessons`}
              ariaLabel="Guided lessons"
              title="Lessons"
              onClose={() => closeDrawer(true)}
              motionProps={drawerMotion}
            >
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
              />
              <ClassCard
                classState={classState}
                onJoined={handleClassJoined}
                onLeft={handleClassLeft}
              />
              <div className="sc-chips sc-chips--lessons">
                <button
                  type="button"
                  className="sc-chip"
                  disabled={!lessonId}
                  onClick={onLessonExport}
                >
                  <DownloadIcon size={13} />
                  <span>Export lesson</span>
                </button>
                <button
                  type="button"
                  className="sc-chip"
                  onClick={() => lessonFileRef.current?.click()}
                >
                  <UploadIcon size={13} />
                  <span>Import lesson</span>
                </button>
                <a className="sc-chip" href="/teacher">
                  Teacher desk
                </a>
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
            </DrawerPanel>
          )}
        </AnimatePresence>

        <AnimatePresence>
          {mathOpen && (
            <SolidMath
              key="solid-math-panel"
              shape={ui.shape}
              dims={dims}
              onReset={resetDims}
              onClose={handleCloseMath}
              autoFocus={mathAutoFocus}
              studio={studio}
              is2D={is2D}
              studioState={studioState}
              onWireframe={setWireframe}
              onMatMode={setMatMode}
              onDetail={setDetail}
              onClipAxis={setClipAxis}
              onClipPos={setClipPos}
            />
          )}
        </AnimatePresence>

        <div
          id="video-dock"
          className={
            "video-dock sc-viddock" + (previewOpen ? "" : " is-collapsed")
          }
          aria-hidden={!previewOpen}
        >
          <div className="bar">
            <span id="t-model" ref={tModelRef}>
              Camera off
            </span>
            <span id="t-fps" ref={tFpsRef} hidden={ui.cam !== "live"}>
              — fps
            </span>
            <span id="t-detect" ref={tDetectRef} hidden={ui.cam !== "live"}>
              — ms
            </span>
            <span id="t-pr" ref={tPrRef} hidden={ui.cam !== "live"}>
              render —
            </span>
          </div>
          <div className="video-dock__media">
            <video
              id="cam"
              ref={videoRef}
              playsInline
              muted
              autoPlay
              disablePictureInPicture
              aria-label="Webcam preview"
            ></video>
            <canvas
              id="skel"
              ref={skelRef}
              width={248}
              height={140}
              aria-hidden="true"
            ></canvas>
            {ui.cam === "idle" && (
              <div className="video-dock__idle">
                <span className="video-dock__idle-label">Camera off</span>
                <button
                  type="button"
                  className="sc-btn video-dock__idle-btn"
                  disabled={engineRev === 0}
                  tabIndex={previewOpen ? 0 : -1}
                  onClick={handleWebcamAction}
                >
                  Enable hand tracking
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="sc-bottom-stack">
        <section className="sc-params" aria-label="Dimensions">
          <b className="sc-params__shape">{shapeLabel}</b>
          {mid === "knot" ? (
            <label className="sc-slider">
              <span className="sc-slider__head">
                <span>Size</span>
                <b>{(dims.a ?? 1).toFixed(2)}×</b>
              </span>
              <input
                type="range"
                min={0.4}
                max={2.5}
                step={0.05}
                value={dims.a ?? 1}
                style={sliderTrackStyle(dims.a ?? 1, 0.4, 2.5)}
                onChange={(e) => setDim("a", Number(e.target.value))}
                aria-label="knot size"
              />
            </label>
          ) : (
            params.map((p) => {
              const v = Number(dims[p.key] ?? paramDefault(p.key));
              return (
                <label className="sc-slider" key={p.key}>
                  <span className="sc-slider__head">
                    <span>{p.label}</span>
                    <b>{v.toFixed(2)}&nbsp;cm</b>
                  </span>
                  <input
                    type="range"
                    min={p.min}
                    max={p.max}
                    step={p.step}
                    value={v}
                    style={sliderTrackStyle(v, p.min, p.max)}
                    onChange={(e) => setDim(p.key, Number(e.target.value))}
                    aria-label={p.label}
                  />
                </label>
              );
            })
          )}
          <div
            className="sc-params__depth"
            role="meter"
            aria-label="Hand depth"
            aria-valuemin={-4}
            aria-valuemax={4}
            aria-valuenow={0}
            hidden={ui.cam !== "live"}
          >
            <span className="sc-slider__head">
              <span>depth&nbsp;(z)</span>
              <b id="t-z" ref={tZRef}>
                0.0
              </b>
            </span>
            <div id="depthfill" aria-hidden="true">
              <i id="depthi" ref={depthiRef}></i>
            </div>
          </div>
        </section>

        <nav className="sc-rail" aria-label="Showcase controls">
          <button
            ref={(el) => {
              drawerTriggerRefs.current.shapes = el;
            }}
            type="button"
            className={"sc-fab" + (drawer === "shapes" ? " active" : "")}
            aria-expanded={drawer === "shapes"}
            aria-controls={drawer === "shapes" ? "sc-drawer-shapes" : undefined}
            aria-label="Shapes"
            title="Shape library"
            onClick={() => toggleDrawer("shapes")}
          >
            <span>
              <ShapesIcon size={18} />
            </span>
            <i>shapes</i>
          </button>
          <button
            ref={(el) => {
              drawerTriggerRefs.current.line = el;
            }}
            type="button"
            className={
              "sc-fab" + (drawer === "line" || ui.lineMode ? " active" : "")
            }
            aria-expanded={drawer === "line"}
            aria-controls={drawer === "line" ? "sc-drawer-line" : undefined}
            aria-label="Lines and measure tools"
            title="Line + measure tools"
            onClick={() => toggleDrawer("line")}
          >
            <span>
              <LineToolIcon size={18} />
            </span>
            <i>lines</i>
          </button>
          <button
            ref={(el) => {
              drawerTriggerRefs.current.controls = el;
            }}
            type="button"
            className={"sc-fab" + (drawer === "controls" ? " active" : "")}
            aria-expanded={drawer === "controls"}
            aria-controls={
              drawer === "controls" ? "sc-drawer-controls" : undefined
            }
            aria-label="Control scene"
            title="Keyboard & single-pointer scene controller"
            onClick={() => toggleDrawer("controls")}
          >
            <span>
              <SceneControlIcon size={18} />
            </span>
            <i>control</i>
          </button>
          <button
            type="button"
            className={"sc-fab" + (previewOpen ? " active" : "")}
            aria-pressed={previewOpen}
            aria-label="Camera preview"
            title="Webcam preview"
            onClick={togglePreview}
          >
            <span>
              <CameraIcon size={18} />
            </span>
            <i>camera</i>
          </button>
          <button
            ref={mathTriggerRef}
            type="button"
            className={"sc-fab" + (mathOpen ? " active" : "")}
            aria-expanded={mathOpen}
            aria-controls={mathOpen ? "solid-math-panel" : undefined}
            aria-label="Math panel"
            title="Live mathematics"
            onClick={toggleMath}
          >
            <span>
              <MathSigmaIcon size={18} />
            </span>
            <i>math</i>
          </button>
          <button
            ref={(el) => {
              drawerTriggerRefs.current.lessons = el;
            }}
            type="button"
            className={"sc-fab" + (drawer === "lessons" ? " active" : "")}
            aria-expanded={drawer === "lessons"}
            aria-controls={
              drawer === "lessons" ? "sc-drawer-lessons" : undefined
            }
            aria-label="Learn lessons"
            title="Guided lessons"
            onClick={() => toggleDrawer("lessons")}
          >
            <span>
              <LessonsIcon size={18} />
            </span>
            <i>learn</i>
          </button>
          <button
            ref={(el) => {
              drawerTriggerRefs.current.settings = el;
            }}
            type="button"
            className={"sc-fab" + (drawer === "settings" ? " active" : "")}
            aria-expanded={drawer === "settings"}
            aria-controls={
              drawer === "settings" ? "sc-drawer-settings" : undefined
            }
            aria-label="Scene and settings"
            title="Settings & scene"
            onClick={() => toggleDrawer("settings")}
          >
            <span>
              <SettingsIcon size={18} />
            </span>
            <i>scene</i>
          </button>
          <button
            ref={(el) => {
              drawerTriggerRefs.current.help = el;
            }}
            type="button"
            className={"sc-fab" + (drawer === "help" ? " active" : "")}
            aria-expanded={drawer === "help"}
            aria-controls={drawer === "help" ? "sc-drawer-help" : undefined}
            aria-label="Help and gesture map"
            title="Gesture map"
            onClick={() => toggleDrawer("help")}
          >
            <span>
              <HelpIcon size={18} />
            </span>
            <i>help</i>
          </button>
        </nav>
      </div>

      <span id="t-xyz" ref={tXyzRef} className="sr-only">
        0, 0, 0
      </span>
      <div
        id="toast"
        ref={toastRef}
        role="status"
        aria-live="polite"
        aria-atomic="true"
      ></div>
    </PageShell>
  );
}

// The unified lab owns Three.js — LabEntry loads this chunk lazily (ssr: false)
// so the static shell paints first.
export default UnifiedLab;
