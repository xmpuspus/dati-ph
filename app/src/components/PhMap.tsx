import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import type { Spot } from "../lib/game";
import { boxToMap, drawMap, MAP, type Shapes } from "../lib/map";

type Zoom = { k: number; x: number; y: number };
type XY = [number, number];

/** A tap on the map: the place, the point in drawing units, and whether a finger made it. */
export type Tap = { spot: Spot; point: XY; touch: boolean };

const { w: W, h: H } = MAP;
const WHOLE: Zoom = { k: 1, x: 0, y: 0 };

function inFrame({ k, x, y }: Zoom): Zoom {
  return { k, x: Math.min(0, Math.max(W - W * k, x)), y: Math.min(0, Math.max(H - H * k, y)) };
}

const around = (k: number, [x, y]: XY) => inFrame({ k, x: W / 2 - x * k, y: H / 2 - y * k });

/** Keeps the zoom and position of a map of the Philippines, and turns taps into places. */
export function usePhMap(shapes: Shapes, max: number) {
  const svg = useRef<SVGSVGElement>(null);
  const press = useRef<{ x: number; y: number; id: number; from: Zoom; dragged: boolean } | null>(null);
  const [zoom, setZoom] = useState(WHOLE);
  const drawing = useMemo(() => drawMap(shapes), [shapes]);
  const { project } = drawing;

  const at = (s: Spot): XY => project([s.lon, s.lat])!;

  const onMap = (e: PointerEvent) => {
    const r = svg.current!.getBoundingClientRect();
    return boxToMap({ x: e.clientX - r.left, y: e.clientY - r.top }, r);
  };

  const down = (e: PointerEvent) => {
    // The first finger moves the map. A second one must not take over its starting point.
    if (press.current && !e.isPrimary) return;
    press.current = { ...onMap(e), id: e.pointerId, from: zoom, dragged: false };
  };

  const move = (e: PointerEvent) => {
    // A mouse can let go outside the map, and then the map does not hear about it.
    if (!e.buttons) press.current = null;
    const p = press.current;
    if (!p || p.id !== e.pointerId) return;
    const now = onMap(e);
    if (!p.dragged && Math.hypot(now.x - p.x, now.y - p.y) < 10) return;
    if (!p.dragged) svg.current!.setPointerCapture(e.pointerId);
    p.dragged = true;
    setZoom(inFrame({ k: p.from.k, x: p.from.x + now.x - p.x, y: p.from.y + now.y - p.y }));
  };

  const up = (e: PointerEvent, onTap?: (t: Tap) => void) => {
    const p = press.current;
    if (!p || p.id !== e.pointerId) return;
    press.current = null;
    if (p.dragged || !onTap) return;
    const now = onMap(e);
    const point: XY = [(now.x - zoom.x) / zoom.k, (now.y - zoom.y) / zoom.k];
    const spot = project.invert!(point);
    if (spot) onTap({ spot: { lon: spot[0], lat: spot[1] }, point, touch: e.pointerType === "touch" });
  };

  const middle = (): XY => [(W / 2 - zoom.x) / zoom.k, (H / 2 - zoom.y) / zoom.k];

  return {
    ...drawing,
    svg,
    zoom,
    max,
    at,
    down,
    move,
    up,
    drop: () => (press.current = null),
    whole: () => setZoom(WHOLE),
    show: (s: Spot, k = zoom.k) => setZoom(around(k, at(s))),
    zoomBy: (by: number, centre?: Spot | null) =>
      setZoom(around(Math.min(max, Math.max(1, zoom.k * by)), centre ? at(centre) : middle())),
  };
}

type FrameProps = {
  map: ReturnType<typeof usePhMap>;
  label: string;
  role: "application" | "img";
  onTap?: (t: Tap) => void;
  onKeyDown?: (e: KeyboardEvent) => void;
  /** The zoom buttons keep this place in the middle. */
  centre?: Spot | null;
  children: ReactNode;
};

/** Draws the land, the province borders and the zoom buttons. The children draw on top. */
export function PhMap({ map, label, role, onTap, onKeyDown, centre, children }: FrameProps) {
  const { zoom } = map;
  return (
    <>
      <svg
        ref={map.svg}
        viewBox={`0 0 ${W} ${H}`}
        role={role}
        aria-label={label}
        tabIndex={onKeyDown ? 0 : undefined}
        className={zoom.k > 1 ? "close" : undefined}
        onKeyDown={onKeyDown}
        onPointerDown={map.down}
        onPointerMove={map.move}
        onPointerUp={(e) => map.up(e, onTap)}
        onPointerCancel={map.drop}
      >
        <g transform={`translate(${zoom.x} ${zoom.y}) scale(${zoom.k})`}>
          <path className="land" d={map.land} />
          <path className="borders" d={map.borders} strokeWidth={0.6 / zoom.k} />
          {children}
        </g>
      </svg>
      <div className="zoom" role="group" aria-label="Map zoom">
        {/* Not `disabled`, because a disabled button drops the focus of the keyboard at the limit. */}
        <button
          type="button"
          aria-label="Zoom the map in"
          aria-disabled={zoom.k >= map.max}
          onClick={() => zoom.k < map.max && map.zoomBy(2, centre)}
        >
          +
        </button>
        <button
          type="button"
          aria-label="Zoom the map out"
          aria-disabled={zoom.k <= 1}
          onClick={() => zoom.k > 1 && map.zoomBy(1 / 2, centre)}
        >
          −
        </button>
      </div>
    </>
  );
}
