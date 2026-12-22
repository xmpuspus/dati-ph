import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { Spot } from "../lib/game";
import { boxToMap, drawMap, MAP, type Shapes } from "../lib/map";

type Props = {
  shapes: Shapes;
  pin: Spot | null;
  past: Spot[];
  answer: Spot | null;
  onPin: (s: Spot) => void;
};

const { w: W, h: H } = MAP;

export function GuessMap({ shapes, pin, past, answer, onPin }: Props) {
  const svg = useRef<SVGSVGElement>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const [zoom, setZoom] = useState({ k: 1, x: 0, y: 0 });
  const { project, land, borders } = useMemo(() => drawMap(shapes), [shapes]);

  const at = (s: Spot) => project([s.lon, s.lat])!;

  const place = (e: PointerEvent<SVGSVGElement>) => {
    const r = svg.current!.getBoundingClientRect();
    const p = boxToMap({ x: e.clientX - r.left, y: e.clientY - r.top }, r);
    const spot = project.invert!([(p.x - zoom.x) / zoom.k, (p.y - zoom.y) / zoom.k]);
    if (spot) onPin({ lon: spot[0], lat: spot[1] });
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
    onPin(to);
  };

  const zoomTo = (k: number) => {
    const next = Math.min(4, Math.max(1, k));
    const c = pin ? at(pin) : [W / 2, H / 2];
    const x = Math.min(0, Math.max(W - W * next, W / 2 - c[0]! * next));
    const y = Math.min(0, Math.max(H - H * next, H / 2 - c[1]! * next));
    setZoom({ k: next, x, y });
  };

  const size = 1 / zoom.k;

  return (
    <div className="guessmap">
      <svg
        ref={svg}
        viewBox={`0 0 ${W} ${H}`}
        role="application"
        aria-label="Map of the Philippines. Tap to place your pin, or move it with the arrow keys."
        tabIndex={0}
        onKeyDown={keys}
        onPointerDown={(e) => (start.current = { x: e.clientX, y: e.clientY })}
        onPointerUp={(e) => {
          const s = start.current;
          if (s && !answer && Math.hypot(e.clientX - s.x, e.clientY - s.y) < 12) place(e);
        }}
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
            <g className="pin" transform={`translate(${at(pin).join(" ")}) scale(${size})`}>
              <circle r={13} />
              <path d="M-19 0H-5M5 0H19M0-19V-5M0 5V19" />
            </g>
          )}
          {answer && (
            <g className="answer" transform={`translate(${at(answer).join(" ")}) scale(${size})`}>
              <path d="M4-20C-14-21-22-8-20 4c2 13 14 18 25 15 12-3 17-14 14-25C16-16 6-21-6-18" />
            </g>
          )}
        </g>
      </svg>
      <div className="zoom" role="group" aria-label="Map zoom">
        <button type="button" aria-label="Zoom the map in" disabled={zoom.k >= 4} onClick={() => zoomTo(zoom.k * 2)}>
          +
        </button>
        <button type="button" aria-label="Zoom the map out" disabled={zoom.k <= 1} onClick={() => zoomTo(zoom.k / 2)}>
          −
        </button>
      </div>
    </div>
  );
}
