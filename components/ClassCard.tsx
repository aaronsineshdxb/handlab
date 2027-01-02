"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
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
import Button from "./bits/Button";
import FormField from "./bits/FormField";
import { useStatusAnnouncer } from "./LiveAnnouncer";

export interface ClassCardProps {
  /** Currently persisted join state (null when not in a class). */
  classState: JoinState | null;
  /** Optional class code prefilled from a deep link (?class=CODE). */
  initialCode?: string;
  /** Focus the name input on mount when arriving via a deep link. */
  autoFocusName?: boolean;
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
export default function ClassCard({
  classState,
  initialCode,
  autoFocusName = false,
  onJoined,
  onLeft,
}: ClassCardProps) {
  const errorId = useId();
  const formId = useId();
  const normalizedInitialCode = (initialCode ?? "")
    .trim()
    .toUpperCase()
    .slice(0, CODE_LENGTH);
  const [expanded, setExpanded] = useState(() =>
    Boolean(normalizedInitialCode),
  );
  const [name, setName] = useState(classState?.name ?? "");
  const [code, setCode] = useState(classState?.code ?? normalizedInitialCode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Set by Leave: a re-join that is still in flight must not undo it.
  const leftRef = useRef(false);
  const cardRef = useRef<HTMLElement>(null);
  const toggleBtnRef = useRef<HTMLButtonElement>(null);
  const leaveBtnRef = useRef<HTMLButtonElement>(null);
  const codeInputRef = useRef<HTMLInputElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const requestFocus = useFocusTransition();
  const { announce } = useStatusAnnouncer();

  useEffect(() => {
    if (normalizedInitialCode) {
      setExpanded(true);
    }
  }, [normalizedInitialCode]);

  useEffect(() => {
    if (autoFocusName && !classState) {
      setExpanded(true);
      nameInputRef.current?.focus();
    }
  }, [autoFocusName, classState]);

  const doJoin = async (
    joinCode: string,
    joinName: string,
  ): Promise<Lesson | null> => {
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
          lessonId: res.lesson?.id ?? "",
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
          setExpanded(true);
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
      const normalizedCode = code.trim().toUpperCase();
      const lesson = await doJoin(normalizedCode, name.trim());
      announce(
        lesson
          ? `Joined class ${normalizedCode}. Assigned lesson: ${lesson.title}.`
          : `Joined class ${normalizedCode}.`,
        "polite",
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "could not join");
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = (e: FormEvent<HTMLFormElement>): void => {
    e.preventDefault();
    if (busy) return;
    const trimmedCode = code.trim().toUpperCase();
    const trimmedName = name.trim();
    if (trimmedCode.length < CODE_LENGTH && trimmedName.length === 0) {
      setError(`Enter the ${CODE_LENGTH}-character class code and your name.`);
      codeInputRef.current?.focus();
      return;
    }
    if (trimmedCode.length < CODE_LENGTH) {
      setError(
        `Class code must be ${CODE_LENGTH} characters (${trimmedCode.length}/${CODE_LENGTH}).`,
      );
      codeInputRef.current?.focus();
      return;
    }
    if (trimmedName.length === 0) {
      setError("Enter your name to join the class.");
      nameInputRef.current?.focus();
      return;
    }
    void handleJoin();
  };

  const leave = (): void => {
    leftRef.current = true;
    setExpanded(true);
    requestFocus(codeInputRef);
    clearJoinState();
    onLeft();
    announce("Left class.", "polite");
  };

  if (classState) {
    return (
      <section
        ref={cardRef}
        className="class-card class-card--joined"
        aria-label="Class"
      >
        <span className="class-card__label">class</span>
        <b className="class-card__code">{classState.code}</b>
        <span className="class-card__name">{classState.name}</span>
        <Button ref={leaveBtnRef} variant="secondary" onClick={leave}>
          Leave
        </Button>
        {error && (
          <p className="class-card__error" role="alert">
            {error}
          </p>
        )}
      </section>
    );
  }

  const isExpanded = expanded || Boolean(error);

  if (!isExpanded) {
    return (
      <section
        ref={cardRef}
        className="class-card class-card--collapsed"
        aria-label="Join a class"
      >
        <button
          ref={toggleBtnRef}
          type="button"
          className="class-card__disclosure"
          aria-expanded={false}
          aria-controls={formId}
          onClick={() => {
            requestFocus(codeInputRef);
            setExpanded(true);
          }}
        >
          <span className="class-card__disclosure-label">Join a class</span>
          <span className="class-card__disclosure-hint" aria-hidden="true">
            Code +
          </span>
        </button>
      </section>
    );
  }

  return (
    <section ref={cardRef} className="class-card" aria-label="Join a class">
      <div className="class-card__head">
        <span className="class-card__label">
          Join your teacher&apos;s class
        </span>
        <button
          type="button"
          className="class-card__collapse"
          aria-expanded={true}
          aria-controls={formId}
          onClick={() => {
            setError(null);
            requestFocus(toggleBtnRef);
            setExpanded(false);
          }}
        >
          Hide
        </button>
      </div>
      <form
        id={formId}
        className="class-card__form"
        onSubmit={handleSubmit}
        noValidate
      >
        <div className="class-card__fields">
          <FormField
            label="Class code"
            hint={`${CODE_LENGTH}-character code from your teacher`}
            invalid={Boolean(error)}
            describedBy={error ? errorId : undefined}
            className="class-card__field class-card__field--code"
          >
            {(controlProps) => (
              <input
                {...controlProps}
                ref={codeInputRef}
                className="class-card__input"
                value={code}
                onChange={(e) => {
                  setCode(e.target.value.toUpperCase().slice(0, CODE_LENGTH));
                  if (error) setError(null);
                }}
                placeholder="ABCDE"
                aria-label="Class code"
                autoCapitalize="characters"
                autoComplete="off"
                spellCheck={false}
                maxLength={CODE_LENGTH}
              />
            )}
          </FormField>
          <FormField
            label="Your name"
            invalid={Boolean(error)}
            describedBy={error ? errorId : undefined}
            className="class-card__field class-card__field--name"
          >
            {(controlProps) => (
              <input
                {...controlProps}
                ref={nameInputRef}
                className="class-card__input class-card__input--name"
                value={name}
                onChange={(e) => {
                  setName(e.target.value.slice(0, 40));
                  if (error) setError(null);
                }}
                placeholder="Your name"
                aria-label="Your name"
                autoComplete="name"
                maxLength={40}
              />
            )}
          </FormField>
        </div>
        <Button
          type="submit"
          variant="primary"
          className="class-card__submit"
          disabled={busy}
        >
          Join
        </Button>
        {error && (
          <p id={errorId} className="class-card__error" role="alert">
            {error}
          </p>
        )}
      </form>
    </section>
  );
}
