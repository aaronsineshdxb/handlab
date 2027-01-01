import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MODEL_URL,
  SIMD_PROBE,
  handAssetUrls,
  prefetchHandAssets,
  resetGzProbe,
  resetHandAssetPrefetch,
} from "./handAssets";

const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

function makeStreamingResponse(
  ok: boolean,
  chunks: Uint8Array[] = [new Uint8Array([1, 2, 3])],
) {
  let index = 0;
  const read = vi.fn(() => {
    if (index < chunks.length) {
      return Promise.resolve({ done: false, value: chunks[index++] });
    }
    return Promise.resolve({ done: true, value: undefined });
  });
  const releaseLock = vi.fn();
  const getReader = vi.fn(() => ({ read, releaseLock }));
  const arrayBuffer = vi.fn(() => Promise.resolve(new ArrayBuffer(0)));
  return {
    response: {
      ok,
      body: { getReader },
      arrayBuffer,
    },
    getReader,
    read,
    releaseLock,
    arrayBuffer,
  };
}

function stubEligibleNavigator(
  connection?: { saveData?: boolean; effectiveType?: string } | undefined,
) {
  const nav: Record<string, unknown> = {
    mediaDevices: { getUserMedia: vi.fn() },
  };
  if (connection !== undefined) {
    nav.connection = connection;
  }
  vi.stubGlobal("navigator", nav);
}

describe("hand asset prefetch", () => {
  beforeEach(() => {
    resetGzProbe();
    resetHandAssetPrefetch();
    stubEligibleNavigator();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("probe bytes are a valid SIMD module (guards against typos)", () => {
    expect(WebAssembly.validate(SIMD_PROBE)).toBe(true);
  });

  it("picks the simd variant when SIMD is supported", () => {
    const urls = handAssetUrls(true);
    expect(urls[0]).toBe("/wasm/vision_wasm_internal.js");
    expect(urls[1]).toBe("/wasm/vision_wasm_internal.wasm");
    expect(urls[2]).toBe(MODEL_URL);
    expect(JSON.stringify(urls)).not.toContain("nosimd");
  });

  it("picks the nosimd variant otherwise", () => {
    const urls = handAssetUrls(false);
    expect(urls[0]).toBe("/wasm/vision_wasm_nosimd_internal.js");
    expect(urls[1]).toBe("/wasm/vision_wasm_nosimd_internal.wasm");
    expect(urls[2]).toBe(MODEL_URL);
  });

  it("fetches exactly the chosen variant's files and drains streams without arrayBuffer()", async () => {
    const fetched: string[] = [];
    const spies: ReturnType<typeof makeStreamingResponse>[] = [];
    prefetchHandAssets(((url: string, init?: { method?: string }) => {
      // the /gz/ availability probe is a HEAD, not an asset fetch
      if (init?.method === "HEAD") {
        return Promise.resolve({ ok: false });
      }
      fetched.push(url);
      const mock = makeStreamingResponse(true, [
        new Uint8Array([1, 2]),
        new Uint8Array([3, 4]),
      ]);
      spies.push(mock);
      return Promise.resolve(mock.response);
    }) as unknown as typeof fetch);
    await flush();
    expect(fetched).toEqual(handAssetUrls(WebAssembly.validate(SIMD_PROBE)));
    expect(spies).toHaveLength(3);
    for (const spy of spies) {
      expect(spy.getReader).toHaveBeenCalledTimes(1);
      expect(spy.read).toHaveBeenCalledTimes(3);
      expect(spy.releaseLock).toHaveBeenCalledTimes(1);
      expect(spy.arrayBuffer).not.toHaveBeenCalled();
    }
  });

  it("fetches precompressed variants when the /gz/ siblings exist", async () => {
    const fetched: string[] = [];
    prefetchHandAssets(((url: string, init?: { method?: string }) => {
      if (init?.method === "HEAD") {
        return Promise.resolve({ ok: true });
      }
      fetched.push(url);
      return Promise.resolve(makeStreamingResponse(true).response);
    }) as unknown as typeof fetch);
    await flush();
    expect(fetched).toEqual(
      handAssetUrls(WebAssembly.validate(SIMD_PROBE), true),
    );
    expect(JSON.stringify(fetched)).toContain("/wasm/gz/");
  });

  it("asks to run within a few seconds even if the browser is never idle", () => {
    const ric = vi.fn();
    vi.stubGlobal("window", { requestIdleCallback: ric });
    prefetchHandAssets((() =>
      Promise.resolve({ ok: false })) as unknown as typeof fetch);
    expect(ric).toHaveBeenCalledTimes(1);
    expect(ric.mock.calls[0]![1]).toEqual({ timeout: 3000 });
  });

  it("is idempotent per session until resetHandAssetPrefetch() is called", async () => {
    const fetched: string[] = [];
    const fetchMock = vi.fn((url: string, init?: { method?: string }) => {
      if (init?.method === "HEAD") return Promise.resolve({ ok: true });
      fetched.push(url);
      return Promise.resolve(makeStreamingResponse(true).response);
    }) as unknown as typeof fetch;

    prefetchHandAssets(fetchMock);
    prefetchHandAssets(fetchMock);
    prefetchHandAssets(fetchMock);
    await flush();
    expect(fetched).toHaveLength(3);

    resetHandAssetPrefetch();
    prefetchHandAssets(fetchMock);
    await flush();
    expect(fetched).toHaveLength(6);
  });

  it("skips fetches when WebAssembly is unavailable", async () => {
    vi.stubGlobal("WebAssembly", undefined);
    const fetchMock = vi.fn();
    prefetchHandAssets(fetchMock as unknown as typeof fetch);
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("skips fetches when navigator.mediaDevices.getUserMedia is missing", async () => {
    vi.stubGlobal("navigator", {});
    const fetchMock = vi.fn();
    prefetchHandAssets(fetchMock as unknown as typeof fetch);
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();

    vi.stubGlobal("navigator", { mediaDevices: {} });
    prefetchHandAssets(fetchMock as unknown as typeof fetch);
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("skips fetches when navigator.connection.saveData is true", async () => {
    stubEligibleNavigator({ saveData: true, effectiveType: "4g" });
    const fetchMock = vi.fn();
    prefetchHandAssets(fetchMock as unknown as typeof fetch);
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("skips fetches when navigator.connection.effectiveType is slow-2g or 2g", async () => {
    const fetchMock = vi.fn();
    stubEligibleNavigator({ saveData: false, effectiveType: "slow-2g" });
    prefetchHandAssets(fetchMock as unknown as typeof fetch);
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();

    stubEligibleNavigator({ saveData: false, effectiveType: "2g" });
    prefetchHandAssets(fetchMock as unknown as typeof fetch);
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("allows prefetch when navigator.connection is absent (Safari/Firefox) or 3g/4g", async () => {
    const fetched: string[] = [];
    const fetchMock = vi.fn((url: string, init?: { method?: string }) => {
      if (init?.method === "HEAD") return Promise.resolve({ ok: true });
      fetched.push(url);
      return Promise.resolve(makeStreamingResponse(true).response);
    }) as unknown as typeof fetch;

    // navigator.connection is absent by default in stubEligibleNavigator()
    prefetchHandAssets(fetchMock);
    await flush();
    expect(fetched).toHaveLength(3);

    resetHandAssetPrefetch();
    stubEligibleNavigator({ saveData: false, effectiveType: "4g" });
    prefetchHandAssets(fetchMock);
    await flush();
    expect(fetched).toHaveLength(6);
  });

  it("swallows stream read errors silently without unhandled rejections", async () => {
    const releaseLock = vi.fn();
    const fetchMock = vi.fn((_url: string, init?: { method?: string }) => {
      if (init?.method === "HEAD") return Promise.resolve({ ok: true });
      return Promise.resolve({
        ok: true,
        body: {
          getReader: () => ({
            read: () => Promise.reject(new Error("aborted")),
            releaseLock,
          }),
        },
      });
    }) as unknown as typeof fetch;

    prefetchHandAssets(fetchMock);
    await flush();
    expect(releaseLock).toHaveBeenCalledTimes(3);
  });
});
