import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { clampPan, coverScale, MAX_ZOOM, toStage, zoomAt, type Point, type Size, type View } from "../lib/view";
import type { Mark } from "../types";

export type Side = { src: string; label: string; detail: string; alt: string };

type Props = {
  left: Side;
  right: Side;
  image: Size;
  marks?: Mark[];
  /** Plays the opening wipe once for each new key. */
  introKey?: string;
  children?: ReactNode;
};

const HOME: View = { x: 0, y: 0, zoom: 1 };
const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function Viewer({ left, right, image, marks = [], introKey = "", children }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState<Size>({ w: 0, h: 0 });
  const [view, setView] = useState<View>(HOME);
  const [split, setSplit] = useState(() => (introKey && !still() ? 1 : 0.5));
  const [ready, setReady] = useState<Record<string, boolean>>({});
  const fingers = useRef(new Map<number, Point>());
  const pinch = useRef(0);
  const intro = useRef(0);
  const played = useRef("");

  useLayoutEffect(() => {
    const el = box.current!;
    const measure = () => setStage({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  useEffect(() => {
    if (stage.w) setView((v) => clampPan(v, stage, image));
  }, [stage, image]);

  const bothReady = ready[left.src] && ready[right.src];

  useEffect(() => {
    setView(HOME);
    if (!introKey || still()) {
      setSplit(0.5);
      return;
    }
    setSplit(1);
  }, [introKey]);

  // The opening move: the past fills the screen, then the present slides in to the middle.
  useEffect(() => {
    // Another year loads a new picture. The move must not play again and take the line away from the visitor.
    if (!bothReady || !introKey || still() || played.current === introKey) return;
    const t0 = performance.now() + 700;
    const run = (t: number) => {
      const k = Math.min(1, Math.max(0, (t - t0) / 1900));
      if (k > 0) played.current = introKey;
      const ease = 1 - (1 - k) ** 3;
      setSplit(1 - ease * 0.5);
      if (k < 1) intro.current = requestAnimationFrame(run);
    };
    intro.current = requestAnimationFrame(run);
    return () => cancelAnimationFrame(intro.current);
  }, [introKey, bothReady]);

  const here = (e: { clientX: number; clientY: number }): Point => {
    const r = box.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const slide = useCallback((next: number) => {
    cancelAnimationFrame(intro.current);
    setSplit(Math.min(1, Math.max(0, next)));
  }, []);

  const zoomBy = (k: number, at: Point = { x: stage.w / 2, y: stage.h / 2 }) =>
    setView((v) => zoomAt(v, v.zoom * k, at, stage, image));

  useEffect(() => {
    const el = box.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const at = { x: e.clientX - r.left, y: e.clientY - r.top };
      setView((v) => zoomAt(v, v.zoom * Math.exp(-e.deltaY * 0.0016), at, stage, image));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [stage, image]);

  const down = (e: PointerEvent) => {
    if ((e.target as HTMLElement).closest("button, a, [role=slider]")) return;
    box.current!.setPointerCapture(e.pointerId);
    fingers.current.set(e.pointerId, here(e));
    pinch.current = 0;
  };

  const move = (e: PointerEvent) => {
    const last = fingers.current.get(e.pointerId);
    if (!last) return;
    const now = here(e);
    fingers.current.set(e.pointerId, now);
    const all = [...fingers.current.values()];
    if (all.length === 2) {
      const gap = Math.hypot(all[0]!.x - all[1]!.x, all[0]!.y - all[1]!.y);
      const mid = { x: (all[0]!.x + all[1]!.x) / 2, y: (all[0]!.y + all[1]!.y) / 2 };
      if (pinch.current) {
        const k = gap / pinch.current;
        setView((v) => zoomAt(v, v.zoom * k, mid, stage, image));
      }
      pinch.current = gap;
      return;
    }
    setView((v) => clampPan({ ...v, x: v.x + now.x - last.x, y: v.y + now.y - last.y }, stage, image));
  };

  const up = (e: PointerEvent) => {
    fingers.current.delete(e.pointerId);
    pinch.current = 0;
  };

  const grab = (e: PointerEvent) => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    slide(here(e).x / stage.w);
  };

  const pull = (e: PointerEvent) => {
    if ((e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)) slide(here(e).x / stage.w);
  };

  const s = stage.w ? coverScale(stage, image) * view.zoom : 0;
  const placed = {
    width: image.w * s,
    height: image.h * s,
    transform: `translate(${stage.w / 2 + view.x - (image.w * s) / 2}px, ${stage.h / 2 + view.y - (image.h * s) / 2}px)`,
  };
  const cut = split * 100;

  return (
    <div className="viewer" ref={box} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      <img
        className="shot"
        src={left.src}
        alt={left.alt}
        style={placed}
        draggable={false}
        onLoad={() => setReady((r) => ({ ...r, [left.src]: true }))}
      />
      <div className="reveal" style={{ clipPath: `inset(0 0 0 ${cut}%)` }}>
        <img
          className="shot"
          src={right.src}
          alt={right.alt}
          style={placed}
          draggable={false}
          onLoad={() => setReady((r) => ({ ...r, [right.src]: true }))}
        />
      </div>

      {!bothReady && <p className="developing">Developing the photo…</p>}

      {marks.map((m) => {
        const p = toStage(m, view, stage, image);
        const shown = m.side === "then" ? p.x < split * stage.w - 6 : p.x > split * stage.w + 6;
        return (
          <span
            key={`${m.side}-${m.label}`}
            className={`mark ${m.side} ${shown ? "on" : ""} ${p.x > stage.w * 0.72 ? "flip" : ""}`}
            style={{ transform: `translate(${p.x}px, ${p.y}px)` }}
            aria-hidden={!shown}
          >
            <svg viewBox="0 0 64 64" aria-hidden="true">
              <path d="M34 7C17 5 6 16 7 33c1 16 14 25 29 23 15-2 23-14 21-28C55 14 43 6 27 9" />
            </svg>
            <em>{m.label}</em>
          </span>
        );
      })}

      <p className="tag left" style={{ opacity: split > 0.12 ? 1 : 0 }}>
        <b>{left.label}</b> <span>{left.detail}</span>
      </p>
      <p className="tag right" style={{ opacity: split < 0.88 ? 1 : 0 }}>
        <b>{right.label}</b> <span>{right.detail}</span>
      </p>

      <div
        className="line"
        style={{ left: `${cut}%` }}
        role="slider"
        tabIndex={0}
        aria-label={`Slide between ${left.label} and ${right.label}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(cut)}
        aria-valuetext={`${Math.round(cut)}% ${left.label}`}
        onPointerDown={grab}
        onPointerMove={pull}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 0.1 : 0.02;
          if (e.key === "ArrowLeft" || e.key === "ArrowDown") slide(split - step);
          else if (e.key === "ArrowRight" || e.key === "ArrowUp") slide(split + step);
          else if (e.key === "Home") slide(0);
          else if (e.key === "End") slide(1);
          else return;
          e.preventDefault();
        }}
      >
        <i aria-hidden="true">
          <svg viewBox="0 0 24 24">
            <path d="M9 6 3 12l6 6M15 6l6 6-6 6" />
          </svg>
        </i>
      </div>

      <div className="zoom" role="group" aria-label="Zoom">
        <button type="button" onClick={() => zoomBy(1.5)} disabled={view.zoom >= MAX_ZOOM} aria-label="Zoom in">
          +
        </button>
        <button type="button" onClick={() => zoomBy(1 / 1.5)} disabled={view.zoom <= 1} aria-label="Zoom out">
          −
        </button>
      </div>
      {children}
    </div>
  );
}
