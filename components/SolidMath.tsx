"use client";

import { memo, useId, useState, type CSSProperties } from "react";
import dynamic from "next/dynamic";
import {
  SHAPE_DEFS,
  metricsFor,
  type ShapeDims,
  type ShowcaseShapeId,
} from "../lib/geometry/math";
import { hasUnfoldableNet } from "../lib/geometry/netSupport";
import type { ClipAxis, ShapeName, StudioMaterial } from "../lib/engine";
import DrawerPanel from "./bits/DrawerPanel";
import SegmentedControl from "./bits/SegmentedControl";
import type { MotionPhase } from "./bits/useAnimatedPresence";

type SolidMathTab = "math" | "mesh" | "net";

const STUDIO_MATH_TABS = [
  { id: "math", label: "Math" },
  { id: "mesh", label: "Mesh" },
  { id: "net", label: "2D net" },
] as const;

const NetSvg = dynamic(() => import("./NetSvg"), {
  ssr: false,
  loading: () => (
    <div className="net-empty" role="status" style={{ minHeight: 160 }}>
      <span>Loading 2D net…</span>
    </div>
  ),
});

function sliderTrackStyle(
  value: number,
  min: number,
  max: number,
): CSSProperties {
  const pct =
    max > min
      ? Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100))
      : 0;
  return { "--pct": `${pct.toFixed(1)}%` } as CSSProperties;
}

/** Map the hand-lab spawn palette onto the math engine. Knot has no
 *  elementary volume/area formula, so it gets a dedicated note card. */
export function mathIdFor(shape: ShapeName): ShowcaseShapeId | "knot" {
  if (shape === "knot") return "knot";
  return shape as ShowcaseShapeId;
}

export interface StudioState {
  wireframe: boolean;
  matMode: StudioMaterial;
  detail: number;
  clipAxis: ClipAxis;
  clipPos: number;
}

interface SolidMathProps {
  shape: ShapeName;
  dims: ShapeDims;
  target?: "selected" | "next";
  onReset: () => void;
  onClose?: () => void;
  isOpen?: boolean;
  autoFocus?: boolean;
  motionState?: MotionPhase;
  onMotionEnd?: () => void;
  studio: boolean;
  is2D: boolean;
  studioState: StudioState;
  onWireframe: (on: boolean) => void;
  onMatMode: (mode: StudioMaterial) => void;
  onDetail: (level: number) => void;
  onClipAxis: (axis: ClipAxis) => void;
  onClipPos: (pos: number) => void;
  netOpen?: boolean;
  netSpacing?: number;
  onNetOpen?: (open: boolean) => void;
  onNetSpacing?: (spacing: number) => void;
}

function Chip({
  on,
  onClick,
  children,
  label,
}: {
  on?: boolean;
  onClick: () => void;
  children: React.ReactNode;
  label?: string;
}) {
  return (
    <button
      type="button"
      className={"sc-chip" + (on ? " on" : "")}
      aria-pressed={!!on}
      aria-label={label}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function SolidMath({
  shape,
  dims,
  target,
  onReset,
  onClose,
  isOpen = true,
  autoFocus = true,
  motionState,
  onMotionEnd,
  studio,
  is2D,
  studioState,
  onWireframe,
  onMatMode,
  onDetail,
  onClipAxis,
  onClipPos,
  netOpen,
  netSpacing,
  onNetOpen,
  onNetSpacing,
}: SolidMathProps) {
  const id = mathIdFor(shape);
  const netPanelId = useId();
  const [localNetOpen, setLocalNetOpen] = useState(false);
  const [localNetSpacing, setLocalNetSpacing] = useState(0);
  const isNetOpen = netOpen ?? localNetOpen;
  const currentNetSpacing = netSpacing ?? localNetSpacing;
  // The net tab is the lifted netOpen state, so it survives a remount.
  const [cardTab, setCardTab] = useState<"math" | "mesh">("math");
  const tab: SolidMathTab = isNetOpen ? "net" : cardTab;
  const selectTab = (next: SolidMathTab) => {
    if (next !== "net") setCardTab(next);
    if (onNetOpen) onNetOpen(next === "net");
    else setLocalNetOpen(next === "net");
  };
  const handleNetSpacing = (value: number) => {
    if (onNetSpacing) onNetSpacing(value);
    else setLocalNetSpacing(value);
  };
  const { wireframe, matMode, detail, clipAxis, clipPos } = studioState;
  const unfoldable = hasUnfoldableNet(id);
  const activeTab: SolidMathTab = studio ? tab : "math";

  const targetLabel =
    target === "selected"
      ? "Selected"
      : target === "next"
        ? "Next solid"
        : "live math";
  return (
    <DrawerPanel
      id="solid-math-panel"
      className="solid-math"
      headClassName="solid-math__head"
      ariaLabel="Solid mathematics"
      title={`${id === "knot" ? "Torus knot" : SHAPE_DEFS[id].label} · ${targetLabel}`}
      onClose={onClose}
      closeClassName="solid-math__close"
      isOpen={isOpen}
      autoFocus={autoFocus}
      motionState={motionState}
      onMotionEnd={onMotionEnd}
      headerActions={
        <button
          type="button"
          className="mini"
          onClick={onReset}
          title="Reset dimensions to defaults"
        >
          Reset
        </button>
      }
    >
      {studio && (
        <div className="solid-math__tabs">
          <SegmentedControl
            label="Studio math section"
            value={tab}
            onChange={selectTab}
            options={STUDIO_MATH_TABS}
          />
        </div>
      )}

      {activeTab === "math" &&
        (id === "knot" ? (
          <>
            <article className="sc-card">
              <span className="sc-card__label">Volume V</span>
              <b>—</b>
              <code className="sub">
                No elementary formula — the tube follows a knotted centerline.
              </code>
            </article>
            <article className="sc-card">
              <span className="sc-card__label">Surface area A</span>
              <b>—</b>
              <code className="sub">
                Numerically integrated in CAD; not a classroom formula.
              </code>
            </article>
            <article className="sc-card">
              <span className="sc-card__label">Topology</span>
              <b>
                genus-1 <span>tube</span>
              </b>
              <code>Mesh Euler χ = 0 (same family as the torus)</code>
            </article>
          </>
        ) : (
          <MathCards id={id} dims={dims} />
        ))}

      {studio && activeTab === "mesh" && (
        <>
          <h3 id="solid-math-mesh-heading" className="solid-math__h">
            Mesh &amp; material
          </h3>
          <div
            className="sc-chips"
            role="group"
            aria-labelledby="solid-math-mesh-heading"
          >
            <Chip on={wireframe} onClick={() => onWireframe(!wireframe)}>
              Wireframe
            </Chip>
            <Chip
              on={matMode === "standard"}
              onClick={() => onMatMode("standard")}
            >
              Pastel
            </Chip>
            <Chip on={matMode === "clay"} onClick={() => onMatMode("clay")}>
              Clay
            </Chip>
            <Chip on={matMode === "flat"} onClick={() => onMatMode("flat")}>
              Flat
            </Chip>
          </div>
          <label className="sc-slider">
            <span className="sc-slider__head">
              <span>Tessellation</span>
              <b>Level {detail}</b>
            </span>
            <input
              type="range"
              min={0}
              max={2}
              step={1}
              value={detail}
              style={sliderTrackStyle(detail, 0, 2)}
              onChange={(e) => onDetail(Number(e.target.value))}
              aria-label="Tessellation level"
              aria-valuetext={`Level ${detail}`}
            />
          </label>

          <h3 id="solid-math-slice-heading" className="solid-math__h">
            Cross-section slice
          </h3>
          <div
            className="sc-chips"
            role="group"
            aria-labelledby="solid-math-slice-heading"
          >
            {(["x", "y", "z"] as ClipAxis[]).map((ax) => (
              <Chip
                key={String(ax)}
                on={clipAxis === ax}
                onClick={() => onClipAxis(clipAxis === ax ? null : ax)}
              >
                {String(ax).toUpperCase()}
              </Chip>
            ))}
            <Chip on={!clipAxis} onClick={() => onClipAxis(null)}>
              Off
            </Chip>
          </div>
          <label className="sc-slider">
            <span className="sc-slider__head">
              <span>Slice position</span>
              <b>{clipPos.toFixed(2)}</b>
            </span>
            <input
              type="range"
              min={-2}
              max={2}
              step={0.05}
              value={clipPos}
              style={sliderTrackStyle(clipPos, -2, 2)}
              onChange={(e) => {
                onClipPos(Number(e.target.value));
                if (!clipAxis) onClipAxis("y");
              }}
              aria-label="Slice position"
            />
          </label>
          {is2D && (
            <p className="sc-note">
              Software 3D (Rust/WASM) — drag empty space to orbit, scroll to
              zoom.
            </p>
          )}
        </>
      )}

      {studio && activeTab === "net" && (
        <div id={netPanelId} className="solid-math__net">
          {id !== "knot" ? (
            <>
              <NetSvg shape={id} dims={dims} spacing={currentNetSpacing} />
              {unfoldable && (
                <>
                  <label className="sc-slider">
                    <span className="sc-slider__head">
                      <span>Face spacing</span>
                      <b>{Math.round(currentNetSpacing * 100)}%</b>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={currentNetSpacing}
                      style={sliderTrackStyle(currentNetSpacing, 0, 1)}
                      onChange={(e) => handleNetSpacing(Number(e.target.value))}
                      aria-label="Face spacing"
                      aria-valuetext={`${Math.round(currentNetSpacing * 100)}%`}
                    />
                  </label>
                  <p className="sc-note">
                    Joined along fold creases — slide right to separate faces.
                  </p>
                </>
              )}
            </>
          ) : (
            <div className="net-empty">
              <b>Torus knot net</b>
              <span>
                Non-developable — no exact flat net for a knotted tube.
              </span>
            </div>
          )}
        </div>
      )}
    </DrawerPanel>
  );
}

/** Substitution line: the worked expression with real dimensions. The ≈
 *  result is not repeated here — the card's headline number already is it. */
function SubLine({ text }: { text: string }) {
  const i = text.indexOf(" ≈ ");
  return <code className="sub">{i < 0 ? text : text.slice(0, i)}</code>;
}

function MathCards({ id, dims }: { id: ShowcaseShapeId; dims: ShapeDims }) {
  const def = SHAPE_DEFS[id];
  const m = metricsFor(id, dims);
  return (
    <>
      <article className="sc-card sc-card--vol">
        <span className="sc-card__label">Volume V</span>
        <b>
          {m.volume.toFixed(2)}&nbsp;<span>cm³</span>
        </b>
        <code>{m.volumeSym}</code>
        <SubLine text={m.volumeSub} />
      </article>
      <article className="sc-card sc-card--area">
        <span className="sc-card__label">Surface area A</span>
        <b>
          {m.area.toFixed(2)}&nbsp;<span>cm²</span>
        </b>
        <code>{m.areaSym}</code>
        <SubLine text={m.areaSub} />
      </article>
      <article className="sc-card sc-card--euler">
        <span className="sc-card__label">Faces · Edges · Vertices</span>
        {m.faces != null ? (
          <b>
            {m.faces}&nbsp;<span>F</span> · {m.edges}&nbsp;<span>E</span> ·{" "}
            {m.vertices}&nbsp;<span>V</span>
          </b>
        ) : (
          <b>
            smooth <span>· no flat faces</span>
          </b>
        )}
        <code>
          {m.euler != null
            ? `V − E + F = ${m.vertices} − ${m.edges} + ${m.faces} = ${m.euler}`
            : (def.eulerNote ?? "V − E + F → Studio mesh χ")}
        </code>
        {def.eulerNote && m.euler != null && (
          <code className="sub">{def.eulerNote}</code>
        )}
      </article>
    </>
  );
}

export default memo(SolidMath);
