// @vitest-environment jsdom
import * as THREE from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  HandLabEngine,
  type HudNodes,
  type SceneData,
  type UiState,
} from "./engine";
import { SCENE_STORE_KEY } from "./sceneStorage";

// Stub WebGLRenderer so HandLabEngine can be instantiated in jsdom without a GPU.
vi.mock("three", async () => {
  const actual = await vi.importActual<typeof import("three")>("three");
  class MockWebGLRenderer {
    domElement: HTMLCanvasElement;
    shadowMap = {
      enabled: false,
      type: actual.PCFShadowMap,
      autoUpdate: true,
      needsUpdate: false,
    };
    toneMapping = actual.NoToneMapping;
    toneMappingExposure = 1;
    localClippingEnabled = false;
    constructor(opts?: { canvas?: HTMLCanvasElement }) {
      this.domElement = opts?.canvas ?? document.createElement("canvas");
    }
    setPixelRatio = vi.fn();
    setSize = vi.fn();
    render = vi.fn();
    dispose = vi.fn();
  }
  return {
    ...actual,
    WebGLRenderer: MockWebGLRenderer,
  };
});

interface EngineInternals {
  spawnables: THREE.Mesh[];
  polylines: { pts: THREE.Vector3[] }[];
  activeLine: { pts: THREE.Vector3[] } | null;
  hovered: THREE.Mesh | null;
  selected: THREE.Mesh | null;
  cursor: THREE.Group;
  placeLinePoint: (p: THREE.Vector3) => void;
  handleKeyDown: (e: KeyboardEvent) => void;
}

function makeHud(): HudNodes {
  const el = () => document.createElement("span");
  return {
    "d-hand": el(),
    "t-hand": el(),
    "t-pinch": el(),
    "t-count": el(),
    "t-fps": el(),
    "t-xyz": el(),
    "t-model": el(),
    "t-detect": el(),
    "t-pr": el(),
    "t-z": el(),
    depthi: el(),
  };
}

function makeEngine() {
  const canvas = document.createElement("canvas");
  canvas.setPointerCapture = vi.fn();
  canvas.releasePointerCapture = vi.fn();
  const video = document.createElement("video");
  const skel = document.createElement("canvas");
  const toast = document.createElement("div");
  const cursor2d = document.createElement("div");
  document.body.append(canvas, toast);

  const states: UiState[] = [];
  const emit = vi.fn<(s: UiState) => void>((s) => states.push(s));
  const engine = new HandLabEngine({
    canvas,
    video,
    skel,
    toast,
    cursor2d,
    hud: makeHud(),
    emit,
  });

  return {
    engine,
    internals: engine as unknown as EngineInternals,
    canvas,
    toast,
    emit,
    lastState: () => states[states.length - 1],
    cleanup() {
      engine.dispose();
      canvas.remove();
      toast.remove();
      localStorage.clear();
    },
  };
}

let active: ReturnType<typeof makeEngine> | null = null;

afterEach(() => {
  active?.cleanup();
  active = null;
});

describe("HandLabEngine snapshot undo/redo history", () => {
  it("restores solids and lines after clearAll, clearLines, importScene, and loadFromStorage via Undo toast button", () => {
    active = makeEngine();
    const { engine, internals, toast } = active;

    // Place a solid and draw a 2-point line chain.
    engine.placeCurrentShape();
    engine.setLineMode(true);
    internals.placeLinePoint(new THREE.Vector3(0, 0, 0));
    internals.placeLinePoint(new THREE.Vector3(2, 0, 0));
    expect(engine.exportScene().objects).toHaveLength(1);
    expect(engine.exportScene().chains).toHaveLength(1);
    expect(engine.exportScene().chains[0]).toHaveLength(2);

    // Clear solids -> toast shows Undo button; clicking it restores the solid.
    engine.clearAll();
    expect(engine.exportScene().objects).toHaveLength(0);
    const undoClearSolids = toast.querySelector(
      "button.toast__action",
    ) as HTMLButtonElement | null;
    expect(undoClearSolids).not.toBeNull();
    expect(undoClearSolids?.textContent).toBe("Undo");
    undoClearSolids?.click();
    expect(engine.exportScene().objects).toHaveLength(1);
    expect(engine.exportScene().chains).toHaveLength(1);

    // Clear lines -> toast shows Undo button; clicking it restores the chain.
    engine.clearLines();
    expect(engine.exportScene().chains).toHaveLength(0);
    const undoClearLines = toast.querySelector(
      "button.toast__action",
    ) as HTMLButtonElement | null;
    expect(undoClearLines).not.toBeNull();
    undoClearLines?.click();
    expect(engine.exportScene().chains).toHaveLength(1);
    expect(engine.exportScene().chains[0]).toHaveLength(2);

    // Import JSON -> toast shows Undo button; clicking it restores prior scene.
    const imported: SceneData = {
      version: 1,
      objects: [
        { s: "sphere", c: "#ff0000", p: [1, 1, 0], r: [0, 0, 0], k: [1, 1, 1] },
        { s: "cone", c: "#00ff00", p: [-1, 1, 0], r: [0, 0, 0], k: [1, 1, 1] },
      ],
      chains: [],
    };
    expect(engine.importSceneJson(JSON.stringify(imported))).toBe(true);
    expect(engine.exportScene().objects).toHaveLength(2);
    expect(engine.exportScene().chains).toHaveLength(0);
    (
      toast.querySelector("button.toast__action") as HTMLButtonElement | null
    )?.click();
    expect(engine.exportScene().objects).toHaveLength(1);
    expect(engine.exportScene().objects[0].s).toBe("cube");
    expect(engine.exportScene().chains).toHaveLength(1);

    // Load from storage -> toast shows Undo button; clicking it restores prior scene.
    localStorage.setItem(SCENE_STORE_KEY, JSON.stringify(imported));
    engine.loadFromStorage();
    expect(engine.exportScene().objects).toHaveLength(2);
    (
      toast.querySelector("button.toast__action") as HTMLButtonElement | null
    )?.click();
    expect(engine.exportScene().objects).toHaveLength(1);
    expect(engine.exportScene().chains).toHaveLength(1);
  });

  it("undoes the last line point while drawing lines without popping an earlier 3D solid", () => {
    active = makeEngine();
    const { engine, internals } = active;

    engine.placeCurrentShape();
    engine.setLineMode(true);
    internals.placeLinePoint(new THREE.Vector3(0, 0, 0));
    internals.placeLinePoint(new THREE.Vector3(1, 0, 0));
    internals.placeLinePoint(new THREE.Vector3(2, 1, 0));

    expect(engine.exportScene().objects).toHaveLength(1);
    expect(engine.exportScene().chains[0]).toHaveLength(3);

    // Undo removes only the 3rd line point, keeping the 3D solid intact.
    engine.undo();
    expect(engine.exportScene().objects).toHaveLength(1);
    expect(engine.exportScene().chains[0]).toHaveLength(2);
    expect(internals.activeLine).not.toBeNull();

    // Redo restores the 3rd line point.
    engine.redo();
    expect(engine.exportScene().objects).toHaveLength(1);
    expect(engine.exportScene().chains[0]).toHaveLength(3);
  });

  it("reverses and re-applies Delete/Backspace on a hovered solid and supports Ctrl/Cmd+Z and Redo shortcuts", () => {
    active = makeEngine();
    const { engine, internals, lastState } = active;

    engine.placeCurrentShape();
    expect(internals.spawnables).toHaveLength(1);
    // Clear selection and only hover the solid.
    engine.selectObjectByIndex(null);
    internals.hovered = internals.spawnables[0];

    // Press Delete on hovered solid.
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Delete", bubbles: true }),
    );
    expect(internals.spawnables).toHaveLength(0);
    expect(lastState().canUndo).toBe(true);

    // Ctrl+Z restores the deleted solid.
    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "z",
        ctrlKey: true,
        bubbles: true,
      }),
    );
    expect(internals.spawnables).toHaveLength(1);
    expect(lastState().canRedo).toBe(true);

    // Ctrl+Shift+Z re-deletes it.
    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Z",
        ctrlKey: true,
        shiftKey: true,
        bubbles: true,
      }),
    );
    expect(internals.spawnables).toHaveLength(0);

    // Cmd+Z restores it again.
    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "z",
        metaKey: true,
        bubbles: true,
      }),
    );
    expect(internals.spawnables).toHaveLength(1);

    // Ctrl+Y re-deletes it.
    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "y",
        ctrlKey: true,
        bubbles: true,
      }),
    );
    expect(internals.spawnables).toHaveLength(0);

    // Shortcuts are ignored inside text inputs.
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "z",
        ctrlKey: true,
        bubbles: true,
      }),
    );
    expect(internals.spawnables).toHaveLength(0);
    input.remove();
  });

  it("caps snapshot history at 30 states", () => {
    active = makeEngine();
    const { engine, internals } = active;

    for (let i = 0; i < 35; i++) {
      internals.cursor.position.set((i % 5) - 2, 0, 0);
      engine.placeCurrentShape();
    }
    expect(internals.spawnables).toHaveLength(35);

    let steps = 0;
    while (active.lastState().canUndo && steps < 50) {
      engine.undo();
      steps++;
    }
    expect(steps).toBe(30);
    expect(internals.spawnables).toHaveLength(5);
  });
});
