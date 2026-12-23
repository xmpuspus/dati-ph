import { useEffect, type KeyboardEvent } from "react";
import { WIN_KM, type Spot } from "../lib/game";
import { isShortcut } from "../lib/input";
import { keepOnMap, kmToMap, type Shapes } from "../lib/map";
import { PhMap, usePhMap, type Tap } from "./PhMap";

type Props = {
  shapes: Shapes;
  pin: Spot | null;
  past: Spot[];
  answer: Spot | null;
  onPin: (s: Spot) => void;
};

const TOUCH_ZOOM = 3;

export function GuessMap({ shapes, pin, past, answer, onPin }: Props) {
  const map = usePhMap(shapes, 6);
  const { zoom, at, project, whole } = map;

  // The answer to a guess can point anywhere, so show the whole country again.
  useEffect(() => whole(), [past.length]);

  const tap = ({ spot, touch }: Tap) => {
    const kept = keepOnMap(spot, project);
    onPin(kept);
    // A finger covers more than the winning distance, so the first tap moves in closer.
    if (touch && zoom.k === 1) map.show(kept, TOUCH_ZOOM);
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
    if (!to || answer || isShortcut(e)) return;
    e.preventDefault();
    const kept = keepOnMap(to, project);
    onPin(kept);
    if (zoom.k > 1) map.show(kept);
  };

  const size = 1 / zoom.k;
  const reach = pin ? kmToMap(WIN_KM, pin.lat, project) : 0;
  // The arms of the pin start outside the ring, so the ring stays readable at every zoom.
  const a = reach * zoom.k + 4;
  const b = a + 12;
  const arms = `M${-b} 0H${-a}M${a} 0H${b}M0 ${-b}V${-a}M0 ${a}V${b}`;

  return (
    <div className="guessmap">
      <PhMap
        map={map}
        label="Map of the Philippines. Tap to place your pin, or move it with the arrow keys."
        role="application"
        onTap={answer ? undefined : tap}
        onKeyDown={keys}
        centre={pin}
      >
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
            <circle className="reach" cx={at(pin)[0]} cy={at(pin)[1]} r={reach} strokeWidth={1.5 * size} />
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
      </PhMap>
    </div>
  );
}
