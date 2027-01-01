export interface MappedClassroomError {
  title: string;
  message: string;
  recovery?: string;
  status?: number;
  /** True when polling should stop permanently (e.g. HTTP 404 or 401). */
  stopPolling: boolean;
}

function readErrorStatus(err: unknown): number | undefined {
  if (err && typeof err === "object" && "status" in err) {
    const s = (err as { status?: unknown }).status;
    if (typeof s === "number" && Number.isFinite(s)) return s;
  }
  return undefined;
}

/** Map classroom HTTP/network errors for `/teacher`. */
export function mapClassroomError(err: unknown): MappedClassroomError {
  const status = readErrorStatus(err);
  if (status === 404) {
    return {
      title: "Class session ended",
      message: "This class session is no longer active on the server.",
      recovery: "Start a new class to get a fresh code.",
      status,
      stopPolling: true,
    };
  }
  if (status === 401) {
    return {
      title: "Session expired",
      message: "This teacher desk is no longer authorized for that class.",
      recovery: "Start a new class to reconnect.",
      status,
      stopPolling: true,
    };
  }
  if (status === 403) {
    return {
      title: "Passcode rejected",
      message: "The host passcode wasn't accepted.",
      recovery: "Check the server terminal or HANDLAB_HOST_SECRET and retry.",
      status,
      stopPolling: false,
    };
  }
  if (status === 429) {
    return {
      title: "Too many requests",
      message: "Too many requests — wait a moment and try again.",
      status,
      stopPolling: false,
    };
  }
  if (status !== undefined && status >= 500) {
    return {
      title: "Server error",
      message: "The classroom server hit an error.",
      recovery: "Keep this page open to retry automatically.",
      status,
      stopPolling: false,
    };
  }
  // Any other refusal (e.g. a lesson that failed validation) explains itself.
  if (status !== undefined && err instanceof Error) {
    return {
      title: "Request refused",
      message: err.message,
      status,
      stopPolling: false,
    };
  }
  return {
    title: "Connection interrupted",
    message: "Couldn't reach the classroom server.",
    recovery: "Check that the server is running; it will retry automatically.",
    status,
    stopPolling: false,
  };
}
