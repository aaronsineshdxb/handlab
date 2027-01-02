"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import {
  VR_SHAPES,
  VRHandLabEngine,
  type VrShapeName,
  type VrUiState,
} from "../lib/vr-engine";
import type { SceneObjectSummary } from "../lib/sceneControl";
import { loadSceneDraft, saveSceneDraft } from "../lib/sceneStorage";
import { isVRSupported, supportHint, xrApiPresent } from "../lib/xr/session";
import { mapWebGLError } from "../lib/errorMessages";
import { loadShortcutsEnabled, saveShortcutsEnabled } from "../lib/shortcuts";
import { clearToast, showToast as showToastEl } from "../lib/toast";
import { useFocusPanel } from "../lib/useFocusPanel";
import Magnet from "./bits/Magnet";
import ColorWell from "./bits/ColorWell";
import StatusBanner from "./bits/StatusBanner";
import ThemeToggle from "./bits/ThemeToggle";
import { AccentSection } from "./bits/AccentPicker";
import Wordmark from "./bits/Wordmark";
import { useStatusAnnouncer } from "./LiveAnnouncer";
import {
  ArrowLeftIcon,
  DownloadIcon,
  HeadsetIcon,
  LineToolIcon,
  SHAPE_LABELS,
  ShapeGlyph,
  UploadIcon,
} from "./icons";

const SceneController = dynamic(() => import("./SceneController"), {
  ssr: false,
  loading: () => (
    <p className="sc-note" role="status">
      Loading scene controls…
    </p>
  ),
});

const EMPTY_SCENE_OBJECTS: SceneObjectSummary[] = [];

type VrSidebarTab = "build" | "scene" | "display";

const VR_TABS: ReadonlyArray<{ id: VrSidebarTab; label: string }> = [
  { id: "build", label: "Build" },
  { id: "scene", label: "Scene" },
  { id: "display", label: "Display" },
];

const VR_SHAPE_SHORT_LABELS: Record<VrShapeName, string> = {
  cube: "Cube",
  sphere: "Sphere",
  cone: "Cone",
  torus: "Torus",
  cylinder: "Cylinder",
  icosa: "Icosa",
  knot: "Knot",
  tetra: "Tetra",
  octa: "Octa",
  capsule: "Capsule",
  prism: "Rect prism",
  pyramid: "Pyramid",
  dome: "Dome",
  hexPrism: "Hex prism",
  triPrism: "Tri prism",
};

const initial: VrUiState = {
  shape: "cube",
  color: "#2563eb",
  lineMode: false,
  grid: true,
  xr: "ready",
  count: 0,
  hint: "",
  sceneVersion: 0,
  canUndo: false,
  canRedo: false,
};

function matchesMobileVrViewport(): boolean {
  if (typeof window === "undefined") return false;
  if (typeof window.matchMedia === "function") {
    return window.matchMedia("(max-width: 720px)").matches;
  }
  return window.innerWidth <= 720;
}

export default function HandLabVR() {
  const [ui, setUi] = useState<VrUiState>(initial);
  const [fatal, setFatal] = useState<string | null>(null);
  const [supported, setSupported] = useState<boolean | null>(null);
  const [checkingXr, setCheckingXr] = useState(false);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [vrError, setVrError] = useState<string | null>(null);
  const [entering, setEntering] = useState(false);
  const mountedRef = useRef(true);
  const [isMobileViewport, setIsMobileViewport] = useState(
    matchesMobileVrViewport,
  );
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false);
  const [mobileHintOpen, setMobileHintOpen] = useState(false);
  const [sceneControlsOpen, setSceneControlsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<VrSidebarTab>("build");
  const [shortcutsOn, setShortcutsOn] = useState(() => loadShortcutsEnabled());
  const [toolbarHasMoreBelow, setToolbarHasMoreBelow] = useState(false);
  const engineRef = useRef<VRHandLabEngine | null>(null);
  const draftReadyRef = useRef(false);
  const draftTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const toastRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const toolbarRef = useRef<HTMLElement>(null);
  const toolbarBodyRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const hintRef = useRef<HTMLElement>(null);
  const toolsToggleRef = useRef<HTMLButtonElement>(null);
  const hintToggleRef = useRef<HTMLButtonElement>(null);
  const { announce } = useStatusAnnouncer();
  const announceRef = useRef(announce);
  announceRef.current = announce;
  const prevXrRef = useRef<string | null>(null);
  const prevModeRef = useRef<string | null>(null);
  const prevCountRef = useRef<number | null>(null);
  const prevHintRef = useRef<string>("");

  const showToast = (msg: string) => {
    showToastEl(toastRef.current, msg, 2600, undefined, {
      announce: announceRef.current,
    });
  };

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (typeof window.matchMedia === "function") {
      const mq = window.matchMedia("(max-width: 720px)");
      const sync = () => setIsMobileViewport(mq.matches);
      sync();
      mq.addEventListener("change", sync);
      return () => mq.removeEventListener("change", sync);
    }
    const sync = () => setIsMobileViewport(window.innerWidth <= 720);
    sync();
    window.addEventListener("resize", sync);
    return () => window.removeEventListener("resize", sync);
  }, []);

  useFocusPanel({
    isOpen: isMobileViewport && mobileToolsOpen,
    onClose: () => setMobileToolsOpen(false),
    panelRef: toolbarRef,
    returnFocusRef: toolsToggleRef,
  });

  useFocusPanel({
    isOpen: isMobileViewport && mobileHintOpen,
    onClose: () => setMobileHintOpen(false),
    panelRef: hintRef,
    returnFocusRef: hintToggleRef,
  });

  const checkVrSupport = useCallback(async () => {
    setBannerDismissed(false);
    setVrError(null);
    if (!xrApiPresent()) {
      setSupported(false);
      setCheckingXr(false);
      return;
    }
    setCheckingXr(true);
    const ok = await isVRSupported();
    if (!mountedRef.current) return;
    setSupported(ok);
    setCheckingXr(false);
  }, []);

  useEffect(() => {
    const el = toolbarBodyRef.current;
    if (!el) return;
    const updateScrollCue = () => {
      const overflow = el.scrollHeight > el.clientHeight + 2;
      const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 2;
      setToolbarHasMoreBelow(overflow && !atBottom);
    };
    updateScrollCue();
    el.addEventListener("scroll", updateScrollCue, { passive: true });
    window.addEventListener("resize", updateScrollCue);
    const ro =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(updateScrollCue)
        : null;
    ro?.observe(el);
    return () => {
      el.removeEventListener("scroll", updateScrollCue);
      window.removeEventListener("resize", updateScrollCue);
      ro?.disconnect();
    };
  }, [
    activeTab,
    mobileToolsOpen,
    sceneControlsOpen,
    ui.lineMode,
    ui.xr,
    supported,
  ]);

  const flushDraft = useCallback(() => {
    if (draftTimerRef.current !== null) {
      clearTimeout(draftTimerRef.current);
      draftTimerRef.current = null;
    }
    const current = engineRef.current;
    if (!current || !draftReadyRef.current) return;
    const data = current.exportScene();
    if (data && data.version === 1) {
      saveSceneDraft(data);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    draftReadyRef.current = false;
    if (!canvasRef.current || !toastRef.current) return;
    const toastEl = toastRef.current;
    let engine: VRHandLabEngine | null = null;
    try {
      engine = new VRHandLabEngine({
        canvas: canvasRef.current,
        toast: toastEl,
        emit: setUi,
        onAnnounce: (msg, politeness) => {
          announceRef.current(msg, politeness);
        },
        shortcutsEnabled: loadShortcutsEnabled(),
        // A fatal engine (lost WebGL context) is replaced by the fatal view:
        // stop its loop and listeners now rather than at unmount.
        onFatal: (msg) => {
          engine?.dispose();
          engine = null;
          engineRef.current = null;
          setFatal(msg);
        },
      });
    } catch (err) {
      setFatal(err instanceof Error ? err.message : String(err));
      return;
    }
    engineRef.current = engine;
    loadSceneDraft(
      (raw) => engine!.importSceneJson?.(raw, { silent: true }) ?? false,
    );
    draftReadyRef.current = true;
    window.addEventListener("beforeunload", flushDraft);
    window.addEventListener("pagehide", flushDraft);
    void checkVrSupport();
    return () => {
      window.removeEventListener("beforeunload", flushDraft);
      window.removeEventListener("pagehide", flushDraft);
      flushDraft();
      draftReadyRef.current = false;
      mountedRef.current = false;
      clearToast(toastEl);
      engine?.dispose();
      engineRef.current = null;
    };
  }, [checkVrSupport, flushDraft]);

  useEffect(() => {
    if (!draftReadyRef.current || ui.sceneVersion === 0) return;
    if (draftTimerRef.current !== null) clearTimeout(draftTimerRef.current);
    draftTimerRef.current = setTimeout(() => {
      draftTimerRef.current = null;
      flushDraft();
    }, 250);
    return () => {
      if (draftTimerRef.current !== null) {
        clearTimeout(draftTimerRef.current);
        draftTimerRef.current = null;
      }
    };
  }, [ui.sceneVersion, flushDraft]);

  const onTabKeyDown = useCallback(
    (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
      let nextIndex: number | null = null;
      if (e.key === "ArrowRight") nextIndex = (index + 1) % VR_TABS.length;
      else if (e.key === "ArrowLeft")
        nextIndex = (index - 1 + VR_TABS.length) % VR_TABS.length;
      else if (e.key === "Home") nextIndex = 0;
      else if (e.key === "End") nextIndex = VR_TABS.length - 1;
      if (nextIndex === null) return;
      e.preventDefault();
      setActiveTab(VR_TABS[nextIndex].id);
      tabRefs.current[nextIndex]?.focus();
    },
    [],
  );

  const eng = () => engineRef.current;

  useEffect(() => {
    setShortcutsOn(loadShortcutsEnabled());
  }, []);

  useEffect(() => {
    engineRef.current?.setShortcutsEnabled(shortcutsOn);
  }, [shortcutsOn]);

  const toggleShortcuts = useCallback(() => {
    setShortcutsOn((prev) => {
      const next = !prev;
      saveShortcutsEnabled(next);
      engineRef.current?.setShortcutsEnabled(next);
      return next;
    });
  }, []);

  const sceneObjects = useMemo(() => {
    void ui.sceneVersion;
    if (!sceneControlsOpen) return EMPTY_SCENE_OBJECTS;
    return engineRef.current?.getSceneObjects() ?? EMPTY_SCENE_OBJECTS;
  }, [sceneControlsOpen, ui.sceneVersion]);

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
    engineRef.current?.placeCurrentShape();
  }, []);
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

  const onEnterVR = async () => {
    const e = eng();
    if (!e) return;
    setEntering(true);
    setVrError(null);
    try {
      await e.enterVR();
    } catch (err) {
      console.error("Failed to enter VR", err);
      setVrError(
        "Couldn't start the VR session. Check your headset connection and try again.",
      );
    } finally {
      setEntering(false);
    }
  };

  const onImportFile = async (f: File) => {
    try {
      const text = await f.text();
      const ok = eng()?.importSceneJson(text);
      if (ok === false) {
        showToast("Invalid scene JSON file");
      }
    } catch {
      showToast("Unable to read selected scene file");
    }
  };

  const onExportFile = () => {
    const data = eng()?.exportScene();
    if (!data) return;
    const blob = new Blob([JSON.stringify(data, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `handlab-vr-scene-${Date.now()}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  const shapeLabel = SHAPE_LABELS[ui.shape];
  const xrStatus =
    ui.xr === "presenting"
      ? "Presenting"
      : supported === false
        ? "Unsupported"
        : supported
          ? "Ready"
          : "Checking…";
  const modeLabel = ui.lineMode ? "Line" : shapeLabel;

  useEffect(() => {
    if (prevXrRef.current === null) {
      prevXrRef.current = xrStatus;
      return;
    }
    if (prevXrRef.current !== xrStatus) {
      prevXrRef.current = xrStatus;
      announce(`XR status: ${xrStatus}`, "polite");
    }
  }, [announce, xrStatus]);

  useEffect(() => {
    if (prevCountRef.current === null) {
      prevCountRef.current = ui.count;
      return;
    }
    if (prevCountRef.current !== ui.count) {
      prevCountRef.current = ui.count;
      announce(
        `${ui.count} ${ui.count === 1 ? "object" : "objects"}`,
        "polite",
      );
    }
  }, [announce, ui.count]);

  useEffect(() => {
    if (prevModeRef.current === null) {
      prevModeRef.current = modeLabel;
      return;
    }
    if (prevModeRef.current !== modeLabel) {
      prevModeRef.current = modeLabel;
      announce(`Mode: ${modeLabel}`, "polite");
    }
  }, [announce, modeLabel]);

  useEffect(() => {
    if (ui.hint && ui.hint !== prevHintRef.current) {
      announce(ui.hint, "polite");
    }
    prevHintRef.current = ui.hint;
  }, [announce, ui.hint]);

  if (fatal) {
    const mapped = mapWebGLError(fatal);
    return (
      <main id="main-content" tabIndex={-1} className="vr-fatal">
        <div role="alert">
          <Wordmark suffix="· vr" />
          <p>{mapped.message}</p>
          {mapped.recovery && <p>{mapped.recovery}</p>}
          <div className="vr-fatal__actions">
            <button
              type="button"
              className="btn"
              onClick={() => window.location.reload()}
            >
              Retry
            </button>
            <Link className="btn ghost" href="/">
              Back to desktop lab
            </Link>
          </div>
        </div>
      </main>
    );
  }

  return (
    <div className="vr-root">
      <header className="hud-top">
        <div className="brand">
          <div className="brand__row">
            <Wordmark suffix="· vr" />
            <nav className="vr-nav-links" aria-label="Workspace navigation">
              <Link href="/" className="vr-back-link">
                <ArrowLeftIcon size={13} />
                <span>Desktop lab</span>
              </Link>
              <Link href="/teacher" className="vr-back-link">
                <span>Teacher desk</span>
              </Link>
            </nav>
          </div>
          <p>WebXR workspace · Synced with desktop lab</p>
        </div>
        <div className="vr-banner-slot">
          {vrError ? (
            <StatusBanner
              id="vr-status-banner"
              tone="error"
              message={vrError}
              action={{
                label: "Retry",
                onClick: () => void onEnterVR(),
                disabled: entering,
              }}
              onDismiss={() => setVrError(null)}
              dismissLabel="Dismiss VR error"
            />
          ) : supported === null || checkingXr ? (
            <StatusBanner
              id="vr-status-banner"
              tone="loading"
              message="Checking for a VR headset…"
            />
          ) : supported === false && !bannerDismissed ? (
            <StatusBanner
              id="vr-status-banner"
              tone="info"
              message={supportHint(false)}
              action={{
                label: "Check again",
                onClick: () => void checkVrSupport(),
                disabled: checkingXr,
              }}
              onDismiss={() => setBannerDismissed(true)}
              dismissLabel="Dismiss status banner"
            />
          ) : null}
        </div>
        <div className="status-cards">
          <div className="stat">
            <span className="stat__label">XR</span>
            <b>{xrStatus}</b>
          </div>
          <div className="stat">
            <span className="stat__label">Objects</span>
            <b>{ui.count}</b>
          </div>
          <div className="stat">
            <span className="stat__label">Mode</span>
            <b>{modeLabel}</b>
          </div>
        </div>
      </header>

      <div className="vr-stage">
        <main id="main-content" tabIndex={-1}>
          <canvas
            id="scene"
            ref={canvasRef}
            tabIndex={0}
            role="application"
            aria-roledescription="3D workspace"
            aria-label="Interactive 3D hand-lab VR workspace"
            aria-describedby="scene-description"
          >
            Interactive 3D hand-lab VR scene. Use the VR palette, Scene
            controls, or canvas keyboard shortcuts to create and edit objects.
          </canvas>
          <p id="scene-description" className="sr-only">
            Interactive 3D VR workspace. Focus the canvas to place shapes or
            drop line points with Space, cycle solids with left and right
            brackets, move with Arrow keys and PageUp or PageDown, delete with
            Delete or Backspace, and orbit, zoom, or reset the camera with W, A,
            S, D, plus, minus, and 0. The object count and single-pointer scene
            controls are available in the HUD and VR palette.
          </p>
        </main>
      </div>

      <div className="vr-hud-body">
        <aside
          ref={toolbarRef}
          id="vr-toolbar"
          tabIndex={-1}
          className={
            "toolbar vr-toolbar" + (mobileToolsOpen ? "" : " is-mobile-hidden")
          }
          data-scroll-more={toolbarHasMoreBelow ? "true" : undefined}
          aria-label="VR palette"
        >
          <div className="vr-toolbar__top">
            <button
              type="button"
              className="shape-btn shape-btn--full shape-btn--vr vr-enter-btn"
              disabled={supported !== true || entering}
              title={
                supported === false
                  ? supportHint(false)
                  : "Request immersive-vr session"
              }
              onClick={() => void onEnterVR()}
            >
              <span className="g">
                <HeadsetIcon size={15} />
              </span>
              <span>
                {ui.xr === "presenting"
                  ? "In headset"
                  : entering
                    ? "Entering…"
                    : supported === false
                      ? "VR unavailable"
                      : supported === null
                        ? "Checking VR…"
                        : "Enter VR"}
              </span>
            </button>
            {ui.xr === "presenting" && (
              <button
                type="button"
                className="mini mini--full"
                onClick={() => void eng()?.exitVR()}
              >
                Exit VR
              </button>
            )}

            <div className="vr-quick-actions">
              <button
                type="button"
                className="vr-place-btn"
                title="Place the current shape without leaving line mode"
                onClick={() => eng()?.placeCurrentShape()}
              >
                Place {shapeLabel}
              </button>
              <div className="vr-quick-row">
                <button
                  type="button"
                  className="mini"
                  disabled={!ui.canUndo}
                  title="Undo (Ctrl+Z)"
                  onClick={() => eng()?.undo()}
                >
                  Undo
                </button>
                <button
                  type="button"
                  className="mini"
                  disabled={!ui.canRedo}
                  title="Redo (Ctrl+Shift+Z)"
                  onClick={() => eng()?.redo()}
                >
                  Redo
                </button>
                <button
                  type="button"
                  className={"mini" + (sceneControlsOpen ? " active" : "")}
                  aria-expanded={sceneControlsOpen}
                  aria-controls="vr-scene-controller"
                  aria-label={
                    sceneControlsOpen
                      ? "Hide scene controller"
                      : "Scene controller"
                  }
                  title="Scene controller"
                  onClick={() => setSceneControlsOpen((v) => !v)}
                >
                  {sceneControlsOpen ? "Hide ctrl" : "Scene ctrl"}
                </button>
              </div>
            </div>

            <div className="vr-tabs" role="tablist" aria-label="VR tools">
              {VR_TABS.map((tab, index) => {
                const selected = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    ref={(node) => {
                      tabRefs.current[index] = node;
                    }}
                    type="button"
                    role="tab"
                    id={`vr-tab-${tab.id}`}
                    aria-selected={selected}
                    aria-controls={`vr-panel-${tab.id}`}
                    tabIndex={selected ? 0 : -1}
                    className={"vr-tab" + (selected ? " is-active" : "")}
                    onClick={() => setActiveTab(tab.id)}
                    onKeyDown={(e) => onTabKeyDown(e, index)}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div ref={toolbarBodyRef} className="vr-toolbar__body">
            {sceneControlsOpen && (
              <div id="vr-scene-controller" className="vr-scene-controller">
                <SceneController
                  variant="vr"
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
              </div>
            )}

            <div
              role="tabpanel"
              id="vr-panel-build"
              aria-labelledby="vr-tab-build"
              hidden={activeTab !== "build"}
              className="vr-tabpanel"
            >
              <div className="shape-grid vr-shape-grid">
                {VR_SHAPES.map((s) => (
                  <Magnet key={s} strength={0.2}>
                    <button
                      type="button"
                      className={
                        "shape-btn vr-shape-btn" +
                        (ui.shape === s ? " active" : "")
                      }
                      aria-pressed={ui.shape === s}
                      title={SHAPE_LABELS[s]}
                      onClick={() => eng()?.setShape(s)}
                    >
                      <span className="g">
                        <ShapeGlyph shape={s} size={14} />
                      </span>
                      <span>{VR_SHAPE_SHORT_LABELS[s]}</span>
                    </button>
                  </Magnet>
                ))}
              </div>
              <div className="vr-color-row">
                <ColorWell
                  color={ui.color}
                  onChange={(c) => eng()?.setColor(c)}
                />
                <span className="vr-color-tag" aria-hidden="true">
                  Color
                </span>
              </div>
              <div className="vr-line-controls">
                <button
                  type="button"
                  className={
                    "shape-btn shape-btn--full vr-line-btn" +
                    (ui.lineMode ? " active" : "")
                  }
                  aria-pressed={ui.lineMode}
                  onClick={() => eng()?.setLineMode(!ui.lineMode)}
                >
                  <span className="g">
                    <LineToolIcon size={14} />
                  </span>
                  <span>Line mode: {ui.lineMode ? "On" : "Off"}</span>
                </button>
                {ui.lineMode && (
                  <div className="tool-row">
                    <button
                      type="button"
                      className="mini mini--full active"
                      onClick={() => eng()?.dropLinePointAtCursor()}
                    >
                      Drop line point
                    </button>
                  </div>
                )}
                <div className="tool-row">
                  <button
                    type="button"
                    className="mini"
                    onClick={() => eng()?.finishLine()}
                  >
                    Finish
                  </button>
                  <button
                    type="button"
                    className="mini mini--danger"
                    onClick={() => eng()?.clearLines()}
                  >
                    Clear lines
                  </button>
                </div>
              </div>
            </div>

            <div
              role="tabpanel"
              id="vr-panel-scene"
              aria-labelledby="vr-tab-scene"
              hidden={activeTab !== "scene"}
              className="vr-tabpanel"
            >
              <h2>SCENE FILES</h2>
              <div className="tool-row">
                <button type="button" className="mini" onClick={onExportFile}>
                  <DownloadIcon size={13} />
                  <span>Export</span>
                </button>
                <button
                  type="button"
                  className="mini"
                  onClick={() => fileRef.current?.click()}
                >
                  <UploadIcon size={13} />
                  <span>Import</span>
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
              <h2>WORKSPACE</h2>
              <div className="tool-row">
                <button
                  type="button"
                  className="mini mini--full"
                  aria-pressed={ui.grid}
                  onClick={() => eng()?.toggleGrid()}
                >
                  Grid: {ui.grid ? "On" : "Off"}
                </button>
              </div>
              <div className="tool-row">
                <button
                  type="button"
                  className="mini mini--full mini--danger"
                  onClick={() => eng()?.clearAll()}
                >
                  Clear solids
                </button>
              </div>
              <p className="m-sub">
                Draft edits sync automatically between Desktop lab and VR. Use
                Save and Load below for named browser snapshots.
              </p>
            </div>

            <div
              role="tabpanel"
              id="vr-panel-display"
              aria-labelledby="vr-tab-display"
              hidden={activeTab !== "display"}
              className="vr-tabpanel"
            >
              <h2>DISPLAY</h2>
              <AccentSection headingLevel={3} />
            </div>

            <div className="toolbar__scroll-fade" aria-hidden="true" />
          </div>

          <div className="vr-toolbar__footer">
            <button
              type="button"
              className="mini"
              onClick={() => eng()?.saveToStorage()}
            >
              Save
            </button>
            <button
              type="button"
              className="mini"
              onClick={() => eng()?.loadFromStorage()}
            >
              Load
            </button>
            <ThemeToggle />
          </div>
        </aside>

        <aside
          ref={hintRef}
          id="vr-controls-hint"
          className={
            "hint vr-hint" + (mobileHintOpen ? "" : " is-mobile-hidden")
          }
          role="region"
          tabIndex={0}
          aria-label="VR and keyboard controls"
        >
          <h2>VR CONTROLS</h2>
          <div>
            <kbd>trigger</kbd> tap = place / line point
          </div>
          <div>
            <kbd>grip</kbd> hold = grab + drag
          </div>
          <div>
            <kbd>right stick ↕</kbd> ray depth
          </div>
          <div>
            <kbd>left stick ↕</kbd> rig height
          </div>
          <div>
            <kbd>pinch</kbd> (hands) = same as trigger
          </div>
          <h2>KEYBOARD &amp; PREVIEW</h2>
          <button
            type="button"
            className={"vr-shortcut-toggle" + (shortcutsOn ? " on" : "")}
            aria-pressed={shortcutsOn}
            onClick={toggleShortcuts}
          >
            Single-key shortcuts: {shortcutsOn ? "On" : "Off"}
          </button>
          <p className="m-sub vr-shortcut-note">
            {shortcutsOn
              ? "Single-key shortcuts ([, ], W/A/S/D, +/-, 0) work when the canvas has focus."
              : "Single-key shortcuts are off. Use Scene controller or navigation keys."}
          </p>
          <div>
            <kbd>Tab</kbd> focus canvas · <kbd>Space</kbd> place / line point
          </div>
          {shortcutsOn ? (
            <>
              <div>
                <kbd>[</kbd> <kbd>]</kbd> select solid · <kbd>Del</kbd> delete
                selected
              </div>
              <div>
                <kbd>Arrows</kbd> / <kbd>PgUp</kbd> <kbd>PgDn</kbd> move (
                <kbd>Shift</kbd> fine)
              </div>
              <div>
                <kbd>W</kbd>
                <kbd>A</kbd>
                <kbd>S</kbd>
                <kbd>D</kbd> orbit · <kbd>+</kbd> <kbd>-</kbd> zoom ·{" "}
                <kbd>0</kbd> reset
              </div>
              <div>
                <kbd>Enter</kbd> finish line · open <b>Scene controller</b> for
                single-click buttons
              </div>
            </>
          ) : (
            <>
              <div>
                <kbd>Del</kbd> delete selected · <kbd>Enter</kbd> finish line
              </div>
              <div>
                <kbd>Arrows</kbd> / <kbd>PgUp</kbd> <kbd>PgDn</kbd> move (
                <kbd>Shift</kbd> fine)
              </div>
              <div>
                Open <b>Scene controller</b> for single-click buttons
              </div>
            </>
          )}
          {ui.hint && <div className="m-sub lesson-panel__text">{ui.hint}</div>}
        </aside>
      </div>

      <div className="vr-bottom-bar">
        <button
          ref={toolsToggleRef}
          type="button"
          className="btn ghost vr-tools-toggle"
          aria-expanded={mobileToolsOpen}
          aria-controls="vr-toolbar"
          onClick={() => {
            setMobileToolsOpen((v) => {
              const next = !v;
              if (next) setMobileHintOpen(false);
              return next;
            });
          }}
        >
          {mobileToolsOpen ? "Hide tools" : "Tools"}
        </button>

        <button
          ref={hintToggleRef}
          type="button"
          className="btn ghost vr-hint-toggle"
          aria-expanded={mobileHintOpen}
          aria-controls="vr-controls-hint"
          onClick={() => {
            setMobileHintOpen((v) => {
              const next = !v;
              if (next) setMobileToolsOpen(false);
              return next;
            });
          }}
        >
          {mobileHintOpen ? "Hide controls" : "VR controls"}
        </button>
      </div>

      <div id="toast" ref={toastRef}></div>
    </div>
  );
}
