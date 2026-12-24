"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

export type AnnouncementPoliteness = "polite" | "assertive";

export interface StatusAnnouncer {
  announce: (message: string, politeness?: AnnouncementPoliteness) => void;
}

const NOOP_ANNOUNCER: StatusAnnouncer = {
  announce: () => {},
};

const LiveAnnouncerContext = createContext<StatusAnnouncer>(NOOP_ANNOUNCER);

const REQUEUE_DELAY_MS = 30;

/**
 * Root-level live-region provider. Mounts one persistent polite region and one
 * persistent assertive region so assistive technologies reliably speak status
 * transitions and repeated errors without moving focus.
 */
export function LiveAnnouncerProvider({ children }: { children: ReactNode }) {
  const [politeMessage, setPoliteMessage] = useState("");
  const [assertiveMessage, setAssertiveMessage] = useState("");
  const politeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const assertiveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (politeTimerRef.current !== null) clearTimeout(politeTimerRef.current);
      if (assertiveTimerRef.current !== null)
        clearTimeout(assertiveTimerRef.current);
    };
  }, []);

  const announce = useCallback(
    (rawMessage: string, politeness: AnnouncementPoliteness = "polite") => {
      const message = rawMessage.trim();
      if (!message) return;

      if (politeness === "assertive") {
        if (assertiveTimerRef.current !== null) {
          clearTimeout(assertiveTimerRef.current);
        }
        setAssertiveMessage("");
        assertiveTimerRef.current = setTimeout(() => {
          assertiveTimerRef.current = null;
          setAssertiveMessage(message);
        }, REQUEUE_DELAY_MS);
        return;
      }

      if (politeTimerRef.current !== null) {
        clearTimeout(politeTimerRef.current);
      }
      setPoliteMessage("");
      politeTimerRef.current = setTimeout(() => {
        politeTimerRef.current = null;
        setPoliteMessage(message);
      }, REQUEUE_DELAY_MS);
    },
    [],
  );

  const value = useMemo<StatusAnnouncer>(() => ({ announce }), [announce]);

  return (
    <LiveAnnouncerContext.Provider value={value}>
      {children}
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
        data-live-announcer="polite"
      >
        {politeMessage}
      </div>
      <div
        role="alert"
        aria-live="assertive"
        aria-atomic="true"
        className="sr-only"
        data-live-announcer="assertive"
      >
        {assertiveMessage}
      </div>
    </LiveAnnouncerContext.Provider>
  );
}

export function useStatusAnnouncer(): StatusAnnouncer {
  return useContext(LiveAnnouncerContext);
}
