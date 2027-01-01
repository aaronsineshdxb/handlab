"use client";

import { memo, useRef, useState } from "react";
import {
  KEYBOARD_FINE_STEP,
  KEYBOARD_STEP,
  ORBIT_STEP,
  ZOOM_STEP,
  type SceneObjectSummary,
} from "../lib/sceneControl";
import { useFocusTransition } from "../lib/useFocusTransition";
import { SHAPE_LABELS } from "./icons";
import AccessibleLabel from "./bits/AccessibleLabel";

export interface SceneControllerProps {
  objects: SceneObjectSummary[];
  lineMode: boolean;
  shapeLabel: string;
  variant?: "showcase" | "vr";
  onSelectObject: (index: number | null) => void;
  onCycleSelection: (delta: number) => void;
  onNudge: (dx: number, dy: number, dz: number) => void;
  onDeleteSelected: () => void;
  onPlaceShape: () => void;
  onDropLinePoint: () => void;
  onFinishLine?: () => void;
  onOrbit: (dAzimuth: number, dPolar: number) => void;
  onZoom: (delta: number) => void;
  onResetView: () => void;
}

function SceneController({
  objects,
  lineMode,
  shapeLabel,
  variant = "showcase",
  onSelectObject,
  onCycleSelection,
  onNudge,
  onDeleteSelected,
  onPlaceShape,
  onDropLinePoint,
  onFinishLine,
  onOrbit,
  onZoom,
  onResetView,
}: SceneControllerProps) {
  const [fineStep, setFineStep] = useState(false);
  const placeShapeRef = useRef<HTMLButtonElement>(null);
  const prevSolidRef = useRef<HTMLButtonElement>(null);
  const resetViewRef = useRef<HTMLButtonElement>(null);
  const requestFocus = useFocusTransition();
  const step = fineStep ? KEYBOARD_FINE_STEP : KEYBOARD_STEP;
  const selectedObj = objects.find((o) => o.selected) ?? null;

  return (
    <div
      className={`scene-ctrl scene-ctrl--${variant}`}
      role="group"
      aria-label="Scene controller"
    >
      <section className="scene-ctrl__section" aria-label="Placed solids">
        <div className="scene-ctrl__head">
          <h3>Placed solids ({objects.length})</h3>
          <button
            ref={placeShapeRef}
            type="button"
            className="scene-ctrl__btn scene-ctrl__btn--sm"
            onClick={onPlaceShape}
          >
            Place {shapeLabel}
          </button>
        </div>

        <div className="scene-ctrl__row">
          <button
            ref={prevSolidRef}
            type="button"
            className="scene-ctrl__btn"
            disabled={objects.length === 0}
            onClick={() => onCycleSelection(-1)}
          >
            <AccessibleLabel visible="Prev" srText="solid" />
          </button>
          <button
            type="button"
            className="scene-ctrl__btn"
            disabled={objects.length === 0}
            onClick={() => onCycleSelection(1)}
          >
            <AccessibleLabel visible="Next" srText="solid" />
          </button>
          <button
            type="button"
            className="scene-ctrl__btn scene-ctrl__btn--danger"
            disabled={!selectedObj}
            onClick={() => {
              requestFocus([prevSolidRef, placeShapeRef]);
              onDeleteSelected();
            }}
          >
            <AccessibleLabel visible="Delete" srText="solid" />
          </button>
        </div>

        {objects.length === 0 ? (
          <p className="scene-ctrl__empty">
            No solids placed yet. Use Place {shapeLabel} or focus the canvas and
            press Space.
          </p>
        ) : (
          <ul className="scene-ctrl__list" aria-label="Placed solids list">
            {objects.map((obj) => {
              const label = SHAPE_LABELS[obj.shape] ?? obj.shape;
              const [x, y, z] = obj.position;
              return (
                <li key={obj.index} className="scene-ctrl__item">
                  <button
                    type="button"
                    className={
                      "scene-ctrl__obj" + (obj.selected ? " is-selected" : "")
                    }
                    aria-pressed={obj.selected}
                    onClick={() =>
                      onSelectObject(obj.selected ? null : obj.index)
                    }
                  >
                    <span
                      className="scene-ctrl__swatch"
                      style={{ backgroundColor: obj.color }}
                      aria-hidden="true"
                    />
                    <span className="scene-ctrl__obj-name">
                      #{obj.index + 1} {label}
                    </span>
                    <span className="scene-ctrl__coords">
                      ({x.toFixed(1)}, {y.toFixed(1)}, {z.toFixed(1)})
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="scene-ctrl__section" aria-label="Position nudge">
        <div className="scene-ctrl__head">
          <h3>
            Move:{" "}
            {selectedObj
              ? `#${selectedObj.index + 1} ${SHAPE_LABELS[selectedObj.shape] ?? selectedObj.shape}`
              : "Cursor"}
          </h3>
          <button
            type="button"
            className={
              "scene-ctrl__btn scene-ctrl__btn--sm" +
              (fineStep ? " is-active" : "")
            }
            aria-pressed={fineStep}
            onClick={() => setFineStep((v) => !v)}
          >
            {fineStep ? "Fine (0.1)" : "Step (0.35)"}
          </button>
        </div>
        <div className="scene-ctrl__grid">
          <button
            type="button"
            className="scene-ctrl__btn"
            onClick={() => onNudge(-step, 0, 0)}
          >
            <AccessibleLabel visible="X" symbol="−" srText="minus, move left" />
          </button>
          <button
            type="button"
            className="scene-ctrl__btn"
            onClick={() => onNudge(step, 0, 0)}
          >
            <AccessibleLabel visible="X" symbol="+" srText="plus, move right" />
          </button>
          <button
            type="button"
            className="scene-ctrl__btn"
            onClick={() => onNudge(0, -step, 0)}
          >
            <AccessibleLabel visible="Y" symbol="−" srText="minus, move down" />
          </button>
          <button
            type="button"
            className="scene-ctrl__btn"
            onClick={() => onNudge(0, step, 0)}
          >
            <AccessibleLabel visible="Y" symbol="+" srText="plus, move up" />
          </button>
          <button
            type="button"
            className="scene-ctrl__btn"
            onClick={() => onNudge(0, 0, -step)}
          >
            <AccessibleLabel visible="Z" symbol="−" srText="minus, move back" />
          </button>
          <button
            type="button"
            className="scene-ctrl__btn"
            onClick={() => onNudge(0, 0, step)}
          >
            <AccessibleLabel
              visible="Z"
              symbol="+"
              srText="plus, move forward"
            />
          </button>
        </div>
      </section>

      {lineMode && (
        <section className="scene-ctrl__section" aria-label="Line points">
          <div className="scene-ctrl__head">
            <h3>Line mode</h3>
          </div>
          <div className="scene-ctrl__row">
            <button
              type="button"
              className="scene-ctrl__btn scene-ctrl__btn--primary"
              onClick={onDropLinePoint}
            >
              Drop line point
            </button>
            {onFinishLine && (
              <button
                type="button"
                className="scene-ctrl__btn"
                onClick={() => {
                  requestFocus([resetViewRef, placeShapeRef]);
                  onFinishLine();
                }}
              >
                Finish
              </button>
            )}
          </div>
        </section>
      )}

      <section className="scene-ctrl__section" aria-label="Camera controls">
        <div className="scene-ctrl__head">
          <h3>Camera view</h3>
          <button
            ref={resetViewRef}
            type="button"
            className="scene-ctrl__btn scene-ctrl__btn--sm"
            onClick={onResetView}
          >
            Reset view
          </button>
        </div>
        <div className="scene-ctrl__grid">
          <button
            type="button"
            className="scene-ctrl__btn"
            onClick={() => onOrbit(ORBIT_STEP, 0)}
          >
            <AccessibleLabel visible="Orbit" symbol="←" srText="left" />
          </button>
          <button
            type="button"
            className="scene-ctrl__btn"
            onClick={() => onOrbit(-ORBIT_STEP, 0)}
          >
            <AccessibleLabel visible="Orbit" symbol="→" srText="right" />
          </button>
          <button
            type="button"
            className="scene-ctrl__btn"
            onClick={() => onOrbit(0, -ORBIT_STEP)}
          >
            <AccessibleLabel visible="Orbit" symbol="↑" srText="up" />
          </button>
          <button
            type="button"
            className="scene-ctrl__btn"
            onClick={() => onOrbit(0, ORBIT_STEP)}
          >
            <AccessibleLabel visible="Orbit" symbol="↓" srText="down" />
          </button>
          <button
            type="button"
            className="scene-ctrl__btn"
            onClick={() => onZoom(-ZOOM_STEP)}
          >
            <AccessibleLabel visible="Zoom" symbol="+" srText="plus, in" />
          </button>
          <button
            type="button"
            className="scene-ctrl__btn"
            onClick={() => onZoom(ZOOM_STEP)}
          >
            <AccessibleLabel visible="Zoom" symbol="−" srText="minus, out" />
          </button>
        </div>
      </section>
    </div>
  );
}

export default memo(SceneController);
