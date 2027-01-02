import { describe, expect, it, vi } from "vitest";
import {
  SCENE_COORD_LIMIT,
  SCENE_DRAFT_KEY,
  SCENE_STORE_KEY,
  importSceneJsonText,
  isNum3,
  isValidSceneData,
  loadSceneDraft,
  loadSceneFromStorage,
  parseSceneJson,
  saveSceneDraft,
  saveSceneToStorage,
} from "./sceneStorage";

const VALID_SHAPES = new Set(["cube", "sphere", "prism"]);
const isKnownShape = (s: unknown): boolean =>
  typeof s === "string" && VALID_SHAPES.has(s);

const makeObject = (overrides: Record<string, unknown> = {}) => ({
  s: "cube",
  c: "#0D9488",
  p: [0, 1, -2],
  r: [0, 0, 0],
  ...overrides,
});

const makeScene = (overrides: Record<string, unknown> = {}) => ({
  version: 1,
  objects: [makeObject()],
  chains: [
    [
      [0, 0, 0],
      [1, 2, 3],
    ],
  ],
  ...overrides,
});

describe("sceneStorage constants & isNum3", () => {
  it("exports expected coordinate limit and storage key", () => {
    expect(SCENE_COORD_LIMIT).toBe(100);
    expect(SCENE_STORE_KEY).toBe("handlab.scene.v1");
  });

  it("accepts finite 3-tuples within ±SCENE_COORD_LIMIT", () => {
    expect(isNum3([0, 0, 0])).toBe(true);
    expect(isNum3([-0, 1.5, -99.9])).toBe(true);
    expect(isNum3([SCENE_COORD_LIMIT, -SCENE_COORD_LIMIT, 0])).toBe(true);
  });

  it("rejects out-of-bounds, non-finite, wrong-length, and non-array values", () => {
    expect(isNum3([SCENE_COORD_LIMIT + 0.001, 0, 0])).toBe(false);
    expect(isNum3([0, -SCENE_COORD_LIMIT - 0.001, 0])).toBe(false);
    expect(isNum3([1e300, 0, 0])).toBe(false);
    expect(isNum3([NaN, 0, 0])).toBe(false);
    expect(isNum3([Infinity, 0, 0])).toBe(false);
    expect(isNum3([0, -Infinity, 0])).toBe(false);
    expect(isNum3([0, 0])).toBe(false);
    expect(isNum3([0, 0, 0, 0])).toBe(false);
    expect(isNum3(["0", 0, 0])).toBe(false);
    expect(isNum3(null)).toBe(false);
    expect(isNum3(undefined)).toBe(false);
    expect(isNum3({ 0: 0, 1: 0, 2: 0 })).toBe(false);
  });
});

describe("isValidSceneData", () => {
  it("accepts valid scenes including empty arrays", () => {
    expect(isValidSceneData(makeScene(), { isValidShape: isKnownShape })).toBe(
      true,
    );
    expect(
      isValidSceneData(
        { version: 1, objects: [], chains: [] },
        { isValidShape: isKnownShape },
      ),
    ).toBe(true);
    expect(
      isValidSceneData(makeScene({ chains: [[]] }), {
        isValidShape: isKnownShape,
      }),
    ).toBe(true);
  });

  it("rejects non-records, wrong versions, and non-array collections", () => {
    for (const bad of [null, undefined, "scene", 42, []]) {
      expect(isValidSceneData(bad, { isValidShape: isKnownShape })).toBe(false);
    }
    expect(
      isValidSceneData(makeScene({ version: 2 }), {
        isValidShape: isKnownShape,
      }),
    ).toBe(false);
    expect(
      isValidSceneData(makeScene({ version: "1" }), {
        isValidShape: isKnownShape,
      }),
    ).toBe(false);
    expect(
      isValidSceneData(makeScene({ objects: null }), {
        isValidShape: isKnownShape,
      }),
    ).toBe(false);
    expect(
      isValidSceneData(makeScene({ chains: {} }), {
        isValidShape: isKnownShape,
      }),
    ).toBe(false);
  });

  it("enforces exact object, chain, and chain-point count boundaries", () => {
    const obj = makeObject();
    const pt: [number, number, number] = [0, 0, 0];

    expect(
      isValidSceneData(
        {
          version: 1,
          objects: Array.from({ length: 500 }, () => obj),
          chains: [],
        },
        { isValidShape: isKnownShape },
      ),
    ).toBe(true);
    expect(
      isValidSceneData(
        {
          version: 1,
          objects: Array.from({ length: 501 }, () => obj),
          chains: [],
        },
        { isValidShape: isKnownShape },
      ),
    ).toBe(false);

    expect(
      isValidSceneData(
        {
          version: 1,
          objects: [],
          chains: Array.from({ length: 100 }, () => [pt]),
        },
        { isValidShape: isKnownShape },
      ),
    ).toBe(true);
    expect(
      isValidSceneData(
        {
          version: 1,
          objects: [],
          chains: Array.from({ length: 101 }, () => [pt]),
        },
        { isValidShape: isKnownShape },
      ),
    ).toBe(false);

    expect(
      isValidSceneData(
        {
          version: 1,
          objects: [],
          chains: [Array.from({ length: 200 }, () => pt)],
        },
        { isValidShape: isKnownShape },
      ),
    ).toBe(true);
    expect(
      isValidSceneData(
        {
          version: 1,
          objects: [],
          chains: [Array.from({ length: 201 }, () => pt)],
        },
        { isValidShape: isKnownShape },
      ),
    ).toBe(false);
  });

  it("delegates shape validation to isValidShape", () => {
    const unknownShapeScene = makeScene({
      objects: [makeObject({ s: "unknown" })],
    });
    expect(
      isValidSceneData(unknownShapeScene, { isValidShape: isKnownShape }),
    ).toBe(false);
    expect(
      isValidSceneData(unknownShapeScene, {
        isValidShape: (s) => typeof s === "string" && s.length > 0,
      }),
    ).toBe(true);
  });

  it("enforces 6-digit hex color by default and allows omitting it when requireHexColor is false", () => {
    const nonHexScene = makeScene({ objects: [makeObject({ c: "red" })] });
    const shortHexScene = makeScene({ objects: [makeObject({ c: "#fff" })] });
    const nonStringColorScene = makeScene({
      objects: [makeObject({ c: 0xffffff })],
    });

    expect(isValidSceneData(nonHexScene, { isValidShape: isKnownShape })).toBe(
      false,
    );
    expect(
      isValidSceneData(shortHexScene, { isValidShape: isKnownShape }),
    ).toBe(false);
    expect(
      isValidSceneData(nonHexScene, {
        isValidShape: isKnownShape,
        requireHexColor: false,
      }),
    ).toBe(true);
    expect(
      isValidSceneData(shortHexScene, {
        isValidShape: isKnownShape,
        requireHexColor: false,
      }),
    ).toBe(true);
    expect(
      isValidSceneData(nonStringColorScene, {
        isValidShape: isKnownShape,
        requireHexColor: false,
      }),
    ).toBe(false);
  });

  it("validates optional o.k scale only when validateScale is true", () => {
    const validScale = makeScene({
      objects: [makeObject({ k: [1, 2, 0.5] })],
    });
    const invalidScale = makeScene({
      objects: [makeObject({ k: [101, 1, 1] })],
    });
    const nullScale = makeScene({
      objects: [makeObject({ k: null })],
    });

    // Default (validateScale: false) ignores o.k
    expect(isValidSceneData(invalidScale, { isValidShape: isKnownShape })).toBe(
      true,
    );
    expect(isValidSceneData(nullScale, { isValidShape: isKnownShape })).toBe(
      true,
    );

    // validateScale: true accepts omitted or valid k, rejects invalid k
    expect(
      isValidSceneData(makeScene(), {
        isValidShape: isKnownShape,
        validateScale: true,
      }),
    ).toBe(true);
    expect(
      isValidSceneData(validScale, {
        isValidShape: isKnownShape,
        validateScale: true,
      }),
    ).toBe(true);
    expect(
      isValidSceneData(invalidScale, {
        isValidShape: isKnownShape,
        validateScale: true,
      }),
    ).toBe(false);
    expect(
      isValidSceneData(nullScale, {
        isValidShape: isKnownShape,
        validateScale: true,
      }),
    ).toBe(false);
  });

  it("rejects malformed object entries, p/r vectors, and chain entries", () => {
    expect(
      isValidSceneData(makeScene({ objects: [null] }), {
        isValidShape: isKnownShape,
      }),
    ).toBe(false);
    expect(
      isValidSceneData(makeScene({ objects: [makeObject({ p: [1, 2] })] }), {
        isValidShape: isKnownShape,
      }),
    ).toBe(false);
    expect(
      isValidSceneData(
        makeScene({ objects: [makeObject({ r: [0, NaN, 0] })] }),
        { isValidShape: isKnownShape },
      ),
    ).toBe(false);
    expect(
      isValidSceneData(makeScene({ chains: ["not-a-chain"] }), {
        isValidShape: isKnownShape,
      }),
    ).toBe(false);
    expect(
      isValidSceneData(makeScene({ chains: [[[0, 0, 1e9]]] }), {
        isValidShape: isKnownShape,
      }),
    ).toBe(false);
  });
});

describe("parseSceneJson & importSceneJsonText", () => {
  it("parses valid JSON and passes parsed value to importScene", () => {
    const scene = makeScene();
    const parsed = parseSceneJson(JSON.stringify(scene));
    expect(parsed).toEqual({ ok: true, data: scene });

    const toast = vi.fn();
    const importScene = vi.fn(() => true);
    expect(importSceneJsonText(JSON.stringify(scene), importScene, toast)).toBe(
      true,
    );
    expect(importScene).toHaveBeenCalledWith(scene);
    expect(toast).not.toHaveBeenCalled();
  });

  it("handles JSON parse errors with default and custom toasts", () => {
    const onError = vi.fn();
    expect(parseSceneJson("{bad json", onError)).toEqual({ ok: false });
    expect(onError).toHaveBeenCalledTimes(1);

    const toast = vi.fn();
    const importScene = vi.fn(() => true);
    expect(importSceneJsonText("{bad json", importScene, toast)).toBe(false);
    expect(importScene).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith("scene file is not valid JSON");

    toast.mockClear();
    expect(
      importSceneJsonText(
        "{bad json",
        importScene,
        toast,
        "ghost scene is not valid JSON",
      ),
    ).toBe(false);
    expect(toast).toHaveBeenCalledWith("ghost scene is not valid JSON");
  });
});

describe("saveSceneToStorage & loadSceneFromStorage", () => {
  const createMemoryStorage = () => {
    const map = new Map<string, string>();
    return {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, v);
      },
      map,
    };
  };

  it("saves and loads a scene using SCENE_STORE_KEY with default toasts", () => {
    const storage = createMemoryStorage();
    const scene = makeScene();
    const toast = vi.fn();

    expect(saveSceneToStorage(scene, toast, { storage })).toBe(true);
    expect(storage.map.get(SCENE_STORE_KEY)).toBe(JSON.stringify(scene));
    expect(toast).toHaveBeenLastCalledWith("scene saved in this browser");

    const onRaw = vi.fn((raw: string) =>
      importSceneJsonText(
        raw,
        (data) => isValidSceneData(data, { isValidShape: isKnownShape }),
        toast,
      ),
    );
    expect(loadSceneFromStorage(onRaw, toast, { storage })).toBe(true);
    expect(onRaw).toHaveBeenCalledWith(JSON.stringify(scene));
  });

  it("supports VR-specific save toast message", () => {
    const storage = createMemoryStorage();
    const toast = vi.fn();
    expect(
      saveSceneToStorage(makeScene(), toast, {
        storage,
        savedToast: "scene saved — shared with desktop lab",
      }),
    ).toBe(true);
    expect(toast).toHaveBeenCalledWith("scene saved — shared with desktop lab");
  });

  it("handles storage write failures and serialization errors", () => {
    const toast = vi.fn();
    const throwingStorage = {
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    expect(
      saveSceneToStorage(makeScene(), toast, { storage: throwingStorage }),
    ).toBe(false);
    expect(toast).toHaveBeenCalledWith("scene save failed (storage full?)");

    toast.mockClear();
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    const storage = createMemoryStorage();
    expect(saveSceneToStorage(circular, toast, { storage })).toBe(false);
    expect(toast).toHaveBeenCalledWith("scene save failed (storage full?)");
  });

  it("handles missing scenes and storage read failures on load", () => {
    const storage = createMemoryStorage();
    const toast = vi.fn();
    const onRaw = vi.fn(() => true);

    expect(loadSceneFromStorage(onRaw, toast, { storage })).toBe(false);
    expect(onRaw).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith("no saved scene yet");

    toast.mockClear();
    const throwingStorage = {
      getItem: () => {
        throw new Error("SecurityError");
      },
    };
    expect(
      loadSceneFromStorage(onRaw, toast, { storage: throwingStorage }),
    ).toBe(false);
    expect(onRaw).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith("saved scene unreadable");
  });
});

describe("saveSceneDraft & loadSceneDraft", () => {
  const createMemoryStorage = () => {
    const map = new Map<string, string>();
    return {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, v);
      },
      map,
    };
  };

  it("uses dedicated SCENE_DRAFT_KEY separate from SCENE_STORE_KEY", () => {
    expect(SCENE_DRAFT_KEY).toBe("handlab.scene.draft.v1");
    expect(SCENE_DRAFT_KEY).not.toBe(SCENE_STORE_KEY);
  });

  it("saves and loads working drafts silently", () => {
    const storage = createMemoryStorage();
    const scene = makeScene();

    expect(saveSceneDraft(scene, { storage })).toBe(true);
    expect(storage.map.get(SCENE_DRAFT_KEY)).toBe(JSON.stringify(scene));
    expect(storage.map.get(SCENE_STORE_KEY)).toBeUndefined();

    const onRaw = vi.fn(() => true);
    expect(loadSceneDraft(onRaw, { storage })).toBe(true);
    expect(onRaw).toHaveBeenCalledWith(JSON.stringify(scene));
  });

  it("silently returns false when draft is missing or storage throws", () => {
    const storage = createMemoryStorage();
    const onRaw = vi.fn(() => true);
    expect(loadSceneDraft(onRaw, { storage })).toBe(false);
    expect(onRaw).not.toHaveBeenCalled();

    const throwingStorage = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    expect(saveSceneDraft(makeScene(), { storage: throwingStorage })).toBe(
      false,
    );
    expect(loadSceneDraft(onRaw, { storage: throwingStorage })).toBe(false);
  });
});
