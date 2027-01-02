/**
 * Shared numeric scene limits used by both core 3D scene setup and opt-in
 * webcam/depth/two-hand-scale modules. Kept zero-dependency so importing these
 * constants never pulls webcam or depth code into initial route chunks.
 */

/**
 * Usable cursor-depth range, in world units.
 *
 * The cursor is clamped to the scene box (z: -4..4) and the second-hand
 * height slider spans exactly this range.
 */
export const DEPTH_RANGE = 4;

/** Per-axis scale clamp for placed meshes (matches spawn-scale slider limits). */
export const SCALE_MIN = 0.2;
export const SCALE_MAX = 4;
