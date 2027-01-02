import { onReducedMotionChange, prefersReducedMotion } from "./motion";
import { clearToast, showToast } from "./toast";
/* HANDLAB 2D fallback engine — used when WebGL context creation fails.
 * Same public API surface as HandLabEngine (lib/engine.ts) so
 * components/HandLab.tsx can drive either one through a union type.
 * Renders a top-down 2D scene on the same canvas via Canvas2D, keeps
 * mouse + webcam hand-tracking input, measurements, save/load, PNG export.
 */

import type { NormalizedLandmark } from "@mediapipe/tasks-vision";
import {
  SHAPES,
  initialUiState,
  selectedStateEqual,
  type CamState,
  type ClipAxis,
  type EngineOpts,
  type HudNodes,
  type Measurement,
  type SceneData,
  type SelectedSolidState,
  type ShapeName,
  type StudioMaterial,
} from "./engine";
import { Sw3dRenderer, parseHexColor } from "./sw3d";
import type { SceneSnap } from "./lessons/checks";
import {
  chainLength,
  interiorAnglesDeg,
  pythagorasOf,
  sumDegrees,
} from "./geometry/chainMath";
import { perf } from "./perf/recorder";
import { PalmDepthProvider } from "./depth/palm";
import { DEPTH_RANGE } from "./depth/fusion";
import { HandCameraPipeline, type CamStage } from "./handPipeline";
import { HandSkeletonRenderer } from "./handSkeleton";
import {
  importSceneJsonText,
  isValidSceneData,
  loadSceneFromStorage,
  saveSceneToStorage,
} from "./sceneStorage";
import {
  SCALE_MAX,
  SCALE_MIN,
  TwoHandScaleController,
  clampedUniformScale,
} from "./twoHandScale";
import {
  type CoalesceKey,
  DEFAULT_HISTORY_LIMIT,
  SceneHistory,
} from "./sceneHistory";
import {
  ACCENTS,
  SCENE_THEMES,
  currentTheme,
  isAccentName,
  isValidCustomHex,
  onThemeChange,
} from "./theme";
import {
  cycleSelectionIndex,
  dispatchSceneKeyDown,
  formatCoords,
  type SceneObjectSummary,
} from "./sceneControl";

export { isSoftwareWebGL } from "./softwareGl";

interface Obj2D {
  id: number;
  s: ShapeName;
  c: string;
  x: number;
  y: number;
  /** Depth (toward the camera). 0 = the original single plane. */
  z: number;
  rot: number;
  /** Per-axis scale [sx, sy, sz] (parity with WebGL Three.js mesh.scale). */
  sx: number;
  sy: number;
  sz: number;
}

interface Chain2D {
  id: number;
  pts: { x: number; y: number }[];
  closed: boolean;
}

const WORLD_W = 8.4;
const WORLD_H = 5.4;

const SW3D_ADAPTIVE_STEPS = [1, 0.85, 0.72, 0.6, 0.5] as const;

/**
 * Step adaptive software-3D resolution down during sustained heavy frames
 * (>14 ms) and back up when fast (<7 ms), keeping a single uniform scale.
 */
export function nextSw3dAdaptiveScale(
  currentScale: number,
  rollingRenderMs: number,
): number {
  let idx = 0;
  for (let i = 0; i < SW3D_ADAPTIVE_STEPS.length; i++) {
    if (Math.abs(SW3D_ADAPTIVE_STEPS[i] - currentScale) < 0.01) {
      idx = i;
      break;
    }
  }
  if (rollingRenderMs > 14 && idx < SW3D_ADAPTIVE_STEPS.length - 1) {
    return SW3D_ADAPTIVE_STEPS[idx + 1];
  }
  if (rollingRenderMs < 7 && idx > 0) {
    return SW3D_ADAPTIVE_STEPS[idx - 1];
  }
  return SW3D_ADAPTIVE_STEPS[idx];
}

export class HandLabFallbackEngine {
  private opts: EngineOpts;
  private ctx: CanvasRenderingContext2D;
  private raf = 0;
  private disposed = false;
  private initialized = false;
  private dirty = true;
  private wasIdle = true;
  private snapDirty = true;
  private cachedSnap2d: {
    x: number;
    y: number;
    chain: Chain2D | null;
    seg: number;
  } | null = null;
  private lastSnapX = NaN;
  private lastSnapY = NaN;
  private lastHudX = NaN;
  private lastHudY = NaN;
  private lastHudZ = NaN;
  private lastT = performance.now();
  private onDocVisibility = (): void => {
    if (document.hidden) {
      this.wasIdle = true;
    } else if (this.dirty || this.needsContinuousRender()) {
      this.requestRender(false);
    }
  };

  private shape: ShapeName = initialUiState.shape;
  private color: string = initialUiState.color;
  private spawnScale: [number, number, number] = [1, 1, 1];
  private lineMode = false;
  private snapOn = true;
  private spin = false;
  private grid = true;
  private _cam: CamState = "idle";
  private _camStage: CamStage = "idle";

  private objs: Obj2D[] = [];
  private chains: Chain2D[] = [];
  private activeLine: Chain2D | null = null;
  private idSeq = 0;

  private cursor = { x: 0, y: 0, z: 0 };
  private hovered: Obj2D | null = null;
  private selected: Obj2D | null = null;
  private dragging: Obj2D | null = null;
  private downPos = { x: 0, y: 0 };
  private pinchHeld = false;
  private history = new SceneHistory<{
    scene: SceneData;
    activeLineIdx: number | null;
  }>(DEFAULT_HISTORY_LIMIT);
  private pendingDragSnapshot: {
    scene: SceneData;
    activeLineIdx: number | null;
  } | null = null;

  private hudCache: Record<string, string> = {};
  // Perf: canvas is position:fixed inset:0 with style w/h synced to the
  // viewport in onResize, so getBoundingClientRect() is stable between
  // resizes. Cache it (and the derived world scale + theme palette) instead
  // of forcing layout + style recalc per object per frame.
  private viewW = 0;
  private viewH = 0;
  private viewBase = 1;
  private themeOff: (() => void) | null = null;
  private reducedMotion = prefersReducedMotion();
  private motionOff: (() => void) | null = null;
  // Rust/WASM software 3D rasterizer (loaded async, zero WebGL required).
  private sw3d: Sw3dRenderer | null = null;
  private wireframe = false;
  private matMode: StudioMaterial = "standard";
  private detail = 1;
  private clipAxis: ClipAxis = null;
  private clipPos = 0;
  private camYaw = 0.22;
  private camPitch = 0.26;
  private camDist = 9.0;
  private defaultCamDist = 9.0;
  private orbiting = false;
  private pendingOrbit = false;
  private orbitStartX = 0;
  private orbitStartY = 0;
  private orbitLastX = 0;
  private orbitLastY = 0;
  private lastSw3dSig = 0;
  private rgbCache = new Map<string, number>();
  private cachedAccentNum = SCENE_THEMES.light.cursor;
  private cachedSw3dColors = {
    line: 0xf59e0b,
    snap: 0x2e7d46,
    cursor: 0x0ea5e9,
    pinch: 0x2e7d46,
  };
  private swObjDesc: Parameters<Sw3dRenderer["pushObject"]>[0] = {
    shape: "cube",
    x: 0,
    y: 0,
    z: 0,
    sx: 1,
    sy: 1,
    sz: 1,
    rotY: 0,
    rotX: 0.2,
    rgb: 0x0ea5e9,
    hovered: false,
    selected: false,
  };
  private sw3dRenderMs = 0;
  private sw3dAdaptiveScale = 1;
  private sw3dIdleFrames = 0;
  private cachedC: {
    bg: string;
    gridFaint: string;
    grid: string;
    snap: string;
    line: string;
    vertex: string;
    unselected: string;
    cursor: string;
    pinch: string;
    halo: string;
  } | null = null;

  // webcam / hand tracking
  private pipeline: HandCameraPipeline;
  private skelRenderer: HandSkeletonRenderer;
  private lostFrames = 0;
  // Cursor depth (parity with the WebGL engine's drive): palm-size baseline
  // rate-limited through smoothZ, plus the second-hand height slider.
  // Positive = toward the camera; the sw3d path renders objects off the
  // z=0 plane, the plain top-down canvas path ignores z by design.
  private palm = new PalmDepthProvider();
  private smoothZ = 0;
  private fSize = 0;
  private sizeInit = false;
  private pinchState = false;
  private pinchState2 = false;
  private handActive = false;
  private lastHandOn = false;
  private lastHandCount = 0;
  private lastCount = 0;
  private anchor: { hx: number; hy: number; bx: number; by: number } | null =
    null;
  // two-hand pinch-scale (mirrors the WebGL engine gesture)
  private scaleCtrl = new TwoHandScaleController<
    Obj2D,
    [number, number, number]
  >({
    pickTarget: () =>
      this.dragging ??
      this.selected ??
      this.hovered ??
      this.nearestObj(this.cursor.x, this.cursor.y, 0.5),
    isTargetAlive: (t) => this.objs.includes(t),
    captureStart: (t) => [t.sx, t.sy, t.sz],
    applyScale: (t, start, factor) => {
      const [sx, sy, sz] = clampedUniformScale(start, factor);
      t.sx = sx;
      t.sy = sy;
      t.sz = sz;
      this.requestRender?.(true);
    },
    onStart: () => {
      this.toast("scaling — spread to enlarge, close to shrink (2D)");
      this.opts.onAnnounce?.("Scaling started", "polite");
    },
    onEnd: (t, factor) => {
      this.toast(`scaled x${factor.toFixed(2)} (2D)`);
      this.opts.onAnnounce?.(`Scaled ${factor.toFixed(2)} times`, "polite");
      if (t === this.selected) {
        this.emit();
      }
      this.requestRender?.(true);
      this.opts.onScene?.();
    },
  });
  private shortcutsEnabled = true;
  private allowedShapes: readonly ShapeName[] = SHAPES;

  constructor(opts: EngineOpts) {
    this.opts = opts;
    this.shortcutsEnabled = opts.shortcutsEnabled ?? true;
    const ctx = opts.canvas.getContext("2d");
    if (!ctx) {
      throw new Error(
        "2D canvas is also unavailable in this browser — HANDLAB cannot render here. Try a standard Chrome, Edge, or Safari window.",
      );
    }
    this.ctx = ctx;
    this.skelRenderer = new HandSkeletonRenderer({
      canvas: opts.skel,
      video: opts.video,
      observeResize: true,
      hashSkip: true,
      defer: true,
      getAccentColor: () => this.cachedAccentNum,
    });
    this.pipeline = new HandCameraPipeline({
      video: opts.video,
      trackerFactory: opts.trackerFactory ?? null,
      frameRate: { ideal: 30, max: 30 },
      inlineDelegate: "cpu-only",
      modelLiveLabel: () => "hand model: live (2D)",
      liveToast: "webcam live (2D) — move your index finger",
      fpsSuffix: " fps (2D)",
      setHudText: (id, text) => this.setText(id, text),
      emitCam: (state) => this.emitCam(state),
      onCamStage: (stage) => {
        this._camStage = stage;
        this.emit();
      },
      onCamError: (error, context) => {
        this.opts.onError?.({ source: "camera", error, context });
      },
      toast: (msg) => this.toast(msg),
      onHands: (hands) => this.processHands(hands),
      onHandLost: () => this.resetHandInput(),
      onCamLive: () => this.opts.onCamLive?.(),
    });

    this.onResize();
    this.refreshTheme();
    this.themeOff = onThemeChange(() => this.refreshTheme());
    this.motionOff = onReducedMotionChange((reduced) => {
      this.reducedMotion = reduced;
      if (reduced && this.spin) {
        this.spin = false;
        this.emit();
      }
      this.requestRender(false);
    });
    document.addEventListener("visibilitychange", this.onDocVisibility);
    window.addEventListener("pointermove", this.onPointerMove);
    window.addEventListener("pointerup", this.onPointerUp);
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("resize", this.onResize);
    window.visualViewport?.addEventListener("resize", this.onResize);
    window.addEventListener("orientationchange", this.onResize);
    opts.canvas.addEventListener("pointerdown", this.onCanvasPointerDown);
    opts.canvas.addEventListener("contextmenu", this.onContextMenu);
    opts.canvas.addEventListener("wheel", this.onWheel, { passive: false });

    // Load the Rust/WASM 3D software rasterizer asynchronously (~59KB).
    // Until it resolves, draw() uses the instant 2D canvas path so first paint
    // is never blocked.
    void Sw3dRenderer.load()
      .then((renderer) => {
        if (this.disposed) return;
        this.sw3d = renderer;
        this.syncSw3dTheme();
        this.syncSw3dFlags();
        renderer.setCamera(this.camYaw, this.camPitch, this.camDist);
        this.requestRender(false);
      })
      .catch(() => {
        /* stay on 2D canvas fallback if WASM fails to load */
      });

    // Start with an empty scene — user places shapes.
    this.setCount();
    this.emit();
    this.initialized = true;
    this.lastT = performance.now();
    this.loop(this.lastT);

    // Debug handle, mirrors lib/engine.ts (console: __lab.cursor/.engine).
    (window as unknown as Record<string, unknown>).__lab = {
      cursor: this.cursor,
      engine: this,
    };
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.skelRenderer.dispose();
    this.themeOff?.();
    this.themeOff = null;
    this.motionOff?.();
    this.motionOff = null;
    document.removeEventListener("visibilitychange", this.onDocVisibility);
    window.removeEventListener("pointermove", this.onPointerMove);
    window.removeEventListener("pointerup", this.onPointerUp);
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("resize", this.onResize);
    window.visualViewport?.removeEventListener("resize", this.onResize);
    window.removeEventListener("orientationchange", this.onResize);
    this.opts.canvas.removeEventListener(
      "pointerdown",
      this.onCanvasPointerDown,
    );
    this.opts.canvas.removeEventListener("contextmenu", this.onContextMenu);
    this.opts.canvas.removeEventListener("wheel", this.onWheel);
    this.sw3d = null;
    // The pointer handlers style <body> (pointer/grab); without this the
    // cursor leaks onto every page the in-app <Link>s navigate to.
    document.body.style.cursor = "";
    clearToast(this.opts.toast);
    this.pipeline.dispose();
    delete (window as unknown as Record<string, unknown>).__lab;
  }

  /* ---------- public UI API (mirrors HandLabEngine) ---------- */

  setShape(s: ShapeName): void {
    this.shape = s;
    if (this.selected && this.selected.s !== s) {
      this.selected = null;
      this.requestRender?.(false);
      this.opts.onScene?.();
    }
    this.emit();
  }
  setColor(c: string): void {
    this.color = c;
    this.emit();
  }
  setSpawnScale(x: number, y: number, z: number): void {
    const cl = (v: number): number =>
      Number.isFinite(v) ? Math.min(SCALE_MAX, Math.max(SCALE_MIN, v)) : 1;
    this.spawnScale = [cl(x), cl(y), cl(z)];
  }
  setSelectedScale(x: number, y: number, z: number): void {
    const o = this.selected;
    if (!o) return;
    const cl = (v: number): number =>
      Number.isFinite(v) ? Math.min(SCALE_MAX, Math.max(SCALE_MIN, v)) : 1;
    o.sx = cl(x);
    o.sy = cl(y);
    o.sz = cl(z);
    this.requestRender?.(true);
  }
  setLineMode(on: boolean): void {
    this.lineMode = on;
    if (!on) this.activeLine = null;
    else this.toast("line mode (2D) — click to drop points");
    this.requestRender?.(true);
    this.emit();
  }
  setShortcutsEnabled(on: boolean): void {
    this.shortcutsEnabled = on;
  }
  setAllowedShapes(shapes: readonly ShapeName[]): void {
    this.allowedShapes = shapes;
  }
  toggleSnap(): void {
    this.snapOn = !this.snapOn;
    this.requestRender?.(true);
    this.emit();
  }
  private clearObjectsSilent(): void {
    this.objs.length = 0;
    if (this.setSelected) this.setSelected(null, true);
    else this.selected = null;
    this.dragging = null;
    this.hovered = null;
  }

  private clearLinesSilent(): void {
    this.chains.length = 0;
    this.activeLine = null;
  }

  private captureSnapshot(): {
    scene: SceneData;
    activeLineIdx: number | null;
  } {
    const activeLineIdx = this.activeLine
      ? this.chains.indexOf(this.activeLine)
      : -1;
    return {
      scene: this.exportScene(),
      activeLineIdx: activeLineIdx >= 0 ? activeLineIdx : null,
    };
  }

  private pushHistory(
    snapshot?: {
      scene: SceneData;
      activeLineIdx: number | null;
    },
    coalesce?: CoalesceKey,
    deferEmit = false,
  ): boolean {
    if (!this.history) return false;
    if (
      coalesce &&
      this.history.shouldCoalesce(coalesce.action, coalesce.target)
    ) {
      return false;
    }
    const prevCanUndo = this.history.canUndo;
    const prevCanRedo = this.history.canRedo;
    this.history.push(snapshot ?? this.captureSnapshot(), coalesce);
    const changed =
      this.history.canUndo !== prevCanUndo ||
      this.history.canRedo !== prevCanRedo;
    if (!deferEmit && this.opts && changed) {
      this.emit();
    }
    return changed;
  }

  private applySceneSnapshot(snap: {
    scene: SceneData;
    activeLineIdx: number | null;
  }): void {
    this.clearObjectsSilent();
    this.clearLinesSilent();
    for (const o of snap.scene.objects) {
      const cl = (v: unknown, fb = 1): number =>
        typeof v === "number" && Number.isFinite(v)
          ? Math.min(SCALE_MAX, Math.max(SCALE_MIN, v))
          : fb;
      const sx = cl(o.k?.[0], 1);
      const sy = cl(o.k?.[1], sx);
      const sz = cl(o.k?.[2], sx);
      this.objs.push({
        id: this.idSeq++,
        s: o.s,
        c: o.c,
        x: o.p[0],
        y: o.p[1],
        z: Math.max(-4, Math.min(4, o.p[2] ?? 0)),
        rot: o.r[2] ?? 0,
        sx,
        sy,
        sz,
      });
    }
    for (const ch of snap.scene.chains) {
      if (ch.length === 0) continue;
      this.chains.push({
        id: this.idSeq++,
        pts: ch.map((p) => ({ x: p[0], y: p[1] })),
        closed: ch.length >= 3,
      });
    }
    this.activeLine =
      snap.activeLineIdx !== null
        ? (this.chains[snap.activeLineIdx] ?? null)
        : null;
    this.requestRender?.(true);
    this.setCount();
    this.emitMath();
    if (this.opts) this.emit();
  }

  clearLines(): void {
    if (this.chains.length === 0) {
      this.toast("no lines to clear");
      return;
    }
    const removed = this.chains.length;
    this.pushHistory();
    this.clearLinesSilent();
    this.requestRender?.(true);
    this.toastWithUndo(
      `Lines cleared · ${removed} ${removed === 1 ? "chain" : "chains"} removed`,
    );
    this.emitMath();
  }
  undo(): void {
    if (!this.history) return;
    const prev = this.history.undo(this.captureSnapshot());
    if (!prev) return;
    this.applySceneSnapshot(prev);
    this.toast("Undone");
  }
  redo(): void {
    if (!this.history) return;
    const next = this.history.redo(this.captureSnapshot());
    if (!next) return;
    this.applySceneSnapshot(next);
    this.toast("Redone");
  }
  clearAll(): void {
    if (this.objs.length === 0) {
      this.toast("no solids to clear");
      return;
    }
    const removed = this.objs.length;
    const hadSelected = this.selected !== null;
    const historyChanged = this.pushHistory(undefined, undefined, true);
    this.clearObjectsSilent();
    this.requestRender?.(true);
    this.setCount();
    if ((historyChanged || hadSelected) && this.opts) this.emit();
    this.toastWithUndo(
      `Scene cleared · ${removed} ${removed === 1 ? "solid" : "solids"} removed`,
    );
  }
  recenter(): void {
    this.anchor = null;
    this.smoothZ = 0;
    this.palm.reset();
    this.toast("recentered — hold hand still, move from here");
  }
  /** Place the current shape at the live cursor — works in any mode,
   *  including line mode, so solids stay creatable while drawing chains. */
  placeCurrentShape(): void {
    this.placeShapeAt({ x: this.cursor.x, y: this.cursor.y });
  }
  /** Showcase first paint: hero solid at the world centre (API parity with
   *  the WebGL engine's placeCenter, so the landing stage isn't empty). */
  placeCenter(): void {
    this.placeShapeAt({ x: 0, y: 0 }, false);
  }
  toggleSpin(): void {
    this.spin = !this.spin;
    this.requestRender?.(false);
    this.emit();
  }
  toggleGrid(): void {
    this.grid = !this.grid;
    this.requestRender?.(false);
    this.emit();
  }

  /** The two-hand ruler measures in the WebGL scene — no-ops here, kept for
   *  API parity so the drawer chip stays inert in 2D fallback. */
  toggleRuler(): boolean {
    return false;
  }
  setRulerSpanCm(_cm: number): void {}

  exportScene(): SceneData {
    return {
      version: 1,
      objects: this.objs.map((o) => ({
        s: o.s,
        c: o.c,
        p: [o.x, o.y, o.z ?? 0],
        r: [0, 0, o.rot],
        // Preserve per-axis scale [sx, sy, sz] (matches WebGL exportScene).
        k: [o.sx, o.sy, o.sz],
      })),
      chains: this.chains.map((L) =>
        L.pts.map((p) => [p.x, p.y, 0] as [number, number, number]),
      ),
    };
  }

  /** Check-only snapshot without color/rotation fields (API parity with the
   *  WebGL engine's exportCheckSnap so HandLab calls one method on either). */
  exportCheckSnap(quizAnswers: Record<string, number> = {}): SceneSnap {
    return {
      objects: this.objs.map((o) => ({ s: o.s })),
      chains: this.chains.map((L) =>
        L.pts.map((p) => [p.x, p.y, 0] as [number, number, number]),
      ),
      quizAnswers,
    };
  }

  importScene(data: SceneData): boolean {
    if (
      !isValidSceneData(data, {
        isValidShape: (s) => SHAPES.includes(s as ShapeName),
        requireHexColor: true,
        validateScale: false,
      })
    ) {
      this.toast("scene data invalid — nothing loaded");
      return false;
    }
    this.pushHistory();
    this.clearObjectsSilent();
    this.clearLinesSilent();
    for (const o of data.objects) {
      const cl = (v: unknown, fb = 1): number =>
        typeof v === "number" && Number.isFinite(v)
          ? Math.min(SCALE_MAX, Math.max(SCALE_MIN, v))
          : fb;
      const sx = cl(o.k?.[0], 1);
      const sy = cl(o.k?.[1], sx);
      const sz = cl(o.k?.[2], sx);
      this.objs.push({
        id: this.idSeq++,
        s: o.s,
        c: o.c,
        x: o.p[0],
        y: o.p[1],
        z: Math.max(-4, Math.min(4, o.p[2] ?? 0)),
        rot: o.r[2] ?? 0,
        sx,
        sy,
        sz,
      });
    }
    for (const ch of data.chains) {
      if (ch.length === 0) continue;
      this.chains.push({
        id: this.idSeq++,
        pts: ch.map((p) => ({ x: p[0], y: p[1] })),
        closed: ch.length >= 3,
      });
    }
    this.setCount();
    this.emitMath();
    this.requestRender?.(true);
    this.toastWithUndo(
      `Scene loaded — ${data.objects.length} objects, ${data.chains.length} chains`,
    );
    return true;
  }

  importSceneJson(text: string): boolean {
    return importSceneJsonText<SceneData>(
      text,
      (data) => this.importScene(data),
      (msg) => this.toast(msg),
    );
  }

  saveToStorage(): void {
    saveSceneToStorage(this.exportScene(), (msg) => this.toast(msg));
  }

  loadFromStorage(): void {
    loadSceneFromStorage(
      (raw) => this.importSceneJson(raw),
      (msg) => this.toast(msg),
    );
  }

  exportPNG(): string | null {
    try {
      const url = this.opts.canvas.toDataURL("image/png");
      this.toast("photo captured (2D)");
      return url;
    } catch {
      this.toast("photo capture failed");
      return null;
    }
  }

  getMeasurements(): Measurement[] {
    return this.chains.map((L, i) => this.measure(L, i));
  }

  enableWebcam(): Promise<void> {
    return this.pipeline.enableWebcam();
  }

  cancelWebcamLoad(): void {
    this.pipeline.cancelWebcamLoad();
  }

  stopWebcam(): void {
    this.pipeline.stopWebcam();
  }

  /** Hand tracking is gone — the hand left, or the camera was released:
   *  drop every gesture so nothing sticks, and report waiting. */
  private resetHandInput(): void {
    this.handActive = false;
    this.pinchState = false;
    this.pinchState2 = false;
    this.scaleCtrl.end(true);
    this.pinchHeld = false;
    this.dragging = null;
    this.anchor = null;
    this.smoothZ = 0;
    this.sizeInit = false;
    // Same anchor reset as recenter(): the palm baseline is measured against
    // the distance the hand had when it was last seen, so keeping it would
    // report a stale depth delta when the hand (or camera) comes back.
    this.palm.reset();
    const hadHand = this.lastHandOn;
    this.lastHandOn = false;
    this.lastHandCount = 0;
    this.opts.hud["d-hand"].className = "dot off";
    this.opts.hud["t-hand"].textContent = "none";
    this.setText("t-pinch", "waiting");
    if (hadHand) {
      this.opts.onAnnounce?.("Hand tracking lost", "polite");
    }
    this.requestRender?.(true);
  }

  /* ---------- internals ---------- */

  private selectedState(): SelectedSolidState | null {
    const o = this.selected;
    if (!o) return null;
    return {
      shape: o.s,
      scale: [o.sx ?? 1, o.sy ?? 1, o.sz ?? 1],
    };
  }

  private setSelected(o: Obj2D | null, silent = false): void {
    const prevState = this.selectedState?.() ?? null;
    const changed = this.selected !== o;
    this.selected = o;
    if (changed) {
      this.history?.resetCoalescing?.();
      if (!silent) {
        this.requestRender?.(false);
        if (!selectedStateEqual(prevState, this.selectedState?.() ?? null)) {
          this.emit?.();
        }
        this.opts.onScene?.();
      }
    }
  }

  private emit(): void {
    this.opts.emit({
      shape: this.shape,
      color: this.color,
      lineMode: this.lineMode,
      snapOn: this.snapOn,
      spin: this.spin,
      grid: this.grid,
      cam: this._cam,
      selected: this.selectedState(),
      canUndo: this.history?.canUndo ?? false,
      canRedo: this.history?.canRedo ?? false,
      camStage: this._camStage,
      depth: { enabled: false, status: "off" },
    });
  }

  private emitCam(s: CamState): void {
    this._cam = s;
    this.emit();
  }

  private toast(s: string): void {
    showToast(this.opts.toast, s, 1400);
  }

  private toastWithUndo(s: string): void {
    if (this.opts?.toast) {
      showToast(this.opts.toast, s, 5000, {
        label: "Undo",
        onAction: () => this.undo(),
      });
    } else {
      this.toast(s);
    }
  }

  private setText(id: keyof HudNodes, txt: string): void {
    if (this.hudCache[id] !== txt) {
      this.hudCache[id] = txt;
      this.opts.hud[id].textContent = txt;
    }
  }

  private setCount(): void {
    const count = this.objs.length;
    this.opts.hud["t-count"].textContent = String(count);
    if (this.lastCount !== count) {
      this.lastCount = count;
      this.opts.onAnnounce?.(
        `${count} ${count === 1 ? "object" : "objects"} placed`,
        "polite",
      );
    }
    this.opts.onScene?.();
  }

  private emitMath(): void {
    this.opts.onMath?.(this.getMeasurements());
    this.opts.onScene?.();
  }

  private measure(L: Chain2D, i: number): Measurement {
    const pts = L.pts.map((p) => [p.x, p.y, 0] as [number, number, number]);
    const n = pts.length;
    const segs = Math.max(0, n - 1 + (L.closed && n > 2 ? 1 : 0));
    const total = chainLength(pts, L.closed);
    let area = 0;
    let cx = 0;
    let cy = 0;
    if (L.closed && n >= 3) {
      for (let k = 0; k < n; k++) {
        const [x0, y0] = pts[k];
        const [x1, y1] = pts[(k + 1) % n];
        const cr = x0 * y1 - x1 * y0;
        area += cr;
        cx += (x0 + x1) * cr;
        cy += (y0 + y1) * cr;
      }
      area /= 2;
      const denom = 6 * (area || 1e-9);
      cx /= denom;
      cy /= denom;
    } else if (n) {
      for (const p of pts) {
        cx += p[0];
        cy += p[1];
      }
      cx /= n;
      cy /= n;
    }
    const angles = interiorAnglesDeg(pts, L.closed);
    // Mirrors lib/engine.ts getMeasurements: sum of interior angles for
    // closed loops, Pythagoras triple data for open 3-point chains.
    const angleSum = L.closed && angles.length > 0 ? sumDegrees(angles) : null;
    const pythag = !L.closed ? pythagorasOf(pts) : null;
    return {
      id: L.id || i,
      pts,
      segs,
      total,
      closed: L.closed,
      perimeter: L.closed ? total : 0,
      area: Math.abs(area),
      centroid: [cx, cy, 0],
      normal: [0, 0, 1],
      angles,
      minAngle: angles.length ? Math.min(...angles) : null,
      maxAngle: angles.length ? Math.max(...angles) : null,
      angleSum,
      pythag,
    };
  }

  private updateViewCache(): void {
    const w = window.innerWidth || 1;
    const h = window.innerHeight || 1;
    this.viewW = w;
    this.viewH = h;
    this.viewBase = Math.min(w / WORLD_W, h / WORLD_H);
  }

  /** Wireframe overlay for placed solids (Rust/WASM 3D Studio). */
  setWireframe(on: boolean): void {
    if (on === this.wireframe) return;
    this.wireframe = on;
    this.syncSw3dFlags();
    this.requestRender?.(false);
  }

  /** Material shading mode (standard / clay / flat) in Rust/WASM 3D. */
  setMaterialMode(mode: StudioMaterial): void {
    if (mode === this.matMode) return;
    this.matMode = mode;
    this.syncSw3dFlags();
    this.requestRender?.(false);
  }

  /** Tessellation level 0-2 in Rust/WASM 3D. */
  setDetail(level: number): void {
    const next = Math.min(2, Math.max(0, Math.round(level)));
    if (next === this.detail) return;
    this.detail = next;
    this.syncSw3dFlags();
    this.requestRender?.(false);
  }

  /** Cross-section slicing plane in Rust/WASM 3D. */
  setClip(axis: ClipAxis, pos: number): void {
    const nextPos = Number.isFinite(pos) ? Math.min(3, Math.max(-3, pos)) : 0;
    if (axis === this.clipAxis && nextPos === this.clipPos) return;
    this.clipAxis = axis;
    this.clipPos = nextPos;
    this.syncSw3dFlags();
    this.requestRender?.(false);
  }

  /** Match WebGL camera distance framing (used by ShowcaseLab hero paint). */
  setCameraDistance(d: number): void {
    if (!Number.isFinite(d)) return;
    this.camDist = Math.max(3.2, Math.min(16, d));
    this.defaultCamDist = this.camDist;
    this.sw3d?.setCamera(this.camYaw, this.camPitch, this.camDist);
    this.requestRender?.(false);
  }

  getSceneObjects(): SceneObjectSummary[] {
    return this.objs.map((o, index) => ({
      index,
      shape: o.s,
      color: o.c,
      position: [o.x, o.y, o.z],
      selected: o === this.selected,
    }));
  }

  selectObjectByIndex(index: number | null): void {
    if (index === null) {
      if (this.setSelected) this.setSelected(null);
      else {
        if (this.selected !== null) {
          this.selected = null;
          this.history?.resetCoalescing?.();
        }
        this.requestRender?.(false);
        this.opts.onScene?.();
      }
      this.toast("selection cleared");
      return;
    }
    const target = this.objs[index];
    if (!target) return;
    if (this.setSelected) this.setSelected(target);
    else {
      if (this.selected !== target) {
        this.selected = target;
        this.history?.resetCoalescing?.();
      }
      this.requestRender?.(false);
      this.opts.onScene?.();
    }
    this.toast(
      `selected #${index + 1} ${target.s} at ${formatCoords(target.x, target.y, target.z)}`,
    );
  }

  cycleSelection(delta = 1): void {
    const next = cycleSelectionIndex(
      this.objs.length,
      this.selected ? this.objs.indexOf(this.selected) : -1,
      delta,
    );
    if (next === null) this.toast("no placed solids to select");
    else this.selectObjectByIndex(next);
  }

  nudgeSelectedOrCursor(dx: number, dy: number, dz: number): void {
    const clampX = (v: number) =>
      Math.max(-WORLD_W / 2, Math.min(WORLD_W / 2, v));
    const clampY = (v: number) =>
      Math.max(-WORLD_H / 2, Math.min(WORLD_H / 2, v));
    const clampZ = (v: number) => Math.max(-3.9, Math.min(3.9, v));
    if (this.selected && this.objs.includes(this.selected)) {
      this.pushHistory?.(undefined, {
        action: "nudge",
        target: this.selected,
      });
      this.selected.x = clampX(this.selected.x + dx);
      this.selected.y = clampY(this.selected.y + dy);
      this.selected.z = clampZ(this.selected.z + dz);
      this.requestRender?.(true);
      this.opts.onScene?.();
      const idx = this.objs.indexOf(this.selected);
      this.toast(
        `moved #${idx + 1} ${this.selected.s} to ${formatCoords(this.selected.x, this.selected.y, this.selected.z)}`,
      );
      return;
    }
    this.cursor.x = clampX(this.cursor.x + dx);
    this.cursor.y = clampY(this.cursor.y + dy);
    this.cursor.z = clampZ(this.cursor.z + dz);
    this.requestRender?.(false);
    this.toast(
      `cursor at ${formatCoords(this.cursor.x, this.cursor.y, this.cursor.z)}`,
    );
  }

  deleteSelected(): boolean {
    const target = this.selected || this.dragging || this.hovered;
    if (!target) return false;
    const historyChanged =
      this.pushHistory?.(undefined, undefined, true) ?? false;
    const prevSel = this.selectedState?.() ?? null;
    const idx = this.objs.indexOf(target);
    if (idx !== -1) this.objs.splice(idx, 1);
    if (this.selected === target) {
      if (this.setSelected) this.setSelected(null, true);
      else this.selected = null;
    }
    const selChanged = !selectedStateEqual(
      prevSel,
      this.selectedState?.() ?? null,
    );
    if (this.dragging === target) this.dragging = null;
    if (this.hovered === target) this.hovered = null;
    this.requestRender?.(true);
    this.setCount();
    if ((historyChanged || selChanged) && this.opts) this.emit?.();
    const msg = `deleted ${target.s} (${this.objs.length} remaining)`;
    if (this.toastWithUndo) this.toastWithUndo(msg);
    else this.toast(msg);
    return true;
  }

  dropLinePointAtCursor(): void {
    if (!this.lineMode) {
      this.setLineMode(true);
    }
    this.placeLinePoint({ x: this.cursor.x, y: this.cursor.y });
  }

  finishLine(): void {
    if (this.activeLine) {
      this.pushHistory?.();
      this.activeLine = null;
      this.requestRender?.(true);
      this.toast("chain done");
      this.emitMath();
    } else if (this.lineMode) {
      this.setLineMode(false);
    }
  }

  orbitCameraBy(dAzimuth: number, dPolar: number): void {
    this.camYaw += dAzimuth;
    this.camPitch = Math.max(-1.25, Math.min(1.25, this.camPitch + dPolar));
    this.sw3d?.setCamera(this.camYaw, this.camPitch, this.camDist);
    this.requestRender?.(false);
  }

  zoomCameraBy(delta: number): void {
    this.camDist = Math.max(3.2, Math.min(16, this.camDist + delta));
    this.sw3d?.setCamera(this.camYaw, this.camPitch, this.camDist);
    this.requestRender?.(false);
  }

  resetCameraView(): void {
    this.camYaw = 0.22;
    this.camPitch = 0.26;
    this.camDist = this.defaultCamDist;
    this.sw3d?.setCamera(this.camYaw, this.camPitch, this.camDist);
    this.requestRender?.(false);
    this.toast("camera view reset");
  }

  private onWheel = (e: WheelEvent): void => {
    if (!this.sw3d) return;
    e.preventDefault();
    this.camDist = Math.max(3.2, Math.min(16, this.camDist + e.deltaY * 0.006));
    this.sw3d.setCamera(this.camYaw, this.camPitch, this.camDist);
    this.requestRender(false);
  };

  private syncSw3dFlags(): void {
    this.sw3d?.setFlags({
      showGrid: this.grid,
      wireframe: this.wireframe,
      matMode: this.matMode,
      detail: this.detail,
      clipAxis: this.clipAxis,
      clipPos: this.clipPos,
    });
  }

  private syncSw3dTheme(): void {
    if (!this.sw3d) return;
    const t = SCENE_THEMES[currentTheme()];
    this.sw3d.setTheme(t.bg, t.gridMain, t.gridCenter, t.bounds);
  }

  private onContextMenu = (e: MouseEvent): void => {
    if (this.sw3d) e.preventDefault();
  };

  private refreshTheme(): void {
    this.syncSw3dTheme();
    // Mirrors sceneAccentFor() in lib/theme.ts — keep the preset/custom
    // mapping in sync if that function changes.
    const dark = document.documentElement.dataset.theme === "dark";
    const rawScheme = document.documentElement.dataset.accent ?? "teal";
    const scheme = isAccentName(rawScheme) ? rawScheme : "teal";
    let accentNum: number;
    if (scheme === "custom") {
      const inline = document.documentElement.style
        .getPropertyValue("--color-accent")
        .trim();
      accentNum = isValidCustomHex(inline)
        ? parseInt(inline.slice(1), 16)
        : dark
          ? ACCENTS.teal.dark.scene
          : ACCENTS.teal.light.scene;
    } else {
      accentNum = dark
        ? ACCENTS[scheme].dark.scene
        : ACCENTS[scheme].light.scene;
    }
    this.cachedAccentNum = accentNum;
    const accentCss = `#${accentNum.toString(16).padStart(6, "0")}`;
    const ar = (accentNum >> 16) & 255;
    const ag = (accentNum >> 8) & 255;
    const ab = accentNum & 255;
    this.cachedC = {
      bg: dark ? "#11100E" : "#FCFCF9",
      gridFaint: dark ? "rgba(237,233,226,.10)" : "rgba(39,37,30,.12)",
      grid: dark ? "#2A2721" : "#CFC9B8",
      snap: dark ? "#3ddc84" : "#2E7D46",
      line: dark ? "#ffb224" : "#B26A00",
      vertex: dark ? "#ffd76a" : "#9B6C22",
      unselected: dark ? "#ffe27a" : "#9B6C22",
      cursor: accentCss,
      pinch: dark ? "#3ddc84" : "#2E7D46",
      halo: `rgba(${ar},${ag},${ab},${dark ? ".4" : ".35"})`,
    };
    this.cachedSw3dColors.line = parseHexColor(this.cachedC.line, 0xf59e0b);
    this.cachedSw3dColors.snap = parseHexColor(this.cachedC.snap, 0x2e7d46);
    this.cachedSw3dColors.cursor = accentNum;
    this.cachedSw3dColors.pinch = parseHexColor(this.cachedC.pinch, 0x2e7d46);
    this.requestRender?.(false);
  }

  private cachedRgb(css: string, fallback = 0x0ea5e9): number {
    let rgb = this.rgbCache.get(css);
    if (rgb === undefined) {
      rgb = parseHexColor(css, fallback);
      if (this.rgbCache.size < 256) this.rgbCache.set(css, rgb);
    }
    return rgb;
  }

  private toWorld(clientX: number, clientY: number): { x: number; y: number } {
    // Cached viewport (see updateViewCache): canvas is fullscreen fixed.
    const w = this.viewW || window.innerWidth || 1;
    const h = this.viewH || window.innerHeight || 1;
    // When the Rust/WASM 3D engine is active, intersect the perspective camera
    // ray with the z=0 plane so picking/dragging aligns at any orbit angle.
    if (this.sw3d) {
      const hit = this.sw3d.unprojectZ0(clientX / w, clientY / h);
      if (hit) return hit;
    }
    const base = this.viewBase || Math.min(w / WORLD_W, h / WORLD_H);
    const px = clientX;
    const py = clientY;
    // Canvas origin is at viewport origin (fixed inset:0, same size).
    return {
      x: (px - w / 2) / base,
      y: -(py - h / 2) / base,
    };
  }

  private toScreen(x: number, y: number): { x: number; y: number } {
    const w = this.viewW || window.innerWidth || 1;
    const h = this.viewH || window.innerHeight || 1;
    const base = this.viewBase || Math.min(w / WORLD_W, h / WORLD_H);
    return { x: w / 2 + x * base, y: h / 2 - y * base };
  }

  private nearestObj(x: number, y: number, r = 0.5): Obj2D | null {
    let best: Obj2D | null = null;
    let bd = r;
    for (const o of this.objs) {
      const d = Math.hypot(o.x - x, o.y - y);
      if (d < bd) {
        bd = d;
        best = o;
      }
    }
    return best;
  }

  private static SNAP_R = 0.3;

  private findSnap(p: { x: number; y: number }): {
    x: number;
    y: number;
    chain: Chain2D | null;
    seg: number;
  } | null {
    if (!this.snapOn) return null;
    let best: {
      x: number;
      y: number;
      chain: Chain2D | null;
      seg: number;
    } | null = null;
    let bd = HandLabFallbackEngine.SNAP_R;
    // pass 1: existing vertices (preferred — chains share the exact point)
    for (const L of this.chains) {
      for (const q of L.pts) {
        const d = Math.hypot(q.x - p.x, q.y - p.y);
        if (d < bd) {
          bd = d;
          best = { x: q.x, y: q.y, chain: L, seg: -1 };
        }
      }
    }
    // pass 2: shape centers
    if (!best) {
      for (const o of this.objs) {
        const d = Math.hypot(o.x - p.x, o.y - p.y);
        if (d < bd) {
          bd = d;
          best = { x: o.x, y: o.y, chain: null, seg: -1 };
        }
      }
    }
    // pass 3: anywhere along another chain's segments, so tapping mid-line
    // connects to it (the caller drops a vertex there for a true junction)
    for (const L of this.chains) {
      if (L === this.activeLine || L.pts.length < 2) continue;
      const n = L.pts.length;
      const segs = L.closed ? n : n - 1;
      for (let i = 0; i < segs; i++) {
        const a = L.pts[i];
        const b = L.pts[(i + 1) % n];
        const abx = b.x - a.x;
        const aby = b.y - a.y;
        const len2 = abx * abx + aby * aby;
        if (len2 < 1e-9) continue;
        let t = ((p.x - a.x) * abx + (p.y - a.y) * aby) / len2;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const cx = a.x + abx * t;
        const cy = a.y + aby * t;
        const d = Math.hypot(p.x - cx, p.y - cy);
        if (d < bd) {
          bd = d;
          best = { x: cx, y: cy, chain: L, seg: i };
        }
      }
    }
    return best;
  }

  private onResize = (): void => {
    const cv = this.opts.canvas;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    // NOTE: #scene is position:fixed;inset:0, but a canvas is a *replaced*
    // element, so inset alone keeps its 300x150 intrinsic box. The WebGL
    // engine avoids this via renderer.setSize (which sets style w/h).
    // Mirror that here or the 2D scene collapses into the top-left corner.
    const w = window.innerWidth;
    const h = window.innerHeight;
    cv.style.width = `${w}px`;
    cv.style.height = `${h}px`;
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    this.updateViewCache();
    this.requestRender(false);
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (this.pendingOrbit && this.sw3d && !this.orbiting) {
      if (
        Math.hypot(e.clientX - this.orbitStartX, e.clientY - this.orbitStartY) >
        4
      ) {
        this.orbiting = true;
        this.pinchHeld = false;
        document.body.style.cursor = "grabbing";
      }
    }
    if (this.orbiting && this.sw3d) {
      const dx = e.clientX - this.orbitLastX;
      const dy = e.clientY - this.orbitLastY;
      this.orbitLastX = e.clientX;
      this.orbitLastY = e.clientY;
      this.camYaw -= dx * 0.008;
      this.camPitch = Math.max(
        -1.25,
        Math.min(1.25, this.camPitch + dy * 0.008),
      );
      this.sw3d.setCamera(this.camYaw, this.camPitch, this.camDist);
      this.requestRender(false);
      return;
    }
    if (this.handActive) return; // hand drives the cursor when live
    const p = this.toWorld(e.clientX, e.clientY);
    this.cursor.x = p.x;
    this.cursor.y = p.y;
    // The mouse ray intersects the z=0 plane (toWorld/unprojectZ0) — depth is
    // hand-only, so a pointer move lands the cursor back on the base plane.
    this.cursor.z = 0;
    if (this.dragging) {
      this.dragging.x = p.x;
      this.dragging.y = p.y;
      this.requestRender(true);
    } else {
      this.hovered = this.nearestObj(p.x, p.y, 0.5);
      document.body.style.cursor = this.hovered
        ? "pointer"
        : this.sw3d
          ? "grab"
          : "default";
      this.requestRender(false);
    }
  };

  private onCanvasPointerDown = (e: PointerEvent): void => {
    this.opts.canvas.focus?.({ preventScroll: true });
    if (this.sw3d && (e.button === 2 || e.button === 1 || e.altKey)) {
      this.orbiting = true;
      this.orbitLastX = e.clientX;
      this.orbitLastY = e.clientY;
      document.body.style.cursor = "grabbing";
      this.requestRender(false);
      return;
    }
    const p = this.toWorld(e.clientX, e.clientY);
    this.cursor.x = p.x;
    this.cursor.y = p.y;
    this.cursor.z = 0;
    this.downPos = { ...p };
    this.pinchHeld = true;
    if (this.lineMode && !e.shiftKey) {
      const hit = this.nearestObj(p.x, p.y, 0.5);
      if (hit) {
        // Press started on a solid — grab it so shapes stay movable
        // without leaving line mode. Empty space still drops line points;
        // Shift+click forces shape creation (see below).
        this.setSelected(hit);
        this.dragging = hit;
        this.pendingDragSnapshot = this.captureSnapshot();
        this.requestRender(true);
        return;
      }
      this.placeLinePoint(p);
      this.pinchHeld = false;
      this.requestRender(true);
      return;
    }
    if (this.lineMode && e.shiftKey) {
      // Shift+click forces shape creation even in line mode.
      this.placeShapeAt(p);
      this.pinchHeld = false;
      return;
    }
    const hit = this.nearestObj(p.x, p.y, 0.5);
    if (hit) {
      this.setSelected(hit);
      this.dragging = hit;
      this.pendingDragSnapshot = this.captureSnapshot();
      this.requestRender(true);
    } else if (e.shiftKey) {
      this.placeShapeAt(p);
      this.pinchHeld = false;
    } else if (this.sw3d) {
      // In Rust/WASM 3D mode, left-dragging empty space orbits the camera
      // (matching Three.js OrbitControls), while a quick click deselects
      // (when a solid is selected) or places a shape (when nothing is selected).
      this.pendingOrbit = true;
      this.orbitStartX = e.clientX;
      this.orbitStartY = e.clientY;
      this.orbitLastX = e.clientX;
      this.orbitLastY = e.clientY;
      this.requestRender(false);
    } else if (this.selected) {
      this.setSelected(null);
      this.toast("selection cleared");
    } else {
      this.placeShapeAt(p);
    }
  };

  private onPointerUp = (): void => {
    if (this.dragging && this.pendingDragSnapshot) {
      const moved =
        Math.hypot(
          this.dragging.x - this.downPos.x,
          this.dragging.y - this.downPos.y,
        ) > 0.01;
      if (moved) this.pushHistory(this.pendingDragSnapshot);
    }
    this.pendingDragSnapshot = null;
    const hadInteraction =
      this.pendingOrbit ||
      this.orbiting ||
      this.pinchHeld ||
      this.dragging !== null;
    if (this.pendingOrbit && !this.orbiting) {
      if (this.selected) {
        this.setSelected(null);
        this.toast("selection cleared");
      } else {
        this.placeShapeAt(this.downPos);
      }
    }
    this.pendingOrbit = false;
    this.orbiting = false;
    this.pinchHeld = false;
    this.dragging = null;
    document.body.style.cursor = this.hovered
      ? "pointer"
      : this.sw3d
        ? "grab"
        : "default";
    if (hadInteraction) this.requestRender(true);
  };

  /** Shared shape spawn (mouse Shift+click, keyboard P, toolbar place).
   *  z defaults to the live cursor depth (mouse hits the z=0 plane). */
  private placeShapeAt(
    p: { x: number; y: number; z?: number },
    recordHistory = true,
  ): void {
    const historyChanged = recordHistory
      ? (this.pushHistory?.(undefined, undefined, true) ?? false)
      : false;
    const prevSel = this.selectedState?.() ?? null;
    const [sx, sy, sz] = this.spawnScale ?? [1, 1, 1];
    const o: Obj2D = {
      id: this.idSeq++,
      s: this.shape,
      c: this.color,
      x: p.x,
      y: p.y,
      z: p.z ?? this.cursor.z,
      rot: 0,
      sx,
      sy,
      sz,
    };
    this.objs.push(o);
    if (this.setSelected) this.setSelected(o, true);
    else this.selected = o;
    const selChanged = !selectedStateEqual(
      prevSel,
      this.selectedState?.() ?? null,
    );
    this.requestRender?.(true);
    this.setCount();
    if ((historyChanged || selChanged) && this.opts) this.emit?.();
    this.toast("placed " + this.shape + " (2D)");
  }

  // Zoom disabled: view scale stays fixed — wheel does nothing.

  // `repeat` is excluded too: holding L flipped line mode once per repeat
  // and holding P placed a solid each time. No shortcut here steps by holding.
  private onKeyDown = (e: KeyboardEvent): void => {
    this.handleKeyDown(e);
  };

  private handleKeyDown(e: KeyboardEvent): void {
    dispatchSceneKeyDown(e, this.opts.canvas, this, {
      lineMode: this.lineMode,
      shapes: this.allowedShapes ?? SHAPES,
      shortcutsEnabled: this.shortcutsEnabled,
      onEscape: () => {
        this.activeLine = null;
        this.dragging = null;
        this.requestRender?.(true);
      },
      onEnter: () => {
        if (this.lineMode && this.activeLine) {
          this.finishLine();
        }
      },
    });
  }

  private placeLinePoint(raw: { x: number; y: number }): void {
    this.pushHistory?.();
    const s = this.findSnap(raw);
    // Tapping mid-way along another chain connects to it: drop a real vertex
    // into that chain at the tap point so both share the point.
    let connected = false;
    if (s && s.chain && s.seg >= 0 && s.chain !== this.activeLine) {
      s.chain.pts.splice(s.seg + 1, 0, { x: s.x, y: s.y });
      connected = true;
    }
    const p = s ? { x: s.x, y: s.y } : raw;
    if (!this.activeLine) {
      this.activeLine = { id: this.idSeq++, pts: [p], closed: false };
      this.chains.push(this.activeLine);
    } else {
      const first = this.activeLine.pts[0];
      if (
        this.activeLine.pts.length >= 3 &&
        Math.hypot(first.x - p.x, first.y - p.y) < 0.3
      ) {
        this.activeLine.closed = true;
        this.activeLine = null;
      } else {
        this.activeLine.pts.push(p);
      }
    }
    if (connected) this.toast("connected + point added");
    else if (this.activeLine === null) this.toast("loop closed");
    else this.toast(`line point ${this.activeLine.pts.length} added`);
    this.requestRender?.(true);
    this.emitMath();
  }

  /* ---------- hand tracking (simplified 2D drive) ---------- */

  /** Shared tail of both detection paths (inline + worker), 2D flavor. */
  private processHands(hands: NormalizedLandmark[][]): void {
    this.skelRenderer.queue(hands, () => this.pinchState || this.pinchState2);
    if (!hands.length) {
      if (++this.lostFrames >= 4) this.resetHandInput();
      return;
    }
    this.lostFrames = 0;
    this.handActive = true;
    this.opts.hud["d-hand"].className = "dot on";
    this.opts.hud["t-hand"].textContent =
      hands.length + (hands.length > 1 ? " hands" : " hand");
    if (!this.lastHandOn || this.lastHandCount !== hands.length) {
      this.lastHandOn = true;
      this.lastHandCount = hands.length;
      this.opts.onAnnounce?.(
        `${hands.length} ${hands.length === 1 ? "hand" : "hands"} detected`,
        "polite",
      );
    }
    this.drive(hands);
    this.requestRender?.(true);
  }

  private drive(hands: NormalizedLandmark[][]): void {
    const lm = hands[0];
    const other = hands[1] as NormalizedLandmark[] | undefined;
    const tip = lm[8];
    const thumb = lm[4];
    if (!this.anchor) {
      this.anchor = {
        hx: 1 - tip.x,
        hy: tip.y,
        bx: this.cursor.x,
        by: this.cursor.y,
      };
    }
    const a = this.anchor;
    const gain = 6;
    this.cursor.x = a.bx + (1 - tip.x - a.hx) * gain;
    this.cursor.y = a.by - (tip.y - a.hy) * gain;
    this.cursor.x = Math.max(
      -WORLD_W / 2,
      Math.min(WORLD_W / 2, this.cursor.x),
    );
    this.cursor.y = Math.max(
      -WORLD_H / 2,
      Math.min(WORLD_H / 2, this.cursor.y),
    );

    // Depth inputs (same semantics as lib/engine.ts drive): pushing the hand
    // toward the camera grows the palm in frame → smoothZ toward the viewer;
    // a second un-pinched hand's height owns the slider outright.
    const rawSize = Math.max(
      Math.hypot(lm[0].x - lm[9].x, lm[0].y - lm[9].y),
      1e-4,
    );
    if (!this.sizeInit) {
      this.fSize = rawSize;
      this.sizeInit = true;
    } else {
      this.fSize += (rawSize - this.fSize) * 0.3;
    }
    this.palm.observe(this.fSize);
    const palmS = this.palm.sample();
    const dzRaw = palmS ? palmS.dzMeters : 0;
    // The per-frame cap is a fraction of the usable range (0.6 of the old
    // ±9 clamp), so retuning the gains changes how far the cursor travels,
    // not how fast it gets there.
    const dzStep = DEPTH_RANGE * 0.0667;
    const dzDelta = Math.max(-dzStep, Math.min(dzStep, dzRaw - this.smoothZ));
    this.smoothZ += dzDelta * 0.35;
    const bothHeld = !!(other && this.pinchState && this.pinchState2);
    // the hand's height spans the full 0..1 frame -> the full range
    const z =
      other && !bothHeld ? (0.5 - other[8].y) * 2 * DEPTH_RANGE : this.smoothZ;
    this.cursor.z = Math.max(-DEPTH_RANGE, Math.min(DEPTH_RANGE, z));

    const d = Math.hypot(thumb.x - tip.x, thumb.y - tip.y);
    // second-hand pinch (same absolute thresholds as the 2D main latch)
    if (other) {
      const od = Math.hypot(other[4].x - other[8].x, other[4].y - other[8].y);
      if (!this.pinchState2 && od < 0.045) this.pinchState2 = true;
      else if (this.pinchState2 && od > 0.065) this.pinchState2 = false;
    } else {
      if (this.pinchState2 && this.scaleCtrl.active) this.scaleCtrl.end();
      this.pinchState2 = false;
    }
    if (!this.pinchState && d < 0.045) {
      this.pinchState = true;
      // Tints the cursor for the pinch like a mouse press does; it was only
      // ever set on the mouse path, so the primary input never showed it.
      this.pinchHeld = true;
      this.setText("t-pinch", "pinch");
      this.opts.onAnnounce?.("Pinch", "polite");
      // treat as click at cursor — suppressed while two-hand scaling owns it
      if (!this.pinchState2) {
        if (this.lineMode) {
          const hit = this.nearestObj(this.cursor.x, this.cursor.y, 0.5);
          if (hit) {
            // Pinched on a solid in line mode — select/drag it instead of
            // dropping a line point. Empty space still draws lines; the
            // toolbar place button (or P key) creates solids.
            if (this.setSelected) this.setSelected(hit);
            else if (this.selected !== hit) {
              this.selected = hit;
              this.history?.resetCoalescing?.();
            }
            this.dragging = hit;
          } else {
            this.placeLinePoint({ ...this.cursor });
          }
        } else {
          const hit = this.nearestObj(this.cursor.x, this.cursor.y, 0.5);
          if (hit) {
            if (this.setSelected) this.setSelected(hit);
            else if (this.selected !== hit) {
              this.selected = hit;
              this.history?.resetCoalescing?.();
            }
            this.dragging = hit;
          } else {
            const [sx, sy, sz] = this.spawnScale ?? [1, 1, 1];
            const o: Obj2D = {
              id: this.idSeq++,
              s: this.shape,
              c: this.color,
              x: this.cursor.x,
              y: this.cursor.y,
              z: this.cursor.z,
              rot: 0,
              sx,
              sy,
              sz,
            };
            this.objs.push(o);
            if (this.setSelected) this.setSelected(o);
            else {
              this.selected = o;
              this.history?.resetCoalescing?.();
            }
            this.setCount();
          }
        }
      }
    } else if (this.pinchState && d > 0.065) {
      this.pinchState = false;
      this.pinchHeld = false;
      this.dragging = null;
      if (this.scaleCtrl.active) this.scaleCtrl.end();
      this.setText("t-pinch", "open");
      this.opts.onAnnounce?.("Pinch released", "polite");
      this.emitMath();
    }
    const bothPinched = !!(other && this.pinchState && this.pinchState2);
    if (bothPinched) {
      this.scaleCtrl.update(lm, other!);
      this.setText("t-pinch", `SCALE x${this.scaleCtrl.factor.toFixed(2)}`);
    } else if (this.scaleCtrl.active) {
      this.scaleCtrl.end();
    }
    if (this.dragging && !this.scaleCtrl.active) {
      this.dragging.x = this.cursor.x;
      this.dragging.y = this.cursor.y;
    }
    this.hovered = this.nearestObj(this.cursor.x, this.cursor.y, 0.5);
    this.setText(
      "t-xyz",
      `${this.cursor.x.toFixed(1)}, ${this.cursor.y.toFixed(1)}, 0.0`,
    );
  }

  /* ---------- render ---------- */

  private needsContinuousRender(): boolean {
    return (
      (this.spin && !this.reducedMotion) ||
      this.handActive ||
      this.dragging !== null ||
      this.orbiting ||
      (this.sw3d !== null && this.sw3dAdaptiveScale < 1 && !this.orbiting)
    );
  }

  private requestRender(sceneChanged = true): void {
    this.dirty = true;
    if (sceneChanged) this.snapDirty = true;
    if (!this.initialized || this.disposed || this.raf || document.hidden)
      return;
    this.raf = requestAnimationFrame(this.loop);
  }

  private loop = (now: number): void => {
    if (this.disposed) return;
    this.raf = 0;
    if (document.hidden) {
      this.wasIdle = true;
      return;
    }
    this.dirty = false;
    if (this.wasIdle) {
      this.wasIdle = false;
      this.lastT = now;
    }
    // Raw delta before the clamp so perf.render sees real jank.
    const rawDtMs = Math.max(0, now - this.lastT);
    perf.render.push(rawDtMs);
    const dt = Math.min(0.05, rawDtMs / 1000);
    this.lastT = now;
    if (this.spin && !this.reducedMotion) {
      for (const o of this.objs) o.rot += dt * 0.6;
    }
    this.draw();
    const hudMoved =
      this.cursor.x !== this.lastHudX ||
      this.cursor.y !== this.lastHudY ||
      this.cursor.z !== this.lastHudZ;
    if (hudMoved) {
      this.lastHudX = this.cursor.x;
      this.lastHudY = this.cursor.y;
      this.lastHudZ = this.cursor.z;
      if (!this.handActive) {
        this.setText(
          "t-xyz",
          `${this.cursor.x.toFixed(1)}, ${this.cursor.y.toFixed(1)}, ${this.cursor.z.toFixed(1)}`,
        );
      }
      const zStr = this.cursor.z.toFixed(1);
      this.setText("t-z", zStr);
      const dw = (((this.cursor.z + 4) / 8) * 100).toFixed(1) + "%";
      if (this.hudCache.depthw !== dw) {
        this.hudCache.depthw = dw;
        this.opts.hud.depthi.style.width = dw;
        const meter = this.opts.hud.depthi.closest?.('[role="meter"]');
        if (meter) meter.setAttribute("aria-valuenow", zStr);
      }
    }
    if (this.dirty || this.needsContinuousRender()) {
      if (!this.raf && !document.hidden) {
        this.raf = requestAnimationFrame(this.loop);
      }
    } else {
      this.wasIdle = true;
    }
  };

  private draw(): void {
    if (this.sw3d) {
      this.drawSw3d(this.sw3d);
      return;
    }
    const cv = this.opts.canvas;
    const g = this.ctx;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = this.viewW || window.innerWidth;
    const h = this.viewH || window.innerHeight;
    const base = this.viewBase || Math.min(w / WORLD_W, h / WORLD_H);
    if (cv.style.width !== `${w}px` || cv.style.height !== `${h}px`) {
      cv.style.width = `${w}px`;
      cv.style.height = `${h}px`;
    }
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
    }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    // Cached palette (refreshed via onThemeChange, not per frame).
    if (!this.cachedC) this.refreshTheme();
    const C = this.cachedC!;
    g.fillStyle = C.bg;
    g.fillRect(0, 0, w, h);

    if (this.grid) {
      const step = 40;
      g.strokeStyle = C.gridFaint;
      g.lineWidth = 1;
      g.beginPath();
      for (let x = (w / 2) % step; x < w; x += step) {
        g.moveTo(x, 0);
        g.lineTo(x, h);
      }
      for (let y = (h / 2) % step; y < h; y += step) {
        g.moveTo(0, y);
        g.lineTo(w, y);
      }
      g.stroke();
    }

    // bounds
    const tl = this.toScreen(-WORLD_W / 2, WORLD_H / 2);
    const br = this.toScreen(WORLD_W / 2, -WORLD_H / 2);
    g.strokeStyle = C.grid;
    g.lineWidth = 1.5;
    g.strokeRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);

    // chains
    for (const L of this.chains) {
      if (!L.pts.length) continue;
      g.strokeStyle = L.closed ? C.snap : C.line;
      g.lineWidth = 2;
      g.beginPath();
      L.pts.forEach((p, i) => {
        const s = this.toScreen(p.x, p.y);
        if (i === 0) g.moveTo(s.x, s.y);
        else g.lineTo(s.x, s.y);
      });
      if (L.closed) g.closePath();
      g.stroke();
      g.fillStyle = C.vertex;
      for (const p of L.pts) {
        const s = this.toScreen(p.x, p.y);
        g.beginPath();
        g.arc(s.x, s.y, 4, 0, 7);
        g.fill();
      }
    }

    // objects
    for (const o of this.objs) {
      const s = this.toScreen(o.x, o.y);
      const baseR = base * 0.32;
      const sx = o.sx ?? 1;
      const sy = o.sy ?? 1;
      g.save();
      g.translate(s.x, s.y);
      g.scale(sx, sy);
      this.paintShape(g, o.s, 0, 0, baseR, o.c, o.rot);
      g.restore();
      if (o === this.hovered || o === this.selected) {
        const ringR = baseR * Math.max(sx, sy) + 8;
        g.strokeStyle = o === this.selected ? "#ff5d7a" : C.unselected;
        g.lineWidth = 2;
        g.beginPath();
        g.arc(s.x, s.y, ringR, 0, 7);
        g.stroke();
      }
    }

    // cursor
    const c = this.toScreen(this.cursor.x, this.cursor.y);
    g.strokeStyle = this.pinchHeld ? C.pinch : C.cursor;
    g.lineWidth = 2;
    g.beginPath();
    g.arc(c.x, c.y, 10, 0, 7);
    g.stroke();
    g.fillStyle = this.pinchHeld ? C.pinch : C.cursor;
    g.beginPath();
    g.arc(c.x, c.y, 3.5, 0, 7);
    g.fill();
    g.strokeStyle = C.halo;
    g.beginPath();
    g.moveTo(c.x - 16, c.y);
    g.lineTo(c.x + 16, c.y);
    g.moveTo(c.x, c.y - 16);
    g.lineTo(c.x, c.y + 16);
    g.stroke();
    // snap ring: shows what a tap would snap/connect to in line mode
    if (this.lineMode && !this.pinchHeld) {
      if (
        this.snapDirty ||
        this.cursor.x !== this.lastSnapX ||
        this.cursor.y !== this.lastSnapY
      ) {
        this.snapDirty = false;
        this.lastSnapX = this.cursor.x;
        this.lastSnapY = this.cursor.y;
        this.cachedSnap2d = this.findSnap(this.cursor);
      }
      const sn = this.cachedSnap2d;
      if (sn) {
        const sp = this.toScreen(sn.x, sn.y);
        g.strokeStyle = C.snap;
        g.lineWidth = 2;
        g.beginPath();
        g.arc(sp.x, sp.y, 12, 0, 7);
        g.stroke();
      }
    } else {
      this.cachedSnap2d = null;
    }
  }

  /** Render the scene via the Rust/WASM 3D software rasterizer and blit to 2D canvas. */
  private drawSw3d(sw: Sw3dRenderer): void {
    const cv = this.opts.canvas;
    const g = this.ctx;
    const cssW = Math.max(1, this.viewW || window.innerWidth);
    const cssH = Math.max(1, this.viewH || window.innerHeight);
    if (cv.style.width !== `${cssW}px` || cv.style.height !== `${cssH}px`) {
      cv.style.width = `${cssW}px`;
      cv.style.height = `${cssH}px`;
    }
    // Render at full crisp native CSS resolution (and up to 1.25x on HiDPI
    // when idle), stepping to 0.72x only while actively orbiting so drags
    // stay fluid and snap immediately back to tack-sharp full res on release.
    const dpr = Math.min(window.devicePixelRatio || 1, 1.25);
    // One scale for both axes. The backing store is stretched over the
    // viewport, and clamping width and height separately made it non-16:9 —
    // spheres came out as ovals, 13% wide on a 1512×982 display.
    const resScale = Math.min(
      this.orbiting ? 0.72 : dpr,
      dpr * this.sw3dAdaptiveScale,
      1920 / cssW,
      1080 / cssH,
    );
    const rw = Math.max(160, Math.round(cssW * resScale));
    const rh = Math.max(120, Math.round(cssH * resScale));
    if (cv.width !== rw || cv.height !== rh) {
      cv.width = rw;
      cv.height = rh;
      this.lastSw3dSig = 0;
    }
    // Render-on-demand: skip full CPU rasterization + putImageData when the
    // scene, camera, cursor, theme, and studio flags are unchanged.
    // Numeric FNV-1a over quantized fields — same coverage as the old string
    // signature (toFixed(3) → round(x*1000)) with zero per-frame allocation,
    // mirroring the skeleton preview hash.
    let sig = 0x01000193;
    const q = (v: number): void => {
      sig = Math.imul(sig ^ (Math.round(v * 1000) | 0), 0x01000193);
    };
    const qStr = (s: string): void => {
      for (let i = 0; i < s.length; i++) {
        sig = Math.imul(sig ^ s.charCodeAt(i), 0x01000193);
      }
    };
    q(rw);
    q(rh);
    q(this.camYaw);
    q(this.camPitch);
    q(this.camDist);
    sig = Math.imul(sig ^ (this.grid ? 1 : 0), 0x01000193);
    sig = Math.imul(sig ^ (this.wireframe ? 1 : 0), 0x01000193);
    q(this.matMode === "clay" ? 2 : this.matMode === "flat" ? 3 : 1);
    q(this.detail);
    sig = Math.imul(
      sig ^ (this.clipAxis ? this.clipAxis.charCodeAt(0) : 0),
      0x01000193,
    );
    q(this.clipPos);
    q(this.cursor.x);
    q(this.cursor.y);
    q(this.cursor.z);
    sig = Math.imul(sig ^ (this.pinchHeld ? 1 : 0), 0x01000193);
    qStr(currentTheme());
    sig = Math.imul(sig ^ this.objs.length, 0x01000193);
    sig = Math.imul(sig ^ this.chains.length, 0x01000193);
    for (const o of this.objs) {
      qStr(o.s);
      q(o.x);
      q(o.y);
      q(o.z ?? 0);
      q(o.sx ?? 1);
      q(o.sy ?? 1);
      q(o.sz ?? 1);
      q(o.rot);
      qStr(o.c);
      sig = Math.imul(sig ^ (o === this.hovered ? 1 : 0), 0x01000193);
      sig = Math.imul(sig ^ (o === this.selected ? 2 : 0), 0x01000193);
    }
    for (const L of this.chains) {
      sig = Math.imul(sig ^ ((L.closed ? 1 : 0) ^ L.pts.length), 0x01000193);
      for (const p of L.pts) {
        q(p.x);
        q(p.y);
      }
    }
    if (sig === this.lastSw3dSig) {
      if (this.sw3dAdaptiveScale < 1 && !this.orbiting) {
        this.sw3dIdleFrames++;
        if (this.sw3dIdleFrames >= 4) {
          this.sw3dAdaptiveScale = 1;
          this.sw3dIdleFrames = 0;
          this.sw3dRenderMs = 0;
          this.dirty = true;
        }
      }
      return;
    }
    this.sw3dIdleFrames = 0;
    this.lastSw3dSig = sig;

    sw.resize(rw, rh);
    this.syncSw3dFlags();
    sw.beginFrame();

    const {
      line: lineRgb,
      snap: snapRgb,
      cursor: cursorBaseRgb,
      pinch: pinchRgb,
    } = this.cachedSw3dColors;
    const cursorRgb = this.pinchHeld ? pinchRgb : cursorBaseRgb;

    const desc = this.swObjDesc;
    for (const o of this.objs) {
      desc.shape = o.s;
      desc.x = o.x;
      desc.y = o.y;
      desc.z = o.z ?? 0;
      desc.sx = o.sx ?? 1;
      desc.sy = o.sy ?? 1;
      desc.sz = o.sz ?? 1;
      desc.rotY = o.rot;
      desc.rotX = 0.2;
      desc.rgb = this.cachedRgb(o.c, 0x0ea5e9);
      desc.hovered = o === this.hovered;
      desc.selected = o === this.selected;
      sw.pushObject(desc);
    }

    for (const L of this.chains) {
      if (L.pts.length < 2) continue;
      sw.pushLine(L.pts, L.closed, L.closed ? snapRgb : lineRgb);
    }

    sw.setCursor(true, this.cursor.x, this.cursor.y, this.cursor.z, cursorRgb);
    const t0 = performance.now();
    sw.renderAndBlit(g);
    const dtMs = performance.now() - t0;
    this.sw3dRenderMs =
      this.sw3dRenderMs === 0 ? dtMs : this.sw3dRenderMs * 0.75 + dtMs * 0.25;
    const nextScale = nextSw3dAdaptiveScale(
      this.sw3dAdaptiveScale,
      this.sw3dRenderMs,
    );
    if (nextScale !== this.sw3dAdaptiveScale) {
      this.sw3dAdaptiveScale = nextScale;
      this.sw3dRenderMs = 0;
    }
  }

  private paintShape(
    g: CanvasRenderingContext2D,
    s: ShapeName,
    x: number,
    y: number,
    r: number,
    color: string,
    rot: number,
  ): void {
    g.save();
    g.translate(x, y);
    g.rotate(rot);
    g.fillStyle = color;
    g.strokeStyle = "rgba(0,0,0,.4)";
    g.lineWidth = 1.5;
    switch (s) {
      case "cube":
        g.fillRect(-r, -r, r * 2, r * 2);
        g.strokeRect(-r, -r, r * 2, r * 2);
        break;
      case "sphere":
        g.beginPath();
        g.arc(0, 0, r, 0, 7);
        g.fill();
        g.stroke();
        break;
      case "cone":
      case "tetra":
      case "pyramid":
      case "triPrism":
        g.beginPath();
        g.moveTo(0, -r);
        g.lineTo(r * 0.9, r * 0.8);
        g.lineTo(-r * 0.9, r * 0.8);
        g.closePath();
        g.fill();
        g.stroke();
        break;
      case "torus":
      case "knot":
        g.lineWidth = r * 0.45;
        g.strokeStyle = color;
        g.beginPath();
        g.arc(0, 0, r * 0.7, 0, 7);
        g.stroke();
        break;
      case "cylinder": {
        // proper cylinder silhouette: body + bottom bulge + visible top rim
        const eh = r * 0.32;
        g.beginPath();
        g.moveTo(-r, -eh);
        g.lineTo(-r, eh);
        g.ellipse(0, eh, r, eh, 0, Math.PI, 0, true);
        g.lineTo(r, -eh);
        g.ellipse(0, -eh, r, eh, 0, 0, Math.PI, true);
        g.closePath();
        g.fill();
        g.stroke();
        g.beginPath();
        g.ellipse(0, -eh, r, eh, 0, 0, Math.PI * 2);
        g.stroke();
        break;
      }
      case "icosa":
      case "octa":
        drawHexagon(g, r, 0);
        break;
      case "capsule":
        g.beginPath();
        if (
          typeof (g as CanvasRenderingContext2D & { roundRect?: unknown })
            .roundRect === "function"
        )
          (
            g as CanvasRenderingContext2D & {
              roundRect: (
                x: number,
                y: number,
                w: number,
                h: number,
                r: number,
              ) => void;
            }
          ).roundRect(-r * 0.6, -r, r * 1.2, r * 2, r * 0.6);
        else g.rect(-r * 0.6, -r, r * 1.2, r * 2);
        g.fill();
        g.stroke();
        break;
      case "prism":
        g.fillRect(-r, -r * 0.7, r * 2, r * 1.4);
        g.strokeRect(-r, -r * 0.7, r * 2, r * 1.4);
        break;
      case "dome":
        g.beginPath();
        g.arc(0, r * 0.4, r, Math.PI, 0);
        g.closePath();
        g.fill();
        g.stroke();
        break;
      case "hexPrism":
        drawHexagon(g, r, Math.PI / 6);
        break;
    }
    g.restore();
  }
}

function drawHexagon(
  g: CanvasRenderingContext2D,
  r: number,
  angleOffset: number,
): void {
  g.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + angleOffset;
    const px = Math.cos(a) * r;
    const py = Math.sin(a) * r;
    if (i === 0) g.moveTo(px, py);
    else g.lineTo(px, py);
  }
  g.closePath();
  g.fill();
  g.stroke();
}
