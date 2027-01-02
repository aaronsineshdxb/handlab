"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import dynamic from "next/dynamic";
import { useReducedMotion } from "../lib/useReducedMotion";
import {
  useAnimatedPresence,
  useKeyedPresence,
} from "./bits/useAnimatedPresence";
import {
  HandLabEngine,
  SHAPES,
  initialUiState,
  type CamStage,
  type ClipAxis,
  type HudNodes,
  type LabAsyncError,
  type LabEngine,
  type SceneObjectSummary,
  type ShapeName,
  type StudioMaterial,
  type UiState,
} from "../lib/engine";
import {
  mapCameraError,
  mapDepthError,
  mapWebGLError,
} from "../lib/errorMessages";
import StatusBanner from "./bits/StatusBanner";
import SolidMath, { mathIdFor, type StudioState } from "./SolidMath";
import { prefetchHandAssets } from "../lib/handAssets";
import { isSoftwareWebGL } from "../lib/softwareGl";
import { loadSceneDraft, saveSceneDraft } from "../lib/sceneStorage";
import { clearToast, showToast as showToastEl } from "../lib/toast";
import {
  SHAPE_DEFS,
  dimsFromScale,
  spawnScaleFor,
  type ShapeDims,
} from "../lib/geometry/math";
import ThemeToggle from "./bits/ThemeToggle";
import { AccentSection } from "./bits/AccentPicker";
import Button from "./bits/Button";
import ColorWell from "./bits/ColorWell";
import DrawerPanel from "./bits/DrawerPanel";
import PageShell from "./bits/PageShell";
import SegmentedControl from "./bits/SegmentedControl";
import Wordmark from "./bits/Wordmark";
import DomainSwitcher from "./DomainSwitcher";
import {
  CameraIcon,
  CameraOffIcon,
  ChevronUpIcon,
  CloseXIcon,
  CrosshairIcon,
  DownloadIcon,
  FolderOpenIcon,
  GridIcon,
  HelpIcon,
  LessonsIcon,
  LineToolIcon,
  MathSigmaIcon,
  MenuIcon,
  RedoIcon,
  RotateCwIcon,
  SHAPE_LABELS,
  SaveIcon,
  SceneControlIcon,
  SettingsIcon,
  ShapeGlyph,
  ShapesIcon,
  UndoIcon,
  UploadIcon,
} from "./icons";
import { CODE_LENGTH } from "../lib/classroom/constants";
import { loadJoinState } from "../lib/classroom/client";
import type { ClassSyncStatus } from "./LessonsDrawerFeature";
import { useStatusAnnouncer } from "./LiveAnnouncer";
import { createSceneSync } from "../lib/sceneSync";
import { loadShortcutsEnabled, saveShortcutsEnabled } from "../lib/shortcuts";
import { useFocusPanel } from "../lib/useFocusPanel";
import { useFocusTransition } from "../lib/useFocusTransition";

const SceneController = dynamic(() => import("./SceneController"), {
  ssr: false,
  loading: () => (
    <p className="sc-note" role="status">
      Loading scene controls…
    </p>
  ),
});

const LessonsDrawerFeature = dynamic(() => import("./LessonsDrawerFeature"), {
  ssr: false,
  loading: () => null,
});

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
  { id: "learn", label: "Basic" },
  { id: "studio", label: "Studio" },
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

function scaleForDims(
  shape: ShapeName,
  dims: ShapeDims,
): [number, number, number] {
  const mid = mathIdFor(shape);
  if (mid === "knot") {
    const k = dims.a ?? 1;
    return [k, k, k];
  }
  return spawnScaleFor(mid, dims);
}

function dimsForSelection(
  shape: ShapeName,
  scale: readonly [number, number, number],
): ShapeDims {
  const mid = mathIdFor(shape);
  if (mid === "knot") {
    const avg = (scale[0] + scale[1] + scale[2]) / 3;
    const k = Number.isFinite(avg) ? Math.min(2.5, Math.max(0.4, avg)) : 1;
    return { a: k };
  }
  return dimsFromScale(mid, scale);
}

function isNarrowViewport(): boolean {
  return typeof window !== "undefined" && window.innerWidth <= 900;
}

function camStageMessage(stage: CamStage): string {
  switch (stage) {
    case "loading-model":
      return "Camera ready — loading hand-tracking model (~19.5 MB)…";
    case "starting-video":
      return "Starting webcam preview…";
    case "requesting-camera":
    default:
      return "Requesting camera access & downloading hand-tracking model (~19.5 MB)…";
  }
}

function depthStatusLabel(
  enabled: boolean,
  status: UiState["depth"]["status"],
): string {
  if (!enabled) return "Off";
  if (status === "loading") return "Loading…";
  if (status === "live") return "Live";
  if (status === "error") return "Fallback";
  return "On";
}

function UnifiedLab() {
  const { announce } = useStatusAnnouncer();
  const announceRef = useRef(announce);
  announceRef.current = announce;
  const reduceMotion = useReducedMotion();
  const [ui, setUi] = useState<UiState>(initialUiState);
  const [dims, setDims] = useState<ShapeDims>({
    ...SHAPE_DEFS.cylinder.defaults,
  });
  const [studio, setStudio] = useState(false);
  const [studioState, setStudioState] = useState<StudioState>(DEFAULT_STUDIO);
  const [netOpen, setNetOpen] = useState(false);
  const [netSpacing, setNetSpacing] = useState(0);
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
  const [menuOpen, setMenuOpen] = useState(false);
  const [paramsExpanded, setParamsExpanded] = useState(false);
  const [hintDismissed, setHintDismissed] = useState(() =>
    loadMouseHintDismissed(),
  );
  const hintDismissedRef = useRef(hintDismissed);
  hintDismissedRef.current = hintDismissed;
  const initPlacedRef = useRef(false);
  const lastPlacedCountRef = useRef(0);
  const [is2D, setIs2D] = useState(false);
  const [fatal, setFatal] = useState<string | null>(null);
  const [asyncError, setAsyncError] = useState<{
    source: "camera" | "depth";
    message: string;
    recovery?: string;
    retryable: boolean;
  } | null>(null);
  const [engineRev, setEngineRev] = useState(0);
  const camLoadingAtRef = useRef(0);
  const [prefillClassCode, setPrefillClassCode] = useState("");
  const [autoFocusJoinName, setAutoFocusJoinName] = useState(false);
  // Sticky activation keeps the lazy LessonsDrawerFeature runtime mounted
  // after first drawer open (or on reload when already joined to a class) so
  // active lesson checks and classroom sync keep running after close.
  const [lessonsActivated, setLessonsActivated] = useState(false);
  const [classJoined, setClassJoined] = useState(false);
  const [classHasUpdate, setClassHasUpdate] = useState(false);
  const [lessonsReady, setLessonsReady] = useState(false);
  const [lessonsSlot, setLessonsSlot] = useState<HTMLDivElement | null>(null);
  const activeLessonRef = useRef(false);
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
  const menuBtnRef = useRef<HTMLButtonElement | null>(null);
  const mobileMenuRef = useRef<HTMLDivElement | null>(null);
  const mobileMenuHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const paramsPanelRef = useRef<HTMLElement | null>(null);
  const paramsToggleRef = useRef<HTMLButtonElement | null>(null);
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

  // Reconnect joined students automatically on page reload so background
  // polling starts immediately and the Lessons rail shows the live badge.
  useEffect(() => {
    if (loadJoinState()) {
      setLessonsActivated(true);
      setClassJoined(true);
    }
  }, []);

  // Deep-link classroom invite (`/?class=CODE`): open the Lessons drawer
  // immediately with the code prefilled and focus placed on the name input.
  useEffect(() => {
    const raw = new URLSearchParams(window.location.search).get("class");
    const normalized = (raw ?? "").trim().toUpperCase().slice(0, CODE_LENGTH);
    if (!normalized) return;
    setPrefillClassCode(normalized);
    setAutoFocusJoinName(true);
    setLessonsActivated(true);
    lastDrawerRef.current = "lessons";
    if (isNarrowViewport()) {
      setMathOpen(false);
      setPreviewOpen(false);
      setMenuOpen(false);
      setParamsExpanded(false);
    }
    setDrawer("lessons");
  }, []);

  const closeMobileMenu = useCallback(() => {
    setMenuOpen(false);
  }, []);

  const { close: dismissMobileMenu } = useFocusPanel({
    isOpen: menuOpen,
    autoFocus: true,
    onClose: closeMobileMenu,
    panelRef: mobileMenuRef,
    initialFocusRef: mobileMenuHeadingRef,
    returnFocusRef: menuBtnRef,
  });

  const collapseParams = useCallback(() => {
    setParamsExpanded(false);
  }, []);

  useFocusPanel({
    isOpen: paramsExpanded,
    autoFocus: false,
    onClose: collapseParams,
    panelRef: paramsPanelRef,
    returnFocusRef: paramsToggleRef,
  });

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (
        mobileMenuRef.current?.contains(target) ||
        menuBtnRef.current?.contains(target)
      ) {
        return;
      }
      setMenuOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [menuOpen]);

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
    } else if (ui.cam === "live") {
      setAsyncError(null);
      setPreviewOpen(false);
      engineRef.current?.stopWebcam();
    } else {
      setAsyncError(null);
      camLoadingAtRef.current = performance.now();
      void engineRef.current?.enableWebcam();
    }
  }, [ui.cam]);

  const handleWebcamRestart = useCallback(() => {
    if (ui.cam === "loading") return;
    setAsyncError(null);
    camLoadingAtRef.current = performance.now();
    void engineRef.current?.enableWebcam();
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
        setAsyncError((prev) => (prev?.source === "camera" ? null : prev));
        if (isNarrowViewport()) {
          setDrawer(null);
          setMathOpen(false);
        }
        setPreviewOpen(true);
      },
      onError: (err: LabAsyncError) => {
        if (err.source === "camera") {
          const mapped = mapCameraError(err.error, err.context);
          setAsyncError({
            source: "camera",
            message: mapped.message,
            recovery: mapped.recovery,
            retryable: mapped.retryable ?? true,
          });
        } else {
          const mapped = mapDepthError(err.error);
          setAsyncError({
            source: "depth",
            message: mapped.message,
            recovery: mapped.recovery,
            retryable: mapped.retryable ?? true,
          });
        }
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
        if (initPlacedRef.current) {
          scheduleDraftSave();
        }
        if (initPlacedRef.current && !hintDismissedRef.current) {
          const nextCount = Number(tCountRef.current?.textContent ?? 0);
          if (nextCount > lastPlacedCountRef.current) {
            hintDismissedRef.current = true;
            setHintDismissed(true);
            saveMouseHintDismissed();
          }
          lastPlacedCountRef.current = nextCount;
        }
        if (activeLessonRef.current || drawerRef.current === "controls") {
          sceneSync();
        }
      },
      onAnnounce: (msg: string, politeness?: "polite" | "assertive") => {
        announceRef.current(msg, politeness);
      },
      shortcutsEnabled: loadShortcutsEnabled(),
    };
    let draftTimer: ReturnType<typeof setTimeout> | null = null;
    const flushDraft = (): void => {
      if (draftTimer !== null) {
        clearTimeout(draftTimer);
        draftTimer = null;
      }
      if (!engine || !initPlacedRef.current) return;
      const data = engine.exportScene();
      if (data && data.version === 1) {
        saveSceneDraft(data);
      }
    };
    const scheduleDraftSave = (): void => {
      if (draftTimer !== null) clearTimeout(draftTimer);
      draftTimer = setTimeout(() => {
        draftTimer = null;
        flushDraft();
      }, 250);
    };
    window.addEventListener("beforeunload", flushDraft);
    window.addEventListener("pagehide", flushDraft);

    const finishInit = (readyEngine: LabEngine): void => {
      if (disposed) {
        readyEngine.dispose();
        return;
      }
      engine = readyEngine;
      engineRef.current = readyEngine;
      setEngineRev((r) => r + 1);
      // Showcase first paint: closer camera + hydrate working draft or hero solid.
      readyEngine.setCameraDistance?.(5.8);
      const hydrated = loadSceneDraft(
        (raw) => readyEngine.importSceneJson?.(raw, { silent: true }) ?? false,
      );
      if (!hydrated) {
        readyEngine.setShape("cylinder");
        if (readyEngine.exportScene().objects.length === 0) {
          readyEngine.placeCenter();
        }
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
      window.removeEventListener("beforeunload", flushDraft);
      window.removeEventListener("pagehide", flushDraft);
      flushDraft();
      disposed = true;
      clearToast(toastEl);
      sceneSync.dispose();
      engine?.dispose();
      engineRef.current = null;
    };
  }, []);

  // Sync lifted Studio inspection state to both WebGL and Rust/WASM 3D engines.
  // Apply DEFAULT_STUDIO while Basic mode is active while preserving studioState
  // in memory so returning to Studio restores every inspection setting.
  const effectiveStudio = studio ? studioState : DEFAULT_STUDIO;

  useEffect(() => {
    engineRef.current?.setWireframe?.(effectiveStudio.wireframe);
  }, [effectiveStudio.wireframe, engineRev]);

  useEffect(() => {
    engineRef.current?.setMaterialMode?.(effectiveStudio.matMode);
  }, [effectiveStudio.matMode, engineRev]);

  useEffect(() => {
    engineRef.current?.setDetail?.(effectiveStudio.detail);
  }, [effectiveStudio.detail, engineRev]);

  useEffect(() => {
    engineRef.current?.setClip?.(
      effectiveStudio.clipAxis,
      effectiveStudio.clipPos,
    );
  }, [effectiveStudio.clipAxis, effectiveStudio.clipPos, engineRev]);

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

  const handleActiveLessonChange = useCallback((active: boolean) => {
    activeLessonRef.current = active;
  }, []);

  const handleLessonsReady = useCallback(() => {
    setLessonsReady(true);
  }, []);

  const camPrefetchStartedRef = useRef(false);
  const prefetchOnCamIntent = useCallback(() => {
    if (camPrefetchStartedRef.current) return;
    if (ui.cam !== "idle" || engineRev <= 0) return;
    camPrefetchStartedRef.current = true;
    prefetchHandAssets();
  }, [ui.cam, engineRev]);

  const uiShapeRef = useRef<ShapeName>(ui.shape);
  uiShapeRef.current = ui.shape;
  const uiSelectedRef = useRef(ui.selected);
  uiSelectedRef.current = ui.selected;

  const setDim = useCallback((key: keyof ShapeDims, value: number) => {
    setDims((prev) => {
      const next = { ...prev, [key]: value };
      const eng = engineRef.current;
      if (eng) {
        const sel = uiSelectedRef.current;
        const targetShape = sel ? sel.shape : uiShapeRef.current;
        const [x, y, z] = scaleForDims(targetShape, next);
        if (sel) {
          eng.setSelectedScale?.(x, y, z);
        }
        eng.setSpawnScale?.(x, y, z);
      }
      return next;
    });
  }, []);

  const resetDims = useCallback(() => {
    const sel = uiSelectedRef.current;
    const targetShape = sel ? sel.shape : uiShapeRef.current;
    const next = defaultsFor(targetShape);
    setDims(next);
    const eng = engineRef.current;
    if (eng) {
      const [x, y, z] = scaleForDims(targetShape, next);
      if (sel) {
        eng.setSelectedScale?.(x, y, z);
      }
      eng.setSpawnScale?.(x, y, z);
    }
  }, []);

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
  const handleNetOpen = useCallback((open: boolean) => {
    setNetOpen(open);
  }, []);
  const handleNetSpacing = useCallback((spacing: number) => {
    setNetSpacing(spacing);
  }, []);

  // Keep future spawn scale aligned with the active slider dimensions.
  const activeShapeForScale: ShapeName = ui.selected
    ? ui.selected.shape
    : ui.shape;
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng?.setSpawnScale) return;
    const [x, y, z] = scaleForDims(activeShapeForScale, dims);
    eng.setSpawnScale(x, y, z);
  }, [activeShapeForScale, dims, engineRev]);

  // Switching the spawn shape resets the math panel to that shape's defaults.
  const shapeRef = useRef<ShapeName>(initialUiState.shape);
  useEffect(() => {
    if (shapeRef.current === ui.shape) return;
    shapeRef.current = ui.shape;
    if (!uiSelectedRef.current) {
      setDims(defaultsFor(ui.shape));
    }
  }, [ui.shape]);

  // Bidirectional selection sync: selecting a solid in the scene (or finishing
  // a two-hand pinch-scale gesture) loads that solid's dimensions into the
  // sliders and SolidMath without resetting to defaults.
  const prevSelectedShapeRef = useRef<ShapeName | null>(null);
  useEffect(() => {
    if (ui.selected) {
      prevSelectedShapeRef.current = ui.selected.shape;
      setDims(dimsForSelection(ui.selected.shape, ui.selected.scale));
      return;
    }
    const prevShape = prevSelectedShapeRef.current;
    prevSelectedShapeRef.current = null;
    if (prevShape && prevShape !== uiShapeRef.current) {
      setDims(defaultsFor(uiShapeRef.current));
    }
  }, [ui.selected]);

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
        if (next === "lessons") {
          setLessonsActivated(true);
        }
        if (isNarrowViewport()) {
          setMathOpen(false);
          setPreviewOpen(false);
          setMenuOpen(false);
          setParamsExpanded(false);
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
        setMenuOpen(false);
        setParamsExpanded(false);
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
        setMenuOpen(false);
      }
      return next;
    });
  }, []);

  const toggleMobileMenu = useCallback(() => {
    setMenuOpen((cur) => {
      const next = !cur;
      if (next) {
        setParamsExpanded(false);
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
      if (!isStudio && !FOUNDATIONS.includes(ui.shape)) {
        engineRef.current?.setShape(FOUNDATIONS[0]);
      }
      const activeDrawerId = lastDrawerRef.current;
      const activeDrawerEl = activeDrawerId
        ? document.getElementById(`sc-drawer-${activeDrawerId}`)
        : null;
      const fromInsideDrawer =
        !!activeDrawerEl && activeDrawerEl.contains(document.activeElement);
      closeDrawer(fromInsideDrawer);
      if (isStudio) {
        setMathAutoFocus(false);
        setMathOpen(true);
        if (isNarrowViewport()) {
          setPreviewOpen(false);
          setMenuOpen(false);
          setParamsExpanded(false);
        }
      }
    },
    [closeDrawer, ui.shape],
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

  const handleClassJoined = useCallback(() => {
    setAutoFocusJoinName(false);
    setClassJoined(true);
  }, []);

  const handleClassStatusChange = useCallback((status: ClassSyncStatus) => {
    setClassJoined(status.joined);
    setClassHasUpdate(status.hasUpdate);
  }, []);

  const shapes = useMemo(() => (studio ? [...SHAPES] : FOUNDATIONS), [studio]);

  useEffect(() => {
    engineRef.current?.setAllowedShapes?.(shapes);
  }, [shapes, engineRev]);

  const hasSelected = ui.selected !== null;
  const activeShape: ShapeName = ui.selected ? ui.selected.shape : ui.shape;
  const mid = mathIdFor(activeShape);
  const shapeLabel = SHAPE_LABELS[activeShape];
  const targetLabel = hasSelected ? "Selected" : "Next solid";
  const params = mid === "knot" ? [] : SHAPE_DEFS[mid].params;
  const paramDefault = (key: keyof ShapeDims): number =>
    mid === "knot" ? 1 : Number(SHAPE_DEFS[mid].defaults[key] ?? 0);

  const {
    displayedKey: renderedDrawer,
    motionState: drawerMotionState,
    onMotionEnd: onDrawerMotionEnd,
  } = useKeyedPresence(drawer, reduceMotion);
  const {
    mounted: mathMounted,
    motionState: mathMotionState,
    onMotionEnd: onMathMotionEnd,
  } = useAnimatedPresence(mathOpen, reduceMotion);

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

  const toggleDepthAi = useCallback(() => {
    const next = !ui.depth.enabled;
    setAsyncError((prev) => (prev?.source === "depth" ? null : prev));
    engineRef.current?.setDepthEnabled?.(next);
  }, [ui.depth.enabled]);

  if (fatal) {
    const mapped = mapWebGLError(fatal);
    return (
      <PageShell mainClassName="vr-fatal">
        <div role="alert">
          <Wordmark />
          <p>{mapped.message}</p>
          {mapped.recovery && <p>{mapped.recovery}</p>}
          <p>
            <Button variant="primary" onClick={() => window.location.reload()}>
              Retry
            </Button>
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
              <Wordmark suffix="· geometry" />
              <i>interactive 3D geometry workbench</i>
              <div className="sc-domains">
                <DomainSwitcher active="geometry" />
              </div>
            </div>
            <div className="sc-mode-slot">
              <SegmentedControl
                className="sc-mode seg"
                label="Workbench mode"
                value={studio ? "studio" : "learn"}
                onChange={setMode}
                options={MODE_OPTIONS}
              />
            </div>
            <div className="sc-header__actions">
              <Button
                variant={ui.cam === "live" ? "danger" : "primary"}
                className="sc-btn"
                // Every handler below is a no-op until the engine exists (it is
                // built after a dynamic import), so an early click was dropped.
                disabled={engineRev === 0}
                onPointerEnter={prefetchOnCamIntent}
                onFocus={prefetchOnCamIntent}
                onTouchStart={prefetchOnCamIntent}
                onClick={handleWebcamAction}
              >
                {ui.cam === "live" ? (
                  <>
                    <CameraOffIcon size={15} />
                    <span>Turn off camera</span>
                  </>
                ) : ui.cam === "loading" ? (
                  "Cancel"
                ) : (
                  "Enable hand tracking"
                )}
              </Button>
              <Button variant="secondary" className="sc-btn" onClick={onPhoto}>
                Export PNG
              </Button>
            </div>
            <button
              ref={menuBtnRef}
              type="button"
              className={"sc-menu-btn" + (menuOpen ? " is-open" : "")}
              aria-label="Menu"
              aria-expanded={menuOpen}
              aria-controls="sc-mobile-menu"
              onClick={toggleMobileMenu}
            >
              <MenuIcon size={18} />
            </button>
          </header>

          <div
            ref={mobileMenuRef}
            id="sc-mobile-menu"
            className={"sc-mobile-menu" + (menuOpen ? " is-open" : "")}
            role={menuOpen ? "dialog" : undefined}
            aria-label={menuOpen ? "Workbench menu" : undefined}
            tabIndex={menuOpen ? -1 : undefined}
          >
            {menuOpen && (
              <div className="sc-mobile-menu__content">
                <div className="sc-mobile-menu__head">
                  <h2 ref={mobileMenuHeadingRef} tabIndex={-1}>
                    Menu
                  </h2>
                  <button
                    type="button"
                    className="sc-mobile-menu__close"
                    aria-label="Close menu"
                    onClick={dismissMobileMenu}
                  >
                    <CloseXIcon size={14} />
                  </button>
                </div>
                <div className="sc-mobile-menu__section">
                  <DomainSwitcher active="geometry" />
                </div>
                <div className="sc-mobile-menu__actions">
                  <Button
                    variant="primary"
                    className="sc-mobile-menu__btn"
                    disabled={engineRev === 0}
                    onPointerEnter={prefetchOnCamIntent}
                    onFocus={prefetchOnCamIntent}
                    onTouchStart={prefetchOnCamIntent}
                    onClick={() => {
                      handleWebcamAction();
                      setMenuOpen(false);
                    }}
                  >
                    {ui.cam === "live"
                      ? "Turn off camera"
                      : ui.cam === "loading"
                        ? "Cancel"
                        : "Enable hand tracking"}
                  </Button>
                  <Button
                    variant="secondary"
                    className="sc-mobile-menu__btn"
                    onClick={() => {
                      onPhoto();
                      setMenuOpen(false);
                    }}
                  >
                    Export PNG
                  </Button>
                </div>
              </div>
            )}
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
                {!is2D && (
                  <>
                    <span aria-hidden="true">·</span>
                    <button
                      type="button"
                      className={
                        "sc-depth-btn" + (ui.depth.enabled ? " is-on" : "")
                      }
                      aria-pressed={ui.depth.enabled}
                      disabled={engineRev === 0}
                      title="Toggle Depth Anything V2 monocular depth estimation"
                      onClick={toggleDepthAi}
                    >
                      Depth AI:{" "}
                      {depthStatusLabel(ui.depth.enabled, ui.depth.status)}
                    </button>
                  </>
                )}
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
          </div>

          {(!hintDismissed || ui.lineMode) && (
            <div
              className={
                "sc-stage-cues" +
                (!ui.lineMode ? " sc-stage-cues--hint-only" : "")
              }
            >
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
                    Click canvas to place · Drag to move · Open Lessons for
                    guided lessons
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

          {ui.cam === "loading" ? (
            <div className="sc-banner-wrap">
              <StatusBanner
                id="sc-async-banner"
                tone="loading"
                message={camStageMessage(ui.camStage)}
                detail="Mouse and keyboard stay active while tracking loads."
                secondaryAction={{
                  label: "Cancel",
                  onClick: () => engineRef.current?.cancelWebcamLoad(),
                }}
              />
            </div>
          ) : asyncError ? (
            <div className="sc-banner-wrap">
              <StatusBanner
                id="sc-async-banner"
                tone="error"
                message={asyncError.message}
                detail={asyncError.recovery}
                action={
                  asyncError.retryable
                    ? {
                        label: "Retry",
                        onClick: () => {
                          const src = asyncError.source;
                          setAsyncError(null);
                          if (src === "depth") {
                            engineRef.current?.setDepthEnabled?.(true);
                          } else {
                            camLoadingAtRef.current = performance.now();
                            void engineRef.current?.enableWebcam();
                          }
                        },
                      }
                    : undefined
                }
                onDismiss={() => setAsyncError(null)}
                dismissLabel="Dismiss error banner"
              />
            </div>
          ) : !is2D && ui.cam === "live" && ui.depth.status === "loading" ? (
            <div className="sc-banner-wrap">
              <StatusBanner
                id="sc-async-banner"
                tone="loading"
                message="Loading Depth AI model…"
                detail="Palm-size depth is active until weights finish loading."
                secondaryAction={{
                  label: "Turn off Depth AI",
                  onClick: () => engineRef.current?.setDepthEnabled?.(false),
                }}
              />
            </div>
          ) : null}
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
        <div className="sc-left-hud">
          <div
            className="sc-canvas-actions"
            role="toolbar"
            aria-label="Canvas actions"
          >
            <button
              type="button"
              className="sc-canvas-btn"
              aria-label="Undo"
              disabled={engineRev === 0 || !ui.canUndo}
              title="Undo (Ctrl+Z)"
              onClick={() => engineRef.current?.undo()}
            >
              <UndoIcon size={15} />
              <span>Undo</span>
            </button>
            <button
              type="button"
              className="sc-canvas-btn"
              aria-label="Redo"
              disabled={engineRev === 0 || !ui.canRedo}
              title="Redo (Ctrl+Shift+Z)"
              onClick={() => engineRef.current?.redo()}
            >
              <RedoIcon size={15} />
              <span>Redo</span>
            </button>
            <button
              type="button"
              className={"sc-canvas-btn" + (ui.spin ? " on" : "")}
              aria-label="Spin"
              aria-pressed={ui.spin}
              title="Spin"
              onClick={() => engineRef.current?.toggleSpin()}
            >
              <RotateCwIcon size={15} />
              <span>Spin</span>
            </button>
            <button
              type="button"
              className={"sc-canvas-btn" + (ui.grid ? " on" : "")}
              aria-label="Grid"
              aria-pressed={ui.grid}
              title="Grid"
              onClick={() => engineRef.current?.toggleGrid()}
            >
              <GridIcon size={15} />
              <span>Grid</span>
            </button>
            <button
              type="button"
              className="sc-canvas-btn"
              aria-label="Recenter"
              title="Recenter"
              onClick={() => engineRef.current?.recenter()}
            >
              <CrosshairIcon size={15} />
              <span>Recenter</span>
            </button>
          </div>
          {renderedDrawer === "shapes" && (
            <DrawerPanel
              key="drawer-shapes"
              id="sc-drawer-shapes"
              className={drawerClass}
              ariaLabel="Shape library"
              title={studio ? "Full library" : "Foundations"}
              isOpen={drawer === "shapes"}
              onClose={() => closeDrawer(true)}
              motionState={drawerMotionState}
              onMotionEnd={onDrawerMotionEnd}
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
            </DrawerPanel>
          )}

          {renderedDrawer === "controls" && (
            <DrawerPanel
              key="drawer-controls"
              id="sc-drawer-controls"
              className={drawerClass}
              ariaLabel="Scene controller"
              title="Scene controller"
              isOpen={drawer === "controls"}
              onClose={() => closeDrawer(true)}
              motionState={drawerMotionState}
              onMotionEnd={onDrawerMotionEnd}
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

          {renderedDrawer === "settings" && (
            <DrawerPanel
              key="drawer-settings"
              id="sc-drawer-settings"
              className={drawerClass}
              ariaLabel="Settings and scene"
              title="Settings & scene"
              isOpen={drawer === "settings"}
              onClose={() => closeDrawer(true)}
              motionState={drawerMotionState}
              onMotionEnd={onDrawerMotionEnd}
            >
              <h3 className="solid-math__h">Display</h3>
              <ThemeToggle />
              <AccentSection headingLevel={3} />
              {!is2D && (
                <>
                  <h3 className="solid-math__h">Depth AI</h3>
                  <div className="sc-chips">
                    <button
                      type="button"
                      className={"sc-chip" + (ui.depth.enabled ? " on" : "")}
                      aria-pressed={ui.depth.enabled}
                      onClick={toggleDepthAi}
                    >
                      Depth AI: {ui.depth.enabled ? "On" : "Off"}
                    </button>
                  </div>
                  <p className="sc-note">
                    {!ui.depth.enabled
                      ? "Depth AI is off — using palm-size depth estimation."
                      : ui.depth.status === "loading"
                        ? "Loading Depth Anything V2 weights (~19–27 MB)…"
                        : ui.depth.status === "live"
                          ? "Depth AI is live and fused with palm-size depth."
                          : ui.depth.status === "error"
                            ? "Depth AI fell back to palm-size depth."
                            : "Starts automatically when hand tracking goes live."}
                  </p>
                </>
              )}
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
                  ? "Single-key shortcuts (1–9, Shift+1–5, L, P, R, [, ], W/A/S/D, +/-, 0) work when the canvas has focus."
                  : "Single-key shortcuts are off. Use the toolbar, drawers, or navigation keys instead."}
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
                <button
                  type="button"
                  className="sc-chip sc-chip--danger"
                  onClick={() => engineRef.current?.clearAll()}
                >
                  <span>Clear solids</span>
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

          {renderedDrawer === "line" && (
            <DrawerPanel
              key="drawer-line"
              id="sc-drawer-line"
              className={drawerClass}
              ariaLabel="Measure and line tools"
              title={<>Measure · lines {shortcutsOn && <kbd>L</kbd>}</>}
              isOpen={drawer === "line"}
              onClose={() => closeDrawer(true)}
              motionState={drawerMotionState}
              onMotionEnd={onDrawerMotionEnd}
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
              <div className="sc-chips sc-chips--danger">
                <button
                  type="button"
                  className="sc-chip sc-chip--danger"
                  onClick={() => engineRef.current?.clearLines()}
                >
                  Clear lines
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

          {renderedDrawer === "help" && (
            <DrawerPanel
              key="drawer-help"
              id="sc-drawer-help"
              className={drawerClass}
              ariaLabel="Controls and gestures"
              title="Controls & gestures"
              isOpen={drawer === "help"}
              onClose={() => closeDrawer(true)}
              motionState={drawerMotionState}
              onMotionEnd={onDrawerMotionEnd}
            >
              <h3 className="solid-math__h">Quick start</h3>
              <p className="sc-note">
                Tap or click the canvas to place a solid · Drag a solid to move
                · Drag empty space to orbit · Open <b>Lessons</b> for guided
                activities.
              </p>
              <h3 className="solid-math__h">Mouse &amp; keyboard</h3>
              <p className="sc-note">
                <b>Mouse:</b> click canvas to place / select · drag solid to
                move · drag empty canvas to orbit · scroll to zoom ·{" "}
                <kbd>Shift+click</kbd> place shape (works in line mode)
              </p>
              {shortcutsOn && (
                <p className="sc-note">
                  <kbd>1–9</kbd> select shapes 1–9 · <kbd>Shift+1–5</kbd> select
                  shapes 11–15
                </p>
              )}
              {shortcutsOn ? (
                <p className="sc-note">
                  <kbd>P</kbd> place shape (works in line mode) · <kbd>L</kbd>{" "}
                  line mode · <kbd>Esc</kbd> / <kbd>Enter</kbd> finish line
                  chain / exit line mode · <kbd>R</kbd> recenter
                </p>
              ) : (
                <p className="sc-note">
                  <kbd>Esc</kbd> / <kbd>Enter</kbd> finish line chain / exit
                  line mode
                </p>
              )}
              <p className="sc-note">
                <kbd>Delete</kbd> / <kbd>Backspace</kbd> delete selected or
                hovered object
              </p>
              <p className="sc-note">
                <kbd>Tab</kbd> focus canvas · <kbd>Space</kbd> place solid /
                drop line point
              </p>
              <p className="sc-note">
                {shortcutsOn && (
                  <>
                    <kbd>[</kbd> <kbd>]</kbd> select solid ·{" "}
                  </>
                )}
                <kbd>Arrows</kbd> / <kbd>PgUp</kbd> <kbd>PgDn</kbd> move X/Y/Z (
                <kbd>Shift</kbd> fine)
                {shortcutsOn && (
                  <>
                    {" "}
                    · <kbd>W</kbd>
                    <kbd>A</kbd>
                    <kbd>S</kbd>
                    <kbd>D</kbd> orbit · <kbd>+</kbd> <kbd>-</kbd> zoom ·{" "}
                    <kbd>0</kbd> reset view
                  </>
                )}
              </p>
              <p className="sc-note">
                {shortcutsOn
                  ? "Single-key shortcuts (1–9, Shift+1–5, L, P, R, [, ], W/A/S/D, +/-, 0) work when the canvas has focus and can be turned off in Settings."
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

          {renderedDrawer === "lessons" && (
            <DrawerPanel
              key="drawer-lessons"
              id="sc-drawer-lessons"
              className={`${drawerClass} sc-lessons`}
              ariaLabel="Guided lessons"
              title="Lessons"
              autoFocus={!autoFocusJoinName}
              isOpen={drawer === "lessons"}
              onClose={() => {
                setAutoFocusJoinName(false);
                closeDrawer(true);
              }}
              motionState={drawerMotionState}
              onMotionEnd={onDrawerMotionEnd}
            >
              <div ref={setLessonsSlot} className="sc-lessons__slot">
                {!lessonsReady && (
                  <p className="sc-note" role="status">
                    Loading lessons…
                  </p>
                )}
              </div>
            </DrawerPanel>
          )}
        </div>

        {lessonsActivated && (
          <LessonsDrawerFeature
            isOpen={renderedDrawer === "lessons"}
            portalTarget={lessonsSlot}
            engineRef={engineRef}
            engineRev={engineRev}
            sceneTick={sceneTick}
            showToast={showToast}
            onActiveLessonChange={handleActiveLessonChange}
            onReady={handleLessonsReady}
            initialClassCode={prefillClassCode}
            autoFocusJoinName={autoFocusJoinName}
            onClassJoined={handleClassJoined}
            onClassStatusChange={handleClassStatusChange}
          />
        )}

        {mathMounted && (
          <SolidMath
            key="solid-math-panel"
            shape={activeShape}
            dims={dims}
            target={hasSelected ? "selected" : "next"}
            onReset={resetDims}
            onClose={handleCloseMath}
            isOpen={mathOpen}
            autoFocus={mathAutoFocus}
            motionState={mathMotionState}
            onMotionEnd={onMathMotionEnd}
            studio={studio}
            is2D={is2D}
            studioState={studioState}
            onWireframe={setWireframe}
            onMatMode={setMatMode}
            onDetail={setDetail}
            onClipAxis={setClipAxis}
            onClipPos={setClipPos}
            netOpen={netOpen}
            netSpacing={netSpacing}
            onNetOpen={handleNetOpen}
            onNetSpacing={handleNetSpacing}
          />
        )}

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
            {ui.cam === "live" && (
              <button
                type="button"
                className="video-dock__restart"
                tabIndex={previewOpen ? 0 : -1}
                onClick={handleWebcamRestart}
              >
                Restart
              </button>
            )}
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
                <Button
                  variant="primary"
                  className="video-dock__idle-btn"
                  disabled={engineRev === 0}
                  tabIndex={previewOpen ? 0 : -1}
                  onClick={handleWebcamAction}
                >
                  Enable hand tracking
                </Button>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="sc-bottom-stack">
        <section
          ref={paramsPanelRef}
          className={"sc-params" + (paramsExpanded ? " is-expanded" : "")}
          aria-label="Dimensions"
        >
          <button
            ref={paramsToggleRef}
            type="button"
            className="sc-params__toggle"
            aria-expanded={paramsExpanded}
            aria-controls="sc-params-controls"
            onClick={() => setParamsExpanded((v) => !v)}
          >
            <span className="sc-params__summary">
              <strong>{shapeLabel}</strong>
              {mid === "knot" ? (
                <>
                  {" "}
                  <span className="sc-params__sep" aria-hidden="true">
                    ·
                  </span>{" "}
                  <span>Size {(dims.a ?? 1).toFixed(2)}×</span>
                </>
              ) : (
                params.map((p) => {
                  const v = Number(dims[p.key] ?? paramDefault(p.key));
                  const sym = p.label.split(" ").pop() ?? String(p.key);
                  return (
                    <span className="sc-params__metric" key={p.key}>
                      {" "}
                      <span className="sc-params__sep" aria-hidden="true">
                        ·
                      </span>{" "}
                      <span>
                        {sym} {v.toFixed(2)}&nbsp;cm
                      </span>
                    </span>
                  );
                })
              )}
            </span>
            <ChevronUpIcon
              size={16}
              className={
                "sc-params__chev" + (paramsExpanded ? " is-expanded" : "")
              }
            />
          </button>
          <div className="sc-params__meta">
            <b className="sc-params__shape">{shapeLabel}</b>
            <span
              className={
                "sc-params__target" + (hasSelected ? " is-selected" : "")
              }
            >
              {targetLabel}
            </span>
          </div>
          <div id="sc-params-controls" className="sc-params__controls">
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
            aria-label="Measure and line tools"
            title="Measure & line tools"
            onClick={() => toggleDrawer("line")}
          >
            <span>
              <LineToolIcon size={18} />
            </span>
            <i>measure</i>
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
            aria-label="Lessons"
            title={
              classHasUpdate
                ? "Guided lessons — new assignment from teacher"
                : classJoined
                  ? "Guided lessons — live class connected"
                  : "Guided lessons"
            }
            data-class-live={classJoined ? "true" : undefined}
            data-class-update={classHasUpdate ? "true" : undefined}
            onClick={() => toggleDrawer("lessons")}
          >
            {classJoined && (
              <span
                className={
                  "sc-fab__dot" + (classHasUpdate ? " sc-fab__dot--update" : "")
                }
                aria-hidden="true"
              />
            )}
            <span>
              <LessonsIcon size={18} />
            </span>
            <i>lessons</i>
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
            aria-label="Settings and scene"
            title="Settings & scene"
            onClick={() => toggleDrawer("settings")}
          >
            <span>
              <SettingsIcon size={18} />
            </span>
            <i>settings</i>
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
