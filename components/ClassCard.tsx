"use client";

import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import type { Lesson } from "../lib/lessons/types";
import {
  clearJoinState,
  getStudentId,
  joinClass,
  loadJoinState,
  saveJoinState,
  type JoinState,
} from "../lib/classroom/client";
import { CODE_LENGTH } from "../lib/classroom/constants";
import { useFocusTransition } from "../lib/useFocusTransition";

export interface ClassCardProps {
  /** Currently persisted join state (null when not in a class). */
  classState: JoinState | null;
  /** Joined (or re-joined) with the assigned lesson, if one is set. */
  onJoined: (state: JoinState, lesson: Lesson | null) => void;
  /** Left the class. */
  onLeft: () => void;
}

/**
 * Student join card in the Lessons drawer: enter the teacher's code, get the
 * assigned lesson injected into the lab, and keep the join state across
 * reloads (re-joining on mount refreshes presence + any reassignment).
 */
export default function ClassCard({ classState, onJoined, onLeft }: ClassCardProps) {
  const [name, setName] = useState(classState?.name ?? "");
  const [code, setCode] = useState(classState?.code ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Set by Leave: a re-join that is still in flight must not undo it.
  const leftRef = useRef(false);
  const cardRef = useRef<HTMLElement>(null);
  const leaveBtnRef = useRef<HTMLButtonElement>(null);
  const codeInputRef = useRef<HTMLInputElement>(null);
  const requestFocus = useFocusTransition();

  const doJoin = async (joinCode: string, joinName: string): Promise<Lesson | null> => {
    const res = await joinClass(joinCode, joinName);
    const state: JoinState = {
      code: joinCode,
      studentId: res.studentId || getStudentId(),
      name: res.name,
      lessonId: res.lesson?.id ?? "",
    };
    saveJoinState(state);
    requestFocus(leaveBtnRef);
    onJoined(state, res.lesson);
    return res.lesson;
  };

  // Silent re-join on mount: refreshes presence and re-fetches the assigned
  // lesson (which may have been re-assigned, and isn't persisted locally).
  // The card lives in the Lessons drawer, so "mount" means every drawer open;
  // the lab only restarts the lesson when the assignment actually changed.
  useEffect(() => {
    const existing = loadJoinState();
    if (!existing) return;
    let cancelled = false;
    void joinClass(existing.code, existing.name)
      .then((res) => {
        if (cancelled || leftRef.current) return;
        const state: JoinState = {
          ...existing,
          studentId: res.studentId || existing.studentId,
          lessonId: res.lesson?.id ?? existing.lessonId,
        };
        saveJoinState(state);
        onJoined(state, res.lesson);
      })
      .catch((err: unknown) => {
        if (cancelled || leftRef.current) return;
        // 404 (no such live class) and 410 (closed) are definitive: drop the
        // saved join so the form comes back. The form is the only place this
        // message shows, and it is hidden while a join is saved — so an
        // ended class used to leave a dead "class" card and no explanation.
        const status = (err as { status?: unknown } | null)?.status;
        if (status === 404 || status === 410) {
          if (cardRef.current?.contains(document.activeElement)) {
            requestFocus(codeInputRef);
          }
          clearJoinState();
          onLeft();
          setError("class ended — ask your teacher for a new code");
        } else {
          setError("couldn't reach the class — check your connection");
        }
      });
    return () => {
      cancelled = true;
    };
    // Run once on mount; onJoined identity is stable via useCallback.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleJoin = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    leftRef.current = false;
    try {
      await doJoin(code.trim().toUpperCase(), name.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : "could not join");
    } finally {
      setBusy(false);
    }
  };

  // The inputs are not in a <form>, so Enter would otherwise do nothing.
  const submitOnEnter = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key !== "Enter" || busy) return;
    if (code.trim().length >= CODE_LENGTH && name.trim().length > 0) {
      void handleJoin();
    }
  };

  const leave = (): void => {
    leftRef.current = true;
    requestFocus(codeInputRef);
    clearJoinState();
    onLeft();
  };

  if (classState) {
    return (
      <section ref={cardRef} className="class-card class-card--joined" aria-label="Class">
        <span className="class-card__label">class</span>
        <b className="class-card__code">{classState.code}</b>
        <span className="class-card__name">{classState.name}</span>
        <button ref={leaveBtnRef} type="button" className="btn ghost" onClick={leave}>
          Leave
        </button>
        {error && (
          <p className="class-card__error" role="alert">
            {error}
          </p>
        )}
      </section>
    );
  }

  return (
    <section ref={cardRef} className="class-card" aria-label="Join a class">
      <span className="class-card__label">Join your teacher&apos;s class</span>
      <div className="class-card__row">
        <input
          ref={codeInputRef}
          className="class-card__input"
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase().slice(0, CODE_LENGTH))}
          onKeyDown={submitOnEnter}
          placeholder="CODE"
          aria-label="Class code"
          autoCapitalize="characters"
          spellCheck={false}
        />
        <input
          className="class-card__input class-card__input--name"
          value={name}
          onChange={(e) => setName(e.target.value.slice(0, 40))}
          onKeyDown={submitOnEnter}
          placeholder="Your name"
          aria-label="Your name"
        />
        <button
          type="button"
          className="btn"
          disabled={busy || code.trim().length < CODE_LENGTH || name.trim().length === 0}
          onClick={() => void handleJoin()}
        >
          Join
        </button>
      </div>
      {error && (
        <p className="class-card__error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
