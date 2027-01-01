/** Shared same-origin JSON POST helper for browser classroom endpoints. */
export async function postJson<T>(
  url: string,
  body: unknown,
  extraHeaders?: Record<string, string>,
): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...extraHeaders },
    body: JSON.stringify(body),
  });
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const message =
      data && typeof data === "object" && "error" in data
        ? String((data as { error: unknown }).error)
        : `request failed (${res.status})`;
    // Status attached so callers can tell a definitive answer (404 unknown,
    // 410 ended) from a network blip.
    throw Object.assign(new Error(message), { status: res.status });
  }
  return data as T;
}
