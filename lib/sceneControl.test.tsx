import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { HandLabEngine } from "./engine";
import { HandLabFallbackEngine } from "./fallback2d";
import { VRHandLabEngine } from "./vr-engine";
import { isEditableEventTarget, type SceneObjectSummary } from "./sceneControl";
import SceneController from "../components/SceneController";

const REQUIRED_METHODS = [
  "selectObjectByIndex",
  "cycleSelection",
  "nudgeSelectedOrCursor",
  "deleteSelected",
  "dropLinePointAtCursor",
  "finishLine",
  "orbitCameraBy",
  "zoomCameraBy",
  "resetCameraView",
  "getSceneObjects",
] as const;

describe("shared scene-control contract across engines", () => {
  it("exposes all shared scene-control methods on WebGL, 2D fallback, and VR engines", () => {
    for (const method of REQUIRED_METHODS) {
      expect(
        typeof HandLabEngine.prototype[method],
        `HandLabEngine.${method}`,
      ).toBe("function");
      expect(
        typeof HandLabFallbackEngine.prototype[method],
        `HandLabFallbackEngine.${method}`,
      ).toBe("function");
      expect(
        typeof VRHandLabEngine.prototype[method],
        `VRHandLabEngine.${method}`,
      ).toBe("function");
    }
  });

  it("HandLabEngine supports cycling, nudging, deleting without hover, and camera orbit/zoom/reset", () => {
    const m1 = new THREE.Mesh(
      new THREE.BoxGeometry(),
      new THREE.MeshStandardMaterial({ color: 0x2563eb }),
    );
    m1.position.set(0, 0, 0);
    const m2 = new THREE.Mesh(
      new THREE.SphereGeometry(),
      new THREE.MeshStandardMaterial({ color: 0xef4444 }),
    );
    m2.position.set(1, 0, 0);

    const removed: THREE.Object3D[] = [];
    const toasts: string[] = [];
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(0, 2.2, 8.5);
    const controls = {
      target: new THREE.Vector3(0, 0, 0),
      minDistance: 3,
      maxDistance: 16,
      update: vi.fn(),
    };

    const fake = {
      spawnables: [m1, m2],
      selected: null as THREE.Mesh | null,
      grabbed: null as THREE.Mesh | null,
      hovered: null as THREE.Mesh | null,
      color: "#2563eb",
      lineMode: false,
      defaultCamDist: 5.8,
      LIM_MIN: new THREE.Vector3(-4, -2.5, -3.9),
      LIM_MAX: new THREE.Vector3(4, 2.5, 3.9),
      target: new THREE.Vector3(0, 0, 0),
      cursor: { position: new THREE.Vector3(0, 0, 0) },
      camera,
      controls,
      _v1: new THREE.Vector3(),
      _sph: new THREE.Spherical(),
      shadowsDirty: false,
      scene: { remove: (o: THREE.Object3D) => removed.push(o) },
      opts: { onScene: vi.fn() },
      shapeOf: (m: THREE.Mesh) => (m === m1 ? "cube" : "sphere"),
      setSelected(m: THREE.Mesh | null) {
        this.selected = m;
      },
      selectObjectByIndex: HandLabEngine.prototype.selectObjectByIndex,
      setCount: vi.fn(),
      toast: (s: string) => toasts.push(s),
      placeLinePoint: vi.fn(),
      setLineMode: vi.fn(),
    };

    // Cycle selection forward
    HandLabEngine.prototype.cycleSelection.call(fake, 1);
    expect(fake.selected).toBe(m1);
    expect(toasts.at(-1)).toContain("selected #1 cube");

    // Cycle to second solid
    HandLabEngine.prototype.cycleSelection.call(fake, 1);
    expect(fake.selected).toBe(m2);

    // Nudge selected solid
    HandLabEngine.prototype.nudgeSelectedOrCursor.call(fake, 0.5, -0.25, 0.5);
    expect(m2.position.x).toBeCloseTo(1.5);
    expect(m2.position.y).toBeCloseTo(-0.25);
    expect(m2.position.z).toBeCloseTo(0.5);
    expect(toasts.at(-1)).toContain("moved #2 sphere");

    // Summaries reflect selection and position
    const objs = HandLabEngine.prototype.getSceneObjects.call(fake);
    expect(objs).toHaveLength(2);
    expect(objs[1].selected).toBe(true);
    expect(objs[1].shape).toBe("sphere");

    // Delete selected without pointer hover
    expect(fake.hovered).toBeNull();
    const deleted = HandLabEngine.prototype.deleteSelected.call(fake);
    expect(deleted).toBe(true);
    expect(removed).toContain(m2);
    expect(fake.spawnables).toEqual([m1]);
    expect(fake.selected).toBeNull();

    // Camera orbit, zoom, and reset
    const beforePos = camera.position.clone();
    HandLabEngine.prototype.orbitCameraBy.call(fake, 0.25, 0.1);
    expect(camera.position.distanceTo(beforePos)).toBeGreaterThan(0.1);
    const distBeforeZoom = camera.position.distanceTo(controls.target);
    HandLabEngine.prototype.zoomCameraBy.call(fake, -1.0);
    expect(camera.position.distanceTo(controls.target)).toBeCloseTo(
      distBeforeZoom - 1.0,
      2,
    );
    HandLabEngine.prototype.resetCameraView.call(fake);
    expect(camera.position.length()).toBeCloseTo(5.8, 2);
  });

  it("HandLabFallbackEngine supports selection, nudging, deletion, line drop, and camera controls", () => {
    const toasts: string[] = [];
    const sw3d = { setCamera: vi.fn() };
    const fake = {
      objs: [
        {
          id: 1,
          s: "cube" as const,
          c: "#2563eb",
          x: 0,
          y: 0,
          z: 0,
          rot: 0,
          k: 1,
        },
        {
          id: 2,
          s: "cone" as const,
          c: "#22c55e",
          x: 1,
          y: 0,
          z: 0,
          rot: 0,
          k: 1,
        },
      ],
      selected: null as unknown,
      dragging: null as unknown,
      hovered: null as unknown,
      cursor: { x: 0.5, y: 0.5, z: 0 },
      lineMode: true,
      camYaw: 0.22,
      camPitch: 0.26,
      camDist: 9.0,
      defaultCamDist: 5.8,
      sw3d,
      opts: { onScene: vi.fn() },
      setCount: vi.fn(),
      placeLinePoint: vi.fn(),
      setLineMode: vi.fn(),
      toast: (s: string) => toasts.push(s),
    };

    HandLabFallbackEngine.prototype.selectObjectByIndex.call(fake, 0);
    expect(fake.selected).toBe(fake.objs[0]);
    HandLabFallbackEngine.prototype.nudgeSelectedOrCursor.call(
      fake,
      0.35,
      0.35,
      -0.35,
    );
    expect(fake.objs[0].x).toBeCloseTo(0.35);
    expect(fake.objs[0].y).toBeCloseTo(0.35);
    expect(fake.objs[0].z).toBeCloseTo(-0.35);

    const summaries =
      HandLabFallbackEngine.prototype.getSceneObjects.call(fake);
    expect(summaries).toHaveLength(2);
    expect(summaries[0].selected).toBe(true);

    expect(HandLabFallbackEngine.prototype.deleteSelected.call(fake)).toBe(
      true,
    );
    expect(fake.objs).toHaveLength(1);
    expect(fake.selected).toBeNull();

    HandLabFallbackEngine.prototype.dropLinePointAtCursor.call(fake);
    expect(fake.placeLinePoint).toHaveBeenCalledWith({ x: 0.5, y: 0.5 });

    HandLabFallbackEngine.prototype.orbitCameraBy.call(fake, 0.2, 0.1);
    HandLabFallbackEngine.prototype.zoomCameraBy.call(fake, -1);
    expect(sw3d.setCamera).toHaveBeenCalled();
    HandLabFallbackEngine.prototype.resetCameraView.call(fake);
    expect(fake.camDist).toBe(5.8);
  });

  it("VRHandLabEngine deletes keyboard-selected solid without hover and guards camera controls while presenting", () => {
    const m1 = new THREE.Mesh(
      new THREE.BoxGeometry(),
      new THREE.MeshStandardMaterial({ color: 0x2563eb }),
    );
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(0, 1.6, 3.2);
    const controls = {
      target: new THREE.Vector3(0, 0.4, 0),
      minDistance: 1,
      maxDistance: 16,
      update: vi.fn(),
    };
    const fake = {
      presenting: false,
      spawnables: [m1],
      selected: m1 as THREE.Mesh | null,
      grabbed: null as THREE.Mesh | null,
      hovered: null as THREE.Mesh | null,
      selectRing: {
        visible: true,
        position: new THREE.Vector3(),
        scale: new THREE.Vector3(1, 1, 1),
      },
      scene: { remove: vi.fn() },
      renderer: { shadowMap: { needsUpdate: false } },
      camera,
      controls,
      _v1: new THREE.Vector3(),
      _sph: new THREE.Spherical(),
      shapeOf: () => "cube",
      setHover: vi.fn(),
      setCount: vi.fn(),
      toast: vi.fn(),
      emit: vi.fn(),
    };

    // Delete works when selected is set and hovered is null
    expect(VRHandLabEngine.prototype.deleteSelected.call(fake)).toBe(true);
    expect(fake.spawnables).toHaveLength(0);
    expect(fake.selected).toBeNull();

    // Camera orbit is a no-op during active WebXR presentation
    fake.presenting = true;
    const posBefore = camera.position.clone();
    VRHandLabEngine.prototype.orbitCameraBy.call(fake, 0.5, 0.2);
    expect(camera.position.equals(posBefore)).toBe(true);
    expect(controls.update).not.toHaveBeenCalled();
  });

  it("isEditableEventTarget detects INPUT, TEXTAREA, SELECT, and contentEditable", () => {
    expect(
      isEditableEventTarget({
        tagName: "INPUT",
        isContentEditable: false,
      } as unknown as EventTarget),
    ).toBe(true);
    expect(
      isEditableEventTarget({
        tagName: "TEXTAREA",
        isContentEditable: false,
      } as unknown as EventTarget),
    ).toBe(true);
    expect(
      isEditableEventTarget({
        tagName: "SELECT",
        isContentEditable: false,
      } as unknown as EventTarget),
    ).toBe(true);
    expect(
      isEditableEventTarget({
        tagName: "DIV",
        isContentEditable: true,
      } as unknown as EventTarget),
    ).toBe(true);
    expect(
      isEditableEventTarget({
        tagName: "CANVAS",
        isContentEditable: false,
      } as unknown as EventTarget),
    ).toBe(false);
  });
});

describe("SceneController component", () => {
  it("renders placed objects, nudge steppers, line drop button in line mode, and camera buttons", () => {
    const objects: SceneObjectSummary[] = [
      {
        index: 0,
        shape: "cube",
        color: "#2563eb",
        position: [0, 0.2, 0],
        selected: true,
      },
      {
        index: 1,
        shape: "sphere",
        color: "#ef4444",
        position: [1, 0, -0.5],
        selected: false,
      },
    ];
    const html = renderToStaticMarkup(
      <SceneController
        objects={objects}
        lineMode={true}
        shapeLabel="Cube"
        onSelectObject={() => undefined}
        onCycleSelection={() => undefined}
        onNudge={() => undefined}
        onDeleteSelected={() => undefined}
        onPlaceShape={() => undefined}
        onDropLinePoint={() => undefined}
        onFinishLine={() => undefined}
        onOrbit={() => undefined}
        onZoom={() => undefined}
        onResetView={() => undefined}
      />,
    );

    expect(html).toContain("Placed solids (2)");
    expect(html).toContain("#1 Cube");
    expect(html).toContain("#2 Sphere");
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain("minus, move left");
    expect(html).toContain("plus, move forward");
    expect(html).toContain("Drop line point");
    expect(html).toContain("Orbit");
    expect(html).toContain("left");
    expect(html).toContain("Zoom");
    expect(html).toContain("plus, in");
    expect(html).toContain("Reset view");
  });
});
