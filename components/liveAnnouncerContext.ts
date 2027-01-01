"use client";

import { createContext, useContext } from "react";

export type AnnouncementPoliteness = "polite" | "assertive";

export interface StatusAnnouncer {
  announce: (message: string, politeness?: AnnouncementPoliteness) => void;
}

const NOOP_ANNOUNCER: StatusAnnouncer = {
  announce: () => {},
};

export const LiveAnnouncerContext =
  createContext<StatusAnnouncer>(NOOP_ANNOUNCER);

export function useStatusAnnouncer(): StatusAnnouncer {
  return useContext(LiveAnnouncerContext);
}
