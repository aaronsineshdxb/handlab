/**
 * Webcam acquisition shared by the WebGL engine and the fallback engine.
 *
 * getUserMedia is the one request here whose result can outlive the caller's
 * interest in it: the permission prompt has no timeout of its own, so a
 * stream can land long after the engine gave up on it (the 30 s limit,
 * Cancel, unmount). A stream nobody consumes keeps the camera LED on for the
 * life of the page, so this resolves only to a caller that still wants the
 * stream, and stops every other one the moment it arrives.
 */

export const CAMERA_TIMEOUT_MS = 30000;

/**
 * Requests the camera. `isWanted` is read when the stream arrives, not when
 * it is requested: false means the engine cancelled or was disposed while
 * the prompt was open. The promise rejects on denial, on timeout, and when a
 * stream arrives that is no longer wanted.
 */
export function acquireCamera(
  constraints: MediaStreamConstraints,
  isWanted: () => boolean,
  timeoutMs = CAMERA_TIMEOUT_MS,
): Promise<MediaStream> {
  const request = new Promise<MediaStream>((resolve, reject) => {
    const media = navigator.mediaDevices;
    if (!media?.getUserMedia) {
      reject(
        new Error("camera unavailable — this page needs HTTPS or localhost"),
      );
      return;
    }
    let settled = false;
    const timer = setTimeout(() => {
      settled = true;
      reject(new Error(`camera timed out after ${timeoutMs / 1000}s`));
    }, timeoutMs);
    media.getUserMedia(constraints).then(
      (stream) => {
        clearTimeout(timer);
        if (settled || !isWanted()) {
          // Late or abandoned: nothing will ever consume this stream.
          stream.getTracks().forEach((t) => t.stop());
          if (!settled) {
            settled = true;
            reject(new Error("camera request was cancelled"));
          }
          return;
        }
        settled = true;
        resolve(stream);
      },
      (err: unknown) => {
        clearTimeout(timer);
        settled = true;
        reject(err instanceof Error ? err : new Error(String(err)));
      },
    );
  });
  // A cancelled request rejects after its caller may have stopped listening
  // (the engines return early on cancel); that must not surface as an
  // unhandled rejection.
  request.catch(() => {});
  return request;
}
