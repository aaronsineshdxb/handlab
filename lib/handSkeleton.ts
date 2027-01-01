/**
 * Shared hand skeleton preview renderer for both the WebGL engine and the
 * 2D fallback engine.
 *
 * Lives outside lib/engine.ts so the 2D fallback engine and unit tests stay
 * completely decoupled from Three.js.
 */
import type { NormalizedLandmark } from "@mediapipe/tasks-vision";
import { sceneThemeNow } from "./theme";

/** 21-edge MediaPipe hand landmark skeleton topology. */
export const HAND_EDGES: readonly (readonly [number, number])[] = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 4],
  [0, 5],
  [5, 6],
  [6, 7],
  [7, 8],
  [5, 9],
  [9, 10],
  [10, 11],
  [11, 12],
  [9, 13],
  [13, 14],
  [14, 15],
  [15, 16],
  [13, 17],
  [17, 18],
  [18, 19],
  [19, 20],
  [0, 17],
];

export interface CoverProjection {
  mapX: (nx: number) => number;
  mapY: (ny: number) => number;
}

/**
 * Reproduce CSS `object-fit: cover` + `scaleX(-1)` mirror on the preview
 * canvas so skeleton landmarks land directly on the mirrored video feed.
 * A 640x480 stream in a ~16:9 preview box crops top/bottom; naive
 * `(1 - x) * W` / `y * H` drifts vertically.
 */
export function createMirroredCoverProjection(
  canvasW: number,
  canvasH: number,
  videoW: number,
  videoH: number,
): CoverProjection {
  if (videoW > 0 && videoH > 0) {
    const s = Math.max(canvasW / videoW, canvasH / videoH);
    const cropX = (videoW * s - canvasW) / 2;
    const cropY = (videoH * s - canvasH) / 2;
    return {
      mapX: (nx: number): number => canvasW - (nx * videoW * s - cropX),
      mapY: (ny: number): number => ny * videoH * s - cropY,
    };
  }
  return {
    mapX: (nx: number): number => (1 - nx) * canvasW,
    mapY: (ny: number): number => ny * canvasH,
  };
}

/**
 * Numeric FNV-1a hash of quantized landmark coordinates (~2px on a 248x140
 * preview) plus pinch state. Skips redundant canvas redraws with zero string
 * allocations.
 */
export function hashHandLandmarks(
  all: NormalizedLandmark[][] | undefined,
  pinched: boolean,
): number {
  let h = pinched ? 0x811c9dc5 : 0x01000193;
  if (all) {
    for (let hi = 0; hi < all.length; hi++) {
      const lm = all[hi];
      h = Math.imul(h ^ (hi + 1), 0x01000193);
      for (let i = 0; i < lm.length; i++) {
        const p = lm[i];
        const qx = (p.x * 124 + 0.5) | 0;
        const qy = (p.y * 70 + 0.5) | 0;
        h = Math.imul(h ^ ((qx << 10) ^ qy), 0x01000193);
      }
    }
  }
  return h;
}

export function drawHandSkeleton(
  g: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  video: HTMLVideoElement,
  all: NormalizedLandmark[][] | undefined,
  pinched: boolean,
  W: number,
  H: number,
  accentNum: number = sceneThemeNow().cursor,
): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const needW = Math.max(1, Math.round(W * dpr));
  const needH = Math.max(1, Math.round(H * dpr));
  if (canvas.width !== needW || canvas.height !== needH) {
    canvas.width = needW;
    canvas.height = needH;
  }
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  const vw = video.videoWidth || 0;
  const vh = video.videoHeight || 0;
  const { mapX, mapY } = createMirroredCoverProjection(W, H, vw, vh);
  const ar = (accentNum >> 16) & 255;
  const ag = (accentNum >> 8) & 255;
  const ab = accentNum & 255;
  const accentStroke = `rgba(${ar},${ag},${ab},.92)`;
  const accentJoint = `rgb(${Math.min(255, ar + 45)},${Math.min(255, ag + 45)},${Math.min(255, ab + 45)})`;
  (all || []).forEach((lm) => {
    g.strokeStyle = pinched ? "rgba(61,220,132,.95)" : accentStroke;
    g.lineWidth = 1.4;
    g.beginPath();
    HAND_EDGES.forEach(([a, b]) => {
      g.moveTo(mapX(lm[a].x), mapY(lm[a].y));
      g.lineTo(mapX(lm[b].x), mapY(lm[b].y));
    });
    g.stroke();
    g.fillStyle = pinched ? "#3ddc84" : accentJoint;
    lm.forEach((p, i) => {
      if (i === 0 || i === 4 || i === 8 || i === 12 || i === 16 || i === 20) {
        g.beginPath();
        g.arc(mapX(p.x), mapY(p.y), i === 8 || i === 4 ? 3.2 : 2.2, 0, 7);
        g.fill();
      }
    });
  });
}

export interface HandSkeletonRendererOpts {
  canvas: HTMLCanvasElement;
  video: HTMLVideoElement;
  /** Cache CSS dimensions via ResizeObserver (used by WebGL engine). */
  observeResize?: boolean;
  /** Skip redraws when the quantized FNV-1a landmark hash is unchanged. */
  hashSkip?: boolean;
  /** Defer redraws onto a separate requestAnimationFrame. */
  defer?: boolean;
  /** Accent color provider (defaults to sceneThemeNow().cursor). */
  getAccentColor?: () => number;
}

export class HandSkeletonRenderer {
  private opts: HandSkeletonRendererOpts;
  private ctx: CanvasRenderingContext2D | null;
  private ro: ResizeObserver | null = null;
  private w: number;
  private h: number;
  private raf = 0;
  private lastHands: NormalizedLandmark[][] = [];
  private getPinched: () => boolean = () => false;
  private lastHash = 0;
  private disposed = false;

  constructor(opts: HandSkeletonRendererOpts) {
    this.opts = opts;
    this.ctx = opts.canvas.getContext("2d");
    this.w = opts.canvas.clientWidth || 248;
    this.h = opts.canvas.clientHeight || 140;
    if (opts.observeResize && typeof ResizeObserver !== "undefined") {
      this.ro = new ResizeObserver((entries) => {
        const cr = entries[0]?.contentRect;
        if (cr && cr.width > 0 && cr.height > 0) {
          this.w = cr.width;
          this.h = cr.height;
        }
      });
      this.ro.observe(opts.canvas);
    }
  }

  /**
   * Schedule a skeleton redraw. When `defer` is true, coalesces onto a
   * separate rAF so detection and 2D preview stay on different frames.
   * When `defer` is false, draws synchronously.
   */
  queue(hands: NormalizedLandmark[][], getPinched: () => boolean): void {
    if (this.disposed) return;
    if (!this.opts.defer) {
      this.draw(hands, getPinched());
      return;
    }
    this.lastHands = hands;
    this.getPinched = getPinched;
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      if (this.disposed) return;
      this.draw(this.lastHands, this.getPinched());
    });
  }

  draw(all: NormalizedLandmark[][] | undefined, pinched = false): void {
    if (!this.ctx || this.disposed) return;
    const accent = this.opts.getAccentColor
      ? this.opts.getAccentColor()
      : undefined;
    if (this.opts.hashSkip) {
      let h = hashHandLandmarks(all, pinched);
      if (accent !== undefined) {
        h = Math.imul(h ^ accent, 0x01000193);
      }
      if (h === this.lastHash) return;
      this.lastHash = h;
    }
    const W = this.opts.observeResize
      ? this.w || 248
      : this.opts.canvas.clientWidth || 248;
    const H = this.opts.observeResize
      ? this.h || 140
      : this.opts.canvas.clientHeight || 140;
    drawHandSkeleton(
      this.ctx,
      this.opts.canvas,
      this.opts.video,
      all,
      pinched,
      W,
      H,
      accent ?? sceneThemeNow().cursor,
    );
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.ro?.disconnect();
    this.ro = null;
  }
}
