import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HandLabEngine } from "./engine";

/**
 * getMeasurements math tested via prototype calls with a minimal fake —
 * getMeasurements only resolves `isClosed` off `this`; the rest delegates to
 * pure chainMath helpers over plain points.
 */
function fakeEngine(polylines: unknown): unknown {
  return {
    polylines,
    isClosed: HandLabEngine.prototype["isClosed"],
  };
}

const v = THREE.Vector3;

describe("HandLabEngine.getMeasurements ext fields", () => {
  it("closed square: angleSum = 360 and five fields stay unchanged", () => {
    // Real closed chains repeat the first point (addPoint pushes a clone when
    // tapping near the first handle), which also satisfies CLOSE_R closure.
    const pts = [
      new v(0, 0, 0),
      new v(1, 0, 0),
      new v(1, 1, 0),
      new v(0, 1, 0),
      new v(0, 0, 0),
    ];
    const engine = HandLabEngine.prototype.getMeasurements.call(
      fakeEngine([{ pts }]),
    );
    expect(engine[0].closed).toBe(true);
    expect(engine[0].total).toBeCloseTo(4, 5);
    expect(engine[0].perimeter).toBeCloseTo(4, 5);
    expect(engine[0].angles).toHaveLength(4);
    expect(engine[0].angleSum).toBeCloseTo(360, 2);
    expect(engine[0].pythag).toBeNull();
  });

  it("open 3-point right chain: angleSum null, pythag describes the triple", () => {
    const pts = [new v(0, 0, 0), new v(3, 0, 0), new v(3, 4, 0)];
    const engine = HandLabEngine.prototype.getMeasurements.call(
      fakeEngine([{ pts }]),
    );
    expect(engine[0].closed).toBe(false);
    expect(engine[0].total).toBeCloseTo(7, 5);
    expect(engine[0].perimeter).toBe(0);
    expect(engine[0].angles).toHaveLength(1);
    expect(engine[0].angles[0]).toBeCloseTo(90, 5);
    expect(engine[0].angleSum).toBeNull();
    expect(engine[0].pythag!.right).toBe(true);
    expect(engine[0].pythag!.c).toBeCloseTo(5);
  });

  it("closed chains never report pythag; open non-3-pt chains report neither", () => {
    const open = [new v(0, 0, 0), new v(1, 0, 0)];
    const engine = HandLabEngine.prototype.getMeasurements.call(
      fakeEngine([{ pts: open }]),
    );
    expect(engine[0].angleSum).toBeNull();
    expect(engine[0].pythag).toBeNull();
  });

  it("open multi-segment chain computes length and interior angles", () => {
    const pts = [
      new v(0, 0, 0),
      new v(2, 0, 0),
      new v(2, 2, 0),
      new v(4, 2, 0),
    ];
    const [m] = HandLabEngine.prototype.getMeasurements.call(
      fakeEngine([{ pts }]),
    );
    expect(m.closed).toBe(false);
    expect(m.total).toBeCloseTo(6, 5);
    expect(m.angles).toHaveLength(2);
    expect(m.angles[0]).toBeCloseTo(90, 5);
    expect(m.angles[1]).toBeCloseTo(90, 5);
    expect(m.minAngle).toBeCloseTo(90, 5);
    expect(m.maxAngle).toBeCloseTo(90, 5);
    expect(m.angleSum).toBeNull();
    expect(m.pythag).toBeNull();
  });

  it("short chains (0, 1, 2 points) return empty angles and null angleSum", () => {
    const measurements = HandLabEngine.prototype.getMeasurements.call(
      fakeEngine([
        { pts: [] },
        { pts: [new v(1, 2, 3)] },
        { pts: [new v(0, 0, 0), new v(3, 4, 0)] },
      ]),
    );
    expect(measurements[0].total).toBe(0);
    expect(measurements[0].angles).toEqual([]);
    expect(measurements[0].angleSum).toBeNull();
    expect(measurements[0].minAngle).toBeNull();
    expect(measurements[0].maxAngle).toBeNull();

    expect(measurements[1].total).toBe(0);
    expect(measurements[1].angles).toEqual([]);
    expect(measurements[1].angleSum).toBeNull();

    expect(measurements[2].total).toBeCloseTo(5, 5);
    expect(measurements[2].angles).toEqual([]);
    expect(measurements[2].angleSum).toBeNull();
  });

  it("collapses near-duplicate closing vertex (< 0.001) consistently with newellArea", () => {
    // Closing vertex is 0.0005 away from start (< 0.001, >= 1e-6).
    const pts = [
      new v(0, 0, 0),
      new v(3, 0, 0),
      new v(3, 4, 0),
      new v(0.0005, 0, 0),
    ];
    const [m] = HandLabEngine.prototype.getMeasurements.call(
      fakeEngine([{ pts }]),
    );
    expect(m.closed).toBe(true);
    expect(m.angles).toHaveLength(3);
    expect(m.angleSum).toBeCloseTo(180, 3);
    expect(m.area).toBeCloseTo(6, 5);
  });

  it("degenerate 3-point closed chain with repeated endpoint yields no angles", () => {
    const pts = [new v(0, 0, 0), new v(2, 0, 0), new v(0, 0, 0)];
    const [m] = HandLabEngine.prototype.getMeasurements.call(
      fakeEngine([{ pts }]),
    );
    expect(m.closed).toBe(true);
    expect(m.total).toBeCloseTo(4, 5);
    expect(m.angles).toEqual([]);
    expect(m.angleSum).toBeNull();
  });

  it("zero-length segments report 0 degrees instead of 90 degrees", () => {
    const pts = [
      new v(0, 0, 0),
      new v(1, 0, 0),
      new v(1, 0, 0),
      new v(1, 2, 0),
    ];
    const [m] = HandLabEngine.prototype.getMeasurements.call(
      fakeEngine([{ pts }]),
    );
    expect(m.closed).toBe(false);
    expect(m.total).toBeCloseTo(3, 5);
    expect(m.angles).toEqual([0, 0]);
    expect(m.minAngle).toBe(0);
    expect(m.maxAngle).toBe(0);
  });
});

interface CanvasStats {
  created: number;
  draws: number;
  lastTextByCanvas: WeakMap<object, string>;
  lastColorByCanvas: WeakMap<object, string>;
}

function stubCanvasDocument(): CanvasStats {
  const stats: CanvasStats = {
    created: 0,
    draws: 0,
    lastTextByCanvas: new WeakMap(),
    lastColorByCanvas: new WeakMap(),
  };
  vi.stubGlobal("document", {
    createElement(tag: string) {
      if (tag === "canvas") stats.created++;
      const cv = {
        width: 0,
        height: 0,
        getContext() {
          let fillStyle = "";
          return {
            clearRect() {},
            measureText: (t: string) => ({ width: t.length * 24 }),
            beginPath() {},
            moveTo() {},
            arcTo() {},
            closePath() {},
            fill() {},
            stroke() {},
            fillText(t: string) {
              stats.draws++;
              stats.lastTextByCanvas.set(cv, t);
              stats.lastColorByCanvas.set(cv, fillStyle);
            },
            set fillStyle(val: string) {
              fillStyle = val;
            },
            get fillStyle() {
              return fillStyle;
            },
            font: "",
            lineWidth: 0,
            strokeStyle: "",
            textAlign: "",
            textBaseline: "",
          };
        },
      };
      return cv;
    },
  });
  return stats;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function createHarness(): any {
  const eng = Object.create(HandLabEngine.prototype);
  eng.scene = new THREE.Scene();
  eng.polylines = [];
  eng.activeLine = null;
  eng.junctionGroup = new THREE.Group();
  eng.junctionPool = [];
  eng.snapOn = true;
  eng.SNAP_R = 0.55;
  eng.SEG_GEO = new THREE.CylinderGeometry(0.035, 0.035, 1, 10);
  eng.SEG_MAT = new THREE.MeshStandardMaterial();
  eng.HANDLE_GEO = new THREE.SphereGeometry(0.09, 16, 16);
  eng.HANDLE_MAT = new THREE.MeshStandardMaterial();
  eng.LIM_MIN = new THREE.Vector3(-100, -100, -100);
  eng.LIM_MAX = new THREE.Vector3(100, 100, 100);
  eng.UP_Y = new THREE.Vector3(0, 1, 0);
  eng._v1 = new THREE.Vector3();
  eng._v2 = new THREE.Vector3();
  eng._sd = new THREE.Vector3();
  eng._aa = new THREE.Vector3();
  eng._ab = new THREE.Vector3();
  eng._scratchPts = [];
  eng.angleSumLabels = false;
  eng.pythagLabels = false;
  eng.shadowsDirty = false;
  eng.grabbed = null;
  eng.grabbedHandle = null;
  eng.handleOffset = new THREE.Vector3();
  eng.pinchStartPos = new THREE.Vector3();
  eng.pinchMoved = false;
  eng.scaleCtrl = { active: false };
  eng.cursor = { position: new THREE.Vector3() };
  eng.mathTick = 0;
  eng.opts = { onMath: vi.fn(), onScene: vi.fn() };
  eng.toast = vi.fn();
  return eng;
}

describe("polyline incremental build, drag, and junction indexing", () => {
  let stats: CanvasStats;

  beforeEach(() => {
    stats = stubCanvasDocument();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reuses existing meshes, labels, and sumLabel on incremental point appends and disposes excess on shrink", () => {
    const eng = createHarness();
    eng.snapOn = false;

    eng.placeLinePoint(new v(0, 0, 0));
    const L = eng.polylines[0];
    const h0 = L.handles[0];
    const sumLabel = L.sumLabel;
    expect(sumLabel).not.toBeNull();
    expect(stats.created).toBe(1); // sumLabel only

    eng.placeLinePoint(new v(2, 0, 0));
    const seg0 = L.segs[0];
    const len0 = L.lenLabels[0];
    expect(L.handles[0]).toBe(h0);
    expect(L.sumLabel).toBe(sumLabel);
    expect(stats.created).toBe(2); // +1 lenLabel

    eng.placeLinePoint(new v(2, 2, 0));
    const ang0 = L.angLabels[0].sp;
    expect(L.handles[0]).toBe(h0);
    expect(L.segs[0]).toBe(seg0);
    expect(L.lenLabels[0]).toBe(len0);
    expect(L.sumLabel).toBe(sumLabel);
    expect(stats.created).toBe(4); // +1 lenLabel, +1 angLabel

    // Shrink back to 2 points and verify excess labels are disposed and removed
    const removedLenMat = L.lenLabels[1].material as THREE.SpriteMaterial;
    const removedLenTex = removedLenMat.map!;
    const removedAngMat = ang0.material as THREE.SpriteMaterial;
    const removedAngTex = removedAngMat.map!;
    const lenMatDispose = vi.spyOn(removedLenMat, "dispose");
    const lenTexDispose = vi.spyOn(removedLenTex, "dispose");
    const angMatDispose = vi.spyOn(removedAngMat, "dispose");
    const angTexDispose = vi.spyOn(removedAngTex, "dispose");

    L.pts.pop();
    eng.buildLineStructure(L);

    expect(L.pts).toHaveLength(2);
    expect(L.handles).toHaveLength(2);
    expect(L.segs).toHaveLength(1);
    expect(L.lenLabels).toHaveLength(1);
    expect(L.angLabels).toHaveLength(0);
    expect(L.segs[0]).toBe(seg0);
    expect(L.lenLabels[0]).toBe(len0);
    expect(L.sumLabel).toBe(sumLabel);
    expect(lenMatDispose).toHaveBeenCalledTimes(1);
    expect(lenTexDispose).toHaveBeenCalledTimes(1);
    expect(angMatDispose).toHaveBeenCalledTimes(1);
    expect(angTexDispose).toHaveBeenCalledTimes(1);
  });

  it("refreshes all shifted segments and angles on mid-segment splice snapping", () => {
    const eng = createHarness();
    // Chain A: (0,0,0) -> (4,0,0) -> (4,4,0)
    eng.placeLinePoint(new v(0, 0, 0));
    eng.placeLinePoint(new v(4, 0, 0));
    eng.placeLinePoint(new v(4, 4, 0));
    const chainA = eng.polylines[0];
    eng.activeLine = null; // finish chain A

    // Tap near midpoint (2, 0.1, 0) of segment 0 on chain A -> splices a vertex into chain A
    eng.placeLinePoint(new v(2, 0.1, 0));
    expect(chainA.pts).toHaveLength(4);
    expect(chainA.pts[1].x).toBeCloseTo(2, 5);
    expect(chainA.pts[1].y).toBeCloseTo(0, 5);
    expect(chainA.segs).toHaveLength(3);
    expect(chainA.lenLabels).toHaveLength(3);
    expect(chainA.angLabels).toHaveLength(2);
    // Shifted segment lengths: 2.00, 2.00, 4.00
    expect(chainA.lenLabels[0].userData.last).toBe("2.00");
    expect(chainA.lenLabels[1].userData.last).toBe("2.00");
    expect(chainA.lenLabels[2].userData.last).toBe("4.00");
    // Angle at spliced vertex (180°) and shifted corner vertex (90°)
    expect(chainA.angLabels[0].sp.userData.last).toBe("180°");
    expect(chainA.angLabels[1].sp.userData.last).toBe("90°");

    // Add second point to chain B straight up from (2,0,0) -> 90° junction
    eng.placeLinePoint(new v(2, 2, 0));
    const visibleJunctions = eng.junctionGroup.children.filter(
      (c: THREE.Object3D) => c.visible,
    );
    expect(visibleJunctions).toHaveLength(1);
    expect(visibleJunctions[0].userData.last).toBe("90°");
  });

  it("scopes handle drag updates to the moved handle, incident segments, and adjacent angles", () => {
    const eng = createHarness();
    eng.snapOn = false;
    for (let i = 0; i < 5; i++) {
      eng.placeLinePoint(new v(i * 2, 0, 0));
    }
    const L = eng.polylines[0];

    const segSpies = L.lenLabels.map(
      (lab: { userData: { set: (t: string) => void } }) =>
        vi.spyOn(lab.userData, "set"),
    );
    const angSpies = L.angLabels.map(
      (a: { sp: { userData: { set: (t: string) => void } } }) =>
        vi.spyOn(a.sp.userData, "set"),
    );

    // Drag middle vertex idx = 2 upward
    eng.grabbedHandle = { L, idx: 2 };
    eng.handleOffset.set(0, 0, 0);
    eng.cursor.position.set(4, 2, 0);
    eng.onPinchMove();

    // Only segments 1 and 2 are incident to vertex 2
    expect(segSpies[0]).not.toHaveBeenCalled();
    expect(segSpies[1]).toHaveBeenCalledTimes(1);
    expect(segSpies[2]).toHaveBeenCalledTimes(1);
    expect(segSpies[3]).not.toHaveBeenCalled();
    // Angles at vertices 1, 2, 3 depend on vertex 2
    expect(angSpies[0]).toHaveBeenCalledTimes(1);
    expect(angSpies[1]).toHaveBeenCalledTimes(1);
    expect(angSpies[2]).toHaveBeenCalledTimes(1);
    expect(L.handles[2].position.y).toBeCloseTo(2, 5);
    expect(L.lenLabels[1].userData.last).toBe(Math.hypot(2, 2).toFixed(2));
    expect(L.lenLabels[2].userData.last).toBe(Math.hypot(2, 2).toFixed(2));
  });

  it("updates angleSumLabels and pythagLabels via scratch coordinates during drags", () => {
    const eng = createHarness();
    eng.snapOn = false;
    eng.pythagLabels = true;
    eng.placeLinePoint(new v(0, 0, 0));
    eng.placeLinePoint(new v(3, 0, 0));
    eng.placeLinePoint(new v(3, 4, 0));
    const openL = eng.polylines[0];
    expect(openL.sumLabel.userData.last).toContain("a²+b²−c² = +0.00");

    // Drag vertex 2 so the residual changes
    eng.grabbedHandle = { L: openL, idx: 2 };
    eng.cursor.position.set(4, 4, 0);
    eng.onPinchMove();
    expect(openL.sumLabel.userData.last).toContain("a²+b²−c² = -");

    // Now test angleSumLabels on a closed square during drag
    eng.angleSumLabels = true;
    eng.activeLine = null;
    eng.placeLinePoint(new v(10, 0, 0));
    eng.placeLinePoint(new v(12, 0, 0));
    eng.placeLinePoint(new v(12, 2, 0));
    eng.placeLinePoint(new v(10, 2, 0));
    eng.placeLinePoint(new v(10, 0, 0)); // closes loop
    const closedL = eng.polylines[1];
    expect(closedL.sumLabel.userData.last).toContain("Σ 360.00° · target 360°");

    const scratchRef = eng._scratchPts;
    eng.grabbedHandle = { L: closedL, idx: 2 };
    eng.cursor.position.set(13, 2, 0);
    eng.onPinchMove();
    expect(eng._scratchPts).toBe(scratchRef);
    expect(closedL.sumLabel.userData.last).toContain("Σ 360.00° · target 360°");
  });

  it("reuses sumLabel and updates text and color on loop closure", () => {
    const eng = createHarness();
    eng.placeLinePoint(new v(0, 0, 0));
    eng.placeLinePoint(new v(3, 0, 0));
    eng.placeLinePoint(new v(3, 4, 0));
    const L = eng.polylines[0];
    const sumLabel = L.sumLabel;
    const sumCanvas = (sumLabel.material as THREE.SpriteMaterial).map!
      .image as object;

    expect(stats.lastColorByCanvas.get(sumCanvas)).toBe("#fde68a");
    expect(sumLabel.userData.last).toBe("L 7.00m · 2 seg");

    // Tap near first point to close loop
    eng.placeLinePoint(new v(0.05, 0, 0));
    expect(L.sumLabel).toBe(sumLabel);
    expect(stats.lastColorByCanvas.get(sumCanvas)).toBe("#86efac");
    expect(sumLabel.userData.last).toBe("L 12.00m · A 6.00m²");

    const [m] = eng.getMeasurements();
    expect(m.closed).toBe(true);
    expect(m.perimeter).toBeCloseTo(12, 5);
    expect(m.area).toBeCloseTo(6, 5);
    expect(m.angleSum).toBeCloseTo(180, 3);
  });

  it("detects multi-polyline junctions across 0.06 cell boundaries, pools sprites, and disposes on clearLines", () => {
    const eng = createHarness();
    // Chain A along +X starting at x = 0.059 (cell cx = 0)
    // Chain B along +Y starting at x = 0.061 (cell cx = 1)
    // Distance is 0.002 <= 0.06 across a cell boundary.
    eng.polylines.push(
      {
        pts: [new v(0.059, 0, 0), new v(2.059, 0, 0)],
        group: new THREE.Group(),
        segs: [],
        handles: [],
        lenLabels: [],
        angLabels: [],
        sumLabel: null,
      },
      {
        pts: [new v(0.061, 0, 0), new v(0.061, 2, 0)],
        group: new THREE.Group(),
        segs: [],
        handles: [],
        lenLabels: [],
        angLabels: [],
        sumLabel: null,
      },
    );

    stats.created = 0;
    eng.rebuildJunctions();
    expect(stats.created).toBe(1);
    expect(eng.junctionPool).toHaveLength(1);
    const pooled = eng.junctionPool[0];
    expect(pooled.visible).toBe(true);
    expect(pooled.userData.last).toBe("90°");

    // Move chain B beyond 0.06 -> pooled sprite is hidden, not recreated
    eng.polylines[1].pts[0].set(0.2, 0, 0);
    eng.rebuildJunctions();
    expect(stats.created).toBe(1);
    expect(pooled.visible).toBe(false);

    // Move chain B back within 0.06 -> reuses the exact same sprite
    eng.polylines[1].pts[0].set(0.061, 0, 0);
    eng.rebuildJunctions();
    expect(stats.created).toBe(1);
    expect(eng.junctionPool[0]).toBe(pooled);
    expect(pooled.visible).toBe(true);

    // clearLines disposes pooled junction sprites and empties the pool
    const mat = pooled.material as THREE.SpriteMaterial;
    const tex = mat.map!;
    const matDispose = vi.spyOn(mat, "dispose");
    const texDispose = vi.spyOn(tex, "dispose");
    eng.clearLines();
    expect(eng.junctionPool).toHaveLength(0);
    expect(eng.junctionGroup.children).toHaveLength(0);
    expect(matDispose).toHaveBeenCalledTimes(1);
    expect(texDispose).toHaveBeenCalledTimes(1);
  });

  it("benchmarks 50-point build, 60 drag frames, and 200-vertex rebuildJunctions", () => {
    // 1. 50-point polyline build via placeLinePoint
    const eng = createHarness();
    eng.snapOn = false;
    stats.created = 0;
    stats.draws = 0;
    for (let i = 0; i < 50; i++) {
      eng.placeLinePoint(new THREE.Vector3(i * 0.5, Math.sin(i * 0.3), 0));
    }
    const buildLabels = stats.created;

    // 2. 60 handle drag frames on the 50-point polyline (with angleSumLabels enabled)
    const L = eng.polylines[0];
    eng.angleSumLabels = true;
    eng.grabbedHandle = { L, idx: 25 };
    eng.handleOffset.set(0, 0, 0);
    stats.created = 0;
    for (let f = 0; f < 60; f++) {
      eng.cursor.position.set(25 * 0.5, 1 + f * 0.02, 0.1 * Math.sin(f));
      eng.onPinchMove();
    }
    const dragLabels = stats.created;

    // 3. rebuildJunctions over 200 vertices (20 polylines x 10 vertices, with 10 junctions)
    const eng2 = createHarness();
    for (let c = 0; c < 20; c++) {
      const pts: THREE.Vector3[] = [];
      for (let j = 0; j < 10; j++) {
        // Every even chain meets the next odd chain at j === 0
        const x = c % 2 === 1 && j === 0 ? (c - 1) * 2 : c * 2 + j * 0.3;
        const y = c % 2 === 1 && j === 0 ? 0.02 : j * 0.4;
        const z = c % 2 === 1 && j === 0 ? (c - 1) * 0.5 : c * 0.5;
        pts.push(new THREE.Vector3(x, y, z));
      }
      eng2.polylines.push({
        pts,
        group: new THREE.Group(),
        segs: [],
        handles: [],
        lenLabels: [],
        angLabels: [],
        sumLabel: null,
      });
    }
    stats.created = 0;
    for (let r = 0; r < 10; r++) {
      eng2.rebuildJunctions();
    }
    const juncLabels = stats.created;

    expect(L.pts).toHaveLength(50);
    // Linear allocation: 49 lenLabels + 48 angLabels + 1 sumLabel = 98 (was 2,452)
    expect(buildLabels).toBe(98);
    expect(dragLabels).toBe(0);
    // Pooled: 10 sprites created on first pass, 0 on passes 2..10 (was 100)
    expect(juncLabels).toBe(10);
    expect(
      eng2.junctionGroup.children.filter((c: THREE.Object3D) => c.visible),
    ).toHaveLength(10);
  });
});
