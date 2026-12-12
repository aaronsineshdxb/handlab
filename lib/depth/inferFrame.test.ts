import { afterEach, describe, expect, it } from "vitest";
import { inferDepth, type DepthEstimator } from "./inferFrame";

/**
 * workers/depth.worker.ts hands every frame to the transformers.js
 * depth-estimation pipeline, whose RawImage.read accepts
 * `RawImage | string | URL | Blob | HTMLCanvasElement | OffscreenCanvas`
 * (node_modules/@huggingface/transformers/src/utils/image.js). An ImageBitmap
 * throws "Unsupported input type: object" — the worker used to pass the
 * bitmap itself, so every inference failed and Depth AI never produced a map.
 * The model cannot load under vitest, so this fake enforces the same inputs.
 */
class FakeOffscreenCanvas {
  static last: FakeOffscreenCanvas | null = null;
  drawn: unknown = null;
  constructor(
    public width: number,
    public height: number,
  ) {
    FakeOffscreenCanvas.last = this;
  }
  getContext(kind: string): { drawImage: (src: unknown) => void } | null {
    return kind === "2d"
      ? {
          drawImage: (src) => {
            this.drawn = src;
          },
        }
      : null;
  }
}

type DepthOutput = Awaited<ReturnType<DepthEstimator>>;
const frame = { width: 192, height: 144 } as ImageBitmap;
const depth = (data: Float32Array | number[], dims = [3, 3]): DepthOutput => ({
  predicted_depth: { data, dims },
});
const strictEstimator =
  (out: DepthOutput) =>
  (input: unknown): Promise<DepthOutput> =>
    input instanceof FakeOffscreenCanvas
      ? Promise.resolve(out)
      : Promise.reject(
          new Error(`Unsupported input type: ${typeof input}`),
        );

const globals = globalThis as { OffscreenCanvas?: unknown };
const prevCanvas = globals.OffscreenCanvas;

afterEach(() => {
  globals.OffscreenCanvas = prevCanvas;
  FakeOffscreenCanvas.last = null;
});

describe("inferDepth", () => {
  it("hands the pipeline a canvas carrying the frame, not the ImageBitmap", async () => {
    globals.OffscreenCanvas = FakeOffscreenCanvas;
    const packed = await inferDepth(
      strictEstimator(depth([1, 2, 3, 4, 5, 6, 7, 8, 9])),
      frame,
    );
    expect(FakeOffscreenCanvas.last).toMatchObject({
      width: 192,
      height: 144,
      drawn: frame,
    });
    expect(packed).toMatchObject({ w: 3, h: 3, median: 5 });
    expect(Array.from(packed.data)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it("copies a borrowed buffer into an owned, transferable Float32Array", async () => {
    globals.OffscreenCanvas = FakeOffscreenCanvas;
    const view = new Float32Array([9, 9, 1, 2, 3, 9, 9]).subarray(2, 5);
    const packed = await inferDepth(
      strictEstimator(depth(view, [3, 1])),
      frame,
    );
    expect(Array.from(packed.data)).toEqual([1, 2, 3]);
    expect(packed.data.byteOffset).toBe(0);
    expect(packed.data.byteLength).toBe(packed.data.buffer.byteLength);
  });

  it("fails loudly when the canvas has no 2d context", async () => {
    globals.OffscreenCanvas = class {
      getContext(): null {
        return null;
      }
    };
    await expect(
      inferDepth(strictEstimator(depth([1])), frame),
    ).rejects.toThrow("no 2d context");
  });
});
