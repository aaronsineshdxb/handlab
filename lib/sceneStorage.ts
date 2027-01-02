/**
 * Shared scene format (v1) validation and browser storage helpers.
 * Kept dependency-free (no Three.js or lesson imports) so desktop 3D,
 * 2D fallback, VR, and lesson authoring all enforce the same contract.
 */

// Audit §3.1: reject absurd coordinates (e.g. 1e300) that could cause
// Three.js matrix singularities or render stalls. 100 is far outside the
// placeable bounds (±4) but leaves headroom for file-format evolution.
export const SCENE_COORD_LIMIT = 100;

export const SCENE_STORE_KEY = "handlab.scene.v1";
export const SCENE_DRAFT_KEY = "handlab.scene.draft.v1";

const SCENE_MAX_OBJECTS = 500;
const SCENE_MAX_CHAINS = 100;
const SCENE_MAX_CHAIN_POINTS = 200;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function isNum3(a: unknown): a is [number, number, number] {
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

export interface SceneValidationOptions {
  /** Predicate validating each object's shape name (`o.s`). */
  isValidShape: (shape: unknown) => boolean;
  /** Require 6-digit `#RRGGBB` hex colors (defaults to `true`). */
  requireHexColor?: boolean;
  /** Validate optional `o.k` scale vector with `isNum3` (defaults to `false`). */
  validateScale?: boolean;
}

export function isValidSceneData(
  value: unknown,
  options: SceneValidationOptions,
): boolean {
  if (!isRecord(value) || value.version !== 1) return false;
  if (
    !Array.isArray(value.objects) ||
    !Array.isArray(value.chains) ||
    value.objects.length > SCENE_MAX_OBJECTS ||
    value.chains.length > SCENE_MAX_CHAINS
  )
    return false;
  const requireHexColor = options.requireHexColor ?? true;
  const validateScale = options.validateScale ?? false;
  for (const o of value.objects) {
    if (
      !isRecord(o) ||
      !options.isValidShape(o.s) ||
      typeof o.c !== "string" ||
      (requireHexColor && !HEX_COLOR_RE.test(o.c)) ||
      !isNum3(o.p) ||
      !isNum3(o.r) ||
      (validateScale && o.k !== undefined && !isNum3(o.k))
    )
      return false;
  }
  for (const ch of value.chains) {
    if (
      !Array.isArray(ch) ||
      ch.length > SCENE_MAX_CHAIN_POINTS ||
      !ch.every(isNum3)
    )
      return false;
  }
  return true;
}

export function parseSceneJson<T = unknown>(
  text: string,
  onError?: () => void,
): { ok: true; data: T } | { ok: false } {
  try {
    return { ok: true, data: JSON.parse(text) as T };
  } catch {
    onError?.();
    return { ok: false };
  }
}

export function importSceneJsonText<T>(
  text: string,
  importScene: (data: T) => boolean,
  onToast: (msg: string) => void,
  invalidJsonToast = "scene file is not valid JSON",
): boolean {
  const parsed = parseSceneJson<T>(text, () => onToast(invalidJsonToast));
  if (!parsed.ok) return false;
  return importScene(parsed.data);
}

export interface SaveSceneStorageOptions {
  storage?: Pick<Storage, "setItem">;
  key?: string;
  savedToast?: string;
  failedToast?: string;
}

export function saveSceneToStorage(
  scene: unknown,
  onToast: (msg: string) => void,
  options: SaveSceneStorageOptions = {},
): boolean {
  const {
    key = SCENE_STORE_KEY,
    savedToast = "scene saved in this browser",
    failedToast = "scene save failed (storage full?)",
  } = options;
  try {
    (options.storage ?? localStorage).setItem(key, JSON.stringify(scene));
    onToast(savedToast);
    return true;
  } catch {
    onToast(failedToast);
    return false;
  }
}

export interface LoadSceneStorageOptions {
  storage?: Pick<Storage, "getItem">;
  key?: string;
  unreadableToast?: string;
  emptyToast?: string;
}

export function loadSceneFromStorage(
  onRaw: (raw: string) => boolean,
  onToast: (msg: string) => void,
  options: LoadSceneStorageOptions = {},
): boolean {
  const {
    key = SCENE_STORE_KEY,
    unreadableToast = "saved scene unreadable",
    emptyToast = "no saved scene yet",
  } = options;
  let raw: string | null = null;
  try {
    raw = (options.storage ?? localStorage).getItem(key);
  } catch {
    onToast(unreadableToast);
    return false;
  }
  if (!raw) {
    onToast(emptyToast);
    return false;
  }
  return onRaw(raw);
}

export interface SaveSceneDraftOptions {
  storage?: Pick<Storage, "setItem">;
  key?: string;
}

/** Silently persists the active working draft for cross-route continuity. */
export function saveSceneDraft(
  scene: unknown,
  options: SaveSceneDraftOptions = {},
): boolean {
  const { key = SCENE_DRAFT_KEY } = options;
  try {
    const store =
      options.storage ??
      (typeof localStorage !== "undefined" ? localStorage : null);
    if (!store) return false;
    store.setItem(key, JSON.stringify(scene));
    return true;
  } catch {
    return false;
  }
}

export interface LoadSceneDraftOptions {
  storage?: Pick<Storage, "getItem">;
  key?: string;
}

/** Silently reads the active working draft if present and valid. */
export function loadSceneDraft(
  onRaw: (raw: string) => boolean,
  options: LoadSceneDraftOptions = {},
): boolean {
  const { key = SCENE_DRAFT_KEY } = options;
  let raw: string | null = null;
  try {
    const store =
      options.storage ??
      (typeof localStorage !== "undefined" ? localStorage : null);
    if (!store) return false;
    raw = store.getItem(key);
  } catch {
    return false;
  }
  if (!raw) return false;
  return onRaw(raw);
}
