import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { WIN_KM, type Spot } from "../lib/game";
import { boxToMap, drawMap, keepOnMap, kmToMap, MAP, type Shapes } from "../lib/map";

type Props = {
  shapes: Shapes;
  pin: Spot | null;
  past: Spot[];
  answer: Spot | null;
  onPin: (s: Spot) => void;
};

type Zoom = { k: number; x: number; y: number };

const { w: W, h: H } = MAP;
const WHOLE: Zoom = { k: 1, x: 0, y: 0 };
const TOUCH_ZOOM = 3;

function inFrame({ k, x, y }: Zoom): Zoom {
  return { k, x: Math.min(0, Math.max(W - W * k, x)), y: Math.min(0, Math.max(H - H * k, y)) };
}

const around = (k: number, [x, y]: [number, number]) => inFrame({ k, x: W / 2 - x * k, y: H / 2 - y * k });

export function GuessMap({ shapes, pin, past, answer, onPin }: Props) {
  const svg = useRef<SVGSVGElement>(null);
  const press = useRef<{ x: number; y: number; from: Zoom; dragged: boolean } | null>(null);
  const [zoom, setZoom] = useState(WHOLE);
  const { project, land, borders } = useMemo(() => drawMap(shapes), [shapes]);

  // The answer to a guess can point anywhere, so show the whole country again.
  useEffect(() => setZoom(WHOLE), [past.length]);

  const at = (s: Spot) => project([s.lon, s.lat])!;

  const onMap = (e: PointerEvent) => {
    const r = svg.current!.getBoundingClientRect();
    return boxToMap({ x: e.clientX - r.left, y: e.clientY - r.top }, r);
  };

  const down = (e: PointerEvent) => {
    press.current = { ...onMap(e), from: zoom, dragged: false };
  };

  const move = (e: PointerEvent) => {
    // A mouse can let go outside the map, and then the map does not hear about it.
    if (!e.buttons) press.current = null;
    const p = press.current;
    if (!p) return;
    const now = onMap(e);
    if (!p.dragged && Math.hypot(now.x - p.x, now.y - p.y) < 10) return;
    if (!p.dragged) svg.current!.setPointerCapture(e.pointerId);
    p.dragged = true;
    setZoom(inFrame({ k: p.from.k, x: p.from.x + now.x - p.x, y: p.from.y + now.y - p.y }));
  };

  const up = (e: PointerEvent) => {
    const p = press.current;
    press.current = null;
    if (!p || p.dragged || answer) return;
    const now = onMap(e);
    const spot = project.invert!([(now.x - zoom.x) / zoom.k, (now.y - zoom.y) / zoom.k]);
    if (!spot) return;
    const kept = keepOnMap({ lon: spot[0], lat: spot[1] }, project);
    onPin(kept);
    // A finger covers more than the winning distance, so the first tap moves in closer.
    if (e.pointerType === "touch" && zoom.k === 1) setZoom(around(TOUCH_ZOOM, at(kept)));
  };

  const keys = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 1 : 0.2;
    const p = pin ?? { lon: 122, lat: 12 };
    const to = {
      ArrowLeft: { lon: p.lon - step, lat: p.lat },
      ArrowRight: { lon: p.lon + step, lat: p.lat },
      ArrowUp: { lon: p.lon, lat: p.lat + step },
      ArrowDown: { lon: p.lon, lat: p.lat - step },
    }[e.key];
    if (!to || answer) return;
    e.preventDefault();
    const kept = keepOnMap(to, project);
    onPin(kept);
    if (zoom.k > 1) setZoom(around(zoom.k, at(kept)));
  };

  const zoomBy = (by: number) => {
    const k = Math.min(6, Math.max(1, zoom.k * by));
    const middle: [number, number] = [(W / 2 - zoom.x) / zoom.k, (H / 2 - zoom.y) / zoom.k];
    setZoom(around(k, pin ? at(pin) : middle));
  };

  const size = 1 / zoom.k;
  const reach = pin ? kmToMap(WIN_KM, pin.lat, project) : 0;
  // The arms of the pin start outside the ring, so the ring stays readable at every zoom.
  const a = reach * zoom.k + 4;
  const b = a + 12;
  const arms = `M${-b} 0H${-a}M${a} 0H${b}M0 ${-b}V${-a}M0 ${a}V${b}`;

  return (
    <div className="guessmap">
      <svg
        ref={svg}
        viewBox={`0 0 ${W} ${H}`}
        role="application"
        aria-label="Map of the Philippines. Tap to place your pin, or move it with the arrow keys."
        tabIndex={0}
        className={zoom.k > 1 ? "close" : undefined}
        onKeyDown={keys}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={() => (press.current = null)}
      >
        <g transform={`translate(${zoom.x} ${zoom.y}) scale(${zoom.k})`}>
          <path className="land" d={land} />
          <path className="borders" d={borders} strokeWidth={0.6 * size} />
          {past.map((s, i) => {
            const [x, y] = at(s);
            return (
              <g key={i} className="past" transform={`translate(${x} ${y}) scale(${size})`}>
                <circle r={9} />
                <text dy={4}>{i + 1}</text>
              </g>
            );
          })}
          {pin && !answer && (
            <>
              <circle
                className="reach"
                cx={at(pin)[0]}
                cy={at(pin)[1]}
                r={reach}
                strokeWidth={1.5 * size}
              />
              <g className="pin" transform={`translate(${at(pin).join(" ")}) scale(${size})`}>
                <path d={arms} />
                <path d={arms} />
              </g>
            </>
          )}
          {answer && (
            <g className="answer" transform={`translate(${at(answer).join(" ")}) scale(${size})`}>
              <path d="M4-20C-14-21-22-8-20 4c2 13 14 18 25 15 12-3 17-14 14-25C16-16 6-21-6-18" />
            </g>
          )}
        </g>
      </svg>
      <div className="zoom" role="group" aria-label="Map zoom">
        <button type="button" aria-label="Zoom the map in" disabled={zoom.k >= 6} onClick={() => zoomBy(2)}>
          +
        </button>
        <button type="button" aria-label="Zoom the map out" disabled={zoom.k <= 1} onClick={() => zoomBy(1 / 2)}>
          −
        </button>
      </div>
    </div>
  );
}
