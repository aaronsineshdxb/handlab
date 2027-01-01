"use client";

export type StatusBannerTone = "loading" | "info" | "error";

export interface StatusBannerAction {
  label: string;
  onClick: () => void;
  disabled?: boolean;
}

export interface StatusBannerProps {
  tone: StatusBannerTone;
  message: string;
  detail?: string;
  action?: StatusBannerAction;
  secondaryAction?: StatusBannerAction;
  onDismiss?: () => void;
  dismissLabel?: string;
  className?: string;
  id?: string;
}

/**
 * Shared inline status and error-recovery banner used across `/`, `/vr`, and
 * `/teacher`. Announces loading/info updates politely via `role="status"` and
 * actionable failures via `role="alert"`. Actionable errors never auto-dismiss.
 */
export default function StatusBanner({
  tone,
  message,
  detail,
  action,
  secondaryAction,
  onDismiss,
  dismissLabel = "Dismiss notification",
  className = "",
  id,
}: StatusBannerProps) {
  const isError = tone === "error";

  return (
    <div
      id={id}
      className={`sb sb--${tone}${className ? ` ${className}` : ""}`}
      role={isError ? "alert" : "status"}
      aria-live={isError ? "assertive" : "polite"}
      aria-atomic="true"
    >
      <span className="sb__icon" aria-hidden="true">
        {tone === "loading" ? (
          <span className="sb__spinner" />
        ) : (
          <svg
            width="16"
            height="16"
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
          >
            <circle cx="10" cy="10" r="7.5" />
            <path
              d={isError ? "M10 6.5v4.5M10 13.8h.01" : "M10 9v4.5M10 6.5h.01"}
            />
          </svg>
        )}
      </span>

      <span className="sb__body">
        <span className="sb__msg">{message}</span>
        {detail && <span className="sb__detail">{detail}</span>}
      </span>

      {(action || secondaryAction || onDismiss) && (
        <span className="sb__actions">
          {action && (
            <button
              type="button"
              className="sb__btn"
              disabled={action.disabled}
              onClick={action.onClick}
            >
              {action.label}
            </button>
          )}
          {secondaryAction && (
            <button
              type="button"
              className="sb__btn sb__btn--ghost"
              disabled={secondaryAction.disabled}
              onClick={secondaryAction.onClick}
            >
              {secondaryAction.label}
            </button>
          )}
          {onDismiss && (
            <button
              type="button"
              className="sb__dismiss"
              aria-label={dismissLabel}
              onClick={onDismiss}
            >
              ×
            </button>
          )}
        </span>
      )}
    </div>
  );
}
