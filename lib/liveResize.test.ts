import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";
import { HandLabEngine, type ShapeName } from "./engine";
import { HandLabFallbackEngine } from "./fallback2d";
import { SCALE_MAX, SCALE_MIN } from "./twoHandScale";

describe("live-resize and selection sync parity", () => {
  it("HandLabEngine.setSelectedScale clamps axes, updates mesh scale, hr, shadowsDirty, and selectRing", () => {
    const mesh = new THREE.Mesh();
    mesh.userData = { shape: "cylinder" as ShapeName, hr: 1 };
    const selectRing = new THREE.Mesh();
    selectRing.visible = true;

    const fake = {
      selected: mesh,
      selectRing,
      shadowsDirty: false,
      shapeOf: () => "cylinder" as ShapeName,
      hrFor: () => 1.2,
    };

    HandLabEngine.prototype.setSelectedScale.call(fake, 1.75, 1.2, 1.75);
    expect(mesh.scale.x).toBeCloseTo(1.75, 6);
    expect(mesh.scale.y).toBeCloseTo(1.2, 6);
    expect(mesh.scale.z).toBeCloseTo(1.75, 6);
    expect(mesh.userData.hr).toBeCloseTo(1.2 * 1.75, 6);
    expect(fake.shadowsDirty).toBe(true);
    expect(selectRing.scale.x).toBeCloseTo(1.2 * 1.75 * 1.12, 6);

    // Clamps to [SCALE_MIN, SCALE_MAX] and replaces non-finite with 1
    HandLabEngine.prototype.setSelectedScale.call(fake, 0.01, 99, Number.NaN);
    expect(mesh.scale.x).toBe(SCALE_MIN);
    expect(mesh.scale.y).toBe(SCALE_MAX);
    expect(mesh.scale.z).toBe(1);
  });

  it("HandLabEngine.setSelected emits selected shape/scale and placeOrSelectAtCursor keeps placing on empty clicks", () => {
    const m = new THREE.Mesh();
    m.scale.set(1.5, 1.2, 1.5);
    m.position.set(0, 0.2, 0);
    m.userData = { shape: "cylinder" as ShapeName, hr: 1.5 };

    const emitted: unknown[] = [];
    const onScene = vi.fn();
    const placed: unknown[] = [];
    const fake = {
      shape: "cylinder" as ShapeName,
      color: "#2563eb",
      lineMode: false,
      snapOn: true,
      controls: { autoRotate: false },
      chrome: { gridVisible: true },
      _cam: "idle" as const,
      selected: null as THREE.Mesh | null,
      selectRing: new THREE.Mesh(),
      cursor: { position: new THREE.Vector3(2, 0, 0) },
      opts: {
        emit: (s: unknown) => emitted.push(s),
        onScene,
      },
      shapeOf: () => "cylinder" as ShapeName,
      camState: () => "idle" as const,
      selectedState: HandLabEngine.prototype["selectedState"],
      emit: HandLabEngine.prototype["emit"],
      setSelected: HandLabEngine.prototype["setSelected"],
      nearestTo: () => null,
      placeAt: () => {
        const next = new THREE.Mesh();
        next.userData = { shape: "cylinder" as ShapeName, hr: 1 };
        placed.push(next);
        return next;
      },
      toast: vi.fn(),
      pushHistory: vi.fn(),
    };

    fake.setSelected(m);
    expect(emitted).toHaveLength(1);
    expect((emitted[0] as { selected: unknown }).selected).toEqual({
      shape: "cylinder",
      scale: [1.5, 1.2, 1.5],
    });
    expect(onScene).toHaveBeenCalledTimes(1);

    // Every empty-space click places a solid, even while one is selected.
    HandLabEngine.prototype["placeOrSelectAtCursor"].call(fake);
    HandLabEngine.prototype["placeOrSelectAtCursor"].call(fake);
    expect(placed).toHaveLength(2);
    expect(fake.pushHistory).toHaveBeenCalledTimes(2);
    expect(fake.selected).toBe(placed[1]);
  });

  it("HandLabFallbackEngine supports setSpawnScale, setSelectedScale, per-axis export, and selection emit", () => {
    const emitted: unknown[] = [];
    const onScene = vi.fn();
    const fake = {
      shape: "cylinder" as ShapeName,
      color: "#2563eb",
      spawnScale: [1, 1, 1] as [number, number, number],
      lineMode: false,
      snapOn: true,
      spin: false,
      grid: true,
      _cam: "idle" as const,
      objs: [] as {
        id: number;
        s: ShapeName;
        c: string;
        x: number;
        y: number;
        z: number;
        rot: number;
        sx: number;
        sy: number;
        sz: number;
      }[],
      chains: [],
      idSeq: 0,
      cursor: { x: 0, y: 0, z: 0 },
      selected: null as unknown,
      opts: {
        emit: (s: unknown) => emitted.push(s),
        onScene,
      },
      selectedState: HandLabFallbackEngine.prototype["selectedState"],
      emit: HandLabFallbackEngine.prototype["emit"],
      setSelected: HandLabFallbackEngine.prototype["setSelected"],
      setCount: vi.fn(),
      toast: vi.fn(),
    };

    HandLabFallbackEngine.prototype.setSpawnScale.call(fake, 1.5, 1.2, 1.5);
    HandLabFallbackEngine.prototype["placeShapeAt"].call(fake, { x: 0, y: 0 });
    expect(fake.objs).toHaveLength(1);
    expect(fake.objs[0]).toMatchObject({ sx: 1.5, sy: 1.2, sz: 1.5 });
    expect((emitted.at(-1) as { selected: unknown }).selected).toEqual({
      shape: "cylinder",
      scale: [1.5, 1.2, 1.5],
    });

    // Live resize selected solid
    HandLabFallbackEngine.prototype.setSelectedScale.call(
      fake,
      1.75,
      1.4,
      1.75,
    );
    expect(fake.objs[0]).toMatchObject({ sx: 1.75, sy: 1.4, sz: 1.75 });

    // Export preserves per-axis [sx, sy, sz]
    const exported = HandLabFallbackEngine.prototype.exportScene.call(fake);
    expect(exported.objects[0].k).toEqual([1.75, 1.4, 1.75]);

    // Clamping guardrails
    HandLabFallbackEngine.prototype.setSelectedScale.call(
      fake,
      0.01,
      50,
      Number.NaN,
    );
    expect(fake.objs[0]).toMatchObject({
      sx: SCALE_MIN,
      sy: SCALE_MAX,
      sz: 1,
    });
  });

  it("records one undo step per resize and emits only the new size", () => {
    const mesh = new THREE.Mesh();
    const obj = { s: "cube" as ShapeName, sx: 1, sy: 1, sz: 1 };
    const gl = {
      selected: mesh,
      selectRing: new THREE.Mesh(),
      shapeOf: () => "cube" as ShapeName,
      hrFor: () => 1,
      pushHistory: vi.fn(() => true),
      emit: vi.fn(() => expect(mesh.scale.x).toBe(2)),
      opts: { onScene: vi.fn() },
    };
    const flat = {
      selected: obj,
      pushHistory: vi.fn(() => true),
      emit: vi.fn(() => expect(obj.sx).toBe(2)),
      opts: { onScene: vi.fn() },
    };
    for (let i = 0; i < 2; i++) {
      HandLabEngine.prototype.setSelectedScale.call(gl, 2, 2, 2);
      HandLabFallbackEngine.prototype.setSelectedScale.call(flat, 2, 2, 2);
    }
    for (const [fake, target] of [
      [gl, mesh],
      [flat, obj],
    ] as const) {
      // The repeated call changes nothing, so it must not add an undo step.
      expect(fake.pushHistory).toHaveBeenCalledTimes(1);
      expect(fake.pushHistory).toHaveBeenCalledWith(
        undefined,
        { action: "resize", target },
        true,
      );
      expect(fake.emit).toHaveBeenCalledTimes(1);
      expect(fake.opts.onScene).toHaveBeenCalledTimes(1);
    }
  });
});
