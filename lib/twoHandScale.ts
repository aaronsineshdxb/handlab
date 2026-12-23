/* Two-hand pinch-scale helpers — pure functions, no DOM/WebGL.
 * Used by HandLabEngine (and the 2D fallback) so the gesture math is
 * unit-testable without a camera.
 *
 * Gesture: both hands pinched (thumb-index close, palm-normalized with
 * hysteresis). While both stay pinched, the distance between the two pinch
 * midpoints drives a uniform scale factor:
 *   factor = currentDist / baselineDist
 * Spread hands apart -> factor > 1 (enlarge), bring together -> factor < 1.
 */

export const PINCH_DOWN_RATIO = 0.32;
export const PINCH_UP_RATIO = 0.42;
export const PALM_FAR_GATE = 0.035;

/** Per-axis clamp for a placed mesh (matches spawn-scale slider limits). */
export const SCALE_MIN = 0.2;
export const SCALE_MAX = 4;

/** Minimum baseline spread — below this the hands are on top of each other
 *  and a ratio would explode, so scaling refuses to arm. Normalized units. */
export const MIN_BASELINE_DIST = 0.02;

/** Relative clamp for one scale gesture (prevents a single lurch from
 *  teleporting a shape from tiny to huge). */
export const FACTOR_MIN = 0.25;
export const FACTOR_MAX = 4;

export interface PinchPoint {
  x: number;
  y: number;
  z?: number;
}

/** Thumb-index distance normalized by palm size (wrist→middle-knuckle). */
export function pinchRatio(
  thumbTip: PinchPoint,
  indexTip: PinchPoint,
  palmSize: number,
): number {
  const dx = thumbTip.x - indexTip.x;
  const dy = thumbTip.y - indexTip.y;
  const dz = ((thumbTip.z ?? 0) - (indexTip.z ?? 0)) * 0.6;
  const pd = Math.hypot(dx, dy, dz);
  return pd / Math.max(palmSize, 1e-4);
}

/** Hysteresis latch: closes below DOWN, opens above UP (or when too far). */
export function nextPinchState(
  prev: boolean,
  ratio: number,
  palmSize: number,
): boolean {
  const farGate = palmSize > PALM_FAR_GATE;
  if (!prev) return farGate && ratio < PINCH_DOWN_RATIO;
  return !(ratio > PINCH_UP_RATIO || !farGate);
}

/** Mid-point of thumb-tip + index-tip — stable anchor while pinched. */
export function pinchMid(
  thumbTip: PinchPoint,
  indexTip: PinchPoint,
): { x: number; y: number } {
  return {
    x: (thumbTip.x + indexTip.x) / 2,
    y: (thumbTip.y + indexTip.y) / 2,
  };
}

/** Screen-space spread between the two pinch midpoints. */
export function interHandDist(
  a: { x: number; y: number },
  b: { x: number; y: number },
): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Raw scale factor for the current spread vs the arming spread. */
export function scaleFactorForDist(current: number, baseline: number): number {
  if (!Number.isFinite(current) || !Number.isFinite(baseline)) return 1;
  if (baseline < MIN_BASELINE_DIST) return 1;
  const raw = current / baseline;
  if (!Number.isFinite(raw) || raw <= 0) return 1;
  return Math.min(FACTOR_MAX, Math.max(FACTOR_MIN, raw));
}

/** Apply a uniform factor to a start scale, clamped per axis. */
export function clampedUniformScale(
  start: readonly [number, number, number],
  factor: number,
): [number, number, number] {
  const cl = (v: number): number =>
    Math.min(SCALE_MAX, Math.max(SCALE_MIN, v));
  const f = Number.isFinite(factor) && factor > 0 ? factor : 1;
  return [cl(start[0] * f), cl(start[1] * f), cl(start[2] * f)];
}

/** Screen-space spread between two hands' pinch midpoints (landmarks 4 & 8). */
export function interPinchDist(
  a: readonly PinchPoint[],
  b: readonly PinchPoint[],
): number {
  return interHandDist(pinchMid(a[4], a[8]), pinchMid(b[4], b[8]));
}

export interface TwoHandScaleControllerOptions<TTarget, TStart> {
  pickTarget: () => TTarget | null;
  isTargetAlive: (target: TTarget) => boolean;
  captureStart: (target: TTarget) => TStart;
  applyScale: (target: TTarget, start: TStart, factor: number) => void;
  onStart?: (target: TTarget) => void;
  onEnd?: (target: TTarget, factor: number) => void;
}

/**
 * Stateful two-hand pinch-scale lifecycle shared by HandLabEngine (3D) and
 * Fallback2DEngine (2D). Pure TypeScript — no DOM or Three.js dependencies.
 */
export class TwoHandScaleController<TTarget, TStart> {
  private _active = false;
  private _target: TTarget | null = null;
  private _start: TStart | null = null;
  private _pinchDist0 = 0;
  private _pinchDistSmooth = 0;
  private _factor = 1;

  constructor(
    private readonly opts: TwoHandScaleControllerOptions<TTarget, TStart>,
  ) {}

  get active(): boolean {
    return this._active;
  }

  get target(): TTarget | null {
    return this._target;
  }

  get factor(): number {
    return this._factor;
  }

  /** Returns true while the two-hand scale gesture owns the frame. */
  update(
    main: readonly PinchPoint[],
    other: readonly PinchPoint[],
  ): boolean {
    const cur = interPinchDist(main, other);
    if (!Number.isFinite(cur)) return this._active;
    if (!this._active) {
      const target = this.opts.pickTarget();
      if (!target) return false;
      if (cur < MIN_BASELINE_DIST) return false;
      this._active = true;
      this._target = target;
      this._start = this.opts.captureStart(target);
      this._pinchDist0 = cur;
      this._pinchDistSmooth = cur;
      this._factor = 1;
      this.opts.onStart?.(target);
      return true;
    }
    if (!this._target || !this.opts.isTargetAlive(this._target)) {
      this.end(true);
      return false;
    }
    // Light smoothing so sensor jitter doesn't shimmer the mesh.
    this._pinchDistSmooth += (cur - this._pinchDistSmooth) * 0.5;
    const factor = scaleFactorForDist(this._pinchDistSmooth, this._pinchDist0);
    // Deadzone: ignore sub-percent tremor around the arming spread.
    if (Math.abs(factor - this._factor) < 0.005) return true;
    this._factor = factor;
    this.opts.applyScale(this._target, this._start as TStart, factor);
    return true;
  }

  end(silent = false): void {
    if (!this._active) return;
    const done = this._target;
    const finishedFactor = this._factor;
    this._active = false;
    this._target = null;
    this._start = null;
    this._pinchDist0 = 0;
    this._pinchDistSmooth = 0;
    this._factor = 1;
    if (done && !silent) {
      this.opts.onEnd?.(done, finishedFactor);
    }
  }
}
