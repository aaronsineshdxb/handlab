import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { NormalizedLandmark } from "@mediapipe/tasks-vision";
import { DEPTH_RANGE, fuseDepth } from "./depth/fusion";
import { DepthAnythingV2Provider, type DepthStatus } from "./depth/monocular";
import { PalmDepthProvider } from "./depth/palm";
import { perf } from "./perf/recorder";
import type { TrackerFactory } from "./handTracker";
import {
  HandCameraPipeline,
  unpackLandmarks,
  type CamErrorContext,
  type CamStage,
  type CamState,
} from "./handPipeline";
import { HandSkeletonRenderer } from "./handSkeleton";
import { nextPixelRatio, PR_MAX_CAP } from "./adaptivePr";
import { isIPadOS } from "./caps";
import {
  angleSumText,
  chainLength,
  interiorAnglesDeg,
  pythagorasOf,
  pythagText,
  sumDegrees,
  type Pt,
} from "./geometry/chainMath";
import { onReducedMotionChange, prefersReducedMotion } from "./motion";
import { clearToast, showToast } from "./toast";
import {
  SCALE_MAX,
  SCALE_MIN,
  TwoHandScaleController,
  clampedUniformScale,
  nextPinchState,
} from "./twoHandScale";
import {
  importSceneJsonText,
  isValidSceneData,
  loadSceneFromStorage,
  parseSceneJson,
  saveSceneToStorage,
} from "./sceneStorage";
import { cmPerMeterFor, ndcFromLandmark, rulerText } from "./ruler";
import {
  type CoalesceKey,
  DEFAULT_HISTORY_LIMIT,
  SceneHistory,
} from "./sceneHistory";
import type { SceneSnap } from "./lessons/checks";
import {
  SCENE_THEMES,
  currentCustomHex,
  currentScheme,
  currentTheme,
  onThemeChange,
  sceneThemeFor,
  sceneThemeNow,
  type ThemeName,
} from "./theme";
import { OrbitDragCoordinator } from "./three/orbitDragCoordinator";
import {
  createMaterialCache,
  createSceneChrome,
  type MaterialCache,
  type SceneChrome,
} from "./three/sceneChrome";
import {
  buildSceneObjectSummaries,
  findNearestMesh,
  orbitThreeCamera,
  selectMeshByIndex,
  serializeSceneMeshes,
  zoomThreeCamera,
} from "./three/sceneHelpers";
import {
  cycleSelectionIndex,
  dispatchSceneKeyDown,
  formatCoords,
  type SceneControlApi,
  type SceneObjectSummary,
} from "./sceneControl";

export type { SceneControlApi, SceneObjectSummary };

export type ShapeName =
  | "cube"
  | "sphere"
  | "cone"
  | "torus"
  | "cylinder"
  | "icosa"
  | "knot"
  | "tetra"
  | "octa"
  | "capsule"
  | "prism"
  | "pyramid"
  | "dome"
  | "hexPrism"
  | "triPrism";

export type { CamErrorContext, CamStage, CamState, DepthStatus };

export interface DepthUiState {
  enabled: boolean;
  status: DepthStatus;
  detail?: string;
}

export type LabAsyncError =
  | { source: "camera"; error: unknown; context: CamErrorContext }
  | { source: "depth"; error: unknown };

/** Grace period after hand loss before pausing monocular depth inference. */
export const DEPTH_IDLE_GRACE_MS = 1800;

export type StudioMaterial = "standard" | "clay" | "flat";
export type ClipAxis = "x" | "y" | "z" | null;

/** Shared engine contract implemented by both HandLabEngine (WebGL) and
 *  HandLabFallbackEngine (2D canvas). 3D-only Studio methods are optional. */
export interface LabEngine extends SceneControlApi {
  setWireframe?: (on: boolean) => void;
  setMaterialMode?: (mode: StudioMaterial) => void;
  setDetail?: (level: number) => void;
  setClip?: (axis: ClipAxis, pos: number) => void;
  setSpawnScale?: (x: number, y: number, z: number) => void;
  setSelectedScale?: (x: number, y: number, z: number) => void;
  setShape: (s: ShapeName) => void;
  setAllowedShapes?: (shapes: readonly ShapeName[]) => void;
  setColor: (c: string) => void;
  setLineMode: (on: boolean) => void;
  setShortcutsEnabled: (on: boolean) => void;
  toggleSnap: () => void;
  setChainMathMode?: (kind: "angleSum" | "pythag", on: boolean) => void;
  toggleRuler: () => boolean;
  setRulerSpanCm: (cm: number) => void;
  clearLines: () => void;
  undo: () => void;
  redo: () => void;
  clearAll: () => void;
  recenter: () => void;
  toggleSpin: () => void;
  toggleGrid: () => void;
  saveToStorage: () => void;
  loadFromStorage: () => void;
  exportPNG: () => string | null;
  exportScene: () => SceneData;
  exportCheckSnap: (quizAnswers?: Record<string, number>) => SceneSnap;
  importSceneJson: (text: string) => boolean;
  /** Ghost overlay: render a target scene JSON as a translucent overlay the
   *  student can match. 3D-only; the 2D fallback does not implement these. */
  setGhostScene?: (text: string) => boolean;
  clearGhost?: () => void;
  enableWebcam: () => Promise<void> | void;
  cancelWebcamLoad: () => void;
  stopWebcam: () => void;
  setDepthEnabled?: (on: boolean) => void;
  setCameraDistance?: (d: number) => void;
  placeCenter: () => void;
  placeCurrentShape: () => void;
  dispose: () => void;
}

export interface SelectedSolidState {
  shape: ShapeName;
  scale: [number, number, number];
}

export function selectedStateEqual(
  a: SelectedSolidState | null,
  b: SelectedSolidState | null,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.shape === b.shape &&
    a.scale[0] === b.scale[0] &&
    a.scale[1] === b.scale[1] &&
    a.scale[2] === b.scale[2]
  );
}

export interface UiState {
  shape: ShapeName;
  color: string;
  lineMode: boolean;
  snapOn: boolean;
  spin: boolean;
  grid: boolean;
  cam: CamState;
  selected: SelectedSolidState | null;
  canUndo: boolean;
  canRedo: boolean;
  camStage: CamStage;
  depth: DepthUiState;
}

export const initialUiState: UiState = {
  shape: "cube",
  color: "#2563eb",
  lineMode: false,
  snapOn: true,
  spin: false,
  grid: true,
  cam: "idle",
  selected: null,
  canUndo: false,
  canRedo: false,
  camStage: "idle",
  depth: { enabled: true, status: "off" },
};

interface EngineSnapshot {
  scene: SceneData;
  activeLineIdx: number | null;
}

export const SHAPES: ShapeName[] = [
  "cube",
  "sphere",
  "cone",
  "torus",
  "cylinder",
  "icosa",
  "knot",
  "tetra",
  "octa",
  "capsule",
  "prism",
  "pyramid",
  "dome",
  "hexPrism",
  "triPrism",
];

export interface HudNodes {
  "d-hand": HTMLElement;
  "t-hand": HTMLElement;
  "t-pinch": HTMLElement;
  "t-xyz": HTMLElement;
  "t-count": HTMLElement;
  "t-model": HTMLElement;
  "t-fps": HTMLElement;
  "t-detect": HTMLElement;
  "t-pr": HTMLElement;
  "t-z": HTMLElement;
  depthi: HTMLElement;
}

export interface Measurement {
  id: number;
  pts: [number, number, number][];
  segs: number;
  total: number;
  closed: boolean;
  perimeter: number;
  area: number;
  centroid: [number, number, number];
  normal: [number, number, number];
  angles: number[];
  minAngle: number | null;
  maxAngle: number | null;
  /** Sum of interior angles in degrees — closed loops only, else null. */
  angleSum: number | null;
  /** Pythagoras triple for open 3-point chains, else null. */
  pythag: {
    a: number;
    b: number;
    c: number;
    residual: number;
    right: boolean;
  } | null;
}

export interface SceneObjectData {
  s: ShapeName;
  c: string;
  p: [number, number, number];
  r: [number, number, number];
  /** Uniform/non-uniform mesh scale. Optional so pre-scale saves still load. */
  k?: [number, number, number];
}

export interface SceneData {
  version: 1;
  objects: SceneObjectData[];
  chains: [number, number, number][][];
}

export interface EngineOpts {
  canvas: HTMLCanvasElement;
  video: HTMLVideoElement;
  skel: HTMLCanvasElement;
  cursor2d: HTMLElement;
  toast: HTMLElement;
  hud: HudNodes;
  emit: (s: UiState) => void;
  onMath?: (m: Measurement[]) => void;
  onCamLive?: () => void;
  onFatal?: (msg: string) => void;
  onError?: (err: LabAsyncError) => void;
  /** Fired whenever the set of objects or the line geometry changes, so
   *  lesson checks can re-evaluate against the live scene. */
  onScene?: () => void;
  /** Optional status announcer callback for discrete accessibility transitions. */
  onAnnounce?: (message: string, politeness?: "polite" | "assertive") => void;
  /** Optional factory for the worker-backed detector. When it returns a
   *  tracker, MediaPipe inference runs off the main thread; when the worker
   *  path fails at runtime the engine silently falls back to inline. */
  trackerFactory?: TrackerFactory;
  /** Whether single-character keyboard shortcuts are initially enabled. */
  shortcutsEnabled?: boolean;
}

/* ---------- module-level helpers (no DOM access at import time) ---------- */

const dist = (a: NormalizedLandmark, b: NormalizedLandmark): number =>
  Math.hypot(a.x - b.x, a.y - b.y, (a.z - b.z) * 0.6);
const D = (a: NormalizedLandmark, b: NormalizedLandmark): number =>
  Math.hypot(a.x - b.x, a.y - b.y);
function extended(lm: NormalizedLandmark[], tip: number, pip: number): boolean {
  return D(lm[tip], lm[0]) > D(lm[pip], lm[0]) * 1.15;
}

type LabelSprite = THREE.Sprite & {
  userData: {
    set(t: string, color?: string): void;
    last?: string;
    lastColor?: string;
  };
};

const LABEL_FONT = "600 44px ui-monospace, SFMono-Regular, Menlo, monospace";

function makeLabel(color = "#fde68a"): LabelSprite {
  const cv = document.createElement("canvas");
  cv.width = 320;
  cv.height = 112;
  const tex = new THREE.CanvasTexture(cv);
  const sp = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }),
  ) as LabelSprite;
  sp.scale.set(1.3, 0.46, 1);
  sp.renderOrder = 999;
  sp.userData.set = (t: string, nextColor = color) => {
    if (sp.userData.last === t && sp.userData.lastColor === nextColor) return;
    sp.userData.last = t; // skip canvas redraws
    sp.userData.lastColor = nextColor;
    const g = cv.getContext("2d");
    if (!g) return;
    g.clearRect(0, 0, 320, 112);
    g.font = LABEL_FONT;
    const w = Math.min(300, Math.max(120, g.measureText(t).width + 44));
    const h = 76;
    const x = (320 - w) / 2;
    const y = (112 - h) / 2;
    const r = h / 2;
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
    g.fillStyle = "rgba(27, 26, 23, 0.88)";
    g.fill();
    g.lineWidth = 3;
    g.strokeStyle = "rgba(252, 252, 249, 0.22)";
    g.stroke();
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillStyle = nextColor;
    g.fillText(t, 160, 57);
    tex.needsUpdate = true;
  };
  return sp;
}

function disposeLabelSprite(sp: LabelSprite): void {
  const m = sp.material as THREE.SpriteMaterial;
  m.map?.dispose();
  m.dispose();
}

function disposeGroup(gr: THREE.Group): void {
  const dead: THREE.Object3D[] = [];
  gr.traverse((o) => {
    if (o.userData.shared || o === gr) return;
    const mesh = o as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    if (mesh.material) {
      const mats = Array.isArray(mesh.material)
        ? mesh.material
        : [mesh.material];
      mats.forEach((m) => {
        const mm = m as THREE.SpriteMaterial;
        if (mm.map) mm.map.dispose();
        m.dispose();
      });
    }
    dead.push(o);
  });
  dead.forEach((o) => gr.remove(o));
}

interface Polyline {
  pts: THREE.Vector3[];
  group: THREE.Group;
  segs: THREE.Mesh[];
  handles: THREE.Mesh[];
  lenLabels: LabelSprite[];
  angLabels: { sp: LabelSprite; i: number }[];
  sumLabel: LabelSprite | null;
}

/* Closed-loop threshold: first/last points within this distance count as closed. */
const CLOSE_R = 0.35;

/* Spatial hash parameters for multi-polyline junction detection (0.06-unit radius). */
const JUNCTION_RADIUS = 0.06;
const JUNCTION_RADIUS_SQ = JUNCTION_RADIUS * JUNCTION_RADIUS;
const INV_JUNCTION_CELL = 1 / JUNCTION_RADIUS;
const JUNCTION_CELL_BIAS = 65536;
const JUNCTION_CELL_STRIDE = 131072; // 2^17; 3*17 = 51 bits < 53-bit safe int

function junctionCellKey(cx: number, cy: number, cz: number): number | string {
  const ux = cx + JUNCTION_CELL_BIAS;
  const uy = cy + JUNCTION_CELL_BIAS;
  const uz = cz + JUNCTION_CELL_BIAS;
  if (
    ux >= 0 &&
    ux < JUNCTION_CELL_STRIDE &&
    uy >= 0 &&
    uy < JUNCTION_CELL_STRIDE &&
    uz >= 0 &&
    uz < JUNCTION_CELL_STRIDE
  ) {
    return (ux * JUNCTION_CELL_STRIDE + uy) * JUNCTION_CELL_STRIDE + uz;
  }
  return `${cx},${cy},${cz}`;
}

/* 3D polygon area via Newell's method — works for non-axis-aligned loops. */
function newellArea(
  pts: THREE.Vector3[],
  count = pts.length,
  outNormal = new THREE.Vector3(),
): { area: number; normal: THREE.Vector3 } {
  const n = outNormal.set(0, 0, 0);
  for (let i = 0; i < count; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % count];
    n.x += (p.y - q.y) * (p.z + q.z);
    n.y += (p.z - q.z) * (p.x + q.x);
    n.z += (p.x - q.x) * (p.y + q.y);
  }
  return { area: n.length() / 2, normal: n.normalize() };
}

function polyTotal(pts: THREE.Vector3[], closed: boolean): number {
  let L = 0;
  for (let i = 0; i + 1 < pts.length; i++) L += pts[i].distanceTo(pts[i + 1]);
  if (closed && pts.length > 2) L += pts[pts.length - 1].distanceTo(pts[0]);
  return L;
}

function centroidOf(
  pts: THREE.Vector3[],
  out = new THREE.Vector3(),
): THREE.Vector3 {
  out.set(0, 0, 0);
  for (let i = 0; i < pts.length; i++) out.add(pts[i]);
  if (pts.length) out.divideScalar(pts.length);
  return out;
}

interface GrabbedHandle {
  L: Polyline;
  idx: number;
}

interface SnapTarget {
  pos: THREE.Vector3;
  L: Polyline;
  idx: number;
  // vertex snap => segIndex null; mid-segment snap => segment start index
  segIndex: number | null;
}

interface Anchor {
  hx: number;
  hy: number;
  hs: number;
  base: THREE.Vector3;
}

// MODEL_URL/WASM_URL and their supply-chain notes live in lib/handAssets.ts.
// createLandmarker + withTimeout moved to lib/landmarker.ts so the detector
// worker can share them without importing three.js.

/**
 * Reduce a full scene to the minimal shape lesson checks need.
 *
 * `exportScene` builds a hex color string plus 6 numbers per object because
 * it round-trips through save/load. Lesson checks only read the shape name
 * and chain coordinates, so this drops roughly 200 allocations per sync for
 * a 30-object scene. Pure function, so it is testable without a WebGL
 * context — see lib/checksnap.test.ts.
 */
export function toCheckSnap(
  scene: SceneData,
  quizAnswers: Record<string, number> = {},
): SceneSnap {
  return {
    objects: scene.objects.map(({ s }) => ({ s })),
    chains: scene.chains,
    quizAnswers,
  };
}

// Re-exported from lib/handPipeline.ts so existing callers keep the same import path.
export { unpackLandmarks };

/* ================= the engine ================= */

export class HandLabEngine {
  private opts: EngineOpts;

  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private chrome: SceneChrome;
  private defaultCamDist = 8.5;
  private _sph = new THREE.Spherical();
  private lastFrameMs = 0;
  private elapsedSec = 0;
  private cursorRest = SCENE_THEMES.light.cursor;
  private cursorPinch = 0x2e7d46;
  private cursorLine = 0xb26a00;
  private themeOff: (() => void) | null = null;
  private motionOff: (() => void) | null = null;

  private cursor = new THREE.Group();
  private core: THREE.Mesh;
  private ring: THREE.Mesh;
  private zAxis: THREE.Mesh;
  private glow: THREE.PointLight;
  private dropLine: THREE.Line;
  private selectRing: THREE.Mesh;

  private target = new THREE.Vector3(0, 0, 0);
  private pinchHeld = false;
  private hovered: THREE.Mesh | null = null;
  private grabbed: THREE.Mesh | null = null;
  private selected: THREE.Mesh | null = null;
  private grabOffset = new THREE.Vector3();
  private shadowsDirty = true;

  // scratch temps: never allocate per-frame vectors in hot paths
  private _v1 = new THREE.Vector3();
  private _v2 = new THREE.Vector3();
  private _scratchPts: Pt[] = [];
  private _v3 = new THREE.Vector3();
  private _camR = new THREE.Vector3();
  private _camU = new THREE.Vector3();
  private _camF = new THREE.Vector3();
  private _sd = new THREE.Vector3();
  private _aa = new THREE.Vector3();
  private _ab = new THREE.Vector3();
  private rulerA = new THREE.Vector3(); // ruler: first hand's plane intersection
  private UP_Y = new THREE.Vector3(0, 1, 0);

  private spawnables: THREE.Mesh[] = [];
  private shape: ShapeName = "cube";
  private color = "#2563eb";
  /** Scale applied to newly placed meshes (driven by the solid-math panel
   *  sliders). Stored as ratios so defaults keep the exact legacy sizes. */
  private spawnScale: [number, number, number] = [1, 1, 1];
  /** Studio inspection state (pushed from the solid-math panel). */
  private wireframe = false;
  private matMode: StudioMaterial = "standard";
  private detail = 1;
  private clipAxis: ClipAxis = null;
  private clipPos = 0;
  private clipPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0);
  private clipHelper: THREE.Mesh | null = null;
  private geoCache: Partial<Record<ShapeName, THREE.BufferGeometry>> = {};
  private matCache: MaterialCache = createMaterialCache((m) =>
    this.applyStudioProps(m),
  );
  private hrCache: Partial<Record<ShapeName, number>> = {};

  // pinch gesture state
  private pinchStartT = 0;
  private pinchStartPos = new THREE.Vector3();
  private pinchMoved = false;
  private uiDownEl: Element | null = null;

  // two-hand pinch-scale: both hands pinched -> spread/shrink to scale shape
  private pinchState2 = false;
  private scaleCtrl = new TwoHandScaleController<
    THREE.Mesh,
    [number, number, number]
  >({
    pickTarget: () =>
      this.grabbed ??
      this.selected ??
      this.hovered ??
      this.nearestTo(this.cursor.position, 1.0),
    isTargetAlive: (t) => this.spawnables.includes(t),
    captureStart: (t) => [t.scale.x, t.scale.y, t.scale.z],
    applyScale: (t, start, factor) => {
      const [x, y, z] = clampedUniformScale(start, factor);
      t.scale.set(x, y, z);
      const s = this.shapeOf(t);
      const maxK = Math.max(x, y, z);
      t.userData.hr = this.hrFor(s) * maxK;
      this.shadowsDirty = true;
      this.requestRender?.(true);
    },
    onStart: () => {
      this.pendingScaleSnapshot = this.captureSnapshot();
      this.toast("scaling — spread to enlarge, close to shrink");
      this.opts.onAnnounce?.("Scaling started", "polite");
    },
    onEnd: (t, factor) => {
      if (this.pendingScaleSnapshot) {
        this.pushHistory(this.pendingScaleSnapshot);
        this.pendingScaleSnapshot = null;
      }
      this.toast(`scaled x${factor.toFixed(2)}`);
      this.opts.onAnnounce?.(`Scaled ${factor.toFixed(2)} times`, "polite");
      if (t === this.selected) {
        this.emit();
      }
      this.opts.onScene?.();
      this.requestRender?.(true);
    },
  });

  // Bounded snapshot undo/redo history (30 states max).
  private history = new SceneHistory<EngineSnapshot>(DEFAULT_HISTORY_LIMIT);
  private pendingDragSnapshot: EngineSnapshot | null = null;
  private pendingScaleSnapshot: EngineSnapshot | null = null;

  // two-hand pinch ruler (line-drawer chip): while armed, the both-hands
  // spread measures instead of scaling — each pinch midpoint is projected
  // onto the camera plane through the cursor target and the distance floats
  // as a label; a calibrated real hand span converts readouts to local cm.
  private rulerOn = false;
  private rulerLabel: LabelSprite | null = null;
  private rulerGroup = new THREE.Group();
  private rulerCalibrating = false;
  private rulerSpanCm = 0;
  private rulerCmPerMeter: number | null = null;

  // chain label variants (line-drawer chips): Σ-angle-sum on closed loops /
  // a²+b²−c² residual on open 3-point chains. OFF = existing text unchanged.
  private angleSumLabels = false;
  private pythagLabels = false;

  // lines + measurement
  private lineMode = false;
  private snapOn = true;
  private activeLine: Polyline | null = null;
  private grabbedHandle: GrabbedHandle | null = null;
  private handleOffset = new THREE.Vector3();
  private polylines: Polyline[] = [];
  private junctionGroup = new THREE.Group();
  private junctionPool: LabelSprite[] = [];
  /* ---------- ghost scene overlay (hint ladder / target diff) ----------
   * A separate group rendered on top of the workspace: translucent target
   * objects + chain outlines the student can match. Contents never enter
   * spawnables/polylines, so picking (nearestTo scans spawnables only),
   * measurement, exportScene and exportCheckSnap are untouched for free. */
  private ghostGroup = new THREE.Group();
  private ghostObjectMat = new THREE.MeshStandardMaterial({
    color: 0x7c86a0,
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
    roughness: 0.7,
    metalness: 0,
  });
  private ghostLineMat = new THREE.LineBasicMaterial({
    color: 0x7c86a0,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
  });
  /** Per-chain buffer geometries created for ghost lines — disposed on clear. */
  private ghostGeos: THREE.BufferGeometry[] = [];

  private snapMarker: THREE.Mesh;
  private previewLine: THREE.Line;
  private SEG_GEO = new THREE.CylinderGeometry(0.035, 0.035, 1, 10);
  private SEG_MAT = new THREE.MeshStandardMaterial({
    color: 0xffc94d,
    roughness: 0.4,
    metalness: 0.15,
    emissive: 0x2a1c00,
  });
  private HANDLE_GEO = new THREE.SphereGeometry(0.09, 16, 16);
  private HANDLE_MAT = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.3,
    emissive: 0x555555,
  });
  private SNAP_R = 0.55;

  // mouse fallback
  private ray = new THREE.Raycaster();
  private ndc = new THREE.Vector2();
  private camPlane = new THREE.Plane();
  private LIM_MIN = new THREE.Vector3(-4.2, -2.6, -DEPTH_RANGE);
  private LIM_MAX = new THREE.Vector3(4.2, 2.6, DEPTH_RANGE);
  private PLACE_MIN = new THREE.Vector3(-4, -2.5, -3.9);
  private PLACE_MAX = new THREE.Vector3(4, 2.5, 3.9);
  private mouseDown = false;
  private mouseDownClientX = 0;
  private mouseDownClientY = 0;
  private orbitDrag: OrbitDragCoordinator;
  /** Shift held at press time — Shift+click places a shape even in line mode. */
  private shiftAtDown = false;

  // hand tracking
  private handActive = false;
  private pipeline: HandCameraPipeline;
  private skelRenderer: HandSkeletonRenderer;
  private anchor: Anchor | null = null;
  private lastCur2dVis = false;
  private lastHandOn: boolean | null = null;
  private lastHandCount = -1;
  private lastCount = 0;
  private lastCursorHex = -1;
  // Infinity, not NaN: `Math.abs(x - NaN) > eps` is never true, so a NaN start
  // would block the first update, and every one after it.
  private lastDropX = Infinity;
  private lastDropY = Infinity;
  private lastDropZ = Infinity;
  private onVisibility: (() => void) | null = null;
  private wasHidden = false;
  /** OS reduced-motion: skip decorative loop motion, snap the cursor. */
  private reducedMotion = prefersReducedMotion();
  private pinchState = false;
  private smoothZ = 0;
  private fistSince = 0;
  // tracking filters: EMA tip + size, hysteresis counters
  private fTipX = 0;
  private fTipY = 0;
  private fSize = 0;
  private filtInit = false;
  private lostFrames = 0;
  private fistFrames = 0;
  private mathTick = 0;

  // depth providers: Depth Anything V2 fused with palm-size baseline (always on)
  private palm = new PalmDepthProvider();
  private mono = new DepthAnythingV2Provider();
  private depthStarted = false;
  private depthHandIdle = true;
  private depthPauseTimer: ReturnType<typeof setTimeout> | undefined;

  // frame / HUD
  private hudCache: Record<string, string> = {};
  private hudTick = 0;
  private lastHudX = Infinity;
  private lastHudY = Infinity;
  private lastHudZ = Infinity;
  // Hover + snap scans walk every object/vertex. At 60fps that is a full
  // scene traversal per frame for a ring that humans read at ~20Hz, so
  // recompute every 3rd frame and reuse the cached result in between.
  private hoverTick = 0;
  private snapDirty = true;
  private lastSnapX = Infinity;
  private lastSnapY = Infinity;
  private lastSnapZ = Infinity;
  private cachedSnap: SnapTarget | null = null;
  private lastCur2dBorder = "";
  private prNow: number;
  private PR_MAX: number;
  private emaDt = 16;
  private prTick = 0;
  private isIPad = false;

  private tickRaf = 0;
  private disposed = false;
  private initialized = false;
  private dirty = true;
  private wasIdle = true;
  private inTick = false;
  private controlsChangeHandler: (() => void) | null = null;
  private onDocVisibility = (): void => {
    if (document.hidden) {
      this.wasHidden = true;
    } else if (this.dirty || this.needsContinuousRender()) {
      this.requestRender(false);
    }
  };
  private shortcutsEnabled = true;
  private allowedShapes: readonly ShapeName[] = SHAPES;

  constructor(opts: EngineOpts) {
    this.opts = opts;
    this.shortcutsEnabled = opts.shortcutsEnabled ?? true;
    // iPadOS thermally throttles with camera + WebGL + WASM together, so
    // start cheaper there (no AA, 1024 shadows). Pixel ratio is capped at
    // 1.5x everywhere (PR_MAX_CAP); See lib/caps.ts — iPad is the only
    // remaining visual-downgrade exception.
    const ipad = isIPadOS();
    this.isIPad = ipad;
    const dpr = window.devicePixelRatio || 1;
    this.prNow = Math.min(dpr, PR_MAX_CAP);
    this.PR_MAX = Math.min(dpr, PR_MAX_CAP);
    // Depth Anything V2 is always enabled by default; caps.ts selects q8 on constrained devices.

    /* ---------- renderer / scene ---------- */
    try {
      this.renderer = new THREE.WebGLRenderer({
        canvas: opts.canvas,
        antialias: !ipad,
      });
    } catch {
      // second chance: minimal context (no AA) for locked-down GPUs
      try {
        this.renderer = new THREE.WebGLRenderer({
          canvas: opts.canvas,
          antialias: false,
          stencil: false,
          depth: true,
        });
      } catch (err) {
        throw new Error(
          "WebGL is unavailable in this browser (context creation failed) — HANDLAB needs GPU canvas access.",
          { cause: err },
        );
      }
    }
    this.renderer.setPixelRatio(this.prNow);
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    // PCFSoftShadowMap was removed in three r186 and is silently coerced to
    // PCFShadowMap; naming the type we actually get keeps the console clean and
    // stops this line reading as a soft-shadow setting it no longer is.
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false; // static scene: re-render shadows only when something moves
    this.renderer.localClippingEnabled = true; // studio slicing planes

    const initTheme = sceneThemeNow();

    this.camera = new THREE.PerspectiveCamera(
      55,
      window.innerWidth / window.innerHeight,
      0.1,
      100,
    );
    this.camera.position.set(0, 2.2, 8.5);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = !this.reducedMotion;
    this.controls.autoRotate = false;
    this.controls.autoRotateSpeed = 0.7;
    this.controls.maxDistance = 16;
    this.controls.minDistance = 3;
    this.controlsChangeHandler = () => {
      if (!this.inTick) this.requestRender(false);
    };
    this.controls.addEventListener("change", this.controlsChangeHandler);

    this.chrome = createSceneChrome(this.scene, initTheme, {
      floorY: -2.6,
      boundsY: 0,
    });

    /* ---------- floating cursor (the 3-axis pointer) ---------- */
    // Seed cursor meshes from the effective scheme so first paint is
    // correct even before applySceneTheme runs below.
    const seedAccent = sceneThemeNow().cursor;
    this.core = new THREE.Mesh(
      new THREE.SphereGeometry(0.11, 24, 24),
      new THREE.MeshBasicMaterial({ color: seedAccent }),
    );
    this.ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.26, 0.018, 12, 40),
      new THREE.MeshBasicMaterial({
        color: seedAccent,
        transparent: true,
        opacity: 0.9,
      }),
    );
    this.zAxis = new THREE.Mesh(
      new THREE.CylinderGeometry(0.012, 0.012, 1, 8),
      new THREE.MeshBasicMaterial({
        color: seedAccent,
        transparent: true,
        opacity: 0.45,
      }),
    );
    this.zAxis.rotation.x = Math.PI / 2;
    this.glow = new THREE.PointLight(seedAccent, 12, 6);
    this.glow.position.set(0, 0.2, 0);
    this.dropLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(),
        new THREE.Vector3(),
      ]),
      new THREE.LineDashedMaterial({
        color: seedAccent,
        dashSize: 0.12,
        gapSize: 0.08,
        transparent: true,
        opacity: 0.5,
      }),
    );
    this.dropLine.computeLineDistances();
    this.cursor.add(this.core, this.ring, this.zAxis, this.glow);
    this.cursor.position.set(0, 0, 0);
    this.scene.add(this.cursor, this.dropLine);

    // Runs after cursor meshes exist so accent re-skin covers zAxis/dropLine.
    this.applySceneTheme(currentTheme());
    this.themeOff = onThemeChange((t) => this.applySceneTheme(t));
    this.motionOff = onReducedMotionChange((reduced) => {
      this.reducedMotion = reduced;
      this.controls.enableDamping = !reduced;
      if (reduced && this.controls.autoRotate) {
        this.controls.autoRotate = false;
        this.emit();
      }
      this.requestRender(false);
    });

    /* ---------- selection ring (hoverRing owned by SceneChrome) ---------- */
    this.selectRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.55, 0.03, 10, 40),
      new THREE.MeshBasicMaterial({
        color: 0xff5d7a,
        transparent: true,
        opacity: 0.95,
        depthTest: false,
      }),
    );
    this.selectRing.visible = false;
    this.selectRing.renderOrder = 997;
    this.scene.add(this.selectRing);

    /* ---------- lines infra ---------- */
    this.scene.add(this.junctionGroup);
    this.scene.add(this.ghostGroup);
    // two-hand ruler label park — same group lifecycle as junctionGroup
    this.scene.add(this.rulerGroup);
    this.snapMarker = new THREE.Mesh(
      new THREE.TorusGeometry(0.2, 0.03, 10, 32),
      new THREE.MeshBasicMaterial({ color: 0x2e7d46 }),
    );
    this.snapMarker.visible = false;
    this.scene.add(this.snapMarker);
    this.previewLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(),
        new THREE.Vector3(),
      ]),
      new THREE.LineDashedMaterial({
        color: 0xb26a00,
        dashSize: 0.12,
        gapSize: 0.08,
      }),
    );
    this.previewLine.visible = false;
    this.scene.add(this.previewLine);

    /* ---------- listeners ---------- */
    window.addEventListener("pointermove", this.onPointerMove);
    // Zoom disabled: camera stays fixed — no wheel listener.
    this.orbitDrag = new OrbitDragCoordinator({
      canvas: opts.canvas,
      controls: this.controls,
      onPrimaryPointerDown: this.onCanvasPointerDown,
      onPointerUp: this.onPointerUp,
      onPointerCancel: this.onPointerCancel,
    });
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("resize", this.onResize);
    // iPad Safari toolbar show/hide + rotation don't always fire resize —
    // visualViewport does. orientationchange covers older iPads.
    window.visualViewport?.addEventListener("resize", this.onResize);
    window.addEventListener("orientationchange", this.onResize);
    opts.canvas.addEventListener("webglcontextlost", this.onCtxLost);
    document.addEventListener("visibilitychange", this.onDocVisibility);

    this.skelRenderer = new HandSkeletonRenderer({
      canvas: opts.skel,
      video: opts.video,
      observeResize: true,
      hashSkip: true,
      defer: true,
      getAccentColor: () => this.cursorRest,
    });
    this.pipeline = new HandCameraPipeline({
      video: opts.video,
      trackerFactory: opts.trackerFactory ?? null,
      frameRate: { ideal: ipad ? 20 : 30, max: ipad ? 24 : 30 },
      inlineDelegate: "gpu-first",
      modelLiveLabel: (usedCpu) =>
        usedCpu ? "hand model: live (cpu)" : "hand model: live",
      liveToast: "webcam live — move your index finger",
      fpsSuffix: " fps",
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
      onHands: (hands, handednesses) => this.processHands(hands, handednesses),
      onHandLost: () => this.handLost(),
      onCamLive: () => this.onCamLive(),
      onCamLost: () => this.onCamLost(),
    });

    /* ---------- start with an empty scene — user places shapes ---------- */

    // Debug handle (console: __lab.polylines / __lab.target / __lab.cursor).
    // Object-literal getters can't capture lexical `this`, so the getter is
    // defined with an arrow closure instead of a `const self = this` alias.
    const lab = {} as Record<string, unknown>;
    Object.defineProperty(lab, "polylines", {
      get: () => this.getMeasurements(),
      enumerable: true,
    });
    lab.target = this.target;
    lab.cursor = this.cursor;
    (window as unknown as Record<string, unknown>).__lab = lab;

    this.initialized = true;
    this.tick();
  }

  /* ---------- Depth Anything V2 (monocular depth) ---------- */

  private depthListenerAttached = false;
  private _depthEnabled = true;
  private _depthStatus: DepthStatus = "off";
  private _depthDetail = "";

  setDepthEnabled(on: boolean): void {
    this._depthEnabled = on;
    if (!on) {
      this.depthStarted = false;
      this.mono.stop();
      this._depthStatus = "off";
      this._depthDetail = "";
      this.emit();
      return;
    }
    if (!this.disposed && this.pipeline?.isLive) {
      this.depthStarted = true;
      this.attachDepthListener();
      void this.mono.start(this.opts.video);
    }
    this.emit();
  }

  private syncDepthPaused(): void {
    this.mono.setPaused(document.hidden || this.depthHandIdle);
  }

  private clearDepthPauseTimer(): void {
    if (this.depthPauseTimer !== undefined) {
      clearTimeout(this.depthPauseTimer);
      this.depthPauseTimer = undefined;
    }
  }

  private onCamLive(): void {
    // Background work: the depth model runs on setTimeout, which browsers do
    // NOT throttle when a tab is hidden, so pause it explicitly. Drop the
    // previous listener first: each restart used to add another one and
    // overwrite the only reference to the last, so dispose() could remove
    // just that one and leak the rest (and the whole engine with them).
    if (this.onVisibility) {
      document.removeEventListener("visibilitychange", this.onVisibility);
    }
    this.clearDepthPauseTimer();
    this.depthStarted = false;
    this.depthHandIdle = true;
    this.onVisibility = () => {
      this.syncDepthPaused();
    };
    document.addEventListener("visibilitychange", this.onVisibility);
    this.syncDepthPaused();
    this.opts.onCamLive?.();
  }

  private onCamLost(): void {
    this.clearDepthPauseTimer();
    this.depthHandIdle = true;
    this.depthStarted = false;
    if (this.onVisibility) {
      document.removeEventListener("visibilitychange", this.onVisibility);
      this.onVisibility = null;
    }
    this.mono.stop();
    this._depthStatus = "off";
    this._depthDetail = "";
    this.emit();
  }

  private onHandDepthActive(): void {
    this.clearDepthPauseTimer();
    this.depthHandIdle = false;
    this.syncDepthPaused();
    if (
      this._depthEnabled &&
      !this.depthStarted &&
      !this.disposed &&
      this.pipeline.isLive
    ) {
      this.depthStarted = true;
      this.attachDepthListener();
      void this.mono.start(this.opts.video);
    }
  }

  private attachDepthListener(): void {
    if (this.depthListenerAttached) return;
    this.depthListenerAttached = true;
    this.mono.setStatusListener((s, detail) => {
      if (this.disposed) return;
      this._depthStatus = s;
      this._depthDetail = detail ?? "";
      this.emit();
      if (s === "live") this.toast("depth AI live — push hand in/out");
      else if (s === "error") {
        if (this.opts?.onError) {
          this.opts.onError({ source: "depth", error: detail });
        } else {
          this.toast("depth AI failed: " + detail);
        }
      }
    });
  }

  private onCtxLost = (e: Event): void => {
    // preventDefault leaves restore possible, but three.js can't safely
    // resume mid-session — route to the fatal screen (Retry = fresh context)
    e.preventDefault();
    this.opts.onFatal?.(
      "The GPU (WebGL) context was lost — press Retry below to reload with a fresh context.",
    );
  };

  /** Re-skin scene chrome for the current UI theme + colour scheme.
   *  Placed objects are user data and keep their colors; only background,
   *  grid, lights, and the rest-state cursor follow the toggle. The
   *  per-frame tick picks up `cursorRest`, so state tints (pinch/line) keep
   *  working. `onThemeChange` also fires on scheme flips, so this stays in
   *  sync when the user picks a scheme at will. */
  private applySceneTheme(name: ThemeName): void {
    const p = sceneThemeFor(name, currentScheme(), currentCustomHex());
    this.chrome.applyTheme(p);
    this.cursorRest = p.cursor;
    // applySceneTheme runs once before the cursor meshes exist — guard it.
    if (this.zAxis)
      (this.zAxis.material as THREE.MeshBasicMaterial).color.setHex(p.cursor);
    if (this.dropLine)
      (this.dropLine.material as THREE.LineBasicMaterial).color.setHex(
        p.cursor,
      );
    // state tints stay readable on both canvases: deep pair on cream, bright pair on near-black
    const dark = name === "dark";
    this.cursorPinch = dark ? 0x3ddc84 : 0x2e7d46;
    this.cursorLine = dark ? 0xffb224 : 0xb26a00;
    this.requestRender?.(false);
  }

  dispose(): void {
    this.disposed = true;
    this.themeOff?.();
    this.themeOff = null;
    this.motionOff?.();
    this.motionOff = null;
    document.removeEventListener("visibilitychange", this.onDocVisibility);
    if (this.controlsChangeHandler) {
      this.controls.removeEventListener("change", this.controlsChangeHandler);
      this.controlsChangeHandler = null;
    }
    // setHover styles <body>; without this the cursor leaks onto every page
    // the in-app <Link>s navigate to.
    document.body.style.cursor = "";
    if (this.onVisibility) {
      document.removeEventListener("visibilitychange", this.onVisibility);
      this.onVisibility = null;
    }
    this.clearDepthPauseTimer();
    this.depthHandIdle = true;
    this.depthStarted = false;
    cancelAnimationFrame(this.tickRaf);
    this.tickRaf = 0;
    this.skelRenderer.dispose();
    window.removeEventListener("pointermove", this.onPointerMove);
    // No wheel listener (zoom disabled) — nothing to remove.
    this.orbitDrag.dispose();
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("resize", this.onResize);
    window.visualViewport?.removeEventListener("resize", this.onResize);
    window.removeEventListener("orientationchange", this.onResize);
    this.opts.canvas.removeEventListener("webglcontextlost", this.onCtxLost);
    clearToast(this.opts.toast);
    this.mono.stop();
    this.pipeline.dispose();
    delete (window as unknown as Record<string, unknown>).__lab;
    // Lines / junctions own label sprites + CanvasTextures — dispose those,
    // but shared SEG/HANDLE meshes are flagged userData.shared and skipped.
    for (const L of this.polylines) {
      this.scene.remove(L.group);
      disposeGroup(L.group);
    }
    this.polylines.length = 0;
    this.activeLine = null;
    this.disposeJunctionPool();
    this.scene.remove(this.junctionGroup);
    disposeGroup(this.rulerGroup);
    this.scene.remove(this.rulerGroup);
    this.rulerLabel = null;
    this.clearGhostMeshes();
    this.ghostObjectMat.dispose();
    this.ghostLineMat.dispose();
    const disposeObj = (o: THREE.Object3D): void => {
      const mesh = o as THREE.Mesh;
      mesh.geometry?.dispose?.();
      const mat = mesh.material as
        THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else if (mat) {
        const sm = mat as THREE.SpriteMaterial;
        if (sm.map) sm.map.dispose();
        mat.dispose();
      }
      this.scene.remove(o);
    };
    disposeObj(this.dropLine);
    disposeObj(this.previewLine);
    disposeObj(this.snapMarker);
    disposeObj(this.selectRing);
    this.cursor.traverse((o) => {
      if (o === this.cursor) return;
      const mesh = o as THREE.Mesh;
      mesh.geometry?.dispose?.();
      const mat = mesh.material as THREE.Material | undefined;
      mat?.dispose?.();
    });
    this.scene.remove(this.cursor);
    Object.values(this.geoCache).forEach((g) => g?.dispose());
    this.geoCache = {};
    this.matCache.dispose();
    for (const m of this.spawnables) this.scene.remove(m);
    this.spawnables.length = 0;
    this.SEG_GEO.dispose();
    this.SEG_MAT.dispose();
    this.HANDLE_GEO.dispose();
    this.HANDLE_MAT.dispose();
    if (this.clipHelper) {
      this.clipHelper.geometry.dispose();
      (this.clipHelper.material as THREE.Material).dispose();
      this.clipHelper = null;
    }
    this.chrome.dispose();
    this.controls.dispose();
    this.renderer.dispose();
  }

  /* ================= public UI API (called from React) ================= */

  setShape(s: ShapeName): void {
    this.shape = s;
    if (this.selected && this.shapeOf(this.selected) !== s) {
      this.selected = null;
      this.selectRing.visible = false;
      this.requestRender?.(false);
      this.opts.onScene?.();
    }
    this.emit();
  }

  setColor(c: string): void {
    this.color = c;
    this.emit();
  }

  /** Scale for newly placed meshes. Clamped so sliders can't collapse or
   *  blow up the scene. Existing meshes keep their scale. */
  setSpawnScale(x: number, y: number, z: number): void {
    const cl = (v: number): number =>
      Number.isFinite(v) ? Math.min(SCALE_MAX, Math.max(SCALE_MIN, v)) : 1;
    this.spawnScale = [cl(x), cl(y), cl(z)];
  }

  /** Resize the currently selected mesh live (driven by dimension sliders).
   *  Clamps each axis to SCALE_MIN..SCALE_MAX, updates hit radius, marks
   *  shadows dirty, and resizes the selection ring immediately. */
  setSelectedScale(x: number, y: number, z: number): void {
    const m = this.selected;
    if (!m) return;
    const cl = (v: number): number =>
      Number.isFinite(v) ? Math.min(SCALE_MAX, Math.max(SCALE_MIN, v)) : 1;
    const sx = cl(x);
    const sy = cl(y);
    const sz = cl(z);
    m.scale.set(sx, sy, sz);
    const s = this.shapeOf(m);
    const hr = this.hrFor(s) * Math.max(sx, sy, sz);
    m.userData.hr = hr;
    this.shadowsDirty = true;
    if (this.selectRing.visible) {
      this.selectRing.scale.setScalar(hr * 1.12);
    }
    this.requestRender?.(true);
  }

  /** Place the current shape at the scene centre — the hero solid that
   *  gives first paint a finished look. */
  placeCenter(): void {
    this.setSelected(this.placeAt(new THREE.Vector3(0, 0.2, 0)));
  }

  /** Place the current shape at the live cursor — works in any mode,
   *  including line mode, so solids stay creatable while drawing chains. */
  placeCurrentShape(): void {
    const historyChanged =
      this.pushHistory?.(undefined, undefined, true) ?? false;
    const prevSel = this.selectedState?.() ?? null;
    this.setSelected(this.placeAt(this.cursor.position), true);
    const selChanged = !selectedStateEqual(
      prevSel,
      this.selectedState?.() ?? null,
    );
    if ((historyChanged || selChanged) && this.opts) this.emit?.();
    this.toast("placed " + this.shape);
    this.emitMath();
  }

  /** Dolly the camera along its current orbit direction (showcase framing).
   *  OrbitControls limits (3–16) still apply. */
  setCameraDistance(d: number): void {
    const dist = Math.min(16, Math.max(3, Number.isFinite(d) ? d : 8.5));
    this.defaultCamDist = dist;
    this._v1.copy(this.camera.position).sub(this.controls.target);
    if (this._v1.lengthSq() < 1e-6) this._v1.set(0, 0.3, 1);
    this._v1.setLength(dist);
    this.camera.position.copy(this.controls.target).add(this._v1);
    this.requestRender?.(false);
  }

  getSceneObjects(): SceneObjectSummary[] {
    return buildSceneObjectSummaries(
      this.spawnables,
      this.selected,
      (m) => this.shapeOf(m),
      this.color,
    );
  }

  selectObjectByIndex(index: number | null): void {
    selectMeshByIndex(this.spawnables, index, {
      setSelected: (m) => this.setSelected(m),
      shapeOf: (m) => this.shapeOf(m),
      toast: (msg) => this.toast(msg),
    });
  }

  cycleSelection(delta = 1): void {
    const next = cycleSelectionIndex(
      this.spawnables.length,
      this.selected ? this.spawnables.indexOf(this.selected) : -1,
      delta,
    );
    if (next === null) this.toast("no placed solids to select");
    else this.selectObjectByIndex(next);
  }

  nudgeSelectedOrCursor(dx: number, dy: number, dz: number): void {
    if (this.selected && this.spawnables.includes(this.selected)) {
      this.pushHistory?.(undefined, {
        action: "nudge",
        target: this.selected,
      });
      const p = this.selected.position;
      p.set(p.x + dx, p.y + dy, p.z + dz).clamp(this.LIM_MIN, this.LIM_MAX);
      this.shadowsDirty = true;
      this.requestRender?.(true);
      this.opts.onScene?.();
      const idx = this.spawnables.indexOf(this.selected);
      const s = this.shapeOf(this.selected);
      this.toast(`moved #${idx + 1} ${s} to ${formatCoords(p.x, p.y, p.z)}`);
      return;
    }
    this.target
      .set(this.target.x + dx, this.target.y + dy, this.target.z + dz)
      .clamp(this.LIM_MIN, this.LIM_MAX);
    this.cursor.position.copy(this.target);
    this.requestRender?.(false);
    this.toast(
      `cursor at ${formatCoords(this.target.x, this.target.y, this.target.z)}`,
    );
  }

  deleteSelected(): boolean {
    const v = this.selected || this.grabbed || this.hovered;
    if (!v) return false;
    const historyChanged =
      this.pushHistory?.(undefined, undefined, true) ?? false;
    const prevSel = this.selectedState?.() ?? null;
    const idx = this.spawnables.indexOf(v);
    const s = this.shapeOf(v);
    this.scene.remove(v);
    if (idx !== -1) this.spawnables.splice(idx, 1);
    if (this.grabbed === v) this.grabbed = null;
    if (this.hovered === v) this.hovered = null;
    if (this.selected === v) this.setSelected(null, true);
    const selChanged = !selectedStateEqual(
      prevSel,
      this.selectedState?.() ?? null,
    );
    this.shadowsDirty = true;
    this.requestRender?.(true);
    this.setCount();
    if ((historyChanged || selChanged) && this.opts) this.emit?.();
    const msg = `deleted ${s} (${this.spawnables.length} remaining)`;
    if (this.toastWithUndo) this.toastWithUndo(msg);
    else this.toast(msg);
    return true;
  }

  dropLinePointAtCursor(): void {
    if (!this.lineMode) {
      this.setLineMode(true);
    }
    this.placeLinePoint(this.cursor.position);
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
    orbitThreeCamera(
      this.camera,
      this.controls,
      this._v1,
      this._sph,
      dAzimuth,
      dPolar,
      [0, 0.3, this.defaultCamDist],
    );
    this.requestRender?.(false);
  }

  zoomCameraBy(delta: number): void {
    zoomThreeCamera(
      this.camera,
      this.controls,
      this._v1,
      delta,
      [0, 0.3, this.defaultCamDist],
      3,
      16,
    );
    this.requestRender?.(false);
  }

  resetCameraView(): void {
    this.controls.target.set(0, 0, 0);
    this._v1.set(0, 2.2, 8.5).setLength(this.defaultCamDist);
    this.camera.position.copy(this._v1);
    this.controls.update();
    this.requestRender?.(false);
    this.toast("camera view reset");
  }

  setLineMode(on: boolean): void {
    this.lineMode = on;
    if (!on) {
      this.activeLine = null;
      this.previewLine.visible = false;
      this.snapMarker.visible = false;
    } else {
      this.toast("line mode — tap to drop points, tap last point to finish");
    }
    this.requestRender?.(true);
    this.emit();
  }

  toggleSnap(): void {
    this.snapOn = !this.snapOn;
    this.requestRender?.(true);
    this.emit();
  }

  /** Line-drawer chip toggles for the Σ-angle-sum / Pythagoras label variants. */
  setChainMathMode(kind: "angleSum" | "pythag", on: boolean): void {
    if (kind === "angleSum") this.angleSumLabels = on;
    else this.pythagLabels = on;
    this.updateLineLabelsAll();
    this.requestRender?.(false);
  }

  /** Line-drawer ruler chip: while ON, the both-hands spread measures (the
   *  ruler owns that gesture; scale may not arm under it). Returns the new
   *  state so the chip reflects reality even if the engine re-arms around it. */
  toggleRuler(): boolean {
    this.rulerOn = !this.rulerOn;
    if (this.rulerOn && this.scaleCtrl.active) this.scaleCtrl.end(true);
    if (this.rulerOn) {
      // A span set before arming must still calibrate on the next pinch.
      this.rulerCalibrating = this.rulerSpanCm > 0;
    } else {
      this.rulerCalibrating = false;
      if (this.rulerLabel) this.rulerLabel.visible = false;
    }
    this.requestRender?.(false);
    return this.rulerOn;
  }

  /** Enable or disable single-character keyboard shortcuts (WCAG 2.1.4). */
  setShortcutsEnabled(on: boolean): void {
    this.shortcutsEnabled = on;
  }

  /** Restrict keyboard shape shortcuts to the active mode's shape palette. */
  setAllowedShapes(shapes: readonly ShapeName[]): void {
    this.allowedShapes = shapes;
  }

  /** Student enters their real hand span (cm) — next both-hands pinch arms
   *  the conversion factor from that sample's projected metres. */
  setRulerSpanCm(cm: number): void {
    this.rulerSpanCm = cm;
    this.rulerCalibrating = cm > 0 && this.rulerOn;
  }

  private updateLineLabelsAll(): void {
    this.polylines.forEach((L) => this.updateLine(L));
  }

  private clearObjectsSilent(): void {
    [...this.spawnables].forEach((m) => this.scene.remove(m));
    this.spawnables.length = 0;
    this.grabbed = null;
    this.hovered = null;
    this.setSelected(null, true);
  }

  private clearLinesSilent(): void {
    this.polylines.forEach((L) => {
      this.scene.remove(L.group);
      disposeGroup(L.group);
    });
    this.polylines.length = 0;
    this.activeLine = null;
    this.grabbedHandle = null;
    this.disposeJunctionPool();
  }

  private captureSnapshot(): EngineSnapshot {
    const activeLineIdx = this.activeLine
      ? this.polylines.indexOf(this.activeLine)
      : -1;
    return {
      scene: this.exportScene(),
      activeLineIdx: activeLineIdx >= 0 ? activeLineIdx : null,
    };
  }

  private pushHistory(
    snapshot?: EngineSnapshot,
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

  private applySceneSnapshot(snap: EngineSnapshot): void {
    this.clearObjectsSilent();
    this.clearLinesSilent();
    for (const o of snap.scene.objects) {
      this.placeAt(
        new THREE.Vector3(o.p[0], o.p[1], o.p[2]),
        o.s,
        o.c,
        o.r,
        o.k,
        true,
      );
    }
    for (const ch of snap.scene.chains) {
      if (ch.length === 0) continue;
      const L = this.newLine(new THREE.Vector3(ch[0][0], ch[0][1], ch[0][2]));
      for (let i = 1; i < ch.length; i++)
        L.pts.push(new THREE.Vector3(ch[i][0], ch[i][1], ch[i][2]));
      this.buildLineStructure(L);
    }
    this.activeLine =
      snap.activeLineIdx !== null
        ? (this.polylines[snap.activeLineIdx] ?? null)
        : null;
    this.rebuildJunctions();
    this.shadowsDirty = true;
    this.requestRender?.(true);
    this.setCount();
    this.emitMath(false);
    if (this.opts) this.emit();
  }

  clearLines(): void {
    if (this.polylines.length === 0) {
      this.toast("no lines to clear");
      return;
    }
    const removed = this.polylines.length;
    this.pushHistory();
    this.clearLinesSilent();
    this.shadowsDirty = true;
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
    if (this.spawnables.length === 0) {
      this.toast("no solids to clear");
      return;
    }
    const removed = this.spawnables.length;
    const hadSelected = this.selected !== null;
    const historyChanged = this.pushHistory(undefined, undefined, true);
    this.clearObjectsSilent();
    this.shadowsDirty = true;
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
    this.mono.resetAnchor();
    this.toast("recentered — hold hand still, move from here");
  }

  /* ---------- scene persistence + export ---------- */

  private shapeOf(m: THREE.Mesh): ShapeName {
    const cached = m.userData.shape as ShapeName | undefined;
    if (cached && SHAPES.includes(cached)) return cached;
    for (const s of SHAPES) if (this.geoFor(s) === m.geometry) return s;
    return "cube";
  }

  /**
   * Direct check-only snapshot from the live scene graph.
   *
   * `exportScene()` + `toCheckSnap()` pays for a hex color string plus
   * position/rotation arrays per object and then throws them away — the checks
   * only read the shape name and chain coordinates. This reads the shape
   * (O(1) via userData, set in placeAt) and chain points directly, so a
   * 10Hz scene sync never touches getHexString or builds SceneData.
   */
  exportCheckSnap(quizAnswers: Record<string, number> = {}): SceneSnap {
    return {
      // Fast path first: placeAt caches the shape in userData, so the common
      // case never even calls shapeOf (which falls back to a geometry scan
      // for meshes that predate the cache).
      objects: this.spawnables.map((m) => {
        const cached = m.userData.shape as ShapeName | undefined;
        return {
          s: cached && SHAPES.includes(cached) ? cached : this.shapeOf(m),
        };
      }),
      chains: this.polylines.map((L) =>
        L.pts.map((p) => [p.x, p.y, p.z] as [number, number, number]),
      ),
      quizAnswers,
    };
  }

  exportScene(): SceneData {
    return {
      version: 1,
      objects: serializeSceneMeshes(this.spawnables, (m) => this.shapeOf(m)),
      chains: this.polylines.map((L) =>
        L.pts.map((p) => [p.x, p.y, p.z] as [number, number, number]),
      ),
    };
  }

  importScene(data: SceneData): boolean {
    if (
      !isValidSceneData(data, {
        isValidShape: (s) => SHAPES.includes(s as ShapeName),
        requireHexColor: true,
        validateScale: true,
      })
    ) {
      this.toast("scene data invalid — nothing loaded");
      return false;
    }
    this.pushHistory();
    this.clearObjectsSilent();
    this.clearLinesSilent();
    // spawnScale is deliberately kept: imported objects carry their own
    // scale, and resetting it only shrank solids placed afterwards while the
    // dimension sliders still showed the values it had just discarded.
    for (const o of data.objects) {
      this.placeAt(
        new THREE.Vector3(o.p[0], o.p[1], o.p[2]),
        o.s,
        o.c,
        o.r,
        o.k,
        true,
      );
    }
    for (const ch of data.chains) {
      if (ch.length === 0) continue;
      const L = this.newLine(new THREE.Vector3(ch[0][0], ch[0][1], ch[0][2]));
      for (let i = 1; i < ch.length; i++)
        L.pts.push(new THREE.Vector3(ch[i][0], ch[i][1], ch[i][2]));
      this.buildLineStructure(L);
    }
    this.activeLine = null;
    this.rebuildJunctions();
    this.shadowsDirty = true;
    this.requestRender?.(true);
    this.setCount();
    this.emitMath(false);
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

  /* ---------- ghost scene overlay ---------- */

  /**
   * Render a target scene (same JSON format as scene export) as a
   * translucent overlay. Unlike importScene, nothing in the live scene is
   * touched: ghost meshes live in their own group, never enter
   * spawnables/polylines, and are therefore invisible to picking,
   * measurement, lesson checks, and scene export by construction.
   * Returns false (with a toast) on invalid JSON or an unknown shape.
   */
  setGhostScene(text: string): boolean {
    const parsed = parseSceneJson<SceneData>(text, () =>
      this.toast("ghost scene is not valid JSON"),
    );
    if (!parsed.ok) return false;
    const data = parsed.data;
    if (
      !isValidSceneData(data, {
        isValidShape: (s) => SHAPES.includes(s as ShapeName),
        requireHexColor: false,
        validateScale: true,
      })
    ) {
      this.toast("ghost scene data invalid");
      return false;
    }
    this.clearGhostMeshes();
    const clampScale = (v: number): number =>
      Math.min(SCALE_MAX, Math.max(SCALE_MIN, v));
    for (const o of data.objects) {
      const m = new THREE.Mesh(this.geoFor(o.s), this.ghostObjectMat);
      m.userData.shape = o.s;
      m.position.set(o.p[0], o.p[1], o.p[2]);
      m.rotation.set(o.r[0], o.r[1], o.r[2]);
      if (o.k)
        m.scale.set(clampScale(o.k[0]), clampScale(o.k[1]), clampScale(o.k[2]));
      m.renderOrder = 5;
      this.ghostGroup.add(m);
    }
    for (const ch of data.chains) {
      if (ch.length < 2) continue;
      const geo = new THREE.BufferGeometry().setFromPoints(
        ch.map((p) => new THREE.Vector3(p[0], p[1], p[2])),
      );
      this.ghostGeos.push(geo);
      const line = new THREE.Line(geo, this.ghostLineMat);
      line.renderOrder = 6;
      this.ghostGroup.add(line);
    }
    this.requestRender?.(false);
    this.toast(
      `ghost loaded — ${data.objects.length} objects, ${data.chains.length} chains`,
    );
    return true;
  }

  clearGhost(): void {
    this.clearGhostMeshes();
    this.requestRender?.(false);
  }

  private clearGhostMeshes(): void {
    this.ghostGroup.clear();
    for (const geo of this.ghostGeos) geo.dispose();
    this.ghostGeos.length = 0;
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
      // render synchronously first so capture works without preserveDrawingBuffer
      this.renderer.render(this.scene, this.camera);
      const url = this.renderer.domElement.toDataURL("image/png");
      this.toast("photo captured");
      return url;
    } catch {
      this.toast("photo capture failed");
      return null;
    }
  }

  toggleSpin(): void {
    this.controls.autoRotate = !this.controls.autoRotate;
    this.requestRender?.(false);
    this.emit();
  }

  toggleGrid(): void {
    this.chrome.toggleGrid();
    this.requestRender?.(false);
    this.emit();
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

  /** Tracking is gone — the hand left, or the camera was released: drop
   *  every gesture so nothing sticks, and re-anchor on the next appearance. */
  private handLost(): void {
    this.setHandUI(false);
    this.anchor = null;
    this.smoothZ = 0;
    this.filtInit = false;
    this.fistFrames = 0;
    // The depth providers keep their own anchors: the palm baseline and
    // the monocular z-score are measured against the distance the hand had
    // when it was last seen. Re-acquiring the hand at a different distance
    // would otherwise report a stale delta and lunge the cursor in Z.
    // Same reset as recenter().
    this.palm.reset();
    this.mono.resetAnchor();
    if (
      !this.disposed &&
      this.pipeline.isLive &&
      !this.depthHandIdle &&
      this.depthPauseTimer === undefined
    ) {
      this.depthPauseTimer = setTimeout(() => {
        this.depthPauseTimer = undefined;
        if (this.disposed) return;
        this.depthHandIdle = true;
        this.mono.resetAnchor(true);
        this.syncDepthPaused();
      }, DEPTH_IDLE_GRACE_MS);
    }
  }

  /* ================= internals ================= */

  private selectedState(): SelectedSolidState | null {
    const m = this.selected;
    if (!m) return null;
    return {
      shape: this.shapeOf(m),
      scale: [m.scale.x, m.scale.y, m.scale.z],
    };
  }

  private emit(): void {
    this.opts.emit({
      shape: this.shape,
      color: this.color,
      lineMode: this.lineMode,
      snapOn: this.snapOn,
      spin: this.controls.autoRotate,
      grid: this.chrome.gridVisible,
      cam: this.camState(),
      selected: this.selectedState(),
      canUndo: this.history?.canUndo ?? false,
      canRedo: this.history?.canRedo ?? false,
      camStage: this._camStage,
      depth: {
        enabled: this._depthEnabled,
        status: this._depthStatus,
        ...(this._depthDetail ? { detail: this._depthDetail } : {}),
      },
    });
  }

  private camState(): CamState {
    return this._cam;
  }
  private _cam: CamState = "idle";
  private _camStage: CamStage = "idle";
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
    const count = this.spawnables.length;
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

  /* ---------- objects ---------- */

  private geoFor(s: ShapeName): THREE.BufferGeometry {
    const hit = this.geoCache[s];
    if (hit) return hit;
    // detail scales tessellation: 0 = coarse, 1 = legacy, 2 = fine.
    const seg = (base: number): number =>
      Math.max(
        3,
        Math.round(
          base * (this.detail === 0 ? 0.5 : this.detail === 2 ? 1.9 : 1),
        ),
      );
    const poly = (base: number): number =>
      this.detail === 0 ? 0 : this.detail === 2 ? Math.max(base, 1) : base;
    let g: THREE.BufferGeometry;
    switch (s) {
      case "cube":
        g = new THREE.BoxGeometry(0.62, 0.62, 0.62);
        break;
      case "sphere":
        g = new THREE.SphereGeometry(
          0.4,
          seg(32),
          Math.max(8, Math.round(seg(32) / 2)),
        );
        break;
      case "cone":
        g = new THREE.ConeGeometry(0.4, 0.8, seg(28));
        break;
      case "torus":
        g = new THREE.TorusGeometry(
          0.34,
          0.13,
          Math.max(6, Math.round(seg(18) / 2)),
          seg(40),
        );
        break;
      case "cylinder":
        g = new THREE.CylinderGeometry(0.34, 0.34, 0.7, seg(28));
        break;
      case "icosa":
        g = new THREE.IcosahedronGeometry(0.46, poly(0));
        break;
      case "knot":
        g = new THREE.TorusKnotGeometry(
          0.34,
          0.11,
          seg(90),
          Math.max(6, Math.round(seg(12) / 2)),
        );
        break;
      case "tetra":
        g = new THREE.TetrahedronGeometry(0.58, poly(0));
        break;
      case "octa":
        g = new THREE.OctahedronGeometry(0.52, poly(0));
        break;
      case "capsule":
        g = new THREE.CapsuleGeometry(
          0.28,
          0.5,
          Math.max(2, Math.round(seg(6) / 2)),
          seg(14),
        );
        break;
      case "prism":
        g = new THREE.BoxGeometry(0.55, 0.6, 0.5);
        break;
      case "pyramid": {
        const pg = new THREE.ConeGeometry(0.42, 0.7, 4);
        pg.rotateY(Math.PI / 4);
        g = pg;
        break;
      }
      case "dome":
        g = new THREE.SphereGeometry(
          0.4,
          seg(24),
          12,
          0,
          Math.PI * 2,
          0,
          Math.PI / 2,
        );
        break;
      case "hexPrism":
        g = new THREE.CylinderGeometry(0.36, 0.36, 0.6, 6);
        break;
      case "triPrism":
        g = new THREE.CylinderGeometry(0.4, 0.4, 0.6, 3);
        break;
    }
    this.geoCache[s] = g;
    return g;
  }

  private clipPlanesList(): THREE.Plane[] {
    if (!this.clipAxis) return [];
    // Reuse one Plane instead of allocating per material per slider tick.
    if (this.clipAxis === "x") this.clipPlane.normal.set(-1, 0, 0);
    else if (this.clipAxis === "y") this.clipPlane.normal.set(0, -1, 0);
    else this.clipPlane.normal.set(0, 0, -1);
    this.clipPlane.constant = this.clipPos;
    return [this.clipPlane];
  }

  /** Apply the current studio flags to one placed-solid material. */
  private applyStudioProps(m: THREE.MeshStandardMaterial): void {
    if (this.matMode === "clay") {
      m.roughness = 0.92;
      m.metalness = 0;
      m.flatShading = false;
    } else if (this.matMode === "flat") {
      m.roughness = 0.6;
      m.metalness = 0.05;
      m.flatShading = true;
    } else {
      m.roughness = 0.32;
      m.metalness = 0.25;
      m.flatShading = false;
    }
    m.wireframe = this.wireframe;
    m.clippingPlanes = this.clipPlanesList();
    m.needsUpdate = true;
  }

  /** Wireframe overlay for every placed solid (Studio). */
  setWireframe(on: boolean): void {
    if (on === this.wireframe) return;
    this.wireframe = on;
    this.matCache.forEach((m) => {
      m.wireframe = on;
    });
    this.requestRender?.(false);
  }

  /** Lighting/material voice for placed solids (Studio). */
  setMaterialMode(mode: StudioMaterial): void {
    if (mode === this.matMode) return;
    this.matMode = mode;
    this.matCache.forEach((m) => this.applyStudioProps(m));
    this.requestRender?.(false);
  }

  /** Tessellation level 0–2 (Studio). Rebuilds shared geometries and swaps
   *  them onto live meshes, preserving each mesh's spawn scale. */
  setDetail(level: number): void {
    const next = Math.min(2, Math.max(0, Math.round(level)));
    if (next === this.detail) return;
    this.detail = next;
    Object.values(this.geoCache).forEach((g) => g?.dispose());
    this.geoCache = {};
    this.hrCache = {};
    for (const m of this.spawnables) {
      const s = this.shapeOf(m);
      m.geometry = this.geoFor(s);
      const k = Math.max(m.scale.x, m.scale.y, m.scale.z);
      m.userData.hr = this.hrFor(s) * k;
    }
    for (const child of this.ghostGroup.children) {
      const s = child.userData.shape as ShapeName | undefined;
      if (s && (child as THREE.Mesh).isMesh) {
        (child as THREE.Mesh).geometry = this.geoFor(s);
      }
    }
    this.shadowsDirty = true;
    this.requestRender?.(false);
  }

  /** Cross-section slicing plane (Studio). Null axis disables it. */
  setClip(axis: ClipAxis, pos: number): void {
    const wasActive = this.clipAxis !== null;
    const isActive = axis !== null;
    this.clipAxis = axis;
    this.clipPos = Number.isFinite(pos) ? Math.min(3, Math.max(-3, pos)) : 0;
    const planes = this.clipPlanesList();
    // Only recompile shaders when toggling clipping on/off; moving the plane
    // mutates the shared THREE.Plane normal/constant uniform in place.
    if (wasActive !== isActive) {
      this.matCache.forEach((m) => {
        m.clippingPlanes = planes;
        m.needsUpdate = true;
      });
    }
    if (!axis) {
      if (this.clipHelper) this.clipHelper.visible = false;
      this.requestRender?.(false);
      return;
    }
    if (!this.clipHelper) {
      this.clipHelper = new THREE.Mesh(
        new THREE.PlaneGeometry(9, 9),
        new THREE.MeshBasicMaterial({
          color: 0x0ea5e9,
          transparent: true,
          opacity: 0.12,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      this.scene.add(this.clipHelper);
    }
    const helper = this.clipHelper;
    helper.visible = true;
    helper.position.set(0, 0, 0);
    helper.rotation.set(0, 0, 0);
    if (axis === "x") {
      helper.rotation.y = Math.PI / 2;
      helper.position.x = this.clipPos;
    } else if (axis === "y") {
      helper.rotation.x = -Math.PI / 2;
      helper.position.y = this.clipPos;
    } else {
      helper.position.z = this.clipPos;
    }
    this.requestRender?.(false);
  }

  private hrFor(s: ShapeName): number {
    const hit = this.hrCache[s];
    if (hit !== undefined) return hit;
    const g = this.geoFor(s);
    g.computeBoundingSphere();
    const r = (g.boundingSphere?.radius ?? 0.5) * 1.5 + 0.3;
    this.hrCache[s] = r;
    return r;
  }

  private placeAt(
    p: THREE.Vector3,
    s: ShapeName = this.shape,
    c: string = this.color,
    rot?: [number, number, number],
    scale?: [number, number, number],
    silent = false,
  ): THREE.Mesh {
    const m = new THREE.Mesh(this.geoFor(s), this.matCache.get(c));
    m.position.copy(p).clamp(this.PLACE_MIN, this.PLACE_MAX);
    m.castShadow = true;
    const k = scale ?? this.spawnScale;
    const cl = (v: number): number =>
      Number.isFinite(v) ? Math.min(SCALE_MAX, Math.max(SCALE_MIN, v)) : 1;
    const ks: [number, number, number] = [cl(k[0]), cl(k[1]), cl(k[2])];
    m.scale.set(ks[0], ks[1], ks[2]);
    if (rot) m.rotation.set(rot[0], rot[1], rot[2]);
    else m.rotation.set(Math.random() * 0.4, Math.random() * 0.8, 0);
    const maxK = Math.max(ks[0], ks[1], ks[2]);
    m.userData.hr = this.hrFor(s) * maxK;
    m.userData.shape = s;
    this.scene.add(m);
    this.spawnables.push(m);
    if (!silent) {
      this.shadowsDirty = true;
      this.requestRender?.(true);
      this.setCount();
    }
    return m;
  }

  private nearestTo(p: THREE.Vector3, r = 1.0): THREE.Mesh | null {
    return findNearestMesh(this.spawnables, p, r);
  }

  private setHover(m: THREE.Mesh | null): void {
    if (this.hovered === m) return;
    this.hovered = m;
    document.body.style.cursor = this.hovered ? "pointer" : "default";
    this.requestRender?.(false);
  }

  private setSelected(m: THREE.Mesh | null, silent = false): void {
    const prevState = this.selectedState?.() ?? null;
    const changed = this.selected !== m;
    this.selected = m;
    this.selectRing.visible = !!m;
    if (m) {
      this.selectRing.position.copy(m.position);
      this.selectRing.scale.setScalar(
        ((m.userData.hr as number | undefined) || 1) * 1.12,
      );
    }
    if (changed) {
      this.history?.resetCoalescing();
      if (!silent) {
        this.requestRender?.(false);
        if (!selectedStateEqual(prevState, this.selectedState?.() ?? null)) {
          this.emit?.();
        }
        this.opts.onScene?.();
      }
    }
  }

  /* ---------- pinch = click/down ; release = up ---------- */

  private onPinchDown(): void {
    this.pinchHeld = true;
    this.pinchStartT = performance.now();
    this.pinchStartPos.copy(this.cursor.position);
    this.pinchMoved = false;
    (this.core.material as THREE.MeshBasicMaterial).color.setHex(
      this.cursorPinch,
    );
    (this.ring.material as THREE.MeshBasicMaterial).color.setHex(
      this.cursorPinch,
    );
    this.grabbedHandle = this.nearestHandle(this.cursor.position, 1.0);
    if (this.grabbedHandle) {
      this.handleOffset
        .copy(this.grabbedHandle.L.pts[this.grabbedHandle.idx])
        .sub(this.cursor.position);
      this.grabbed = null;
    } else {
      // Shapes stay grabbable in line mode so solids can be moved/selected
      // without leaving line mode. Empty-space taps still drop line points
      // (see onPinchUp); Shift+tap or placeCurrentShape() creates solids.
      this.grabbed = this.nearestTo(this.cursor.position, 1.0);
    }
    if (this.grabbed)
      this.grabOffset.copy(this.grabbed.position).sub(this.cursor.position);
    this.pendingDragSnapshot =
      this.grabbed || this.grabbedHandle ? this.captureSnapshot() : null;
    this.pressUIAtCursor(true);
    this.requestRender?.(true);
  }

  private onPinchUp(): void {
    const quick =
      performance.now() - this.pinchStartT < 380 && !this.pinchMoved;
    this.pinchHeld = false;
    (this.core.material as THREE.MeshBasicMaterial).color.setHex(
      this.cursorRest,
    );
    (this.ring.material as THREE.MeshBasicMaterial).color.setHex(
      this.cursorRest,
    );
    const dragged =
      (this.grabbed !== null || this.grabbedHandle !== null) && !quick;
    if (dragged && this.pendingDragSnapshot) {
      this.pushHistory(this.pendingDragSnapshot);
    }
    this.pendingDragSnapshot = null;
    if (this.grabbed && !quick) {
      this.grabbed = null;
    }
    if (this.grabbedHandle && !quick) {
      this.grabbedHandle = null;
      this.rebuildJunctions();
    } else if (quick) {
      if (!this.pressUIAtCursor(false)) {
        // In line mode a tap is always a line tap. The vertex grab above only
        // decides what a drag moves: letting it swallow the tap made the
        // documented "tap the first point again to close" unreachable (a tap
        // moves < the snap radius, so placeLinePoint could never land on a
        // vertex), and the fallback engine never had that restriction.
        if (this.grabbedHandle && !this.lineMode) {
          /* tapped a vertex — nothing to place */
        } else if (this.shiftAtDown) {
          // Shift+tap forces shape creation even in line mode.
          this.placeOrSelectAtCursor(true);
        } else if (this.lineMode) {
          if (this.grabbed) {
            // Press started on a solid — select it instead of dropping a
            // line point, so shapes stay usable without leaving line mode.
            this.setSelected(this.grabbed);
            this.toast("selected");
          } else {
            this.placeLinePoint(this.cursor.position);
          }
        } else {
          this.placeOrSelectAtCursor(false);
        }
      }
      this.grabbed = null;
      this.grabbedHandle = null;
    }
    this.shiftAtDown = false;
    this.requestRender?.(true);
    this.emitMath();
  }

  private placeOrSelectAtCursor(forcePlace = false): void {
    const hit = this.nearestTo(this.cursor.position, 0.8);
    if (!hit) {
      if (!forcePlace && this.selected) {
        this.setSelected(null);
        this.toast("selection cleared");
        return;
      }
      const historyChanged = this.pushHistory(undefined, undefined, true);
      const prevSel = this.selectedState?.() ?? null;
      this.setSelected(this.placeAt(this.cursor.position), true);
      const selChanged = !selectedStateEqual(
        prevSel,
        this.selectedState?.() ?? null,
      );
      if ((historyChanged || selChanged) && this.opts) this.emit?.();
      this.toast("placed " + this.shape);
    } else {
      this.setSelected(hit);
      this.toast("selected");
    }
  }

  private onPinchMove(): void {
    if (this.pinchStartPos.distanceTo(this.cursor.position) > 0.45)
      this.pinchMoved = true;
    // Two-hand scale owns the gesture: freeze drag so spread maps to size,
    // not position. pinchMoved still updates so a scale never becomes a tap.
    if (this.scaleCtrl.active) return;
    if (this.grabbed)
      this.grabbed.position.copy(this.cursor.position).add(this.grabOffset);
    if (this.grabbedHandle) {
      const s = this.findSnapTarget(
        this.cursor.position,
        this.grabbedHandle,
        this.grabbedHandle.L,
      );
      this._v1
        .copy(this.cursor.position)
        .add(this.handleOffset)
        .clamp(this.LIM_MIN, this.LIM_MAX);
      this.grabbedHandle.L.pts[this.grabbedHandle.idx].copy(
        s ? s.pos : this._v1,
      );
      this.updateLine(this.grabbedHandle.L, this.grabbedHandle.idx); // incident transforms only — junctions refresh on release
      if (++this.mathTick % 6 === 0) this.emitMath();
    }
    this.requestRender?.(true);
  }

  /* ---------- two-hand pinch ruler ---------- */

  /** Both-pinch measuring: project each hand's pinch midpoint onto the
   *  camera plane through the live cursor target (mouse-fallback pattern)
   *  and float the distance label at the midpoint. */
  private updateRulerLabel(
    main: NormalizedLandmark[],
    other: NormalizedLandmark[],
  ): void {
    const aNdc = ndcFromLandmark(
      (main[4].x + main[8].x) / 2,
      (main[4].y + main[8].y) / 2,
    );
    const bNdc = ndcFromLandmark(
      (other[4].x + other[8].x) / 2,
      (other[4].y + other[8].y) / 2,
    );
    this.ndc.set(aNdc.x, aNdc.y);
    this.ray.setFromCamera(this.ndc, this.camera);
    this.camera.getWorldDirection(this._v1);
    this.camPlane.setFromNormalAndCoplanarPoint(this._v1.negate(), this.target);
    if (!this.ray.ray.intersectPlane(this.camPlane, this.rulerA)) {
      if (this.rulerLabel) this.rulerLabel.visible = false;
      return;
    }
    this.ndc.set(bNdc.x, bNdc.y);
    this.ray.setFromCamera(this.ndc, this.camera);
    if (!this.ray.ray.intersectPlane(this.camPlane, this._v2)) {
      if (this.rulerLabel) this.rulerLabel.visible = false;
      return;
    }
    const aMeters = this.rulerA.distanceTo(this._v2);
    if (this.rulerCalibrating) {
      // First both-pinch frame after arming: this spread IS the student's
      // measured span. Commit whatever cmPerMeterFor returns — its own
      // 0.02 m floor already rejects degenerate samples.
      this.rulerCmPerMeter = cmPerMeterFor(this.rulerSpanCm, aMeters);
      this.rulerCalibrating = false;
    }
    this.ensureRulerLabel();
    const label = this.rulerLabel;
    if (!label) return;
    label.position.copy(this.rulerA).add(this._v2).multiplyScalar(0.5);
    label.position.y += 0.05;
    label.userData.set(rulerText(aMeters, this.rulerCmPerMeter));
    label.visible = true;
  }

  private ensureRulerLabel(): void {
    if (this.rulerLabel) return;
    this.rulerLabel = makeLabel("#86efac");
    this.rulerGroup.add(this.rulerLabel);
  }

  /* ---------- fist = right-click/delete ---------- */

  private onFistHold(): void {
    const v =
      this.grabbed || this.hovered || this.nearestTo(this.cursor.position, 1.0);
    if (v) {
      this.pushHistory();
      this.scene.remove(v);
      const idx = this.spawnables.indexOf(v);
      if (idx !== -1) this.spawnables.splice(idx, 1);
      this.shadowsDirty = true;
      this.setCount();
      if (this.grabbed === v) this.grabbed = null;
      if (this.scaleCtrl.target === v) this.scaleCtrl.end(true);
      this.hovered = null;
      if (this.selected === v) this.setSelected(null);
      this.toastWithUndo("deleted");
      this.fistSince = 0;
      this.requestRender?.(true);
    }
  }

  /* ---------- HTML UI clickable by the 3D cursor ---------- */

  private screenOf(v3: THREE.Vector3): {
    x: number;
    y: number;
    behind: boolean;
  } {
    const v = this._v3.copy(v3).project(this.camera);
    return {
      x: (v.x * 0.5 + 0.5) * window.innerWidth,
      y: (-v.y * 0.5 + 0.5) * window.innerHeight,
      behind: v.z > 1,
    };
  }

  private pressUIAtCursor(down: boolean): boolean {
    const { x, y, behind } = this.screenOf(this.cursor.position);
    if (behind) return false;
    const el = document.elementFromPoint?.(x, y) ?? null;
    const hit = el?.closest?.("button,input") as HTMLElement | null;
    const cursor2d = this.opts.cursor2d;
    if (!this.lastCur2dVis) {
      this.lastCur2dVis = true;
      cursor2d.style.display = "block";
    }
    cursor2d.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%)`;
    if (down && hit) {
      this.uiDownEl = hit;
      return true;
    }
    if (!down && hit && hit === this.uiDownEl) {
      hit.click();
      this.uiDownEl = null;
      return true;
    }
    if (!down) this.uiDownEl = null;
    return !!hit;
  }

  /* ---------- mouse fallback ---------- */

  private onPointerMove = (e: PointerEvent): void => {
    if (this.handActive) return;
    if (
      this.mouseDown &&
      Math.hypot(
        e.clientX - this.mouseDownClientX,
        e.clientY - this.mouseDownClientY,
      ) > 4
    ) {
      this.pinchMoved = true;
    }
    this.ndc.set(
      (e.clientX / window.innerWidth) * 2 - 1,
      -(e.clientY / window.innerHeight) * 2 + 1,
    );
    this.ray.setFromCamera(this.ndc, this.camera);
    this.camera.getWorldDirection(this._v1);
    this.camPlane.setFromNormalAndCoplanarPoint(this._v1.negate(), this.target);
    if (this.ray.ray.intersectPlane(this.camPlane, this._v2)) {
      this.target.copy(this._v2).clamp(this.LIM_MIN, this.LIM_MAX);
    }
    if (this.mouseDown && (this.grabbed || this.grabbedHandle))
      this.onPinchMove();
    this.requestRender(false);
  };

  private onCanvasPointerDown = (e: PointerEvent): boolean => {
    this.opts.canvas.focus?.({ preventScroll: true });
    if (this.handActive) return false;
    this.mouseDown = true;
    this.mouseDownClientX = e.clientX;
    this.mouseDownClientY = e.clientY;
    this.shiftAtDown = e.shiftKey;
    this.onPinchDown();
    return Boolean(this.grabbed || this.grabbedHandle);
  };

  private onPointerUp = (): void => {
    if (this.handActive) return;
    if (this.mouseDown) {
      this.mouseDown = false;
      this.onPinchUp();
    }
  };

  private onPointerCancel = (): void => {
    if (this.handActive || !this.mouseDown) return;
    this.mouseDown = false;
    this.pinchHeld = false;
    this.pinchMoved = false;
    this.shiftAtDown = false;
    this.pendingDragSnapshot = null;
    this.uiDownEl = null;
    (this.core.material as THREE.MeshBasicMaterial).color.setHex(
      this.cursorRest,
    );
    (this.ring.material as THREE.MeshBasicMaterial).color.setHex(
      this.cursorRest,
    );
    this.grabbed = null;
    if (this.grabbedHandle) {
      this.grabbedHandle = null;
      this.rebuildJunctions();
    }
    this.requestRender(true);
    this.emitMath();
  };

  /* ---------- lines + measurement ---------- */

  private angleAt(
    prev: THREE.Vector3,
    v: THREE.Vector3,
    next: THREE.Vector3,
  ): number {
    this._aa.subVectors(prev, v).normalize();
    this._ab.subVectors(next, v).normalize();
    return THREE.MathUtils.radToDeg(
      Math.acos(THREE.MathUtils.clamp(this._aa.dot(this._ab), -1, 1)),
    );
  }

  private dirAt(
    L: Polyline,
    idx: number,
    out: THREE.Vector3,
  ): THREE.Vector3 | null {
    const p = L.pts;
    if (p.length < 2) return null;
    if (idx < p.length - 1)
      return out.subVectors(p[idx + 1], p[idx]).normalize();
    return out.subVectors(p[idx], p[idx - 1]).normalize();
  }

  private fillScratchPts(
    pts: readonly THREE.Vector3[],
    count = pts.length,
  ): Pt[] {
    const out = this._scratchPts;
    while (out.length < count) out.push([0, 0, 0]);
    out.length = count;
    for (let i = 0; i < count; i++) {
      const p = pts[i];
      const dst = out[i];
      dst[0] = p.x;
      dst[1] = p.y;
      dst[2] = p.z;
    }
    return out;
  }

  private buildLineStructure(L: Polyline, changedIdx?: number): void {
    // Grow or shrink segment/handle meshes and labels in place so point
    // additions reuse existing GPU resources instead of rebuilding L.group.
    const n = L.pts.length;
    const segCount = Math.max(0, n - 1);
    const angCount = Math.max(0, n - 2);

    while (L.segs.length < segCount) {
      const m = new THREE.Mesh(this.SEG_GEO, this.SEG_MAT);
      m.castShadow = true;
      m.userData.shared = true;
      L.group.add(m);
      L.segs.push(m);
      const lab = makeLabel();
      L.group.add(lab);
      L.lenLabels.push(lab);
    }
    while (L.segs.length > segCount) {
      const m = L.segs.pop()!;
      L.group.remove(m);
      const lab = L.lenLabels.pop()!;
      L.group.remove(lab);
      disposeLabelSprite(lab);
    }

    while (L.handles.length < n) {
      const h = new THREE.Mesh(this.HANDLE_GEO, this.HANDLE_MAT);
      h.castShadow = true;
      h.userData.shared = true;
      L.group.add(h);
      L.handles.push(h);
    }
    while (L.handles.length > n) {
      const h = L.handles.pop()!;
      L.group.remove(h);
    }

    while (L.angLabels.length < angCount) {
      const i = L.angLabels.length + 1;
      const lab = makeLabel("#fcfcf9");
      L.group.add(lab);
      L.angLabels.push({ sp: lab, i });
    }
    while (L.angLabels.length > angCount) {
      const entry = L.angLabels.pop()!;
      L.group.remove(entry.sp);
      disposeLabelSprite(entry.sp);
    }

    this.updateLine(L, changedIdx);
  }

  private updateSegmentAt(L: Polyline, i: number): void {
    const a = L.pts[i];
    const b = L.pts[i + 1];
    const m = L.segs[i];
    this._sd.subVectors(b, a);
    const len = Math.max(this._sd.length(), 1e-4);
    m.position.copy(a).addScaledVector(this._sd, 0.5);
    m.quaternion.setFromUnitVectors(this.UP_Y, this._sd.divideScalar(len));
    m.scale.set(1, len, 1);
    const lab = L.lenLabels[i];
    lab.userData.set(len.toFixed(2));
    lab.position.copy(a).lerp(b, 0.5);
    lab.position.y += 0.28;
  }

  private updateAngleAt(L: Polyline, entryIdx: number): void {
    const { sp, i } = L.angLabels[entryIdx];
    sp.userData.set(
      this.angleAt(L.pts[i - 1], L.pts[i], L.pts[i + 1]).toFixed(0) + "°",
    );
    sp.position.copy(L.pts[i]);
    sp.position.y += 0.44;
  }

  private updateLine(L: Polyline, changedIdx?: number): void {
    // drag path: reposition/rescale only, zero allocation
    if (changedIdx === undefined) {
      for (let i = 0; i < L.segs.length; i++) this.updateSegmentAt(L, i);
      for (let i = 0; i < L.handles.length; i++)
        L.handles[i].position.copy(L.pts[i]);
      for (let k = 0; k < L.angLabels.length; k++) this.updateAngleAt(L, k);
    } else {
      if (changedIdx >= 0 && changedIdx < L.handles.length) {
        L.handles[changedIdx].position.copy(L.pts[changedIdx]);
      }
      if (changedIdx - 1 >= 0 && changedIdx - 1 < L.segs.length) {
        this.updateSegmentAt(L, changedIdx - 1);
      }
      if (changedIdx >= 0 && changedIdx < L.segs.length) {
        this.updateSegmentAt(L, changedIdx);
      }
      const minAng = Math.max(1, changedIdx - 1);
      const maxAng = Math.min(L.pts.length - 2, changedIdx + 1);
      for (let i = minAng; i <= maxAng; i++) {
        this.updateAngleAt(L, i - 1);
      }
    }

    // summary label: total length always; + perimeter/area when closed
    const closed = this.isClosed(L);
    const total = polyTotal(L.pts, closed);
    const sumColor = closed ? "#86efac" : "#fde68a";
    if (!L.sumLabel) {
      L.sumLabel = makeLabel(sumColor);
      L.sumLabel.scale.set(1.9, 0.95, 1);
      L.group.add(L.sumLabel);
    }
    const c = centroidOf(L.pts, this._v2);
    L.sumLabel.position.copy(c);
    L.sumLabel.position.y += 0.85;
    if (L.pts.length < 2) {
      L.sumLabel.userData.set("tap to add pts", sumColor);
    } else if (closed && L.pts.length >= 3) {
      const loopLen =
        L.pts.length > 2 && L.pts[0].distanceTo(L.pts[L.pts.length - 1]) < 0.001
          ? L.pts.length - 1
          : L.pts.length;
      const { area } = newellArea(L.pts, loopLen, this._v2);
      let text = `L ${total.toFixed(2)}m · A ${area.toFixed(2)}m²`;
      // chip-toggled teaching extension: (n−2)·180° comparison on the
      // collapsed loop — interiorAnglesDeg covers the wrap-around vertices
      // that angLabels can't. Reuses scratch coordinates while dragging.
      if (this.angleSumLabels && loopLen >= 3) {
        const angles = interiorAnglesDeg(
          this.fillScratchPts(L.pts, loopLen),
          true,
        );
        text += ` · ${angleSumText(sumDegrees(angles), loopLen)}`;
      }
      L.sumLabel.userData.set(text, sumColor);
    } else {
      let text = `L ${total.toFixed(2)}m · ${L.pts.length - 1} seg`;
      if (this.pythagLabels && L.pts.length === 3) {
        const triple = pythagorasOf(this.fillScratchPts(L.pts));
        if (triple) text += ` · ${pythagText(triple)}`;
      }
      L.sumLabel.userData.set(text, sumColor);
    }
  }

  private isClosed(L: Polyline): boolean {
    return (
      L.pts.length >= 3 &&
      L.pts[0].distanceTo(L.pts[L.pts.length - 1]) < CLOSE_R
    );
  }

  /** Structured math for every chain — consumed by the React measure panel. */
  getMeasurements(): Measurement[] {
    return this.polylines.map((L, id) => {
      const closed = this.isClosed(L);
      const pts: Pt[] = L.pts.map((p) => [p.x, p.y, p.z] as Pt);
      const total = chainLength(pts, closed);
      const loop =
        closed &&
        L.pts.length > 2 &&
        L.pts[0].distanceTo(L.pts[L.pts.length - 1]) < 0.001
          ? L.pts.slice(0, -1)
          : L.pts;
      const { area, normal } =
        closed && loop.length >= 3
          ? newellArea(loop)
          : { area: 0, normal: new THREE.Vector3(0, 1, 0) };
      const c = centroidOf(L.pts);
      const anglePts = loop.length < L.pts.length ? pts.slice(0, -1) : pts;
      // open chain: interior joints; closed: every vertex incl. wrap-around
      const angles = interiorAnglesDeg(anglePts, closed);
      // (n−2)·180° comparison basis for closed loops; pure triple data for
      // open 3-point chains. Both feed the React measure panel via onMath.
      const angleSum = closed && angles.length > 0 ? sumDegrees(angles) : null;
      const pythag = !closed ? pythagorasOf(pts) : null;
      return {
        id,
        pts,
        segs: Math.max(L.pts.length - 1, 0),
        total,
        closed,
        perimeter: closed ? total : 0,
        area: closed ? area : 0,
        centroid: [c.x, c.y, c.z],
        normal: [normal.x, normal.y, normal.z],
        angles,
        minAngle: angles.length ? Math.min(...angles) : null,
        maxAngle: angles.length ? Math.max(...angles) : null,
        angleSum,
        pythag,
      };
    });
  }

  private emitMath(notifyScene = true): void {
    this.opts.onMath?.(this.getMeasurements());
    if (notifyScene) this.opts.onScene?.();
  }

  private disposeJunctionPool(): void {
    disposeGroup(this.junctionGroup);
    this.junctionPool.length = 0;
  }

  private rebuildJunctions(): void {
    type VertRef = { L: Polyline; idx: number; p: THREE.Vector3 };
    const grid = new Map<number | string, VertRef[]>();
    let used = 0;

    for (let li = 0; li < this.polylines.length; li++) {
      const L = this.polylines[li];
      const pts = L.pts;
      for (let idx = 0; idx < pts.length; idx++) {
        const p = pts[idx];
        const cx = Math.floor(p.x * INV_JUNCTION_CELL);
        const cy = Math.floor(p.y * INV_JUNCTION_CELL);
        const cz = Math.floor(p.z * INV_JUNCTION_CELL);

        // Query all 27 cells in the 3x3x3 neighborhood against previously
        // inserted vertices so each unordered pair is visited once and pairs
        // straddling a 0.06-unit cell boundary still match.
        for (let dx = -1; dx <= 1; dx++) {
          for (let dy = -1; dy <= 1; dy++) {
            for (let dz = -1; dz <= 1; dz++) {
              const bucket = grid.get(
                junctionCellKey(cx + dx, cy + dy, cz + dz),
              );
              if (!bucket) continue;
              for (let bi = 0; bi < bucket.length; bi++) {
                const B = bucket[bi];
                if (B.L === L) continue;
                if (p.distanceToSquared(B.p) > JUNCTION_RADIUS_SQ) continue;
                const d1 = this.dirAt(L, idx, this._aa);
                const d2 = this.dirAt(B.L, B.idx, this._ab);
                if (!d1 || !d2) continue;
                const deg = THREE.MathUtils.radToDeg(
                  Math.acos(THREE.MathUtils.clamp(d1.dot(d2), -1, 1)),
                );
                let lab = this.junctionPool[used];
                if (!lab) {
                  lab = makeLabel("#fde68a");
                  this.junctionPool.push(lab);
                  this.junctionGroup.add(lab);
                }
                used++;
                lab.visible = true;
                lab.userData.set(deg.toFixed(0) + "°");
                lab.position.copy(p).lerp(B.p, 0.5);
                lab.position.y += 0.44;
              }
            }
          }
        }

        const key = junctionCellKey(cx, cy, cz);
        let cell = grid.get(key);
        if (!cell) {
          cell = [];
          grid.set(key, cell);
        }
        cell.push({ L, idx, p });
      }
    }

    for (let i = used; i < this.junctionPool.length; i++) {
      this.junctionPool[i].visible = false;
    }
  }

  private newLine(firstPt: THREE.Vector3): Polyline {
    const L: Polyline = {
      pts: [firstPt.clone()],
      group: new THREE.Group(),
      segs: [],
      handles: [],
      lenLabels: [],
      angLabels: [],
      sumLabel: null,
    };
    this.scene.add(L.group);
    this.polylines.push(L);
    this.activeLine = L;
    this.buildLineStructure(L);
    return L;
  }

  private findSnapTarget(
    p: THREE.Vector3,
    exclude: GrabbedHandle | null = null,
    excludeLine: Polyline | null = null,
  ): SnapTarget | null {
    if (!this.snapOn) return null;
    let best: SnapTarget | null = null;
    let bd2 = this.SNAP_R * this.SNAP_R;
    // pass 1: existing vertices (preferred — chains share the exact point)
    this.polylines.forEach((L) =>
      L.pts.forEach((q, i) => {
        if (exclude && exclude.L === L && exclude.idx === i) return;
        const d2 = p.distanceToSquared(q);
        if (d2 < bd2) {
          bd2 = d2;
          best = { pos: q.clone(), L, idx: i, segIndex: null };
        }
      }),
    );
    // pass 2: anywhere along a line's segments, so tapping mid-line
    // connects to it (the caller drops a vertex there for a true junction)
    this.polylines.forEach((L) => {
      if (L === excludeLine) return;
      for (let i = 0; i + 1 < L.pts.length; i++) {
        const a = L.pts[i];
        const b = L.pts[i + 1];
        const abx = b.x - a.x;
        const aby = b.y - a.y;
        const abz = b.z - a.z;
        const len2 = abx * abx + aby * aby + abz * abz;
        if (len2 < 1e-9) continue;
        let t =
          ((p.x - a.x) * abx + (p.y - a.y) * aby + (p.z - a.z) * abz) / len2;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const cx = a.x + abx * t;
        const cy = a.y + aby * t;
        const cz = a.z + abz * t;
        const dx = p.x - cx;
        const dy = p.y - cy;
        const dz = p.z - cz;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < bd2) {
          bd2 = d2;
          best = {
            pos: new THREE.Vector3(cx, cy, cz),
            L,
            idx: -1,
            segIndex: i,
          };
        }
      }
    });
    return best;
  }

  private nearestHandle(p: THREE.Vector3, r = 1.0): GrabbedHandle | null {
    let best: GrabbedHandle | null = null;
    let bd2 = r * r;
    this.polylines.forEach((L) =>
      L.pts.forEach((q, i) => {
        const d2 = p.distanceToSquared(q);
        if (d2 < bd2) {
          bd2 = d2;
          best = { L, idx: i };
        }
      }),
    );
    return best;
  }

  private placeLinePoint(p: THREE.Vector3): void {
    this.pushHistory();
    const s = this.findSnapTarget(p, null, this.activeLine);
    // Tapping mid-way along another line connects to it: drop a real vertex
    // into that line at the tap point so both chains share the point.
    let connected = false;
    if (s && s.segIndex !== null && s.L !== this.activeLine) {
      s.L.pts.splice(s.segIndex + 1, 0, s.pos.clone());
      this.buildLineStructure(s.L);
      connected = true;
    }
    const pt = s ? s.pos.clone() : p.clone().clamp(this.LIM_MIN, this.LIM_MAX);
    if (!this.activeLine) {
      this.newLine(pt);
    } else {
      const L = this.activeLine;
      // tap near the FIRST point with 3+ pts => close the loop explicitly
      if (L.pts.length >= 3 && pt.distanceTo(L.pts[0]) < CLOSE_R) {
        L.pts.push(L.pts[0].clone());
        this.buildLineStructure(L, L.pts.length - 1);
        this.rebuildJunctions();
        this.shadowsDirty = true;
        const m = this.getMeasurements().find(
          (x) => x.id === this.polylines.indexOf(L),
        );
        this.toast(
          m && m.closed
            ? `loop closed — P ${m.perimeter.toFixed(2)}m · A ${m.area.toFixed(2)}m²`
            : "chain done",
        );
        this.activeLine = null;
        this.requestRender?.(true);
        this.emitMath();
        return;
      }
      const hitSelf = L.pts.some((q) => pt.distanceTo(q) < 0.25);
      if (hitSelf) {
        this.toast("chain done — " + L.pts.length + " pts");
        this.activeLine = null;
        this.rebuildJunctions();
        this.requestRender?.(true);
        this.emitMath();
        return;
      }
      L.pts.push(pt);
      this.buildLineStructure(L, L.pts.length - 1);
    }
    this.rebuildJunctions();
    this.shadowsDirty = true;
    this.requestRender?.(true);
    this.toast(
      s
        ? connected
          ? "connected + point added"
          : "snapped + point added"
        : "point added",
    );
    this.emitMath();
  }

  /* ---------- keyboard ---------- */

  private onKeyDown = (e: KeyboardEvent): void => {
    this.handleKeyDown(e);
  };

  private handleKeyDown(e: KeyboardEvent): void {
    dispatchSceneKeyDown(e, this.opts.canvas, this, {
      onEscape: () => {
        if (this.lineMode) {
          if (this.activeLine && this.activeLine.pts.length > 1) {
            this.pushHistory?.();
            this.activeLine = null;
            this.requestRender?.(true);
            this.toast("chain done");
            this.emitMath();
          } else {
            this.setLineMode(false);
          }
        }
      },
      onEnter: () => {
        if (this.lineMode && this.activeLine) {
          this.pushHistory?.();
          this.activeLine = null;
          this.requestRender?.(true);
          this.toast("chain done");
          this.emitMath();
        }
      },
      lineMode: this.lineMode,
      shapes: this.allowedShapes ?? SHAPES,
      shortcutsEnabled: this.shortcutsEnabled,
    });
  }

  private onResize = (): void => {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.requestRender(false);
  };

  /* ---------- hand tracking (MediaPipe Tasks Vision) ---------- */

  /**
   * Shared tail of both detection paths (inline + worker): skeleton preview,
   * loss hysteresis, gesture processing. hysteresis counts consecutive
   * no-hand results, so it behaves identically whichever path feeds it.
   */
  private processHands(
    hands: NormalizedLandmark[][],
    handednesses?: { categoryName?: string }[][],
  ): void {
    this.skelRenderer.queue(hands, () => this.pinchState);
    if (!hands.length) {
      // hysteresis: tolerate a few dropped frames before declaring loss
      if (++this.lostFrames >= 4) this.handLost();
      return;
    }
    this.lostFrames = 0;
    this.handActive = true;
    this.onHandDepthActive();
    this.setHandUI(true, hands.length);
    this.drive(hands, handednesses);
    this.requestRender?.(true);
  }

  private setHandUI(on: boolean, n = 0): void {
    if (this.lastHandOn !== on || (on && this.lastHandCount !== n)) {
      const hadHand = this.lastHandOn === true;
      this.lastHandOn = on;
      this.lastHandCount = n;
      this.opts.hud["d-hand"].className = "dot " + (on ? "on" : "off");
      this.opts.hud["t-hand"].textContent = on
        ? `${n} hand${n > 1 ? "s" : ""}`
        : "none";
      if (on) {
        this.opts.onAnnounce?.(
          `${n} ${n === 1 ? "hand" : "hands"} detected`,
          "polite",
        );
      } else if (hadHand) {
        this.opts.onAnnounce?.("Hand tracking lost", "polite");
      }
    }
    if (!on) {
      // tracking lost: release all gesture state so nothing sticks,
      // and report waiting instead of a stale pinch state
      this.handActive = false;
      this.pinchState = false;
      this.pinchState2 = false;
      this.scaleCtrl.end(true);
      // ruler measurement is lost with the hands — never leave a stuck label
      if (this.rulerLabel) this.rulerLabel.visible = false;
      this.pinchHeld = false;
      this.grabbed = null;
      if (this.grabbedHandle) {
        this.grabbedHandle = null;
        this.rebuildJunctions();
      }
      this.uiDownEl = null;
      this.fistSince = 0;
      this.fistFrames = 0;
      this.anchor = null;
      if (this.lastCur2dVis) {
        this.lastCur2dVis = false;
        this.opts.cursor2d.style.display = "none";
      }
      this.setText("t-pinch", "waiting");
      this.requestRender?.(true);
    }
  }

  private drive(
    hands: NormalizedLandmark[][],
    handedness?: { categoryName?: string }[][],
  ): void {
    // Pick control hand: prefer the hand labelled Right (user's dominant),
    // fall back to the largest (closest to camera).
    let main = hands[0];
    let other = hands[1] as NormalizedLandmark[] | undefined;
    if (hands.length > 1 && handedness && handedness.length > 1) {
      const label = (i: number): string =>
        (handedness[i]?.[0]?.categoryName ?? "").toLowerCase();
      if (label(1) === "right" && label(0) !== "right") {
        main = hands[1];
        other = hands[0];
      } else if (
        label(0) !== "right" &&
        label(1) !== "left" &&
        D(hands[1][0], hands[1][9]) > D(hands[0][0], hands[0][9])
      ) {
        main = hands[1];
        other = hands[0];
      }
    } else if (other && D(other[0], other[9]) > D(main[0], main[9])) {
      main = other;
      other = hands[0];
    }
    const rawTip = main[8];
    const rawSize = Math.max(D(main[0], main[9]), 1e-4); // palm scale ~.12 far … ~.32 near

    // EMA filter on tip + size with a small deadzone to kill sensor jitter.
    // Alpha rises with motion so fast moves stay responsive, slow holds stay still.
    if (!this.filtInit) {
      this.fTipX = rawTip.x;
      this.fTipY = rawTip.y;
      this.fSize = rawSize;
      this.filtInit = true;
    } else {
      const jx = Math.abs(rawTip.x - this.fTipX);
      const jy = Math.abs(rawTip.y - this.fTipY);
      const motion = Math.min(jx + jy, 0.1) / 0.1; // 0 still … 1 fast
      const a = 0.28 + motion * 0.42;
      if (jx > 0.0008) this.fTipX += (rawTip.x - this.fTipX) * a;
      if (jy > 0.0008) this.fTipY += (rawTip.y - this.fTipY) * a;
      this.fSize += (rawSize - this.fSize) * 0.3;
    }
    const tipX = this.fTipX;
    const tipY = this.fTipY;
    const size = this.fSize;

    // Second-hand pinch latch (same palm-normalized hysteresis as main).
    // Computed before the cursor target so the depth slider can yield to
    // the two-hand scale gesture on the same frame the second pinch lands.
    let otherRatio = Infinity;
    if (other) {
      const oSize = Math.max(D(other[0], other[9]), 1e-4);
      const oPd = dist(other[4], other[8]);
      otherRatio = oPd / oSize;
      this.pinchState2 = nextPinchState(this.pinchState2, otherRatio, oSize);
    } else {
      if (this.pinchState2 && this.scaleCtrl.active) this.scaleCtrl.end();
      this.pinchState2 = false;
    }
    // `this.pinchState` still holds the PREVIOUS frame's value here (the
    // pinch block below updates it), so a two-hand pinch landing on this frame
    // would still let the second-hand depth slider override the target for one
    // frame. Derive the main-hand pinch from this frame's ratio so the
    // two-hand scale gesture wins immediately.
    const mainPd = dist(main[4], main[8]);
    const mainRatio = mainPd / size;
    const mainFarGate = size > 0.035;
    const mainPinching = this.pinchState
      ? !(mainRatio > 0.42 || !mainFarGate)
      : mainFarGate && mainRatio < 0.32;
    const bothHeld = !!(other && mainPinching && this.pinchState2);

    // CAMERA-RELATIVE control: displacement from the anchored hand pose,
    // projected onto the camera's own right / up / view axes.
    if (!this.anchor)
      this.anchor = {
        hx: tipX,
        hy: tipY,
        hs: size,
        base: this.target.clone(),
      };
    // Slow anchor creep: absorbs breathing/drift without fighting intent.
    this.anchor.hx += (tipX - this.anchor.hx) * 0.004;
    this.anchor.hy += (tipY - this.anchor.hy) * 0.004;
    this._camR.setFromMatrixColumn(this.camera.matrix, 0).normalize(); // screen-right
    this._camU.setFromMatrixColumn(this.camera.matrix, 1).normalize(); // screen-up
    this.camera.getWorldDirection(this._camF); // into the screen
    const dx = (this.anchor.hx - tipX) * 14; // mirrored feed: smaller x = hand moved right
    const dy = (this.anchor.hy - tipY) * 10;
    // depth: palm-size baseline fused with Depth Anything V2.
    // The neural sample is ignored while stale/low-confidence, so the cursor
    // never depends on it — worst case is pure palm baseline.
    this.palm.observe(size);
    const palmS = this.palm.sample();
    const dzRaw = fuseDepth(
      palmS ? palmS.dzMeters : 0,
      this.mono.sample(tipX, tipY),
    );
    // Fast responsive depth smoothing while preventing sudden teleports.
    // The per-frame cap is a fraction of the usable range (1.1 of the old
    // ±9 clamp), so retuning the gains changes how far the cursor travels,
    // not how fast it gets there.
    const dzStep = DEPTH_RANGE * 0.122;
    const dzDelta = THREE.MathUtils.clamp(
      dzRaw - this.smoothZ,
      -dzStep,
      dzStep,
    );
    this.smoothZ += dzDelta * 0.52;
    this.target
      .copy(this.anchor.base)
      .addScaledVector(this._camR, dx)
      .addScaledVector(this._camU, dy)
      .addScaledVector(this._camF, -this.smoothZ);
    if (other && !bothHeld) {
      // second hand height = depth slider along view axis.
      // Suspended while both hands are pinched — that spread owns scaling.
      const oy = other[8].y;
      const fOy = Number.isFinite(oy) ? oy : 0.5;
      this.target
        .copy(this.anchor.base)
        .addScaledVector(this._camR, dx)
        .addScaledVector(this._camU, dy)
        // the hand's height spans the full 0..1 frame -> the full range
        .addScaledVector(this._camF, (0.5 - fOy) * 2 * DEPTH_RANGE);
      // Zoom disabled: two-hand spread no longer moves the camera.
    }
    this.target.clamp(this.LIM_MIN, this.LIM_MAX);

    // pinch: thumb-index distance NORMALIZED by palm size, with hysteresis.
    // Survives near/far hands where absolute thresholds fail.
    // (mainRatio / mainFarGate were computed above for bothHeld.)
    const ratio = mainRatio;
    const farGate = mainFarGate;
    if (!this.pinchState && farGate && ratio < 0.32) {
      this.pinchState = true;
      this.shiftAtDown = false; // hand taps never carry the mouse Shift modifier
      this.opts.onAnnounce?.("Pinch", "polite");
      this.onPinchDown();
    } else if (this.pinchState && (ratio > 0.42 || !farGate)) {
      this.pinchState = false;
      this.opts.onAnnounce?.("Pinch released", "polite");
      this.onPinchUp();
    }
    const bothPinched = !!(other && this.pinchState && this.pinchState2);
    if (bothPinched && other) {
      if (this.rulerOn) {
        // Ruler owns the two-hand gesture while armed — measure, never scale;
        // the single-hand drag path stays frozen exactly as while scaling.
        this.updateRulerLabel(main, other);
        if (this.scaleCtrl.active) this.scaleCtrl.end(true);
      } else {
        this.scaleCtrl.update(main, other);
        // While scaling, the single-hand drag path stays frozen (see
        // onPinchMove early-return + tick guard) so spread maps to size only.
        if (!this.scaleCtrl.active && this.pinchState) this.onPinchMove();
      }
    } else {
      // ruler armed but hands not both pinched → hide the label (also no
      // per-frame work at all while this.rulerOn is false)
      if (this.rulerOn && this.rulerLabel) this.rulerLabel.visible = false;
      if (this.scaleCtrl.active) this.scaleCtrl.end();
      if (this.pinchState) this.onPinchMove();
    }

    // fist: no fingers extended — require 3 stable frames before arming the timer
    const open =
      (extended(main, 8, 6) ? 1 : 0) +
      (extended(main, 12, 10) ? 1 : 0) +
      (extended(main, 16, 14) ? 1 : 0) +
      (extended(main, 20, 18) ? 1 : 0);
    const thumbOpen = D(main[4], main[0]) > D(main[3], main[0]) * 1.25;
    const isFist = open === 0 && !thumbOpen;
    this.fistFrames = isFist ? this.fistFrames + 1 : 0;
    if (this.fistFrames >= 3) {
      if (!this.fistSince) this.fistSince = performance.now();
      if (performance.now() - this.fistSince > 600) {
        this.onFistHold();
        this.fistFrames = 0;
      }
    } else {
      this.fistSince = 0;
    }

    const handOpen = open === 4 && thumbOpen;
    this.setText(
      "t-pinch",
      this.scaleCtrl.active
        ? `SCALE x${this.scaleCtrl.factor.toFixed(2)}`
        : this.pinchState
          ? `PINCH ${ratio.toFixed(2)}`
          : this.fistSince
            ? "fist…"
            : handOpen
              ? "open"
              : "track",
    );
  }

  /* ---------- frame ---------- */

  private needsContinuousRender(): boolean {
    return (
      (this.controls.autoRotate && !this.reducedMotion) ||
      this.handActive ||
      (this.mouseDown &&
        (this.grabbed !== null || this.grabbedHandle !== null)) ||
      (!this.reducedMotion &&
        this.cursor.position.distanceToSquared(this.target) > 1e-8)
    );
  }

  private scheduleTick(): void {
    if (!this.initialized || this.disposed || this.tickRaf || document.hidden)
      return;
    this.tickRaf = requestAnimationFrame(this.tick);
  }

  private requestRender(sceneChanged = true): void {
    this.dirty = true;
    if (sceneChanged) this.snapDirty = true;
    this.scheduleTick();
  }

  private tick = (): void => {
    if (this.disposed) return;
    this.tickRaf = 0;
    if (document.hidden) {
      this.wasHidden = true;
      return;
    }
    this.dirty = false;
    const nowMs = performance.now();
    if (this.wasHidden || this.wasIdle || this.lastFrameMs === 0) {
      // Drain the elapsed time accrued while hidden, idle, or on first frame.
      this.wasHidden = false;
      this.wasIdle = false;
      this.lastFrameMs = nowMs;
      this.emaDt = 16;
    }
    // Record the raw frame delta before the clamp: the clamp exists to
    // protect the animation EMA, while perf.render must see real jank.
    const rawDtMs = Math.max(0, nowMs - this.lastFrameMs);
    this.lastFrameMs = nowMs;
    perf.render.push(rawDtMs);
    const dt = Math.min(rawDtMs / 1000, 0.05);
    this.elapsedSec += dt;
    const t = this.elapsedSec;

    // Update OrbitControls before billboarding rings / rendering, and detect
    // whether damping or autoRotate moved the camera above epsilon.
    let controlsChanged = false;
    {
      const px = this.camera.position.x;
      const py = this.camera.position.y;
      const pz = this.camera.position.z;
      const qx = this.camera.quaternion.x;
      const qy = this.camera.quaternion.y;
      const qz = this.camera.quaternion.z;
      const qw = this.camera.quaternion.w;
      const tx = this.controls.target.x;
      const ty = this.controls.target.y;
      const tz = this.controls.target.z;
      this.inTick = true;
      let updated = false;
      try {
        updated = Boolean(this.controls.update());
      } finally {
        this.inTick = false;
      }
      const posDeltaSq =
        (this.camera.position.x - px) ** 2 +
        (this.camera.position.y - py) ** 2 +
        (this.camera.position.z - pz) ** 2;
      const tgtDeltaSq =
        (this.controls.target.x - tx) ** 2 +
        (this.controls.target.y - ty) ** 2 +
        (this.controls.target.z - tz) ** 2;
      const quatDot = Math.abs(
        this.camera.quaternion.x * qx +
          this.camera.quaternion.y * qy +
          this.camera.quaternion.z * qz +
          this.camera.quaternion.w * qw,
      );
      controlsChanged =
        updated ||
        posDeltaSq > 1e-10 ||
        tgtDeltaSq > 1e-10 ||
        1 - quatDot > 1e-10;
    }

    if (this.reducedMotion) {
      // Follow input exactly (no trailing lerp); the decorative ring spin and
      // z-axis pulse below are skipped instead.
      this.cursor.position.copy(this.target);
    } else {
      this.cursor.position.lerp(this.target, 1 - Math.pow(0.0015, dt)); // smooth follow
      if (this.cursor.position.distanceToSquared(this.target) <= 1e-8) {
        this.cursor.position.copy(this.target);
      }
    }
    const cursorConverged =
      this.cursor.position.distanceToSquared(this.target) <= 1e-8;
    // lookAt() rebuilds the quaternion, so the decorative spin must come
    // after it — otherwise lookAt overwrites the rotation every frame.
    // Decorative spin/pulse only advance while active frames are running and
    // do not schedule additional frames once interaction settles.
    this.ring.lookAt(this.camera.position);
    if (!this.reducedMotion) {
      this.ring.rotation.z += dt * 1.2;
      this.zAxis.scale.y = 1 + Math.sin(t * 3) * 0.15;
    }
    const cx = this.cursor.position.x;
    const cy = this.cursor.position.y;
    const cz = this.cursor.position.z;
    if (
      Math.abs(cx - this.lastDropX) > 1e-5 ||
      Math.abs(cy - this.lastDropY) > 1e-5 ||
      Math.abs(cz - this.lastDropZ) > 1e-5
    ) {
      this.lastDropX = cx;
      this.lastDropY = cy;
      this.lastDropZ = cz;
      const p = this.dropLine.geometry.attributes
        .position as THREE.BufferAttribute;
      p.setXYZ(0, cx, cy, cz);
      p.setXYZ(1, cx, -2.6, cz);
      p.needsUpdate = true;
      this.dropLine.computeLineDistances();
    }

    // cursor tint: green = pinching, amber = line mode, themed = normal
    const cc = this.pinchHeld
      ? this.cursorPinch
      : this.lineMode
        ? this.cursorLine
        : this.cursorRest;
    if (cc !== this.lastCursorHex) {
      this.lastCursorHex = cc;
      (this.core.material as THREE.MeshBasicMaterial).color.setHex(cc);
      (this.ring.material as THREE.MeshBasicMaterial).color.setHex(cc);
      this.glow.color.setHex(cc);
    }

    // line-mode previews: rubber band + snap ring. The ring shows whenever
    // the cursor is near a snappable point or line — even before the chain
    // starts — so you can see what a tap would connect to.
    // Hover + snap walk the whole scene, so gate them on cursor or scene
    // movement and refresh every 3rd frame (~20Hz) during continuous motion.
    const chaining =
      this.lineMode && this.activeLine && this.activeLine.pts.length > 0;
    this.previewLine.visible = !!chaining;
    const snapCursorMoved =
      Math.abs(cx - this.lastSnapX) > 1e-5 ||
      Math.abs(cy - this.lastSnapY) > 1e-5 ||
      Math.abs(cz - this.lastSnapZ) > 1e-5;
    if (this.snapDirty || snapCursorMoved) {
      if (this.snapDirty || cursorConverged || this.hoverTick++ % 3 === 0) {
        this.snapDirty = false;
        this.lastSnapX = cx;
        this.lastSnapY = cy;
        this.lastSnapZ = cz;
        this.cachedSnap =
          this.lineMode && !this.pinchHeld
            ? this.findSnapTarget(this.cursor.position, null, this.activeLine)
            : null;
        this.setHover(
          this.pinchHeld
            ? this.hovered
            : this.nearestTo(this.cursor.position, 0.8),
        );
      }
    }
    const s = this.cachedSnap;
    if (chaining && this.activeLine) {
      const a = this.activeLine.pts[this.activeLine.pts.length - 1];
      const pp = this.previewLine.geometry.attributes
        .position as THREE.BufferAttribute;
      pp.setXYZ(0, a.x, a.y, a.z);
      const e = s ? s.pos : this.cursor.position;
      pp.setXYZ(1, e.x, e.y, e.z);
      pp.needsUpdate = true;
      this.previewLine.computeLineDistances();
    }
    this.snapMarker.visible = !!s;
    if (s) {
      this.snapMarker.position.copy(s.pos);
      this.snapMarker.lookAt(this.camera.position);
    }

    this.chrome.hoverRing.visible = !!this.hovered;
    if (this.hovered) {
      this.chrome.hoverRing.position.copy(this.hovered.position);
      this.chrome.hoverRing.lookAt(this.camera.position);
      this.chrome.hoverRing.scale.setScalar(
        (this.hovered.userData.hr as number | undefined) || 1,
      );
    }
    this.selectRing.visible = !!this.selected;
    if (this.selected) {
      this.selectRing.position.copy(this.selected.position);
      this.selectRing.lookAt(this.camera.position);
      this.selectRing.scale.setScalar(
        ((this.selected.userData.hr as number | undefined) || 1) * 1.12,
      );
    }
    if (this.grabbed && !this.scaleCtrl.active) {
      this.grabbed.position.copy(this.cursor.position).add(this.grabOffset);
      this.shadowsDirty = true;
    }
    if (this.grabbedHandle) this.shadowsDirty = true;
    if (this.scaleCtrl.active) this.shadowsDirty = true;

    if (this.handActive) {
      const s = this.screenOf(this.cursor.position);
      const c2d = this.opts.cursor2d;
      const vis = !s.behind;
      if (vis !== this.lastCur2dVis) {
        this.lastCur2dVis = vis;
        c2d.style.display = vis ? "block" : "none";
      }
      if (vis) {
        c2d.style.transform = `translate3d(${s.x.toFixed(1)}px, ${s.y.toFixed(1)}px, 0) translate(-50%, -50%)`;
      }
      // Follow the active theme + colour scheme like the 3D ring: themed
      // rest colour, theme-aware pinch green. No hardcoded hex.
      const cc2d = this.pinchState ? this.cursorPinch : this.cursorRest;
      const cb = "#" + cc2d.toString(16).padStart(6, "0");
      if (cb !== this.lastCur2dBorder) {
        this.lastCur2dBorder = cb;
        c2d.style.borderColor = cb;
      }
    }

    const hudMoved =
      Math.abs(cx - this.lastHudX) > 1e-5 ||
      Math.abs(cy - this.lastHudY) > 1e-5 ||
      Math.abs(cz - this.lastHudZ) > 1e-5;
    if (hudMoved && (cursorConverged || ++this.hudTick >= 6)) {
      this.hudTick = 0; // HUD text at ~10Hz during motion; flushes on settle
      this.lastHudX = cx;
      this.lastHudY = cy;
      this.lastHudZ = cz;
      this.setText(
        "t-xyz",
        `${this.cursor.position.x.toFixed(1)}, ${this.cursor.position.y.toFixed(1)}, ${this.cursor.position.z.toFixed(1)}`,
      );
      const zStr = this.cursor.position.z.toFixed(1);
      this.setText("t-z", zStr);
      const dw = (((this.cursor.position.z + 4) / 8) * 100).toFixed(1) + "%";
      if (this.hudCache.depthw !== dw) {
        this.hudCache.depthw = dw;
        this.opts.hud.depthi.style.width = dw;
        const meter = this.opts.hud.depthi.closest?.('[role="meter"]');
        if (meter) meter.setAttribute("aria-valuenow", zStr);
      }
    }

    // adaptive resolution: hold frame time near 60fps by scaling pixel ratio.
    // iPad reacts every ~1s (60 frames) instead of ~2s — Safari kills
    // backgrounded/thermal tabs fast, so shed pixels before it does.
    this.emaDt = this.emaDt * 0.95 + dt * 1000 * 0.05;
    if (++this.prTick >= (this.isIPad ? 60 : 120)) {
      this.prTick = 0;
      const next = nextPixelRatio(this.prNow, this.emaDt, this.PR_MAX);
      if (next !== this.prNow) {
        this.prNow = next;
        this.renderer.setPixelRatio(next);
        this.renderer.setSize(window.innerWidth, window.innerHeight);
      }
      // Surface the ratio so an unexpectedly low value is visible rather than
      // mysterious. A healthy machine reads 2.00x and stays there.
      this.setText("t-pr", `render ${this.prNow.toFixed(2)}x`);
    }

    if (this.shadowsDirty) {
      this.shadowsDirty = false;
      this.renderer.shadowMap.needsUpdate = true;
    }
    this.renderer.render(this.scene, this.camera);

    if (this.dirty || controlsChanged || this.needsContinuousRender()) {
      this.scheduleTick();
    } else {
      this.wasIdle = true;
    }
  };
}
