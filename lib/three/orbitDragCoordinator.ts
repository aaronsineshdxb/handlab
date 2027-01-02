export interface OrbitLockControls {
  enabled: boolean;
}

export interface OrbitDragEventTarget {
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ): void;
  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | EventListenerOptions,
  ): void;
}

export interface OrbitDragCoordinatorOptions {
  canvas: OrbitDragEventTarget;
  win?: OrbitDragEventTarget;
  controls: OrbitLockControls | null;
  /**
   * Invoked on primary-button (`button === 0`) canvas `pointerdown` in the
   * capture phase, before `OrbitControls` handles the event.
   * Return `true` when the press grabbed a solid or vertex so camera orbit is
   * locked for the duration of the drag.
   */
  onPrimaryPointerDown: (e: PointerEvent) => boolean;
  /** Invoked on primary-button `pointerup`. */
  onPointerUp: (e: PointerEvent) => void;
  /**
   * Optional handler invoked on `pointercancel` or window `blur` while a
   * primary press or drag lock is active, so the engine can abort the drag
   * without treating it as a quick-tap placement.
   */
  onPointerCancel?: () => void;
  /**
   * Returns `true` when an external lock (such as active WebXR presentation)
   * must keep `OrbitControls` disabled regardless of drag state.
   */
  isExternallyLocked?: () => boolean;
}

/**
 * Coordinates desktop pointer drags with Three.js `OrbitControls`.
 *
 * Intercepts canvas `pointerdown` in the capture phase so primary-button
 * solid/vertex grabs disable `OrbitControls` before it begins rotating, while
 * non-primary buttons (`button !== 0`) and empty-canvas left-drags pass
 * directly to `OrbitControls`. Restores `controls.enabled` on `pointerup`,
 * `pointercancel`, and window `blur` while respecting external locks.
 */
export class OrbitDragCoordinator {
  private readonly canvas: OrbitDragEventTarget;
  private readonly win: OrbitDragEventTarget;
  private readonly controls: OrbitLockControls | null;
  private readonly onPrimaryPointerDown: (e: PointerEvent) => boolean;
  private readonly onPointerUp: (e: PointerEvent) => void;
  private readonly onPointerCancel?: () => void;
  private readonly isExternallyLocked?: () => boolean;

  private dragLocked = false;
  private primaryDown = false;
  private disposed = false;

  constructor(opts: OrbitDragCoordinatorOptions) {
    this.canvas = opts.canvas;
    this.win = opts.win ?? window;
    this.controls = opts.controls;
    this.onPrimaryPointerDown = opts.onPrimaryPointerDown;
    this.onPointerUp = opts.onPointerUp;
    this.onPointerCancel = opts.onPointerCancel;
    this.isExternallyLocked = opts.isExternallyLocked;

    this.canvas.addEventListener("pointerdown", this.handlePointerDown, true);
    this.canvas.addEventListener("pointercancel", this.handlePointerCancel);
    this.win.addEventListener("pointerup", this.handlePointerUp);
    this.win.addEventListener("pointercancel", this.handlePointerCancel);
    this.win.addEventListener("blur", this.handleBlur);
  }

  get isDragLocked(): boolean {
    return this.dragLocked;
  }

  syncControlsEnabled(): void {
    if (!this.controls) return;
    const externallyLocked = Boolean(this.isExternallyLocked?.());
    this.controls.enabled = !this.dragLocked && !externallyLocked;
  }

  releaseDragLock(): void {
    this.dragLocked = false;
    this.primaryDown = false;
    this.syncControlsEnabled();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.dragLocked = false;
    this.primaryDown = false;
    this.canvas.removeEventListener(
      "pointerdown",
      this.handlePointerDown,
      true,
    );
    this.canvas.removeEventListener("pointercancel", this.handlePointerCancel);
    this.win.removeEventListener("pointerup", this.handlePointerUp);
    this.win.removeEventListener("pointercancel", this.handlePointerCancel);
    this.win.removeEventListener("blur", this.handleBlur);
  }

  private handlePointerDown = (ev: Event): void => {
    if (this.disposed) return;
    if (this.isExternallyLocked?.()) {
      this.syncControlsEnabled();
      return;
    }
    const e = ev as PointerEvent;
    if (e.button !== 0) return;

    this.primaryDown = true;
    const grabbed = this.onPrimaryPointerDown(e);
    this.dragLocked = grabbed;
    this.syncControlsEnabled();
  };

  private handlePointerUp = (ev: Event): void => {
    if (this.disposed) return;
    const e = ev as PointerEvent;
    if (typeof e.button === "number" && e.button !== 0) return;

    this.primaryDown = false;
    this.onPointerUp(e);
    if (this.dragLocked) {
      this.dragLocked = false;
      this.syncControlsEnabled();
    }
  };

  private handlePointerCancel = (): void => {
    if (this.disposed) return;
    if (!this.dragLocked && !this.primaryDown) return;

    this.primaryDown = false;
    this.dragLocked = false;
    this.onPointerCancel?.();
    this.syncControlsEnabled();
  };

  private handleBlur = (): void => {
    this.handlePointerCancel();
  };
}
