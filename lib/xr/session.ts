/**
 * WebXR session helpers for the isolated `/vr` page.
 * Desktop `/` lab is untouched — this module never imports MediaPipe.
 */

/** HTTPS (or localhost) is required for immersive-vr. */
export function needsHTTPS(): boolean {
  if (typeof window === "undefined") return false;
  const { protocol, hostname } = window.location;
  const local = hostname === "localhost" || hostname === "127.0.0.1";
  return protocol !== "https:" && !local;
}

export function xrApiPresent(): boolean {
  return (
    typeof navigator !== "undefined" &&
    "xr" in navigator &&
    !!(navigator as Navigator & { xr?: unknown }).xr
  );
}

export async function isVRSupported(): Promise<boolean> {
  try {
    const nav = navigator as Navigator & {
      xr?: { isSessionSupported(mode: string): Promise<boolean> };
    };
    if (!nav.xr?.isSessionSupported) return false;
    return await nav.xr.isSessionSupported("immersive-vr");
  } catch {
    return false;
  }
}

export function supportHint(supported?: boolean | null): string {
  if (typeof window === "undefined") return "Checking headset…";
  if (needsHTTPS()) {
    return "VR needs HTTPS — open the deployed HTTPS URL. Desktop orbit preview is active.";
  }
  if (!xrApiPresent() || supported === false) {
    return "No VR headset detected. Desktop orbit preview is active.";
  }
  if (supported === true) {
    return "VR headset ready.";
  }
  return "Checking headset…";
}

export async function requestVRSession(): Promise<XRSession> {
  const nav = navigator as Navigator & {
    xr?: {
      requestSession(
        mode: string,
        opts?: { optionalFeatures?: string[]; requiredFeatures?: string[] },
      ): Promise<XRSession>;
    };
  };
  if (!nav.xr?.requestSession) throw new Error("WebXR unavailable");
  return nav.xr.requestSession("immersive-vr", {
    optionalFeatures: [
      "local-floor",
      "bounded-floor",
      "hand-tracking",
      "layers",
    ],
  });
}
