import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { acquireCamera } from "./camera";

type Deferred = {
  resolve: (s: MediaStream) => void;
  reject: (e: unknown) => void;
};

const fakeStream = (): MediaStream => {
  const stop = vi.fn();
  return { getTracks: () => [{ stop }] } as unknown as MediaStream;
};
const stops = (s: MediaStream): ReturnType<typeof vi.fn> =>
  (s.getTracks()[0] as unknown as { stop: ReturnType<typeof vi.fn> }).stop;

const stubCamera = (getUserMedia: () => Promise<MediaStream>): void => {
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
};
/** getUserMedia the test settles by hand, like an open permission prompt. */
const deferredCamera = (): {
  getUserMedia: () => Promise<MediaStream>;
  d: Deferred;
} => {
  const d = {} as Deferred;
  return {
    getUserMedia: () =>
      new Promise<MediaStream>((resolve, reject) => {
        d.resolve = resolve;
        d.reject = reject;
      }),
    d,
  };
};
const outcome = (p: Promise<MediaStream>): Promise<string> =>
  p.then(
    () => "resolved",
    (e: Error) => e.message,
  );
/** Lets the settled getUserMedia promise run its callbacks. */
const settle = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(0);
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("acquireCamera", () => {
  it("hands the stream to a caller that still wants it", async () => {
    const stream = fakeStream();
    stubCamera(() => Promise.resolve(stream));
    const got = await acquireCamera({ video: true }, () => true);
    expect(got).toBe(stream);
    expect(stops(stream)).not.toHaveBeenCalled();
  });

  it("times out, then stops the stream when the prompt is answered late", async () => {
    const { getUserMedia, d } = deferredCamera();
    stubCamera(getUserMedia);
    const result = outcome(acquireCamera({ video: true }, () => true, 1000));
    await vi.advanceTimersByTimeAsync(1000);
    expect(await result).toBe("camera timed out after 1s");
    // The user clicks Allow a minute later: the LED must not come on.
    const late = fakeStream();
    d.resolve(late);
    await settle();
    expect(stops(late)).toHaveBeenCalledTimes(1);
  });

  it("stops the stream and rejects when the request was cancelled while the prompt was open", async () => {
    const { getUserMedia, d } = deferredCamera();
    stubCamera(getUserMedia);
    const result = outcome(acquireCamera({ video: true }, () => false));
    const stream = fakeStream();
    d.resolve(stream);
    await settle();
    expect(stops(stream)).toHaveBeenCalledTimes(1);
    expect(await result).toBe("camera request was cancelled");
  });

  it("passes the browser's error through when access is denied", async () => {
    const denied = new Error("Permission denied");
    stubCamera(() => Promise.reject(denied));
    await expect(acquireCamera({ video: true }, () => true)).rejects.toBe(
      denied,
    );
  });

  it("explains an insecure origin instead of throwing on a missing API", async () => {
    vi.stubGlobal("navigator", {});
    await expect(acquireCamera({ video: true }, () => true)).rejects.toThrow(
      "HTTPS or localhost",
    );
  });
});
