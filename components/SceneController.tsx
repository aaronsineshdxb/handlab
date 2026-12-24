"use client";

import { memo, useState } from "react";
import {
  KEYBOARD_FINE_STEP,
  KEYBOARD_STEP,
  ORBIT_STEP,
  ZOOM_STEP,
  type SceneObjectSummary,
} from "../lib/sceneControl";
import { SHAPE_LABELS } from "./icons";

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
            type="button"
            className="scene-ctrl__btn scene-ctrl__btn--sm"
            onClick={onPlaceShape}
          >
            Place {shapeLabel}
          </button>
        </div>

        <div className="scene-ctrl__row">
          <button
            type="button"
            className="scene-ctrl__btn"
            disabled={objects.length === 0}
            aria-label="Select previous solid"
            onClick={() => onCycleSelection(-1)}
          >
            Prev
          </button>
          <button
            type="button"
            className="scene-ctrl__btn"
            disabled={objects.length === 0}
            aria-label="Select next solid"
            onClick={() => onCycleSelection(1)}
          >
            Next
          </button>
          <button
            type="button"
            className="scene-ctrl__btn scene-ctrl__btn--danger"
            disabled={!selectedObj}
            aria-label="Delete selected solid"
            onClick={onDeleteSelected}
          >
            Delete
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
            aria-label="Move left (-X)"
            onClick={() => onNudge(-step, 0, 0)}
          >
            X −
          </button>
          <button
            type="button"
            className="scene-ctrl__btn"
            aria-label="Move right (+X)"
            onClick={() => onNudge(step, 0, 0)}
          >
            X +
          </button>
          <button
            type="button"
            className="scene-ctrl__btn"
            aria-label="Move down (-Y)"
            onClick={() => onNudge(0, -step, 0)}
          >
            Y −
          </button>
          <button
            type="button"
            className="scene-ctrl__btn"
            aria-label="Move up (+Y)"
            onClick={() => onNudge(0, step, 0)}
          >
            Y +
          </button>
          <button
            type="button"
            className="scene-ctrl__btn"
            aria-label="Move back (-Z)"
            onClick={() => onNudge(0, 0, -step)}
          >
            Z −
          </button>
          <button
            type="button"
            className="scene-ctrl__btn"
            aria-label="Move forward (+Z)"
            onClick={() => onNudge(0, 0, step)}
          >
            Z +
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
                onClick={onFinishLine}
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
            aria-label="Orbit camera left"
            onClick={() => onOrbit(ORBIT_STEP, 0)}
          >
            Orbit ←
          </button>
          <button
            type="button"
            className="scene-ctrl__btn"
            aria-label="Orbit camera right"
            onClick={() => onOrbit(-ORBIT_STEP, 0)}
          >
            Orbit →
          </button>
          <button
            type="button"
            className="scene-ctrl__btn"
            aria-label="Orbit camera up"
            onClick={() => onOrbit(0, -ORBIT_STEP)}
          >
            Orbit ↑
          </button>
          <button
            type="button"
            className="scene-ctrl__btn"
            aria-label="Orbit camera down"
            onClick={() => onOrbit(0, ORBIT_STEP)}
          >
            Orbit ↓
          </button>
          <button
            type="button"
            className="scene-ctrl__btn"
            aria-label="Zoom camera in"
            onClick={() => onZoom(-ZOOM_STEP)}
          >
            Zoom +
          </button>
          <button
            type="button"
            className="scene-ctrl__btn"
            aria-label="Zoom camera out"
            onClick={() => onZoom(ZOOM_STEP)}
          >
            Zoom −
          </button>
        </div>
      </section>
    </div>
  );
}

export default memo(SceneController);
