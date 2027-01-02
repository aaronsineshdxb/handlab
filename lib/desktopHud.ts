/** Dependency-free HUD helpers shared by HandLabEngine and HandLabFallbackEngine. */

export function setHudText<H extends { [K in keyof H]: HTMLElement }>(
  hud: H,
  cache: Record<string, string>,
  id: keyof H & string,
  txt: string,
): void {
  if (cache[id] !== txt) {
    cache[id] = txt;
    hud[id].textContent = txt;
  }
}

export function setHudCount(
  opts: {
    hud: { "t-count": HTMLElement };
    onAnnounce?: (msg: string, politeness?: "polite" | "assertive") => void;
    onScene?: () => void;
  },
  count: number,
  lastCount: number,
): number {
  opts.hud["t-count"].textContent = String(count);
  if (lastCount !== count) {
    opts.onAnnounce?.(
      `${count} ${count === 1 ? "object" : "objects"} placed`,
      "polite",
    );
  }
  opts.onScene?.();
  return count;
}

export function updateHudDepthMeter(
  hud: { "t-z": HTMLElement; depthi: HTMLElement },
  cache: Record<string, string>,
  z: number,
): void {
  const zStr = z.toFixed(1);
  setHudText(hud, cache, "t-z", zStr);
  const dw = (((z + 4) / 8) * 100).toFixed(1) + "%";
  if (cache.depthw !== dw) {
    cache.depthw = dw;
    hud.depthi.style.width = dw;
    hud.depthi.closest?.('[role="meter"]')?.setAttribute("aria-valuenow", zStr);
  }
}
