import { onReducedMotionChange, prefersReducedMotion } from "./motion";
/**
 * Standalone VR engine for the isolated `/vr` page.
 * No MediaPipe, no Depth Anything, no 2D fallback — WebXR only.
 * Scene schema (v1) is wire-compatible with the desktop `HandLabEngine`
 * so scenes saved on `/` load on `/vr` and vice versa.
 */
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { XRHandModelFactory } from "three/examples/jsm/webxr/XRHandModelFactory.js";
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
  KEYBOARD_FINE_STEP,
  KEYBOARD_STEP,
  ORBIT_FINE_STEP,
  ORBIT_STEP,
  ZOOM_FINE_STEP,
  ZOOM_STEP,
  formatCoords,
  isEditableEventTarget,
  type SceneControlApi,
  type SceneObjectSummary,
} from "./sceneControl";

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
  objects?: SceneObjectSummary[];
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
}

// Audit §3.1: see lib/engine.ts — same bound for the VR scene importer.
const SCENE_COORD_LIMIT = 100;

function isNum3(a: unknown): a is [number, number, number] {
  return (
    Array.isArray(a) &&
    a.length === 3 &&
    a.every(
      (v) =>
        typeof v === "number" &&
        Number.isFinite(v) &&
        Math.abs(v) <= SCENE_COORD_LIMIT,
    )
  );
}

const PLACE_MIN: Vec3 = [-4, -2.5, -3.9];
const PLACE_MAX: Vec3 = [4, 2.5, 3.9];
const STORE_KEY = "handlab.scene.v1"; // shared with desktop lab

export class VRHandLabEngine implements SceneControlApi {
  private opts: VrEngineOpts;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private rig = new THREE.Group();
  private controls: OrbitControls | null = null;
  private grid: THREE.GridHelper;
  private lastFrameMs = 0;
  private activeControllerIdx = 0;
  private controllerCleanups: Array<() => void> = [];
  private hemi: THREE.HemisphereLight;
  private rimLight: THREE.DirectionalLight;
  private boundsMat: THREE.LineBasicMaterial;
  private floorMat: THREE.ShadowMaterial;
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
  private matCache: Record<string, THREE.MeshStandardMaterial> = {};
  private hovered: THREE.Mesh | null = null;
  private selected: THREE.Mesh | null = null;
  private hoverRing: THREE.Mesh;
  private selectRing: THREE.Mesh;
  private grabbed: THREE.Mesh | null = null;
  private grabOffset = new THREE.Vector3();
  private _sph = new THREE.Spherical();

  // tap vs hold per input source ("c0" | "c1" | "h0" | "h1")
  private pressT = new Map<string, number>();
  private pressPos = new Map<string, THREE.Vector3>();
  private pressMoved = new Map<string, boolean>();

  // XR rigs
  private controllers: THREE.Group[] = [];
  private controllerGrips: THREE.Group[] = [];
  private lasers: THREE.Line[] = [];
  private hands: THREE.Group[] = [];
  private handPinched = [false, false];
  /** Per slot: its input source is a hand right now, and how long its joints
   *  have gone unposed. three reuses a slot for whichever source is active. */
  private slotIsHand = [false, false];
  private handLost = [0, 0];
  private rayLength = [3, 3];
  private presenting = false;

  // desktop preview fallback
  private ray = new THREE.Raycaster();
  private ndc = new THREE.Vector2();
  private mouseDownAt = 0;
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
  private toastT: ReturnType<typeof setTimeout> | undefined;
  private _v1 = new THREE.Vector3();
  private _v2 = new THREE.Vector3();
  private _v3 = new THREE.Vector3();
  private _q1 = new THREE.Quaternion();

  constructor(opts: VrEngineOpts) {
    this.opts = opts;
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
    this.scene.background = new THREE.Color(initTheme.bg);
    this.scene.fog = new THREE.Fog(initTheme.bg, 14, 30);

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

    this.cursorRest = initTheme.cursor;
    this.hemi = new THREE.HemisphereLight(initTheme.hemiSky, initTheme.hemiGround, 0.9);
    this.scene.add(this.hemi);
    const key = new THREE.DirectionalLight(0xffffff, 2.1);
    key.position.set(4, 7, 5);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    this.scene.add(key);
    this.rimLight = new THREE.DirectionalLight(initTheme.rim, initTheme.rimIntensity);
    this.rimLight.position.set(-5, 3, -4);
    this.scene.add(this.rimLight);

    this.grid = new THREE.GridHelper(14, 28, initTheme.gridCenter, initTheme.gridMain);
    this.scene.add(this.grid);
    this.floorMat = new THREE.ShadowMaterial({ opacity: initTheme.floorOpacity });
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(30, 30),
      this.floorMat,
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -1.4;
    floor.receiveShadow = true;
    this.scene.add(floor);
    this.boundsMat = new THREE.LineBasicMaterial({ color: initTheme.bounds });
    const boundsBox = new THREE.BoxGeometry(8.4, 5.4, 8);
    const bounds = new THREE.LineSegments(
      new THREE.EdgesGeometry(boundsBox),
      this.boundsMat,
    );
    boundsBox.dispose();
    bounds.position.y = 0.4;
    this.scene.add(bounds);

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
    });

    this.hoverRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.55, 0.025, 10, 40),
      new THREE.MeshBasicMaterial({
        color: 0xB26A00,
        transparent: true,
        opacity: 0.9,
        depthTest: false,
      }),
    );
    this.hoverRing.visible = false;
    this.hoverRing.renderOrder = 998;
    this.scene.add(this.hoverRing);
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
    opts.canvas.addEventListener("pointerdown", this.onPointerDown);
    window.addEventListener("pointerup", this.onPointerUp);
    window.addEventListener("keydown", this.onKeyDown);
    opts.canvas.addEventListener("webglcontextlost", this.onCtxLost);
    this.renderer.xr.addEventListener("sessionstart", this.onSessionStart);
    this.renderer.xr.addEventListener("sessionend", this.onSessionEnd);

    this.renderer.setAnimationLoop(this.tick);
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
          new THREE.LineBasicMaterial({ color: this.cursorRest, transparent: true, opacity: 0.7 }),
        ),
      );
      const idx = i;
      const onConnected = () => {
        this.toast(idx === 0 ? "right input connected" : "left input connected");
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
      this.controllerGrips.push(grip);

      // "connected" / "disconnected" are XR events three types loosely.
      type HandGroup = THREE.Group & {
        addEventListener(type: string, listener: (e: { data?: XRInputSource }) => void): void;
        removeEventListener(type: string, listener: (e: { data?: XRInputSource }) => void): void;
      };
      const hand = this.renderer.xr.getHand(i) as HandGroup;
      try {
        const factory = new XRHandModelFactory();
        // three's default hand profile path is a jsdelivr CDN URL, which this
        // app's CSP (connect-src 'self') blocks — and the load happens on the
        // controller's "connected" event, long after this try/catch, so a
        // blocked fetch fails silently. The generic hand meshes are vendored
        // under /models/hand/ instead.
        factory.setPath("/models/hand/");
        hand.add(factory.createHandModel(hand, "mesh"));
      } catch {
        /* hand mesh optional — joints still tracked */
      }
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

  async enterVR(): Promise<boolean> {
    let session: XRSession | null = null;
    try {
      session = await requestVRSession();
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
    this.controls?.saveState();
    if (this.controls) this.controls.enabled = false;
    this.emit("VR live — trigger = place, grip = grab, stick = depth");
    this.toast("VR live — trigger places, grip grabs");
  };

  private onSessionEnd = (): void => {
    this.presenting = false;
    this.grabbed = null;
    // Reset everything a session can leave latched: the left-stick dolly
    // (rig height) would otherwise carry into the desktop preview and the
    // next session, and a pinch held at exit stays latched.
    this.rig.position.y = 0;
    this.handPinched = [false, false];
    this.slotIsHand = [false, false];
    this.handLost = [0, 0];
    this.pressT.clear();
    this.pressPos.clear();
    this.pressMoved.clear();
    // The controller rays shorten this shared raycaster to their own reach;
    // the desktop preview then raycast no further than the last one (0.8–6 m)
    // and stopped highlighting shapes near the centre.
    this.ray.far = Infinity;
    if (this.controls) this.controls.enabled = true;
    this.emit("desktop preview — Enter VR on a headset for hand tracking");
  };

  /* ---------------- shared press semantics ---------------- */

  private setCursorFromController(idx: number): void {
    const c = this.controllers[idx];
    this._v1.set(0, 0, 0);
    c.getWorldPosition(this._v1);
    this._v2.set(0, 0, -1).applyQuaternion(c.getWorldQuaternion(this._q1));
    this.ray.set(this._v1, this._v2.normalize());
    this.ray.far = this.rayLength[idx];
    const hits = this.ray.intersectObjects(this.spawnables, false);
    const laser = this.lasers[idx];
    if (hits.length > 0) {
      this.cursorPos.copy(hits[0].point);
      this.setHover(hits[0].object as THREE.Mesh);
      if (laser) laser.scale.z = Math.max(0.05, hits[0].distance);
    } else {
      this.cursorPos
        .copy(this._v1)
        .addScaledVector(this._v2, this.rayLength[idx]);
      const [x, y, z] = clampTarget([this.cursorPos.x, this.cursorPos.y, this.cursorPos.z]);
      this.cursorPos.set(x, y, z);
      this.setHover(this.nearestTo(this.cursorPos, 0.6));
      if (laser) laser.scale.z = this.rayLength[idx];
    }
  }

  private onSourceDown(id: string): void {
    this.pressT.set(id, performance.now());
    this.pressPos.set(id, this.cursorPos.clone());
    this.pressMoved.set(id, false);
    (this.core.material as THREE.MeshBasicMaterial).color.setHex(0x3ddc84);
    // Shapes stay grabbable in line mode so solids can be moved without
    // leaving line mode. Empty taps still drop line points (see tapAction);
    // placeCurrentShape() creates solids in any mode.
    const g = this.nearestTo(this.cursorPos, 1.0);
    if (g) {
      this.grabbed = g;
      this.setSelected(g);
      this.grabOffset.copy(g.position).sub(this.cursorPos);
    }
  }

  private onSourceUp(id: string): void {
    const downAt = this.pressT.get(id) ?? performance.now();
    const start = this.pressPos.get(id);
    const moved = start ? start.distanceTo(this.cursorPos) : 99;
    const quick = isQuickTap(downAt, performance.now(), moved);
    const wasGrabbing = this.grabbed !== null;
    (this.core.material as THREE.MeshBasicMaterial).color.setHex(this.cursorRest);
    if (quick && !wasGrabbing) this.tapAction();
    if (!quick || !wasGrabbing) {
      // hold-release drops a grabbed object
      if (!(quick && wasGrabbing)) this.grabbed = null;
      else this.grabbed = null;
    } else {
      this.grabbed = null;
    }
    this.pressT.delete(id);
    this.pressPos.delete(id);
    this.pressMoved.delete(id);
  }

  private onGrabStart(id: string): void {
    const g = this.nearestTo(this.cursorPos, 1.2);
    if (g) {
      this.grabbed = g;
      this.grabOffset.copy(g.position).sub(this.cursorPos);
      this.toast("grabbed — move to drag, release grip to drop");
    } else {
      this.onSourceDown(id);
    }
  }

  private onGrabEnd(): void {
    this.grabbed = null;
    (this.core.material as THREE.MeshBasicMaterial).color.setHex(this.cursorRest);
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
      case "cube": g = new THREE.BoxGeometry(0.62, 0.62, 0.62); break;
      case "sphere": g = new THREE.SphereGeometry(0.4, 32, 32); break;
      case "cone": g = new THREE.ConeGeometry(0.4, 0.8, 28); break;
      case "torus": g = new THREE.TorusGeometry(0.34, 0.13, 18, 40); break;
      case "cylinder": g = new THREE.CylinderGeometry(0.34, 0.34, 0.7, 28); break;
      case "icosa": g = new THREE.IcosahedronGeometry(0.46, 0); break;
      case "knot": g = new THREE.TorusKnotGeometry(0.34, 0.11, 90, 12); break;
      case "tetra": g = new THREE.TetrahedronGeometry(0.58); break;
      case "octa": g = new THREE.OctahedronGeometry(0.52); break;
      case "capsule": g = new THREE.CapsuleGeometry(0.28, 0.5, 6, 14); break;
    }
    this.geoCache[s] = g;
    return g;
  }

  private matFor(c: string): THREE.MeshStandardMaterial {
    const hit = this.matCache[c];
    if (hit) return hit;
    const m = new THREE.MeshStandardMaterial({
      color: new THREE.Color(c),
      roughness: 0.32,
      metalness: 0.25,
    });
    this.matCache[c] = m;
    return m;
  }

  private placeAt(
    p: THREE.Vector3,
    s: VrShapeName = this.shape,
    c: string = this.color,
    rot?: [number, number, number],
    scale?: [number, number, number],
  ): THREE.Mesh {
    const m = new THREE.Mesh(this.geoFor(s), this.matFor(c));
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
    this.setCount();
    this.emit();
    return m;
  }

  private nearestTo(p: THREE.Vector3, r = 1.0): THREE.Mesh | null {
    let best: THREE.Mesh | null = null;
    let bd = r;
    for (const m of this.spawnables) {
      const d = m.position.distanceTo(p);
      if (d < bd) { bd = d; best = m; }
    }
    return best;
  }

  private shapeOf(m: THREE.Mesh): VrShapeName {
    for (const s of VR_SHAPES) if (this.geoFor(s) === m.geometry) return s;
    return "cube";
  }

  private setSelected(m: THREE.Mesh | null): void {
    this.selected = m;
    this.selectRing.visible = !!m;
    if (m) {
      this.selectRing.position.copy(m.position);
      const s = Math.max(m.scale.x, 1);
      this.selectRing.scale.setScalar(s);
    }
    this.emit();
  }

  private setHover(m: THREE.Mesh | null): void {
    this.hovered = m;
    this.hoverRing.visible = !!m;
    if (m) {
      this.hoverRing.position.copy(m.position);
      const s = Math.max(m.scale.x, 1);
      this.hoverRing.scale.setScalar(s);
    }
  }

  /* ---------------- lines ---------------- */

  private dropLinePoint(p: THREE.Vector3): void {
    if (!this.activeChain) {
      this.activeChain = [p.clone()];
      this.chains.push(this.activeChain);
    } else {
      this.activeChain.push(p.clone());
    }
    this.rebuildChains();
    this.toast(`line point ${this.activeChain.length} — Finish to end`);
  }

  finishLine(): void {
    this.activeChain = null;
    this.lineMode = false;
    this.toast("chain finished");
    this.emit();
  }

  private rebuildChains(): void {
    while (this.chainGroup.children.length) {
      const o = this.chainGroup.children.pop() as THREE.Object3D;
      this.chainGroup.remove(o);
    }
    this._v1.set(0, 1, 0);
    for (const chain of this.chains) {
      for (let i = 0; i + 1 < chain.length; i++) {
        const a = chain[i];
        const b = chain[i + 1];
        const len = a.distanceTo(b);
        if (len < 1e-5) continue;
        const seg = new THREE.Mesh(this.segGeo, this.segMat);
        seg.position.copy(a).lerp(b, 0.5);
        seg.scale.set(1, len, 1);
        seg.quaternion.setFromUnitVectors(
          this._v1,
          this._v3.copy(b).sub(a).normalize(),
        );
        this.chainGroup.add(seg);
      }
      for (const p of chain) {
        const h = new THREE.Mesh(this.handleGeo, this.handleMat);
        h.position.copy(p);
        this.chainGroup.add(h);
      }
    }
    this.renderer.shadowMap.needsUpdate = true;
  }

  /* ---------------- public UI API ---------------- */

  setShape(s: VrShapeName): void { this.shape = s; this.emit(); }
  setColor(c: string): void { this.color = c; this.emit(); }
  /** Place the current shape at the cursor — works in any mode, including
   *  line mode, so solids stay creatable while drawing chains. */
  placeCurrentShape(): void {
    const m = this.placeAt(this.cursorPos);
    this.selected = m;
    if (this.selectRing) {
      this.selectRing.visible = true;
      this.selectRing.position.copy(m.position);
    }
    this.toast(`placed ${this.shape}`);
    this.emit?.();
  }

  getSceneObjects(): SceneObjectSummary[] {
    return this.spawnables.map((m, index) => {
      const mat = m.material as THREE.MeshStandardMaterial | undefined;
      const color = mat?.color ? `#${mat.color.getHexString()}` : this.color;
      return {
        index,
        shape: this.shapeOf(m),
        color,
        position: [m.position.x, m.position.y, m.position.z],
        selected: m === this.selected,
      };
    });
  }

  selectObjectByIndex(index: number | null): void {
    if (index === null) {
      this.setSelected(null);
      this.toast("selection cleared");
      return;
    }
    const target = this.spawnables[index];
    if (!target) return;
    this.setSelected(target);
    const p = target.position;
    this.toast(
      `selected #${index + 1} ${this.shapeOf(target)} at ${formatCoords(p.x, p.y, p.z)}`,
    );
  }

  cycleSelection(delta = 1): void {
    const n = this.spawnables.length;
    if (n === 0) {
      this.toast("no placed solids to select");
      return;
    }
    const cur = this.selected ? this.spawnables.indexOf(this.selected) : -1;
    const step = delta >= 0 ? 1 : -1;
    const next = cur === -1 ? (step > 0 ? 0 : n - 1) : (cur + step + n) % n;
    this.selectObjectByIndex(next);
  }

  nudgeSelectedOrCursor(dx: number, dy: number, dz: number): void {
    if (this.selected && this.spawnables.includes(this.selected)) {
      const p = this.selected.position;
      const [x, y, z] = clampTarget(
        [p.x + dx, p.y + dy, p.z + dz],
        PLACE_MIN,
        PLACE_MAX,
      );
      p.set(x, y, z);
      if (this.selectRing) this.selectRing.position.copy(p);
      this.renderer.shadowMap.needsUpdate = true;
      const idx = this.spawnables.indexOf(this.selected);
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
    this.toast(`cursor at ${formatCoords(x, y, z)}`);
  }

  deleteSelected(): boolean {
    const target = this.selected || this.grabbed || this.hovered;
    if (!target) return false;
    const s = this.shapeOf(target);
    this.scene.remove(target);
    this.spawnables = this.spawnables.filter((m) => m !== target);
    if (this.hovered === target) this.setHover(null);
    if (this.grabbed === target) this.grabbed = null;
    if (this.selected === target) {
      this.selected = null;
      if (this.selectRing) this.selectRing.visible = false;
    }
    this.renderer.shadowMap.needsUpdate = true;
    this.setCount();
    this.toast(`deleted ${s} (${this.spawnables.length} remaining)`);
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
    this._v1.copy(this.camera.position).sub(this.controls.target);
    if (this._v1.lengthSq() < 1e-6) this._v1.set(0, 1.2, 3.2);
    this._sph.setFromVector3(this._v1);
    this._sph.theta += dAzimuth;
    this._sph.phi = Math.max(0.15, Math.min(Math.PI - 0.15, this._sph.phi + dPolar));
    this._v1.setFromSpherical(this._sph);
    this.camera.position.copy(this.controls.target).add(this._v1);
    this.controls.update();
  }

  zoomCameraBy(delta: number): void {
    if (this.presenting || !this.controls) return;
    this._v1.copy(this.camera.position).sub(this.controls.target);
    if (this._v1.lengthSq() < 1e-6) this._v1.set(0, 1.2, 3.2);
    const minD = this.controls.minDistance || 1;
    const maxD = this.controls.maxDistance || 16;
    const nextDist = Math.max(minD, Math.min(maxD, this._v1.length() + delta));
    this._v1.setLength(nextDist);
    this.camera.position.copy(this.controls.target).add(this._v1);
    this.controls.update();
  }

  resetCameraView(): void {
    if (this.presenting || !this.controls) return;
    this.camera.position.set(0, 1.6, 3.2);
    this.controls.target.set(0, 0.4, 0);
    this.controls.update();
    this.toast("camera view reset");
  }
  setLineMode(on: boolean): void {
    this.lineMode = on;
    if (!on) this.activeChain = null;
    else this.toast("line mode — trigger drops points, Finish ends chain");
    this.emit();
  }
  toggleGrid(): void { this.grid.visible = !this.grid.visible; this.emit(); }
  undo(): void {
    const m = this.spawnables.pop();
    if (m) {
      this.scene.remove(m);
      if (this.selected === m) {
        this.selected = null;
        this.selectRing.visible = false;
      }
      if (this.hovered === m) this.setHover(null);
      this.renderer.shadowMap.needsUpdate = true;
    }
    this.setCount();
    this.emit();
  }
  clearAll(): void {
    for (const m of this.spawnables) this.scene.remove(m);
    this.spawnables.length = 0;
    this.selected = null;
    this.selectRing.visible = false;
    this.setHover(null);
    this.setCount();
    this.emit();
  }
  clearLines(): void {
    this.chains.length = 0;
    this.activeChain = null;
    while (this.chainGroup.children.length)
      this.chainGroup.remove(this.chainGroup.children[0]);
    this.toast("lines cleared");
    this.emit();
  }

  exportScene(): VrSceneData {
    const shapeOf = (m: THREE.Mesh): VrShapeName => {
      for (const s of VR_SHAPES) if (this.geoFor(s) === m.geometry) return s;
      return "cube";
    };
    return {
      version: 1,
      objects: this.spawnables.map((m) => ({
        s: shapeOf(m),
        c: `#${(m.material as THREE.MeshStandardMaterial).color.getHexString()}`,
        p: [m.position.x, m.position.y, m.position.z],
        r: [m.rotation.x, m.rotation.y, m.rotation.z],
        k: [m.scale.x, m.scale.y, m.scale.z],
      })),
      chains: this.chains.map((ch) =>
        ch.map((p) => [p.x, p.y, p.z] as [number, number, number]),
      ),
    };
  }

  importScene(data: VrSceneData): boolean {
    const bad = (): boolean => {
      this.toast("scene data invalid — nothing loaded");
      return false;
    };
    if (!data || data.version !== 1) return bad();
    if (
      !Array.isArray(data.objects) ||
      !Array.isArray(data.chains) ||
      data.objects.length > 500 ||
      data.chains.length > 100
    )
      return bad();
    for (const o of data.objects) {
      if (
        !o || !vrShapeFor(o.s) || typeof o.c !== "string" ||
        !/^#[0-9a-fA-F]{6}$/.test(o.c) || !isNum3(o.p) || !isNum3(o.r)
      )
        return bad();
    }
    for (const ch of data.chains) {
      if (!Array.isArray(ch) || ch.length > 200 || !ch.every(isNum3)) return bad();
    }
    this.clearAll();
    this.clearLines();
    let substituted = 0;
    for (const o of data.objects) {
      const shape = vrShapeFor(o.s)!;
      if (shape !== o.s) substituted++;
      this.placeAt(
        new THREE.Vector3(o.p[0], o.p[1], o.p[2]),
        shape,
        o.c,
        o.r,
        o.k,
      );
    }
    for (const ch of data.chains) {
      if (!ch.length) continue;
      const chain = ch.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
      this.chains.push(chain);
    }
    this.activeChain = null;
    this.rebuildChains();
    this.toast(
      `scene loaded — ${data.objects.length} objects` +
        (substituted ? ` (${substituted} as the nearest headset solid)` : ""),
    );
    this.emit();
    return true;
  }

  importSceneJson(text: string): boolean {
    try {
      return this.importScene(JSON.parse(text) as VrSceneData);
    } catch {
      this.toast("scene file is not valid JSON");
      return false;
    }
  }

  saveToStorage(): void {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(this.exportScene()));
      this.toast("scene saved — shared with desktop lab");
    } catch {
      this.toast("scene save failed (storage full?)");
    }
  }

  loadFromStorage(): void {
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(STORE_KEY);
    } catch {
      this.toast("saved scene unreadable");
      return;
    }
    if (!raw) {
      this.toast("no saved scene yet");
      return;
    }
    this.importSceneJson(raw);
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
    this.pressMoved.delete(id);
    this.grabbed = null;
    if (this.pressT.size === 0) {
      (this.core.material as THREE.MeshBasicMaterial).color.setHex(this.cursorRest);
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
      if (thumb.position.lengthSq() === 0 && index.position.lengthSq() === 0) continue;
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
        if (this.grabbed) {
          this.grabbed.position.copy(this.cursorPos).add(this.grabOffset);
          this.renderer.shadowMap.needsUpdate = true;
        }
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
      const stickY = gp.axes.length >= 4 ? (gp.axes[3] ?? 0) : (gp.axes[1] ?? 0);
      if (src.handedness === "left") {
        // left stick Y dollies the rig vertically for comfort
        if (Math.abs(stickY) > 0.2) {
          this.rig.position.y = Math.min(1, Math.max(-1, this.rig.position.y - stickY * dt));
        }
      } else {
        // right stick Y adjusts active ray depth
        const dz = stickToDepthDZ(stickY, 2.2, dt);
        if (dz !== 0) {
          const idx = this.activeControllerIdx;
          this.rayLength[idx] = Math.min(6, Math.max(0.8, this.rayLength[idx] + dz));
        }
      }
    }
  }

  private tick = (): void => {
    if (this.disposed) return;
    if (document.hidden && !this.presenting) return;
    const nowMs = performance.now();
    const dt = this.lastFrameMs === 0 ? 0.016 : Math.min(Math.max(0, nowMs - this.lastFrameMs) / 1000, 0.1);
    this.lastFrameMs = nowMs;
    if (this.presenting) {
      const handAimed = this.pollHands();
      if (!handAimed) {
        this.setCursorFromController(this.activeControllerIdx);
      }
      this.pollSticks(dt);
      if (this.grabbed) {
        this.grabbed.position.copy(this.cursorPos).add(this.grabOffset);
        this.renderer.shadowMap.needsUpdate = true;
      }
      const cid = `c${this.activeControllerIdx}`;
      const start = this.pressPos.get(cid);
      if (start && start.distanceTo(this.cursorPos) > 0.45)
        this.pressMoved.set(cid, true);
    } else {
      this.controls?.update();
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
  };

  /* ---------------- desktop preview events ---------------- */

  private onResize = (): void => {
    if (this.presenting) return;
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (this.presenting) return;
    this.ndc.set(
      (e.clientX / window.innerWidth) * 2 - 1,
      -(e.clientY / window.innerHeight) * 2 + 1,
    );
    this.ray.setFromCamera(this.ndc, this.camera);
    if (this.grabbed) {
      const t = -this.ray.ray.origin.z / (this.ray.ray.direction.z || -1);
      this._v1.copy(this.ray.ray.origin).addScaledVector(this.ray.ray.direction, Math.min(Math.max(t, 1), 8));
      const [x, y, z] = clampTarget([this._v1.x, this._v1.y, this._v1.z]);
      this.cursorPos.set(x, y, z);
      this.grabbed.position.copy(this.cursorPos).add(this.grabOffset);
      this.renderer.shadowMap.needsUpdate = true;
    } else {
      const hits = this.ray.intersectObjects(this.spawnables, false);
      this.setHover(hits.length > 0 ? (hits[0].object as THREE.Mesh) : null);
    }
  };

  private onPointerDown = (e: PointerEvent): void => {
    if (this.presenting) return;
    if ((e.target as HTMLElement) !== this.opts.canvas) return;
    this.mouseDownAt = performance.now();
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
      this._v1.copy(this.ray.ray.origin).addScaledVector(this.ray.ray.direction, Math.min(Math.max(t, 1), 8));
      const [x, y, z] = clampTarget([this._v1.x, this._v1.y, this._v1.z]);
      this.mouseDownPos.set(x, y, z);
      this.cursorPos.set(x, y, z);
    }
    this.onSourceDown("mouse");
  };

  private onPointerUp = (): void => {
    if (this.presenting) return;
    if (!this.pressT.has("mouse")) return;
    const downAt = this.pressT.get("mouse") ?? 0;
    const moved = this.mouseDownPos.distanceTo(this.cursorPos);
    this.pressT.delete("mouse");
    this.pressPos.delete("mouse");
    this.pressMoved.delete("mouse");
    (this.core.material as THREE.MeshBasicMaterial).color.setHex(this.cursorRest);
    const wasGrabbing = this.grabbed !== null;
    if (isQuickTap(downAt, performance.now(), moved) && !wasGrabbing) this.tapAction();
    this.grabbed = null;
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    if (this.presenting) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (isEditableEventTarget(e.target)) return;

    const target = e.target as HTMLElement | null;
    const canvasFocused = document.activeElement === this.opts.canvas;

    if (canvasFocused) {
      const step = e.shiftKey ? KEYBOARD_FINE_STEP : KEYBOARD_STEP;
      const orbitStep = e.shiftKey ? ORBIT_FINE_STEP : ORBIT_STEP;
      const zoomStep = e.shiftKey ? ZOOM_FINE_STEP : ZOOM_STEP;
      switch (e.key) {
        case "ArrowLeft":
          e.preventDefault();
          this.nudgeSelectedOrCursor(-step, 0, 0);
          return;
        case "ArrowRight":
          e.preventDefault();
          this.nudgeSelectedOrCursor(step, 0, 0);
          return;
        case "ArrowUp":
          e.preventDefault();
          this.nudgeSelectedOrCursor(0, step, 0);
          return;
        case "ArrowDown":
          e.preventDefault();
          this.nudgeSelectedOrCursor(0, -step, 0);
          return;
        case "PageUp":
          e.preventDefault();
          this.nudgeSelectedOrCursor(0, 0, step);
          return;
        case "PageDown":
          e.preventDefault();
          this.nudgeSelectedOrCursor(0, 0, -step);
          return;
        case "w":
        case "W":
          e.preventDefault();
          this.orbitCameraBy(0, -orbitStep);
          return;
        case "s":
        case "S":
          e.preventDefault();
          this.orbitCameraBy(0, orbitStep);
          return;
        case "a":
        case "A":
          e.preventDefault();
          this.orbitCameraBy(orbitStep, 0);
          return;
        case "d":
        case "D":
          e.preventDefault();
          this.orbitCameraBy(-orbitStep, 0);
          return;
        case "+":
        case "=":
          e.preventDefault();
          this.zoomCameraBy(-zoomStep);
          return;
        case "-":
        case "_":
          e.preventDefault();
          this.zoomCameraBy(zoomStep);
          return;
      }
    }

    if (e.repeat) return;

    if (canvasFocused) {
      if (e.key === "[") {
        e.preventDefault();
        this.cycleSelection(-1);
        return;
      }
      if (e.key === "]") {
        e.preventDefault();
        this.cycleSelection(1);
        return;
      }
      if (e.key === " " || e.code === "Space") {
        e.preventDefault();
        if (this.lineMode) this.dropLinePointAtCursor();
        else this.placeCurrentShape();
        return;
      }
      if (e.key === "0") {
        e.preventDefault();
        this.resetCameraView();
        return;
      }
    }

    if (e.key === "Escape") {
      if (this.lineMode) this.finishLine();
    } else if (e.key === "Enter") {
      if (target?.closest("button, a, select")) return;
      if (this.lineMode) this.finishLine();
    }
    if (e.key === "Delete" || e.key === "Backspace") {
      if (this.deleteSelected()) {
        e.preventDefault();
      }
    }
  };

  private onCtxLost = (e: Event): void => {
    e.preventDefault();
    this.opts.onFatal?.("The GPU (WebGL) context was lost — reload to retry.");
  };

  /* ---------------- helpers ---------------- */

  private setCount(): void {
    this.opts.onCount?.(this.spawnables.length);
  }

  private toast(s: string): void {
    const t = this.opts.toast;
    t.textContent = s;
    t.style.opacity = "1";
    if (this.toastT) clearTimeout(this.toastT);
    this.toastT = setTimeout(() => {
      t.style.opacity = "0";
    }, 1400);
  }

  private emit(hint?: string): void {
    this.opts.emit({
      shape: this.shape,
      color: this.color,
      lineMode: this.lineMode,
      grid: this.grid.visible,
      xr: this.presenting ? "presenting" : "ready",
      count: this.spawnables.length,
      hint: hint ?? "",
      objects: this.getSceneObjects(),
    });
  }

  /** Re-skin scene chrome for the current UI theme + colour scheme.
   *  Placed objects are user data and keep their colors. */
  private applySceneTheme(name: ThemeName): void {
    const p = sceneThemeFor(name, currentScheme(), currentCustomHex());
    (this.scene.background as THREE.Color).setHex(p.bg);
    (this.scene.fog as THREE.Fog).color.setHex(p.bg);
    this.hemi.color.setHex(p.hemiSky);
    this.hemi.groundColor.setHex(p.hemiGround);
    this.rimLight.color.setHex(p.rim);
    this.rimLight.intensity = p.rimIntensity;
    this.boundsMat.color.setHex(p.bounds);
    this.floorMat.opacity = p.floorOpacity;
    const gridWasVisible = this.grid.visible;
    this.scene.remove(this.grid);
    this.grid.geometry.dispose();
    (this.grid.material as THREE.Material).dispose();
    this.grid = new THREE.GridHelper(14, 28, p.gridCenter, p.gridMain);
    this.grid.visible = gridWasVisible;
    this.scene.add(this.grid);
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
  }

  dispose(): void {
    this.disposed = true;
    const session = this.renderer.xr.getSession();
    if (session) void session.end().catch(() => undefined);
    this.themeOff?.();
    this.themeOff = null;
    this.motionOff?.();
    this.motionOff = null;
    this.renderer.setAnimationLoop(null);
    window.removeEventListener("resize", this.onResize);
    window.visualViewport?.removeEventListener("resize", this.onResize);
    window.removeEventListener("orientationchange", this.onResize);
    this.opts.canvas.removeEventListener("pointermove", this.onPointerMove);
    this.opts.canvas.removeEventListener("pointerdown", this.onPointerDown);
    window.removeEventListener("pointerup", this.onPointerUp);
    window.removeEventListener("keydown", this.onKeyDown);
    this.opts.canvas.removeEventListener("webglcontextlost", this.onCtxLost);
    this.renderer.xr.removeEventListener("sessionstart", this.onSessionStart);
    this.renderer.xr.removeEventListener("sessionend", this.onSessionEnd);
    if (this.toastT) clearTimeout(this.toastT);
    // Spawnables share geoCache/matCache — remove from scene, then dispose caches.
    for (const m of this.spawnables) this.scene.remove(m);
    this.spawnables.length = 0;
    Object.values(this.geoCache).forEach((g) => g?.dispose());
    this.geoCache = {};
    Object.values(this.matCache).forEach((m) => m.dispose());
    this.matCache = {};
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
    // Cursor / hover / select / floor / bounds / lasers own their geometry.
    for (const o of [this.core, this.ring, this.hoverRing, this.selectRing]) {
      (o.geometry as THREE.BufferGeometry)?.dispose?.();
      (o.material as THREE.Material)?.dispose?.();
      this.scene.remove(o);
    }
    this.scene.remove(this.cursor);
    this.scene.remove(this.grid);
    this.grid.geometry.dispose();
    (this.grid.material as THREE.Material).dispose();
    this.floorMat.dispose();
    this.boundsMat.dispose();
    this.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (
        o.parent === this.scene &&
        mesh.geometry &&
        (mesh.geometry.type === "PlaneGeometry" ||
          mesh.geometry.type === "EdgesGeometry" ||
          mesh.geometry.type === "BoxGeometry")
      ) {
        mesh.geometry.dispose();
      }
    });
    // Remove XR controller listeners and dispose shared laser geometry.
    for (const off of this.controllerCleanups) off();
    this.controllerCleanups.length = 0;
    const laserGeo = this.lasers[0]?.geometry as THREE.BufferGeometry | undefined;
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
