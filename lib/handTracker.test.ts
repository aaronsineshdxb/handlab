import { afterEach, describe, expect, it } from "vitest";
import { createWorkerTracker, resultTransfer } from "./handTracker";

/**
 * Regression: the detector worker posts its result with a transfer list.
 * Transferring the Float32Array *views* (not their buffers) throws
 * DataCloneError on the first frame with a detected hand — results never
 * reached the main thread and tracking dead-locked (bmpInFlight stuck).
 * structuredClone enforces the same transferable contract as postMessage.
 */

type ResultMsg = {
  type: "result";
  ts: number;
  detectMs: number;
  hands: Float32Array[];
  handed: string[];
};

const packedHand = (seed: number): Float32Array => {
  const f = new Float32Array(21 * 3);
  for (let i = 0; i < f.length; i++) f[i] = seed + i * 0.01;
  return f;
};

const postable = (msg: ResultMsg, transfer: Transferable[]): void => {
  // Throws DataCloneError exactly like DedicatedWorkerGlobalScope.postMessage
  // when any transfer entry is not an ArrayBuffer.
  structuredClone(msg, { transfer });
};

describe("hand tracker result transfer list", () => {
  it("hands with a detected hand post cleanly (buffers, not views)", () => {
    const hands = [packedHand(1), packedHand(2)];
    const msg: ResultMsg = {
      type: "result",
      ts: 123,
      detectMs: 45,
      hands,
      handed: ["Left", "Right"],
    };
    const transfer = resultTransfer(hands);
    expect(transfer).toHaveLength(2);
    for (const t of transfer) expect(t).toBeInstanceOf(ArrayBuffer);
    expect(() => postable(msg, transfer)).not.toThrow();
  });

  it("empty hands post cleanly", () => {
    const msg: ResultMsg = {
      type: "result",
      ts: 1,
      detectMs: 2,
      hands: [],
      handed: [],
    };
    expect(() => postable(msg, resultTransfer(msg.hands))).not.toThrow();
  });

  it("transferred landmarks survive with their values (zero-copy move)", () => {
    const hands = [packedHand(7)];
    const transfer = resultTransfer(hands);
    const clone = structuredClone(
      {
        type: "result",
        ts: 1,
        detectMs: 1,
        hands,
        handed: ["Right"],
      } satisfies ResultMsg,
      { transfer },
    ) as ResultMsg;
    expect(clone.hands).toHaveLength(1);
    expect(clone.hands[0].length).toBe(63);
    expect(clone.hands[0][0]).toBeCloseTo(7);
    expect(clone.hands[0][62]).toBeCloseTo(7 + 62 * 0.01);
    // the worker's own copy is detached after the move
    expect(hands[0].byteLength).toBe(0);
  });

  it("the old bug — posting the views — really throws (negative control)", () => {
    const hands = [packedHand(3)];
    const msg: ResultMsg = {
      type: "result",
      ts: 1,
      detectMs: 1,
      hands,
      handed: ["Right"],
    };
    // Chromium words it "…does not have a transferable type."; Node's
    // structuredClone says "Found invalid value in transferList." — either
    // way the views-form must throw.
    expect(() => postable(msg, hands as unknown as Transferable[])).toThrow();
  });
});

// ---- worker error-path semantics (FakeWorker, same pattern as the depth
// provider tests): startup failures reject start(); post-init failures must
// reset flow control via the error callback instead of wedging bmpInFlight.

type WorkerMsg = { data: unknown };

class FakeWorker {
  static last: FakeWorker | null = null;
  onmessage: ((e: WorkerMsg) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessageerror: (() => void) | null = null;
  posted: unknown[] = [];
  terminated = false;
  constructor(public url: string | URL) {
    FakeWorker.last = this;
  }
  postMessage(m: unknown): void {
    this.posted.push(m);
  }
  terminate(): void {
    this.terminated = true;
  }
}

describe("hand tracker worker error paths", () => {
  const prevWorker = (globalThis as { Worker?: unknown }).Worker;

  afterEach(() => {
    (globalThis as { Worker?: unknown }).Worker = prevWorker;
    FakeWorker.last = null;
  });

  const make = () => {
    (globalThis as { Worker?: unknown }).Worker =
      FakeWorker as unknown as typeof Worker;
    const tracker =
      createWorkerTracker() as unknown as import("./handTracker").HandTracker & {
        onResult: (cb: (r: unknown) => void) => void;
        onError: (cb: () => void) => void;
      };
    if (!tracker || !FakeWorker.last)
      throw new Error("worker tracker unavailable");
    return { tracker, worker: FakeWorker.last };
  };

  it("startup failure rejects start() and leaves flow control alone", async () => {
    const { tracker, worker } = make();
    let errCb = 0;
    tracker.onError(() => errCb++);
    const start = tracker.start("/wasm", "/models/hand_landmarker.task");
    const rejection = expect(start).rejects.toThrow(
      "worker script failed to load",
    );
    worker.onerror?.();
    await rejection;
    expect(errCb).toBe(0);
    tracker.dispose();
  });

  it("post-init worker error fires onError so bmpInFlight resets", () => {
    const { tracker, worker } = make();
    let errCb = 0;
    tracker.onError(() => errCb++);
    worker.onerror?.();
    expect(errCb).toBe(1);
    tracker.dispose();
  });

  it("onmessageerror fires onError (undecodable result message)", () => {
    const { tracker, worker } = make();
    let errCb = 0;
    tracker.onError(() => errCb++);
    worker.onmessageerror?.();
    expect(errCb).toBe(1);
    tracker.dispose();
  });

  it("detectError message fires onError", () => {
    const { tracker, worker } = make();
    let errCb = 0;
    tracker.onError(() => errCb++);
    worker.onmessage?.({ data: { type: "detectError", msg: "boom" } });
    expect(errCb).toBe(1);
    tracker.dispose();
  });
});
