"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { Lesson } from "../lib/lessons/types";
import {
  clearJoinState,
  getStudentId,
  joinClass,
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
  /** Optional error/status message driven by the parent sync runtime
   *  (e.g. when polling detects that the teacher closed the class). */
  externalError?: string | null;
  /** Called when the student interacts with the form to dismiss externalError. */
  onClearExternalError?: () => void;
  /** Joined with the assigned lesson, if one is set. */
  onJoined: (state: JoinState, lesson: Lesson | null) => void;
  /** Left the class. */
  onLeft: () => void;
}

/**
 * Student join card in the Lessons drawer: enter the teacher's code, get the
 * assigned lesson injected into the lab, or leave an active class. Live
 * polling and class-closure sync are owned by LessonsDrawerFeature so they
 * continue while the drawer is closed.
 */
export default function ClassCard({
  classState,
  initialCode,
  autoFocusName = false,
  externalError = null,
  onClearExternalError,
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
  const cardRef = useRef<HTMLElement>(null);
  const focusInsideRef = useRef(false);
  const prevJoinedRef = useRef(Boolean(classState));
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

  // If the class ends in the background while focus is inside the joined card
  // (e.g. on Leave), move focus to the Class code input so it doesn't fall to
  // document.body. If focus is elsewhere on the page, leave it undisturbed.
  useEffect(() => {
    const wasJoined = prevJoinedRef.current;
    const isJoined = Boolean(classState);
    prevJoinedRef.current = isJoined;
    if (wasJoined && !isJoined && focusInsideRef.current) {
      codeInputRef.current?.focus();
    }
  }, [classState]);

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

  const handleJoin = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    onClearExternalError?.();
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
    onClearExternalError?.();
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
    setExpanded(true);
    requestFocus(codeInputRef);
    clearJoinState();
    onLeft();
    announce("Left class.", "polite");
  };

  const displayError = error ?? externalError;

  const focusHandlers = {
    onFocusCapture: () => {
      focusInsideRef.current = true;
    },
    onBlurCapture: (e: React.FocusEvent<HTMLElement>) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
        focusInsideRef.current = false;
      }
    },
  };

  if (classState) {
    return (
      <section
        ref={cardRef}
        className="class-card class-card--joined"
        aria-label="Class"
        {...focusHandlers}
      >
        <span className="class-card__label">class</span>
        <b className="class-card__code">{classState.code}</b>
        <span className="class-card__name">{classState.name}</span>
        <Button ref={leaveBtnRef} variant="secondary" onClick={leave}>
          Leave
        </Button>
        {displayError && (
          <p className="class-card__error" role="alert">
            {displayError}
          </p>
        )}
      </section>
    );
  }

  const isExpanded = expanded || Boolean(displayError);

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
    <section
      ref={cardRef}
      className="class-card"
      aria-label="Join a class"
      {...focusHandlers}
    >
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
            onClearExternalError?.();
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
            invalid={Boolean(displayError)}
            describedBy={displayError ? errorId : undefined}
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
                  if (externalError) onClearExternalError?.();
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
            invalid={Boolean(displayError)}
            describedBy={displayError ? errorId : undefined}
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
                  if (externalError) onClearExternalError?.();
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
        {displayError && (
          <p id={errorId} className="class-card__error" role="alert">
            {displayError}
          </p>
        )}
      </form>
    </section>
  );
}
