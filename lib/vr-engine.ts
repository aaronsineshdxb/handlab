import { onReducedMotionChange, prefersReducedMotion } from "./motion";
import { clearToast, showToast } from "./toast";
/**
 * Standalone VR engine for the isolated `/vr` page.
 * No MediaPipe, no Depth Anything, no 2D fallback — WebXR only.
 * Scene schema (v1) is wire-compatible with the desktop `HandLabEngine`
 * so scenes saved on `/` load on `/vr` and vice versa.
 */
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { requestVRSession } from "./xr/session";
import {
  currentCustomHex,
  currentScheme,
  currentTheme,
  onThemeChange,
  sceneThemeFor,
  sceneThemeNow,
  type ThemeName,
} from "./theme";
import {
  clampTarget,
  isQuickTap,
  jointDistance,
  latchPinch,
  stickToDepthDZ,
  type Vec3,
} from "./xr/input";
import { isIPadOS } from "./caps";
import {
  importSceneJsonText,
  isValidSceneData,
  loadSceneFromStorage,
  saveSceneToStorage,
} from "./sceneStorage";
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
import {
  type CoalesceKey,
  DEFAULT_HISTORY_LIMIT,
  SceneHistory,
} from "./sceneHistory";

export type VrShapeName =
  | "cube"
  | "sphere"
  | "cone"
  | "torus"
  | "cylinder"
  | "icosa"
  | "knot"
  | "tetra"
  | "octa"
  | "capsule";

export const VR_SHAPES: VrShapeName[] = [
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
];

/** Desktop solids the headset has no geometry for, and the nearest one it
 *  does. Both labs share one scene format, and rejecting the whole file — as
 *  this used to — lost a student's scene over a rectangular prism. */
const VR_SHAPE_FALLBACK: Record<string, VrShapeName> = {
  prism: "cube",
  pyramid: "cone",
  dome: "sphere",
  hexPrism: "cylinder",
  triPrism: "cylinder",
};

const vrShapeFor = (s: unknown): VrShapeName | null =>
  VR_SHAPES.includes(s as VrShapeName)
    ? (s as VrShapeName)
    : Object.hasOwn(VR_SHAPE_FALLBACK, s as string)
      ? VR_SHAPE_FALLBACK[s as string]
      : null;

/** Frames a hand may go unposed before its pinch is released: one dropped
 *  pose (tracking jitter) must not drop a held object. */
const HAND_LOST_FRAMES = 4;

export type VrXrState = "ready" | "presenting" | "unsupported";

export interface VrUiState {
  shape: VrShapeName;
  color: string;
  lineMode: boolean;
  grid: boolean;
  xr: VrXrState;
  count: number;
  hint: string;
  sceneVersion: number;
  canUndo: boolean;
  canRedo: boolean;
}

interface VrSnapshot {
  scene: VrSceneData;
  activeChainIdx: number | null;
}

export interface VrSceneObjectData {
  s: VrShapeName;
  c: string;
  p: [number, number, number];
  r: [number, number, number];
  /** Optional mesh scale so desktop two-hand scaling survives route transfer. */
  k?: [number, number, number];
}

export interface VrSceneData {
  version: 1;
  objects: VrSceneObjectData[];
  chains: [number, number, number][][];
}

export interface VrEngineOpts {
  canvas: HTMLCanvasElement;
  toast: HTMLElement;
  onCount?: (n: number) => void;
  emit: (s: VrUiState) => void;
  onFatal?: (msg: string) => void;
  shortcutsEnabled?: boolean;
}

const PLACE_MIN: Vec3 = [-4, -2.5, -3.9];
const PLACE_MAX: Vec3 = [4, 2.5, 3.9];

export class VRHandLabEngine implements SceneControlApi {
  private opts: VrEngineOpts;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private rig = new THREE.Group();
  private controls: OrbitControls | null = null;
  private chrome: SceneChrome;
  private lastFrameMs = 0;
  private activeControllerIdx = 0;
  private controllerCleanups: Array<() => void> = [];
  private themeOff: (() => void) | null = null;
  private reducedMotion = prefersReducedMotion();
  private motionOff: (() => void) | null = null;

  private cursor = new THREE.Group();
  private core: THREE.Mesh;
  private ring: THREE.Mesh;
  private cursorPos = new THREE.Vector3(0, 0.2, -1.5);

  private spawnables: THREE.Mesh[] = [];
  private shape: VrShapeName = "cube";
  private color = "#2563eb";
  private cursorRest = sceneThemeNow().cursor;
  private geoCache: Partial<Record<VrShapeName, THREE.BufferGeometry>> = {};
  private matCache: MaterialCache = createMaterialCache();
  private hovered: THREE.Mesh | null = null;
  private selected: THREE.Mesh | null = null;
  private selectRing: THREE.Mesh;
  private grabbed: THREE.Mesh | null = null;
  private grabMoved = false;
  private grabOffset = new THREE.Vector3();
  private sceneVersion = 0;
  private _sph = new THREE.Spherical();
  private history = new SceneHistory<VrSnapshot>(DEFAULT_HISTORY_LIMIT);
  private pendingDragSnapshot: VrSnapshot | null = null;

  // tap vs hold per input source ("c0" | "c1" | "h0" | "h1")
  private pressT = new Map<string, number>();
  private pressPos = new Map<string, THREE.Vector3>();

  // XR rigs
  private controllers: THREE.Group[] = [];
  private lasers: THREE.Line[] = [];
  private hands: THREE.Group[] = [];
  private handModelsAttached = false;
  private handModelsPromise: Promise<void> | null = null;
  private handPinched = [false, false];
  /** Per slot: its input source is a hand right now, and how long its joints
   *  have gone unposed. three reuses a slot for whichever source is active. */
  private slotIsHand = [false, false];
  private handLost = [0, 0];
  private rayLength = [3, 3];
  private presenting = false;
  private xrHoverTick = 0;
  private lastRayHitDist: number | null = null;

  // desktop preview fallback
  private ray = new THREE.Raycaster();
  private ndc = new THREE.Vector2();
  private pointerHoverDirty = false;
  private mouseDownPos = new THREE.Vector3();

  // lines (lightweight chains)
  private lineMode = false;
  private chains: THREE.Vector3[][] = [];
  private chainGroup = new THREE.Group();
  private activeChain: THREE.Vector3[] | null = null;
  private segGeo = new THREE.CylinderGeometry(0.035, 0.035, 1, 10);
  private segMat = new THREE.MeshStandardMaterial({
    color: 0xffc94d,
    roughness: 0.4,
    metalness: 0.15,
    emissive: 0x2a1c00,
  });
  private handleGeo = new THREE.SphereGeometry(0.09, 16, 16);
  private handleMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.3,
    emissive: 0x555555,
  });

  private disposed = false;
  private shortcutsEnabled = true;
  private initialized = false;
  private dirty = true;
  private desktopRaf = 0;
  private wasIdle = true;
  private inTick = false;
  private controlsChangeHandler: (() => void) | null = null;
  private orbitDrag: OrbitDragCoordinator | null = null;
  private mouseDownClientX = 0;
  private mouseDownClientY = 0;
  private mouseMoved = false;
  private onDocVisibility = (): void => {
    if (document.hidden) {
      if (!this.presenting) this.wasIdle = true;
    } else if (
      !this.presenting &&
      (this.dirty || this.grabbed !== null || this.pointerHoverDirty)
    ) {
      this.requestRender();
    }
  };
  private _v1 = new THREE.Vector3();
  private _v2 = new THREE.Vector3();
  private _v3 = new THREE.Vector3();
  private _q1 = new THREE.Quaternion();

  constructor(opts: VrEngineOpts) {
    this.opts = opts;
    this.shortcutsEnabled = opts.shortcutsEnabled ?? true;
    const ipad = isIPadOS();
    try {
      this.renderer = new THREE.WebGLRenderer({
        canvas: opts.canvas,
        antialias: !ipad,
      });
    } catch (err) {
      throw new Error(
        "WebGL is unavailable — VR preview needs GPU canvas access.",
        { cause: err },
      );
    }
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    // PCFSoftShadowMap was removed in three r186; see lib/engine.ts.
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.xr.enabled = true;
    this.renderer.xr.setReferenceSpaceType("local-floor");

    const initTheme = sceneThemeNow();

    this.camera = new THREE.PerspectiveCamera(
      55,
      window.innerWidth / window.innerHeight,
      0.05,
      100,
    );
    this.camera.position.set(0, 1.6, 3.2);
    this.rig.add(this.camera);
    this.scene.add(this.rig);

    // desktop orbit preview (disabled while presenting)
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = !this.reducedMotion;
    this.controls.target.set(0, 0.4, 0);
    this.controls.maxDistance = 16;
    this.controls.minDistance = 1;
    this.controls.update();
    this.controlsChangeHandler = () => {
      if (!this.inTick && !this.presenting) this.requestRender();
    };
    this.controls.addEventListener("change", this.controlsChangeHandler);

    this.cursorRest = initTheme.cursor;
    this.chrome = createSceneChrome(this.scene, initTheme, {
      floorY: -1.4,
      boundsY: 0.4,
    });

    // cursor — seeded from the effective scheme; applySceneTheme runs
    // after these exist (it touches core/ring).
    const seedAccent = sceneThemeNow().cursor;
    this.core = new THREE.Mesh(
      new THREE.SphereGeometry(0.05, 20, 20),
      new THREE.MeshBasicMaterial({ color: seedAccent }),
    );
    this.ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.12, 0.012, 10, 32),
      new THREE.MeshBasicMaterial({
        color: seedAccent,
        transparent: true,
        opacity: 0.9,
        depthTest: false,
      }),
    );
    this.ring.renderOrder = 999;
    this.cursor.add(this.core, this.ring);
    this.cursor.position.copy(this.cursorPos);
    this.scene.add(this.cursor);

    this.applySceneTheme(currentTheme());
    this.themeOff = onThemeChange((t) => this.applySceneTheme(t));
    this.motionOff = onReducedMotionChange((reduced) => {
      this.reducedMotion = reduced;
      if (this.controls) this.controls.enableDamping = !reduced;
      this.requestRender();
    });

    this.selectRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.62, 0.03, 10, 44),
      new THREE.MeshBasicMaterial({
        color: seedAccent,
        transparent: true,
        opacity: 0.95,
        depthTest: false,
      }),
    );
    this.selectRing.visible = false;
    this.selectRing.renderOrder = 997;
    this.scene.add(this.selectRing);
    this.scene.add(this.chainGroup);

    this.setupXRInput();

    window.addEventListener("resize", this.onResize);
    window.visualViewport?.addEventListener("resize", this.onResize);
    window.addEventListener("orientationchange", this.onResize);
    opts.canvas.addEventListener("pointermove", this.onPointerMove);
    this.orbitDrag = new OrbitDragCoordinator({
      canvas: opts.canvas,
      controls: this.controls,
      onPrimaryPointerDown: this.onPointerDown,
      onPointerUp: this.onPointerUp,
      onPointerCancel: this.onPointerCancel,
      isExternallyLocked: () => this.presenting,
    });
    window.addEventListener("keydown", this.onKeyDown);
    opts.canvas.addEventListener("webglcontextlost", this.onCtxLost);
    this.renderer.xr.addEventListener("sessionstart", this.onSessionStart);
    this.renderer.xr.addEventListener("sessionend", this.onSessionEnd);
    document.addEventListener("visibilitychange", this.onDocVisibility);

    // Desktop preview renders on demand via requestAnimationFrame; WebXR
    // presentation owns renderer.setAnimationLoop from sessionstart to sessionend.
    this.initialized = true;
    this.tick();
    this.emit("desktop preview — Enter VR on a headset for hand tracking");
  }

  /* ---------------- XR input ---------------- */

  private setupXRInput(): void {
    const laserGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0, -1),
    ]);
    for (let i = 0; i < 2; i++) {
      type XRController = THREE.Group & {
        addEventListener(type: string, listener: () => void): void;
        removeEventListener(type: string, listener: () => void): void;
      };
      const c = this.renderer.xr.getController(i) as XRController;
      c.add(
        new THREE.Line(
          laserGeo,
          new THREE.LineBasicMaterial({
            color: this.cursorRest,
            transparent: true,
            opacity: 0.7,
          }),
        ),
      );
      const idx = i;
      const onConnected = () => {
        this.toast(
          idx === 0 ? "right input connected" : "left input connected",
        );
      };
      const onSelectStart = () => {
        this.activeControllerIdx = idx;
        this.setCursorFromController(idx);
        this.onSourceDown(`c${idx}`);
      };
      const onSelectEnd = () => this.onSourceUp(`c${idx}`);
      const onSqueezeStart = () => {
        this.activeControllerIdx = idx;
        this.setCursorFromController(idx);
        this.onGrabStart(`c${idx}`);
      };
      const onSqueezeEnd = () => this.onGrabEnd();
      c.addEventListener("connected", onConnected);
      c.addEventListener("selectstart", onSelectStart);
      c.addEventListener("selectend", onSelectEnd);
      c.addEventListener("squeezestart", onSqueezeStart);
      c.addEventListener("squeezeend", onSqueezeEnd);
      this.controllerCleanups.push(() => {
        c.removeEventListener("connected", onConnected);
        c.removeEventListener("selectstart", onSelectStart);
        c.removeEventListener("selectend", onSelectEnd);
        c.removeEventListener("squeezestart", onSqueezeStart);
        c.removeEventListener("squeezeend", onSqueezeEnd);
      });
      this.rig.add(c);
      this.controllers.push(c);
      this.lasers.push(c.children[0] as THREE.Line);

      const grip = this.renderer.xr.getControllerGrip(i) as THREE.Group;
      this.rig.add(grip);

      // "connected" / "disconnected" are XR events three types loosely.
      type HandGroup = THREE.Group & {
        addEventListener(
          type: string,
          listener: (e: { data?: XRInputSource }) => void,
        ): void;
        removeEventListener(
          type: string,
          listener: (e: { data?: XRInputSource }) => void,
        ): void;
      };
      const hand = this.renderer.xr.getHand(i) as HandGroup;
      this.rig.add(hand);
      this.hands.push(hand);
      // A hand group keeps its last joint transforms when its slot stops
      // being a hand, so remember what the slot currently holds.
      const onHandConnected = (e: { data?: XRInputSource }): void => {
        this.slotIsHand[idx] = !!e.data?.hand;
      };
      const onHandDisconnected = (): void => {
        this.slotIsHand[idx] = false;
      };
      hand.addEventListener("connected", onHandConnected);
      hand.addEventListener("disconnected", onHandDisconnected);
      this.controllerCleanups.push(() => {
        hand.removeEventListener("connected", onHandConnected);
        hand.removeEventListener("disconnected", onHandDisconnected);
      });
    }
  }

  private loadXRHandModelFactory() {
    return import("three/addons/webxr/XRHandModelFactory.js");
  }

  private ensureXRHandModels(): Promise<void> {
    if (this.handModelsAttached || this.disposed) {
      return Promise.resolve();
    }
    if (!this.handModelsPromise) {
      this.handModelsPromise = (async () => {
        try {
          const { XRHandModelFactory } = await this.loadXRHandModelFactory();
          if (this.disposed || this.handModelsAttached) return;
          const factory = new XRHandModelFactory();
          // three's default hand profile path is a jsdelivr CDN URL, which this
          // app's CSP (connect-src 'self') blocks — and the load happens on the
          // controller's "connected" event, long after this try/catch, so a
          // blocked fetch fails silently. The generic hand meshes are vendored
          // under /models/hand/ instead.
          factory.setPath("/models/hand/");
          for (const hand of this.hands) {
            hand.add(
              factory.createHandModel(hand as THREE.XRHandSpace, "mesh"),
            );
          }
          this.handModelsAttached = true;
        } catch {
          /* hand mesh optional — joints still tracked */
          this.handModelsPromise = null;
        }
      })();
    }
    return this.handModelsPromise;
  }

  async enterVR(): Promise<boolean> {
    let session: XRSession | null = null;
    try {
      session = await requestVRSession();
      if (this.disposed) {
        await session.end().catch(() => undefined);
        return false;
      }
      await this.ensureXRHandModels();
      if (this.disposed) {
        await session.end().catch(() => undefined);
        return false;
      }
      // "local-floor" is requested as an OPTIONAL feature, so the session can
      // start without it — and three asks for the reference space by type,
      // so a UA that cannot grant it rejects *after* the session exists.
      // Use the reference space the UA actually granted.
      const granted = (session as XRSession & { enabledFeatures?: string[] })
        .enabledFeatures;
      if (granted && !granted.includes("local-floor")) {
        this.renderer.xr.setReferenceSpaceType("local");
      }
      await this.renderer.xr.setSession(session);
      return true;
    } catch (err) {
      console.error(err);
      // End the session we started: a failed setSession leaves it alive, and
      // the user would be stuck in the headset with a black screen.
      if (session) await session.end().catch(() => undefined);
      this.toast("VR session failed — HTTPS + headset browser required");
      return false;
    }
  }

  async exitVR(): Promise<void> {
    const session = this.renderer.xr.getSession();
    if (session) await session.end().catch(() => undefined);
  }

  private onSessionStart = (): void => {
    this.presenting = true;
    if (this.desktopRaf) {
      cancelAnimationFrame(this.desktopRaf);
      this.desktopRaf = 0;
    }
    this.lastFrameMs = 0;
    this.wasIdle = false;
    this.pointerHoverDirty = false;
    this.xrHoverTick = 0;
    this.lastRayHitDist = null;
    this.controls?.saveState();
    this.orbitDrag?.releaseDragLock();
    if (this.controls) this.controls.enabled = false;
    this.renderer.setAnimationLoop(this.tick);
    this.emit("VR live — trigger = place, grip = grab, stick = depth");
    this.toast("VR live — trigger places, grip grabs");
  };

  private onSessionEnd = (): void => {
    this.presenting = false;
    this.renderer.setAnimationLoop(null);
    this.wasIdle = true;
    this.lastFrameMs = 0;
    this.releaseGrab(false);
    this.pointerHoverDirty = false;
    this.xrHoverTick = 0;
    this.lastRayHitDist = null;
    // Reset everything a session can leave latched: the left-stick dolly
    // (rig height) would otherwise carry into the desktop preview and the
    // next session, and a pinch held at exit stays latched.
    this.rig.position.y = 0;
    this.handPinched = [false, false];
    this.slotIsHand = [false, false];
    this.handLost = [0, 0];
    this.pressT.clear();
    this.pressPos.clear();
    // The controller rays shorten this shared raycaster to their own reach;
    // the desktop preview then raycast no further than the last one (0.8–6 m)
    // and stopped highlighting shapes near the centre.
    this.ray.far = Infinity;
    if (this.orbitDrag) {
      this.orbitDrag.syncControlsEnabled();
    } else if (this.controls) {
      this.controls.enabled = true;
    }
    this.requestRender();
    this.emit("desktop preview — Enter VR on a headset for hand tracking");
  };

  /* ---------------- shared press semantics ---------------- */

  private setCursorFromController(idx: number, throttleHover = false): void {
    const c = this.controllers[idx];
    this._v1.set(0, 0, 0);
    c.getWorldPosition(this._v1);
    this._v2.set(0, 0, -1).applyQuaternion(c.getWorldQuaternion(this._q1));
    this._v2.normalize();
    const laser = this.lasers[idx];
    if (throttleHover && !this.grabbed && this.xrHoverTick++ % 3 !== 0) {
      const dist =
        this.hovered && this.lastRayHitDist !== null
          ? Math.min(this.lastRayHitDist, this.rayLength[idx])
          : this.rayLength[idx];
      this.cursorPos.copy(this._v1).addScaledVector(this._v2, dist);
      const [x, y, z] = clampTarget([
        this.cursorPos.x,
        this.cursorPos.y,
        this.cursorPos.z,
      ]);
      this.cursorPos.set(x, y, z);
      if (laser) laser.scale.z = Math.max(0.05, dist);
      return;
    }
    this.ray.set(this._v1, this._v2);
    this.ray.far = this.rayLength[idx];
    const hits = this.ray.intersectObjects(this.spawnables, false);
    if (hits.length > 0) {
      this.lastRayHitDist = hits[0].distance;
      this.cursorPos.copy(hits[0].point);
      this.setHover(hits[0].object as THREE.Mesh);
      if (laser) laser.scale.z = Math.max(0.05, hits[0].distance);
    } else {
      this.lastRayHitDist = null;
      this.cursorPos
        .copy(this._v1)
        .addScaledVector(this._v2, this.rayLength[idx]);
      const [x, y, z] = clampTarget([
        this.cursorPos.x,
        this.cursorPos.y,
        this.cursorPos.z,
      ]);
      this.cursorPos.set(x, y, z);
      this.setHover(this.nearestTo(this.cursorPos, 0.6));
      if (laser) laser.scale.z = this.rayLength[idx];
    }
  }

  private onSourceDown(id: string): void {
    this.pressT.set(id, performance.now());
    this.pressPos.set(id, this.cursorPos.clone());
    (this.core.material as THREE.MeshBasicMaterial).color.setHex(0x3ddc84);
    // Shapes stay grabbable in line mode so solids can be moved without
    // leaving line mode. Empty taps still drop line points (see tapAction);
    // placeCurrentShape() creates solids in any mode.
    const g = this.nearestTo(this.cursorPos, 1.0);
    if (g) {
      this.pendingDragSnapshot = this.captureSnapshot();
      this.grabbed = g;
      this.grabMoved = false;
      this.setSelected(g);
      this.grabOffset.copy(g.position).sub(this.cursorPos);
    } else {
      this.pendingDragSnapshot = null;
    }
    this.requestRender?.();
  }

  private onSourceUp(id: string): void {
    const downAt = this.pressT.get(id) ?? performance.now();
    const start = this.pressPos.get(id);
    const moved = start ? start.distanceTo(this.cursorPos) : 99;
    const quick = isQuickTap(downAt, performance.now(), moved);
    const wasGrabbing = this.grabbed !== null;
    (this.core.material as THREE.MeshBasicMaterial).color.setHex(
      this.cursorRest,
    );
    if (wasGrabbing && !quick && this.pendingDragSnapshot) {
      this.pushHistory(this.pendingDragSnapshot);
    }
    this.pendingDragSnapshot = null;
    if (quick && !wasGrabbing) this.tapAction();
    this.releaseGrab();
    this.pressT.delete(id);
    this.pressPos.delete(id);
    this.requestRender?.();
  }

  private onGrabStart(id: string): void {
    const g = this.nearestTo(this.cursorPos, 1.2);
    if (g) {
      this.pendingDragSnapshot = this.captureSnapshot();
      this.grabbed = g;
      this.grabMoved = false;
      this.grabOffset.copy(g.position).sub(this.cursorPos);
      this.toast("grabbed — move to drag, release grip to drop");
    } else {
      this.onSourceDown(id);
    }
  }

  private onGrabEnd(): void {
    if (this.grabbed && this.pendingDragSnapshot) {
      this.pushHistory(this.pendingDragSnapshot, this.grabMoved);
    }
    this.pendingDragSnapshot = null;
    this.releaseGrab();
    (this.core.material as THREE.MeshBasicMaterial).color.setHex(
      this.cursorRest,
    );
    this.requestRender?.();
  }

  private moveGrabbedToCursor(): void {
    if (!this.grabbed) return;
    const prevX = this.grabbed.position.x;
    const prevY = this.grabbed.position.y;
    const prevZ = this.grabbed.position.z;
    this.grabbed.position.copy(this.cursorPos).add(this.grabOffset);
    if (
      this.grabbed.position.x !== prevX ||
      this.grabbed.position.y !== prevY ||
      this.grabbed.position.z !== prevZ
    ) {
      this.grabMoved = true;
      this.renderer.shadowMap.needsUpdate = true;
    }
  }

  private releaseGrab(emitIfMoved = true): void {
    const moved = this.grabbed !== null && this.grabMoved;
    this.grabbed = null;
    this.grabMoved = false;
    if (moved) {
      this.sceneVersion += 1;
      if (emitIfMoved) this.emit();
    }
  }

  private tapAction(): void {
    if (this.lineMode) {
      const hit = this.nearestTo(this.cursorPos, 0.8);
      if (hit) {
        // Tapped a solid in line mode — select it instead of dropping a
        // line point, so shapes stay usable without leaving line mode.
        this.setSelected(hit);
        const idx = this.spawnables.indexOf(hit);
        this.toast(`selected #${idx + 1} ${this.shapeOf(hit)}`);
        return;
      }
      this.dropLinePoint(this.cursorPos);
      return;
    }
    const hit = this.nearestTo(this.cursorPos, 0.8);
    if (!hit) {
      this.pushHistory();
      const m = this.placeAt(this.cursorPos);
      this.setSelected(m);
      this.toast(`placed ${this.shape}`);
    } else {
      this.setSelected(hit);
      const idx = this.spawnables.indexOf(hit);
      this.toast(`selected #${idx + 1} ${this.shapeOf(hit)}`);
    }
  }

  /* ---------------- objects ---------------- */

  private geoFor(s: VrShapeName): THREE.BufferGeometry {
    const hit = this.geoCache[s];
    if (hit) return hit;
    let g: THREE.BufferGeometry;
    switch (s) {
      case "cube":
        g = new THREE.BoxGeometry(0.62, 0.62, 0.62);
        break;
      case "sphere":
        g = new THREE.SphereGeometry(0.4, 32, 32);
        break;
      case "cone":
        g = new THREE.ConeGeometry(0.4, 0.8, 28);
        break;
      case "torus":
        g = new THREE.TorusGeometry(0.34, 0.13, 18, 40);
        break;
      case "cylinder":
        g = new THREE.CylinderGeometry(0.34, 0.34, 0.7, 28);
        break;
      case "icosa":
        g = new THREE.IcosahedronGeometry(0.46, 0);
        break;
      case "knot":
        g = new THREE.TorusKnotGeometry(0.34, 0.11, 90, 12);
        break;
      case "tetra":
        g = new THREE.TetrahedronGeometry(0.58);
        break;
      case "octa":
        g = new THREE.OctahedronGeometry(0.52);
        break;
      case "capsule":
        g = new THREE.CapsuleGeometry(0.28, 0.5, 6, 14);
        break;
    }
    this.geoCache[s] = g;
    return g;
  }

  private placeAt(
    p: THREE.Vector3,
    s: VrShapeName = this.shape,
    c: string = this.color,
    rot?: [number, number, number],
    scale?: [number, number, number],
    silent = false,
  ): THREE.Mesh {
    const m = new THREE.Mesh(this.geoFor(s), this.matCache.get(c));
    m.userData.shape = s;
    const [x, y, z] = clampTarget([p.x, p.y, p.z], PLACE_MIN, PLACE_MAX);
    m.position.set(x, y, z);
    m.castShadow = true;
    if (scale) {
      const cl = (v: number): number =>
        Number.isFinite(v) ? Math.min(4, Math.max(0.2, v)) : 1;
      m.scale.set(cl(scale[0]), cl(scale[1]), cl(scale[2]));
    }
    if (rot) m.rotation.set(rot[0], rot[1], rot[2]);
    else m.rotation.set(Math.random() * 0.4, Math.random() * 0.8, 0);
    this.scene.add(m);
    this.spawnables.push(m);
    this.renderer.shadowMap.needsUpdate = true;
    this.requestRender?.();
    if (!silent) {
      this.sceneVersion += 1;
      this.setCount();
      this.emit();
    }
    return m;
  }

  private nearestTo(p: THREE.Vector3, r = 1.0): THREE.Mesh | null {
    return findNearestMesh(this.spawnables, p, r);
  }

  private shapeOf(m: THREE.Mesh): VrShapeName {
    const cached = m.userData?.shape as VrShapeName | undefined;
    if (cached && VR_SHAPES.includes(cached)) return cached;
    for (const s of VR_SHAPES) if (this.geoCache[s] === m.geometry) return s;
    return "cube";
  }

  private setSelected(m: THREE.Mesh | null): void {
    if (this.selected !== m) {
      this.history?.resetCoalescing();
    }
    this.selected = m;
    this.selectRing.visible = !!m;
    if (m) {
      this.selectRing.position.copy(m.position);
      const s = Math.max(m.scale.x, 1);
      this.selectRing.scale.setScalar(s);
    }
    this.sceneVersion += 1;
    this.requestRender?.();
    this.emit();
  }

  private setHover(m: THREE.Mesh | null): void {
    const changed = this.hovered !== m;
    this.hovered = m;
    this.chrome.hoverRing.visible = !!m;
    if (m) {
      this.chrome.hoverRing.position.copy(m.position);
      const s = Math.max(m.scale.x, 1);
      this.chrome.hoverRing.scale.setScalar(s);
    }
    if (changed) this.requestRender?.();
  }

  /* ---------------- lines ---------------- */

  private addChainSegment(a: THREE.Vector3, b: THREE.Vector3): void {
    const len = a.distanceTo(b);
    if (len < 1e-5) return;
    this._v1.set(0, 1, 0);
    const seg = new THREE.Mesh(this.segGeo, this.segMat);
    seg.position.copy(a).lerp(b, 0.5);
    seg.scale.set(1, len, 1);
    seg.quaternion.setFromUnitVectors(
      this._v1,
      this._v3.copy(b).sub(a).normalize(),
    );
    this.chainGroup.add(seg);
  }

  private addChainHandle(p: THREE.Vector3): void {
    const h = new THREE.Mesh(this.handleGeo, this.handleMat);
    h.position.copy(p);
    this.chainGroup.add(h);
  }

  private dropLinePoint(p: THREE.Vector3): void {
    this.pushHistory?.();
    const pt = p.clone();
    if (!this.activeChain) {
      this.activeChain = [pt];
      this.chains.push(this.activeChain);
    } else {
      const prev = this.activeChain[this.activeChain.length - 1];
      this.activeChain.push(pt);
      if (prev) this.addChainSegment(prev, pt);
    }
    this.addChainHandle(pt);
    this.renderer.shadowMap.needsUpdate = true;
    this.requestRender?.();
    this.toast(`line point ${this.activeChain.length} — Finish to end`);
  }

  finishLine(): void {
    if (this.activeChain) {
      this.pushHistory?.();
    }
    this.activeChain = null;
    this.lineMode = false;
    this.requestRender?.();
    this.toast("chain finished");
    this.emit();
  }

  private rebuildChains(): void {
    while (this.chainGroup.children.length) {
      const o = this.chainGroup.children.pop() as THREE.Object3D;
      this.chainGroup.remove(o);
    }
    for (const chain of this.chains) {
      for (let i = 0; i + 1 < chain.length; i++) {
        this.addChainSegment(chain[i], chain[i + 1]);
      }
      for (const p of chain) {
        this.addChainHandle(p);
      }
    }
    this.renderer.shadowMap.needsUpdate = true;
    this.requestRender?.();
  }

  /* ---------------- public UI API ---------------- */

  setShape(s: VrShapeName): void {
    this.shape = s;
    this.emit();
  }
  setColor(c: string): void {
    this.color = c;
    this.emit();
  }
  /** Place the current shape at the cursor — works in any mode, including
   *  line mode, so solids stay creatable while drawing chains. */
  placeCurrentShape(): void {
    this.pushHistory?.(undefined, true);
    const m = this.placeAt(
      this.cursorPos,
      this.shape,
      this.color,
      undefined,
      undefined,
      true,
    );
    this.selected = m;
    if (this.selectRing) {
      this.selectRing.visible = true;
      this.selectRing.position.copy(m.position);
    }
    this.sceneVersion = (this.sceneVersion ?? 0) + 1;
    this.setCount?.();
    this.toast(`placed ${this.shape}`);
    this.emit?.();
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
      this.pushHistory?.(undefined, true, {
        action: "nudge",
        target: this.selected,
      });
      const p = this.selected.position;
      const [x, y, z] = clampTarget(
        [p.x + dx, p.y + dy, p.z + dz],
        PLACE_MIN,
        PLACE_MAX,
      );
      p.set(x, y, z);
      if (this.selectRing) this.selectRing.position.copy(p);
      this.renderer.shadowMap.needsUpdate = true;
      this.requestRender?.();
      const idx = this.spawnables.indexOf(this.selected);
      this.sceneVersion += 1;
      this.toast(
        `moved #${idx + 1} ${this.shapeOf(this.selected)} to ${formatCoords(x, y, z)}`,
      );
      this.emit();
      return;
    }
    const [x, y, z] = clampTarget(
      [this.cursorPos.x + dx, this.cursorPos.y + dy, this.cursorPos.z + dz],
      PLACE_MIN,
      PLACE_MAX,
    );
    this.cursorPos.set(x, y, z);
    this.requestRender?.();
    this.toast(`cursor at ${formatCoords(x, y, z)}`);
  }

  deleteSelected(): boolean {
    const target = this.selected || this.grabbed || this.hovered;
    if (!target) return false;
    this.pushHistory?.(undefined, true);
    const s = this.shapeOf(target);
    this.scene.remove(target);
    this.spawnables = this.spawnables.filter((m) => m !== target);
    if (this.hovered === target) this.setHover(null);
    if (this.grabbed === target) {
      this.grabbed = null;
      this.grabMoved = false;
    }
    if (this.selected === target) {
      this.selected = null;
      if (this.selectRing) this.selectRing.visible = false;
    }
    this.renderer.shadowMap.needsUpdate = true;
    this.sceneVersion = (this.sceneVersion ?? 0) + 1;
    this.requestRender?.();
    this.setCount();
    const msg = `deleted ${s} (${this.spawnables.length} remaining)`;
    if (this.toastWithUndo) this.toastWithUndo(msg);
    else this.toast(msg);
    this.emit();
    return true;
  }

  dropLinePointAtCursor(): void {
    if (!this.lineMode) {
      this.lineMode = true;
      this.emit();
    }
    this.dropLinePoint(this.cursorPos);
  }

  orbitCameraBy(dAzimuth: number, dPolar: number): void {
    if (this.presenting || !this.controls) return;
    orbitThreeCamera(
      this.camera,
      this.controls,
      this._v1,
      this._sph,
      dAzimuth,
      dPolar,
      [0, 1.2, 3.2],
    );
    this.requestRender?.();
  }

  zoomCameraBy(delta: number): void {
    if (this.presenting || !this.controls) return;
    zoomThreeCamera(
      this.camera,
      this.controls,
      this._v1,
      delta,
      [0, 1.2, 3.2],
      1,
      16,
    );
    this.requestRender?.();
  }

  resetCameraView(): void {
    if (this.presenting || !this.controls) return;
    this.camera.position.set(0, 1.6, 3.2);
    this.controls.target.set(0, 0.4, 0);
    this.controls.update();
    this.requestRender?.();
    this.toast("camera view reset");
  }
  setLineMode(on: boolean): void {
    this.lineMode = on;
    if (!on) this.activeChain = null;
    else this.toast("line mode — trigger drops points, Finish ends chain");
    this.requestRender?.();
    this.emit();
  }
  toggleGrid(): void {
    this.chrome.toggleGrid();
    this.requestRender?.();
    this.emit();
  }
  private captureSnapshot(): VrSnapshot {
    const activeChainIdx = this.activeChain
      ? this.chains.indexOf(this.activeChain)
      : -1;
    return {
      scene: this.exportScene(),
      activeChainIdx: activeChainIdx >= 0 ? activeChainIdx : null,
    };
  }

  private pushHistory(
    snapshot?: VrSnapshot,
    silent = false,
    coalesce?: CoalesceKey,
  ): void {
    if (!this.history) return;
    if (
      coalesce &&
      this.history.shouldCoalesce(coalesce.action, coalesce.target)
    ) {
      return;
    }
    const prevCanUndo = this.history.canUndo;
    const prevCanRedo = this.history.canRedo;
    this.history.push(snapshot ?? this.captureSnapshot(), coalesce);
    if (
      !silent &&
      this.opts &&
      (this.history.canUndo !== prevCanUndo ||
        this.history.canRedo !== prevCanRedo)
    ) {
      this.emit();
    }
  }

  private applySceneSnapshot(snap: VrSnapshot): void {
    this.clearObjectsSilent();
    this.clearLinesSilent();
    const pos = new THREE.Vector3();
    for (const o of snap.scene.objects) {
      const shape = vrShapeFor(o.s) ?? "cube";
      pos.set(o.p[0], o.p[1], o.p[2]);
      this.placeAt(pos, shape, o.c, o.r, o.k, true);
    }
    for (const ch of snap.scene.chains) {
      if (!ch.length) continue;
      this.chains.push(ch.map((p) => new THREE.Vector3(p[0], p[1], p[2])));
    }
    this.activeChain =
      snap.activeChainIdx !== null
        ? (this.chains[snap.activeChainIdx] ?? null)
        : null;
    this.rebuildChains();
    this.renderer.shadowMap.needsUpdate = true;
    this.requestRender?.();
    this.setCount();
    if (this.opts) this.emit();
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

  private clearObjectsSilent(): void {
    const hadObjectsOrSelection =
      this.spawnables.length > 0 || this.selected !== null;
    for (const m of this.spawnables) this.scene.remove(m);
    this.spawnables.length = 0;
    this.selected = null;
    this.grabbed = null;
    this.grabMoved = false;
    this.selectRing.visible = false;
    this.setHover(null);
    if (hadObjectsOrSelection) this.sceneVersion += 1;
  }

  private clearLinesSilent(): void {
    this.chains.length = 0;
    this.activeChain = null;
    while (this.chainGroup.children.length)
      this.chainGroup.remove(this.chainGroup.children[0]);
  }

  clearAll(): void {
    if (this.spawnables.length === 0) {
      this.toast("no solids to clear");
      return;
    }
    const removed = this.spawnables.length;
    this.pushHistory(undefined, true);
    this.clearObjectsSilent();
    this.renderer.shadowMap.needsUpdate = true;
    this.requestRender?.();
    this.setCount();
    this.toastWithUndo(
      `Scene cleared · ${removed} ${removed === 1 ? "solid" : "solids"} removed`,
    );
    this.emit();
  }
  clearLines(): void {
    if (this.chains.length === 0) {
      this.toast("no lines to clear");
      return;
    }
    const removed = this.chains.length;
    this.pushHistory(undefined, true);
    this.clearLinesSilent();
    this.renderer.shadowMap.needsUpdate = true;
    this.requestRender?.();
    this.toastWithUndo(
      `Lines cleared · ${removed} ${removed === 1 ? "chain" : "chains"} removed`,
    );
    this.emit();
  }

  exportScene(): VrSceneData {
    return {
      version: 1,
      objects: serializeSceneMeshes(this.spawnables, (m) => this.shapeOf(m)),
      chains: this.chains.map((ch) =>
        ch.map((p) => [p.x, p.y, p.z] as [number, number, number]),
      ),
    };
  }

  importScene(data: VrSceneData): boolean {
    if (
      !isValidSceneData(data, {
        isValidShape: (s) => Boolean(vrShapeFor(s)),
        requireHexColor: true,
        validateScale: false,
      })
    ) {
      this.toast("scene data invalid — nothing loaded");
      return false;
    }
    this.pushHistory(undefined, true);
    this.clearObjectsSilent();
    this.clearLinesSilent();
    let substituted = 0;
    const pos = new THREE.Vector3();
    for (const o of data.objects) {
      const shape = vrShapeFor(o.s)!;
      if (shape !== o.s) substituted++;
      pos.set(o.p[0], o.p[1], o.p[2]);
      this.placeAt(pos, shape, o.c, o.r, o.k, true);
    }
    for (const ch of data.chains) {
      if (!ch.length) continue;
      const chain = ch.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
      this.chains.push(chain);
    }
    this.activeChain = null;
    this.rebuildChains();
    this.sceneVersion += 1;
    this.setCount();
    this.toastWithUndo(
      `Scene loaded — ${data.objects.length} objects` +
        (substituted ? ` (${substituted} as the nearest headset solid)` : ""),
    );
    this.emit();
    return true;
  }

  importSceneJson(text: string): boolean {
    return importSceneJsonText<VrSceneData>(
      text,
      (data) => this.importScene(data),
      (msg) => this.toast(msg),
    );
  }

  saveToStorage(): void {
    saveSceneToStorage(this.exportScene(), (msg) => this.toast(msg), {
      savedToast: "scene saved — shared with desktop lab",
    });
  }

  loadFromStorage(): void {
    loadSceneFromStorage(
      (raw) => this.importSceneJson(raw),
      (msg) => this.toast(msg),
    );
  }

  /* ---------------- per-frame ---------------- */

  /** Hand `i` has been out of tracking for a while: end a pinch it had in
   *  flight without acting on it, so a hand leaving the frame neither places
   *  a shape nor keeps a grab. */
  private releaseHand(i: number): void {
    this.handLost[i] = 0;
    if (!this.handPinched[i]) return;
    this.handPinched[i] = false;
    const id = `h${i}`;
    this.pressT.delete(id);
    this.pressPos.delete(id);
    this.releaseGrab();
    if (this.pressT.size === 0) {
      (this.core.material as THREE.MeshBasicMaterial).color.setHex(
        this.cursorRest,
      );
    }
  }

  private pollHands(): boolean {
    let handActive = false;
    for (let i = 0; i < this.hands.length; i++) {
      const hand = this.hands[i] as unknown as {
        joints?: Record<string, THREE.Object3D>;
      };
      const thumb = hand.joints?.["thumb-tip"];
      const index = hand.joints?.["index-finger-tip"];
      // A slot drives only while its input source is a hand AND the headset
      // posed its joints this frame. three leaves a joint at its last
      // position (flagged invisible) when tracking drops, and never clears it
      // when a controller takes the slot over — so a hand that left the frame
      // kept pinching from its stale pose: the cursor froze there and
      // controllers did nothing after a hands session.
      if (!this.slotIsHand[i] || !thumb?.visible || !index?.visible) {
        if (++this.handLost[i] >= HAND_LOST_FRAMES) this.releaseHand(i);
        continue;
      }
      this.handLost[i] = 0;
      // Never posed: three leaves an unposed joint's own transform at the
      // origin. (World positions would not do — they sit at the rig's height.)
      if (thumb.position.lengthSq() === 0 && index.position.lengthSq() === 0)
        continue;
      thumb.getWorldPosition(this._v1);
      index.getWorldPosition(this._v2);
      handActive = true;
      const d = jointDistance(
        { x: this._v1.x, y: this._v1.y, z: this._v1.z },
        { x: this._v2.x, y: this._v2.y, z: this._v2.z },
      );
      const was = this.handPinched[i];
      const now = latchPinch(d, was);
      this.handPinched[i] = now;
      const id = `h${i}`;
      const [x, y, z] = clampTarget([this._v2.x, this._v2.y, this._v2.z]);
      this.cursorPos.set(x, y, z);
      if (now && !was) {
        this.onSourceDown(id);
      } else if (!now && was) {
        this.onSourceUp(id);
      } else if (now) {
        this.moveGrabbedToCursor();
      } else {
        this.setHover(this.nearestTo(this.cursorPos, 0.6));
      }
    }
    return handActive;
  }

  private pollSticks(dt: number): void {
    const session = this.renderer.xr.getSession();
    if (!session) return;
    for (const src of session.inputSources) {
      const gp = src.gamepad as Gamepad | null | undefined;
      if (!gp || gp.axes.length < 2) continue;
      // xr-standard thumbstick Y is axes[3] (fallback axes[1] on 2-axis gamepads)
      const stickY =
        gp.axes.length >= 4 ? (gp.axes[3] ?? 0) : (gp.axes[1] ?? 0);
      if (src.handedness === "left") {
        // left stick Y dollies the rig vertically for comfort
        if (Math.abs(stickY) > 0.2) {
          this.rig.position.y = Math.min(
            1,
            Math.max(-1, this.rig.position.y - stickY * dt),
          );
        }
      } else {
        // right stick Y adjusts active ray depth
        const dz = stickToDepthDZ(stickY, 2.2, dt);
        if (dz !== 0) {
          const idx = this.activeControllerIdx;
          this.rayLength[idx] = Math.min(
            6,
            Math.max(0.8, this.rayLength[idx] + dz),
          );
        }
      }
    }
  }

  private requestRender(): void {
    this.dirty = true;
    if (
      !this.initialized ||
      this.disposed ||
      this.presenting ||
      this.desktopRaf ||
      document.hidden
    )
      return;
    this.desktopRaf = requestAnimationFrame(this.tick);
  }

  private tick = (): void => {
    if (this.disposed) return;
    if (!this.presenting) this.desktopRaf = 0;
    if (document.hidden && !this.presenting) {
      this.wasIdle = true;
      return;
    }
    const nowMs = performance.now();
    if (this.wasIdle || this.lastFrameMs === 0) {
      this.wasIdle = false;
      this.lastFrameMs = nowMs;
    }
    const dt = Math.min(Math.max(0, nowMs - this.lastFrameMs) / 1000, 0.1);
    this.lastFrameMs = nowMs;
    let controlsChanged = false;
    if (this.presenting) {
      const handAimed = this.pollHands();
      if (!handAimed) {
        this.setCursorFromController(this.activeControllerIdx, true);
      }
      this.pollSticks(dt);
      this.moveGrabbedToCursor();
    } else {
      this.dirty = false;
      if (this.controls) {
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
      if (this.pointerHoverDirty && !this.grabbed) {
        this.pointerHoverDirty = false;
        this.ray.setFromCamera(this.ndc, this.camera);
        const hits = this.ray.intersectObjects(this.spawnables, false);
        this.setHover(hits.length > 0 ? (hits[0].object as THREE.Mesh) : null);
      }
    }
    this.cursor.position.copy(this.cursorPos);
    this.cursor.quaternion.copy(this.camera.getWorldQuaternion(this._q1));
    if (this.selected) {
      this.selectRing.visible = true;
      this.selectRing.position.copy(this.selected.position);
      this.selectRing.quaternion.copy(this.camera.getWorldQuaternion(this._q1));
      this.selectRing.scale.setScalar(Math.max(this.selected.scale.x, 1));
    } else {
      this.selectRing.visible = false;
    }
    this.renderer.render(this.scene, this.camera);
    if (!this.presenting) {
      if (
        this.dirty ||
        controlsChanged ||
        this.grabbed !== null ||
        this.pointerHoverDirty
      ) {
        if (!this.desktopRaf && !document.hidden) {
          this.desktopRaf = requestAnimationFrame(this.tick);
        }
      } else {
        this.wasIdle = true;
      }
    }
  };

  /* ---------------- desktop preview events ---------------- */

  private onResize = (): void => {
    if (this.presenting) return;
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.requestRender();
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (this.presenting) return;
    if (
      this.pressT.has("mouse") &&
      Math.hypot(
        e.clientX - this.mouseDownClientX,
        e.clientY - this.mouseDownClientY,
      ) > 4
    ) {
      this.mouseMoved = true;
    }
    this.ndc.set(
      (e.clientX / window.innerWidth) * 2 - 1,
      -(e.clientY / window.innerHeight) * 2 + 1,
    );
    if (this.grabbed) {
      this.pointerHoverDirty = false;
      this.ray.setFromCamera(this.ndc, this.camera);
      const t = -this.ray.ray.origin.z / (this.ray.ray.direction.z || -1);
      this._v1
        .copy(this.ray.ray.origin)
        .addScaledVector(this.ray.ray.direction, Math.min(Math.max(t, 1), 8));
      const [x, y, z] = clampTarget([this._v1.x, this._v1.y, this._v1.z]);
      this.cursorPos.set(x, y, z);
      this.moveGrabbedToCursor();
    } else {
      this.pointerHoverDirty = true;
    }
    this.requestRender();
  };

  private onPointerDown = (e: PointerEvent): boolean => {
    if (this.presenting) return false;
    if ((e.target as HTMLElement) !== this.opts.canvas) return false;
    this.mouseDownClientX = e.clientX;
    this.mouseDownClientY = e.clientY;
    this.mouseMoved = false;
    this.pointerHoverDirty = false;
    this.ndc.set(
      (e.clientX / window.innerWidth) * 2 - 1,
      -(e.clientY / window.innerHeight) * 2 + 1,
    );
    this.ray.setFromCamera(this.ndc, this.camera);
    const hits = this.ray.intersectObjects(this.spawnables, false);
    if (hits.length > 0) {
      this.mouseDownPos.copy(hits[0].point);
      this.cursorPos.copy(hits[0].point);
    } else {
      const t = -this.ray.ray.origin.z / (this.ray.ray.direction.z || -1);
      this._v1
        .copy(this.ray.ray.origin)
        .addScaledVector(this.ray.ray.direction, Math.min(Math.max(t, 1), 8));
      const [x, y, z] = clampTarget([this._v1.x, this._v1.y, this._v1.z]);
      this.mouseDownPos.set(x, y, z);
      this.cursorPos.set(x, y, z);
    }
    this.onSourceDown("mouse");
    return this.grabbed !== null;
  };

  private onPointerUp = (): void => {
    if (this.presenting) return;
    if (!this.pressT.has("mouse")) return;
    const downAt = this.pressT.get("mouse") ?? 0;
    const moved = this.mouseDownPos.distanceTo(this.cursorPos);
    const pointerMoved = this.mouseMoved;
    this.mouseMoved = false;
    this.pressT.delete("mouse");
    this.pressPos.delete("mouse");
    (this.core.material as THREE.MeshBasicMaterial).color.setHex(
      this.cursorRest,
    );
    const wasGrabbing = this.grabbed !== null;
    const quick = !pointerMoved && isQuickTap(downAt, performance.now(), moved);
    if (wasGrabbing && !quick && this.pendingDragSnapshot) {
      this.pushHistory(this.pendingDragSnapshot, this.grabMoved);
    }
    this.pendingDragSnapshot = null;
    if (quick && !wasGrabbing) this.tapAction();
    this.releaseGrab();
    this.requestRender();
  };

  private onPointerCancel = (): void => {
    if (!this.pressT.has("mouse")) return;
    this.mouseMoved = false;
    this.pressT.delete("mouse");
    this.pressPos.delete("mouse");
    this.pendingDragSnapshot = null;
    (this.core.material as THREE.MeshBasicMaterial).color.setHex(
      this.cursorRest,
    );
    this.releaseGrab();
    this.requestRender();
  };

  setShortcutsEnabled(on: boolean): void {
    this.shortcutsEnabled = on;
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    this.handleKeyDown(e);
  };

  private handleKeyDown(e: KeyboardEvent): void {
    if (this.presenting) return;
    dispatchSceneKeyDown(e, this.opts.canvas, this, {
      lineMode: this.lineMode,
      shortcutsEnabled: this.shortcutsEnabled,
      onEscape: () => {
        if (this.lineMode) this.finishLine();
      },
      onEnter: (ev) => {
        const target = ev.target as HTMLElement | null;
        if (target?.closest?.("button, a, select")) return;
        if (this.lineMode) this.finishLine();
      },
    });
  }

  private onCtxLost = (e: Event): void => {
    e.preventDefault();
    this.opts.onFatal?.(
      "The GPU (WebGL) context was lost — press Retry below to reload with a fresh context.",
    );
  };

  /* ---------------- helpers ---------------- */

  private setCount(): void {
    this.opts.onCount?.(this.spawnables.length);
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

  private emit(hint?: string): void {
    this.opts.emit({
      shape: this.shape,
      color: this.color,
      lineMode: this.lineMode,
      grid: this.chrome.gridVisible,
      xr: this.presenting ? "presenting" : "ready",
      count: this.spawnables.length,
      hint: hint ?? "",
      sceneVersion: this.sceneVersion,
      canUndo: this.history?.canUndo ?? false,
      canRedo: this.history?.canRedo ?? false,
    });
  }

  /** Re-skin scene chrome for the current UI theme + colour scheme.
   *  Placed objects are user data and keep their colors. */
  private applySceneTheme(name: ThemeName): void {
    const p = sceneThemeFor(name, currentScheme(), currentCustomHex());
    this.chrome.applyTheme(p);
    // Guarded: applySceneTheme now runs after cursor creation, but keep this
    // safe against future reorderings.
    this.cursorRest = p.cursor;
    if (this.core)
      (this.core.material as THREE.MeshBasicMaterial).color.setHex(p.cursor);
    if (this.ring)
      (this.ring.material as THREE.MeshBasicMaterial).color.setHex(p.cursor);
    for (const laser of this.lasers) {
      (laser.material as THREE.LineBasicMaterial).color.setHex(p.cursor);
    }
    this.requestRender?.();
  }

  dispose(): void {
    this.disposed = true;
    if (this.desktopRaf) {
      cancelAnimationFrame(this.desktopRaf);
      this.desktopRaf = 0;
    }
    const session = this.renderer.xr.getSession();
    if (session) void session.end().catch(() => undefined);
    this.themeOff?.();
    this.themeOff = null;
    this.motionOff?.();
    this.motionOff = null;
    this.renderer.setAnimationLoop(null);
    document.removeEventListener("visibilitychange", this.onDocVisibility);
    if (this.controls && this.controlsChangeHandler) {
      this.controls.removeEventListener("change", this.controlsChangeHandler);
      this.controlsChangeHandler = null;
    }
    window.removeEventListener("resize", this.onResize);
    window.visualViewport?.removeEventListener("resize", this.onResize);
    window.removeEventListener("orientationchange", this.onResize);
    this.opts.canvas.removeEventListener("pointermove", this.onPointerMove);
    this.orbitDrag?.dispose();
    this.orbitDrag = null;
    window.removeEventListener("keydown", this.onKeyDown);
    this.opts.canvas.removeEventListener("webglcontextlost", this.onCtxLost);
    this.renderer.xr.removeEventListener("sessionstart", this.onSessionStart);
    this.renderer.xr.removeEventListener("sessionend", this.onSessionEnd);
    clearToast(this.opts.toast);
    // Spawnables share geoCache/matCache — remove from scene, then dispose caches.
    for (const m of this.spawnables) this.scene.remove(m);
    this.spawnables.length = 0;
    Object.values(this.geoCache).forEach((g) => g?.dispose());
    this.geoCache = {};
    this.matCache.dispose();
    // Chain segments/handles share segGeo/segMat/handleGeo/handleMat.
    while (this.chainGroup.children.length) {
      const o = this.chainGroup.children.pop() as THREE.Object3D;
      this.chainGroup.remove(o);
    }
    this.scene.remove(this.chainGroup);
    this.chains.length = 0;
    this.activeChain = null;
    this.segGeo.dispose();
    this.segMat.dispose();
    this.handleGeo.dispose();
    this.handleMat.dispose();
    // Cursor meshes own their geometry; chrome owns hoverRing, grid, floor, bounds, and lights.
    for (const o of [this.core, this.ring, this.selectRing]) {
      (o.geometry as THREE.BufferGeometry)?.dispose?.();
      (o.material as THREE.Material)?.dispose?.();
      this.scene.remove(o);
    }
    this.scene.remove(this.cursor);
    this.chrome.dispose();
    // Remove XR controller listeners and dispose shared laser geometry.
    for (const off of this.controllerCleanups) off();
    this.controllerCleanups.length = 0;
    const laserGeo = this.lasers[0]?.geometry as
      THREE.BufferGeometry | undefined;
    for (const l of this.lasers) {
      (l.material as THREE.Material)?.dispose?.();
      l.parent?.remove(l);
    }
    laserGeo?.dispose?.();
    // XR hand meshes are owned by XRHandModelFactory.
    for (const h of this.hands) {
      h.traverse((o) => {
        const mesh = o as THREE.Mesh;
        mesh.geometry?.dispose?.();
        const mat = mesh.material as THREE.Material | undefined;
        mat?.dispose?.();
      });
    }
    this.controls?.dispose();
    this.renderer.dispose();
  }
}
