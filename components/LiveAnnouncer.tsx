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

function joinAnnouncements(messages: string[]): string {
  let combined = "";
  for (const raw of messages) {
    const msg = raw.trim();
    if (!msg) continue;
    if (!combined) {
      combined = msg;
    } else if (/[.!?]$/.test(combined)) {
      combined = `${combined} ${msg}`;
    } else {
      combined = `${combined}. ${msg}`;
    }
  }
  return combined;
}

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
  const politePendingRef = useRef<string | null>(null);
  const assertiveQueueRef = useRef<string[]>([]);

  useEffect(() => {
    return () => {
      if (politeTimerRef.current !== null) clearTimeout(politeTimerRef.current);
      if (assertiveTimerRef.current !== null)
        clearTimeout(assertiveTimerRef.current);
      politePendingRef.current = null;
      assertiveQueueRef.current = [];
    };
  }, []);

  const announce = useCallback(
    (rawMessage: string, politeness: AnnouncementPoliteness = "polite") => {
      const message = rawMessage.trim();
      if (!message) return;

      if (politeness === "assertive") {
        const queue = assertiveQueueRef.current;
        if (queue[queue.length - 1] !== message) {
          queue.push(message);
        }
        if (assertiveTimerRef.current === null) {
          setAssertiveMessage("");
          assertiveTimerRef.current = setTimeout(() => {
            assertiveTimerRef.current = null;
            const next = joinAnnouncements(assertiveQueueRef.current);
            assertiveQueueRef.current = [];
            if (next) setAssertiveMessage(next);
          }, REQUEUE_DELAY_MS);
        }
        return;
      }

      politePendingRef.current = message;
      if (politeTimerRef.current === null) {
        setPoliteMessage("");
        politeTimerRef.current = setTimeout(() => {
          politeTimerRef.current = null;
          const next = politePendingRef.current;
          politePendingRef.current = null;
          if (next) setPoliteMessage(next);
        }, REQUEUE_DELAY_MS);
      }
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
