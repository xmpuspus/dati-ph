import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import {
  clampPan,
  coverScale,
  homeView,
  MAX_ZOOM,
  placeLabel,
  restSplit,
  toStage,
  zoomAt,
  type Point,
  type Rect,
  type Size,
  type View,
} from "../lib/view";
import type { Mark } from "../types";

export type Side = { src: string; label: string; detail: string; alt: string };

type Props = {
  left: Side;
  right: Side;
  image: Size;
  marks?: Mark[];
  /** Plays the opening move once for each new key. */
  introKey?: string;
  /** Shortens the opening move, for visitors who go through many places. */
  brisk?: boolean;
  children?: ReactNode;
};

const NO_MARKS: Mark[] = [];
const HOLD_MS = 1300;
const MOVE_MS = 1900;
const PAN = 70;
const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function Viewer({ left, right, image, marks = NO_MARKS, introKey = "", brisk = false, children }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState<Size>({ w: 0, h: 0 });
  const [view, setView] = useState<View>({ x: 0, y: 0, zoom: 1 });
  const [split, setSplit] = useState(() => (introKey && !still() ? 1 : 0.5));
  const [loaded, setLoaded] = useState<Record<string, "yes" | "failed">>({});
  const [sizes, setSizes] = useState<Record<string, Size>>({});
  const fingers = useRef(new Map<number, Point>());
  const pinch = useRef(0);
  const holding = useRef<number | null>(null);
  const intro = useRef(0);
  const opened = useRef<string | null>(null);
  /** The place whose photo the visitor moved or zoomed, and the place whose line the visitor moved. */
  const steered = useRef<string | null>(null);
  const slid = useRef<string | null>(null);
  /** Which side of its ring each label had last. */
  const sides = useRef<Record<string, number>>({});
  const viewNow = useRef(view);
  viewNow.current = view;
  const notes = useRef(marks);
  notes.current = marks;

  useLayoutEffect(() => {
    const el = box.current!;
    const measure = () => setStage({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  // A new window size, for example a phone on its side, opens the place again unless the visitor moved something.
  useEffect(() => {
    if (!stage.w) return;
    if (opened.current !== introKey || steered.current === introKey) return setView((v) => clampPan(v, stage, image));
    const home = homeView(notes.current, stage, image);
    setView(home);
    if (slid.current !== introKey) setSplit(restSplit(notes.current, home, stage, image));
  }, [stage, image]);

  // Measure each label's text once it has its font, so that the text can go where it fits.
  const narrow = stage.w < 700;
  const names = marks.map((m) => m.label).join("|");
  useLayoutEffect(() => {
    let on = true;
    const measure = () => {
      if (!on) return;
      const found = [...box.current!.querySelectorAll<HTMLElement>(".mark em")];
      setSizes(Object.fromEntries(found.map((e) => [e.textContent!, { w: e.offsetWidth, h: e.offsetHeight }])));
    };
    measure();
    void document.fonts.ready.then(measure);
    return () => void (on = false);
  }, [names, narrow]);

  const bothReady = loaded[left.src] === "yes" && loaded[right.src] === "yes";
  const failed = loaded[left.src] === "failed" || loaded[right.src] === "failed";

  // The opening move: the past fills the screen, then the present slides in and stops beside its labels.
  useEffect(() => {
    // Another year loads a new picture. The move must not play again and take the line away from the visitor.
    if (!stage.w || opened.current === introKey) return;
    // A visitor who already zoomed or moved the photo keeps that view.
    const home = steered.current === introKey ? viewNow.current : homeView(notes.current, stage, image);
    const rest = restSplit(notes.current, home, stage, image);
    const finish = () => {
      opened.current = introKey;
      setSplit(rest);
    };
    setView(home);
    if (!introKey || still()) return finish();
    setSplit(1);
    if (!bothReady) return;
    let moving = false;
    const pace = brisk ? 0.45 : 1;
    const t0 = performance.now() + HOLD_MS * pace;
    const run = (t: number) => {
      const k = Math.min(1, Math.max(0, (t - t0) / (MOVE_MS * pace)));
      if (k === 1) return finish();
      moving = k > 0;
      setSplit(1 - (1 - (1 - k) ** 3) * (1 - rest));
      intro.current = requestAnimationFrame(run);
    };
    intro.current = requestAnimationFrame(run);
    return () => {
      cancelAnimationFrame(intro.current);
      if (moving && opened.current !== introKey) finish();
    };
  }, [introKey, bothReady, stage, image]);

  const here = (e: { clientX: number; clientY: number }): Point => {
    const r = box.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const takeOver = () => {
    cancelAnimationFrame(intro.current);
    opened.current = introKey;
  };

  const slide = (next: number) => {
    takeOver();
    slid.current = introKey;
    setSplit(Math.min(1, Math.max(0, next)));
  };

  const zoomBy = (k: number, at: Point = { x: stage.w / 2, y: stage.h / 2 }) => {
    steered.current = introKey;
    setView((v) => zoomAt(v, v.zoom * k, at, stage, image));
  };

  const panBy = (dx: number, dy: number) => {
    steered.current = introKey;
    setView((v) => clampPan({ ...v, x: v.x + dx, y: v.y + dy }, stage, image));
  };

  useEffect(() => {
    const el = box.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const at = { x: e.clientX - r.left, y: e.clientY - r.top };
      steered.current = introKey;
      setView((v) => zoomAt(v, v.zoom * Math.exp(-e.deltaY * 0.0016), at, stage, image));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [stage, image, introKey]);

  const down = (e: PointerEvent) => {
    const target = e.target as HTMLElement;
    if (target.closest("button, a")) return;
    box.current!.setPointerCapture(e.pointerId);
    fingers.current.set(e.pointerId, here(e));
    pinch.current = 0;
    if (fingers.current.size > 1) holding.current = null;
    else if (target.closest("[role=slider]")) {
      holding.current = e.pointerId;
      slide(here(e).x / stage.w);
    }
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
      if (pinch.current) zoomBy(gap / pinch.current, mid);
      pinch.current = gap;
    } else if (holding.current === e.pointerId) slide(now.x / stage.w);
    else panBy(now.x - last.x, now.y - last.y);
  };

  const up = (e: PointerEvent) => {
    fingers.current.delete(e.pointerId);
    if (holding.current === e.pointerId) holding.current = null;
    pinch.current = 0;
  };

  const photoKeys = (e: KeyboardEvent) => {
    if (e.target !== box.current) return;
    if (e.key === "ArrowLeft") panBy(PAN, 0);
    else if (e.key === "ArrowRight") panBy(-PAN, 0);
    else if (e.key === "ArrowUp") panBy(0, PAN);
    else if (e.key === "ArrowDown") panBy(0, -PAN);
    else if (e.key === "+" || e.key === "=") zoomBy(1.5);
    else if (e.key === "-") zoomBy(1 / 1.5);
    else return;
    e.preventDefault();
  };

  const s = stage.w ? coverScale(stage, image) * view.zoom : 0;
  const placed = {
    width: image.w * s,
    height: image.h * s,
    transform: `translate(${stage.w / 2 + view.x - (image.w * s) / 2}px, ${stage.h / 2 + view.y - (image.h * s) / 2}px)`,
  };
  const cut = split * 100;
  const ring = narrow ? 23 : 32;
  const rim = narrow ? 12 : 24;
  /** Each date box stays on its own side of the line. With less room it shows only the year, and then it goes. */
  const dateBox = (side: number) => {
    const room = side * stage.w - rim - 8;
    const year = narrow ? 76 : 90;
    if (room < 104) return { w: year, h: 46, full: false, on: room >= year };
    const w = Math.min(narrow ? stage.w * 0.34 : 260, room);
    return { w, h: w < 235 ? 90 : 66, full: true, on: true };
  };
  const [before, after] = [dateBox(split), dateBox(1 - split)];
  /** The parts that a label must not cover: zoom buttons, the handle on the line, and the two date tags. */
  const controls: Rect[] = [
    { x: stage.w - rim - 44, y: stage.h - (narrow ? 38 : 44) - 88, w: 44, h: 88 },
    { x: split * stage.w - 26, y: stage.h / 2 - 26, w: 52, h: 52 },
    ...(before.on ? [{ x: rim, y: rim, w: before.w, h: before.h }] : []),
    ...(after.on ? [{ x: stage.w - rim - after.w, y: rim, w: after.w, h: after.h }] : []),
    // The film strip along the bottom edge of a story picture.
    ...(children ? [{ x: 0, y: stage.h - 26, w: stage.w, h: 26 }] : []),
  ];
  /** A ring under a control points at nothing that a visitor can see. */
  const covered = (p: Point) =>
    controls.some((c) => {
      const wide = Math.min(p.x + ring, c.x + c.w) - Math.max(p.x - ring, c.x);
      const high = Math.min(p.y + ring, c.y + c.h) - Math.max(p.y - ring, c.y);
      return wide > 0 && high > 0 && wide * high > 0.2 * (2 * ring) ** 2;
    });

  const shot = (side: Side) => (
    // A new picture gets a new element. A reused one shows the old picture under the new date until the load ends.
    <img
      key={side.src}
      className="shot"
      src={side.src}
      alt={side.alt}
      style={placed}
      draggable={false}
      onLoad={() => setLoaded((r) => ({ ...r, [side.src]: "yes" }))}
      onError={() => setLoaded((r) => ({ ...r, [side.src]: "failed" }))}
    />
  );

  /** Labels belong to their own photo, so the line hides them together with it. */
  const written = (side: Mark["side"]) => {
    const [from, to] = side === "then" ? [0, split * stage.w] : [split * stage.w, stage.w];
    const rings = marks
      .filter((m) => m.side === side)
      .map((m) => ({ m, p: toStage(m, view, stage, image) }))
      .map(({ m, p }) => ({ m, p, seen: p.x > from + 24 && p.x < to - 24 && !covered(p) }));
    const taken = [...controls];
    return rings.map(({ m, p, seen }) => {
      const text = sizes[m.label];
      const others = rings
        .filter((r) => r.seen && r.m !== m)
        .map((r) => ({ x: r.p.x - ring, y: r.p.y - ring, w: 2 * ring, h: 2 * ring }));
      const area = { from, to, stage, ring, blocked: [...taken, ...others] };
      const drawn = loaded[(side === "then" ? left : right).src] === "yes";
      const at = seen && text && drawn ? placeLabel(p, text, area, sides.current[m.label]) : null;
      if (at) {
        taken.push({ ...at, ...text! });
        sides.current[m.label] = at.side;
      }
      return (
        <span
          key={m.label}
          className={`mark ${side} ${at ? "on" : ""}`}
          style={{ transform: `translate(${p.x}px, ${p.y}px)` }}
          aria-hidden={!at}
        >
          <svg viewBox="0 0 64 64" aria-hidden="true">
            <path d="M34 7C17 5 6 16 7 33c1 16 14 25 29 23 15-2 23-14 21-28C55 14 43 6 27 9" />
          </svg>
          <em style={at ? { transform: `translate(${at.x - p.x}px, ${at.y - p.y}px)` } : undefined}>{m.label}</em>
        </span>
      );
    });
  };

  return (
    <div
      className="viewer"
      ref={box}
      role="group"
      tabIndex={0}
      aria-label={`Photos from ${left.label} and ${right.label}. Move them with the arrow keys, and zoom with plus and minus.`}
      onKeyDown={photoKeys}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
    >
      {shot(left)}
      <div className="reveal" style={{ clipPath: `inset(0 0 0 ${cut}%)` }}>
        {shot(right)}
      </div>

      {failed ? (
        <p className="developing failed" role="alert">
          This photo did not load. Check your connection, then load the page again.
        </p>
      ) : (
        !bothReady && <p className="developing">Developing the photo…</p>
      )}

      <div className="written" style={{ clipPath: `inset(0 ${100 - cut}% 0 0)` }}>
        {written("then")}
      </div>
      <div className="written" style={{ clipPath: `inset(0 0 0 ${cut}%)` }}>
        {written("now")}
      </div>

      <p className="tag left" style={{ opacity: before.on ? 1 : 0, maxWidth: before.w }}>
        <b>{left.label}</b> <span hidden={!before.full}>{left.detail}</span>
      </p>
      <p className="tag right" style={{ opacity: after.on ? 1 : 0, maxWidth: after.w }}>
        <b>{right.label}</b> <span hidden={!after.full}>{right.detail}</span>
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
