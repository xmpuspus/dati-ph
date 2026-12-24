import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { isShortcut } from "../lib/input";
import { LIMIT_MS } from "../lib/load";
import { usePhone } from "../lib/phone";
import {
  clampPan,
  coverScale,
  frameRoom,
  hintBefore,
  homeView,
  lookOf,
  MAX_ZOOM,
  openAt,
  partsOf,
  placeSide,
  restSplit,
  uncover,
  zoomAt,
  type Point,
  type Size,
  type View,
} from "../lib/view";
import type { Mark, Side } from "../types";
import { Developing } from "./Developing";
import "./Viewer.css";

type Props = {
  left: Side;
  right: Side;
  image: Size;
  marks?: Mark[];
  /** Plays the opening move once for each new key. */
  introKey?: string;
  /** Where the line of a story rests, as an x in picture pixels. */
  rest?: number;
  /** Moves the line once to the right and back after the opening move, and asks the visitor to drag it. */
  nudge?: boolean;
  /** Shortens the opening move, for visitors who go through many places. */
  brisk?: boolean;
  /** Leaves out the buttons and the labels, and leaves the mouse wheel to the page around a frame. */
  plain?: boolean;
  children?: ReactNode;
};

const NO_MARKS: Mark[] = [];
const HOLD_MS = 1300;
const MOVE_MS = 1900;
const FONT_MS = 1000;
const NUDGE = { wait: 1000, time: 1600, by: 0.18 };
const PAN = 70;
const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const byHand = () => window.matchMedia("(pointer: coarse)").matches;
/** A visitor who dragged a line once knows how it works, so the hint stays away until the next load of the site. */
let knows = false;

type State = "yes" | "slow" | "failed";

type ShotProps = {
  side: Side;
  /** The small copy is sharp enough for this viewer. */
  light: boolean;
  zoomed: boolean;
  /** A new number asks for the full file again after a failure. */
  attempt: number;
  /** Counts the times that the visitor asked for a photo that did not arrive. */
  again: number;
  style: CSSProperties;
  onEnd: (state: State) => void;
  /** Says whether the small copy stands in for a full file that did not load. */
  onBlurry: (blurry: boolean) => void;
};

/** Keeps the date of "Landsat, 15 July 1990" on one line. */
function detail(text: string): ReactNode {
  const at = text.indexOf(", ") + 2;
  return at < 2 ? (
    text
  ) : (
    <>
      {text.slice(0, at)}
      <time>{text.slice(at)}</time>
    </>
  );
}

/** Each picture takes half of a page, and 1,000 px are enough for that. */
const PAPER = 1000;

/**
 * A printed file holds the pictures without compression, so the full ones make it 8 to 14 MB. This puts a small JPEG in
 * their place, and returns the way back.
 */
function shrinkForPaper(photos: Iterable<HTMLImageElement>): () => void {
  const back: (() => void)[] = [];
  for (const img of photos) {
    const { src, naturalWidth: w, naturalHeight: h } = img;
    if (w <= PAPER) continue;
    const canvas = document.createElement("canvas");
    canvas.width = PAPER;
    canvas.height = Math.round((h * PAPER) / w);
    const pen = canvas.getContext("2d")!;
    pen.imageSmoothingQuality = "high";
    pen.drawImage(img, 0, 0, canvas.width, canvas.height);
    img.src = canvas.toDataURL("image/jpeg", 0.85);
    // Safari shows nothing until the new picture is ready, and the print does not wait. It prints the full one.
    if (img.naturalWidth) back.push(() => (img.src = src));
    else img.src = src;
  }
  return () => back.forEach((undo) => undo());
}

/** One photo. A small viewer opens with the small copy and brings the full file when the visitor zooms in. */
function Shot({ side, light, zoomed, attempt, again, style, onEnd, onBlurry }: ShotProps) {
  // A new address makes the browser drop a request that hangs.
  const address = (file: string, turn = again) => (turn ? `${file}?again=${turn}` : file);
  /** The address of the full file, when it is the one to show. */
  const [sharp, setSharp] = useState(light && side.small ? null : address(side.src));
  const waits = useRef(false);
  const done = useRef(!!sharp);
  /** The number of the newest request for the full file. */
  const newest = useRef(-1);
  const mounted = useRef(false);
  const handled = useRef(attempt);

  // A note from an earlier visit to this picture must not come back.
  useEffect(() => {
    mounted.current = true;
    onBlurry(false);
    return () => void (mounted.current = false);
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => onEnd("slow"), LIMIT_MS);
    return () => clearTimeout(timer);
  }, []);

  // The small copy stays until the full file can be drawn, so that the photo never goes blank.
  // Each zoom asks for it, and so does "Try again" at every zoom. A phone that turns keeps the small copy.
  useEffect(() => {
    const retry = attempt !== handled.current;
    handled.current = attempt;
    if (sharp || waits.current || !(zoomed || retry || (!light && !byHand()))) return;
    waits.current = true;
    const turn = ++newest.current;
    const from = address(side.src, again + turn);
    const missing = () => {
      // A late failure of an old request says nothing about the newest one.
      if (!mounted.current || done.current || turn !== newest.current) return;
      waits.current = false;
      onBlurry(true);
    };
    const timer = setTimeout(missing, LIMIT_MS);
    const next = new Image();
    next.src = from;
    next
      .decode()
      .then(() => {
        // A request that seemed to hang can still bring the photo before the one after it.
        done.current = true;
        setSharp((old) => old ?? from);
        if (mounted.current) onBlurry(false);
      }, missing)
      .finally(() => clearTimeout(timer));
  }, [zoomed, attempt, light]);

  return (
    <img
      className="shot"
      src={sharp ?? address(side.small!)}
      alt={side.alt}
      style={style}
      decoding="sync"
      draggable={false}
      onLoad={() => onEnd("yes")}
      // The full file can still be there when the small copy is not.
      onError={() => (sharp ? onEnd("failed") : setSharp(address(side.src)))}
    />
  );
}

export function Viewer(props: Props) {
  const { left, right, image, marks = NO_MARKS, introKey = "", rest, children } = props;
  const { nudge = false, brisk = false, plain = false } = props;
  const box = useRef<HTMLDivElement>(null);
  const phone = usePhone();
  const [stage, setStage] = useState<Size>({ w: 0, h: 0 });
  const [view, setView] = useState<View>({ x: 0, y: 0, zoom: 1 });
  const [split, setSplit] = useState(() => (introKey && !still() ? 1 : 0.5));
  const [loaded, setLoaded] = useState<Record<string, State>>({});
  const [tries, setTries] = useState<Record<string, number>>({});
  /** The pictures that show their small copy because the full file did not load. */
  const [blurry, setBlurry] = useState<string[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [whole, setWhole] = useState(false);
  const [sizes, setSizes] = useState<Record<string, Size>>({});
  /** The place whose opening move has ended without the visitor. */
  const [rested, setRested] = useState<string | null>(null);
  const [asks, setAsks] = useState(!knows);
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
  const splitNow = useRef(split);
  splitNow.current = split;
  const look = lookOf(stage, whole);
  const { small, big, ring } = look;
  const buttons = !plain;
  // Safari on an iPhone does not have this value at all.
  const canFill = buttons && !!document.fullscreenEnabled;
  const hint = nudge && asks && rested === introKey;
  const frame = { stage, look, buttons, canFill, whole, strip: !!children, hint };
  /** What decides which labels show. The drawing and the move to a new year read the same values. */
  const setting = (sizeOf: (label: string) => Size | undefined) => {
    return { ...frame, notes: plain ? NO_MARKS : marks, view, image, sizeOf };
  };

  const readSizes = (): Record<string, Size> => {
    const found = [...box.current!.querySelectorAll<HTMLElement>(".mark em")];
    return Object.fromEntries(found.map((e) => [e.textContent!, { w: e.offsetWidth, h: e.offsetHeight }]));
  };

  /** Where the line comes to rest over a view. A frame on another site keeps room for its dates. */
  const restAt = (v: View) => restSplit(marks, v, stage, image, plain ? frameRoom(stage) : 0, rest);
  /** Where the photo and the line stand when a place opens. */
  const opening = () => {
    if (rest !== undefined && !plain) {
      const texts = readSizes();
      return openAt(setting((label) => texts[label]), rest);
    }
    const home = homeView(marks, stage, image, rest);
    return { view: home, split: restAt(home) };
  };
  /** The labels have their real size only when their font is here. */
  const [font, setFont] = useState(false);
  useEffect(() => void document.fonts.ready.then(() => setFont(true)), []);

  useLayoutEffect(() => {
    const el = box.current!;
    const measure = () => setStage({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  // The visitor can also leave full screen without the button, so the browser says which state it is.
  useEffect(() => {
    const check = () => setWhole(document.fullscreenElement === box.current);
    document.addEventListener("fullscreenchange", check);
    return () => document.removeEventListener("fullscreenchange", check);
  }, []);

  useEffect(() => {
    let undo = () => {};
    const before = () => (undo = shrinkForPaper(box.current!.querySelectorAll<HTMLImageElement>(".shot")));
    const after = () => undo();
    addEventListener("beforeprint", before);
    addEventListener("afterprint", after);
    return () => {
      removeEventListener("beforeprint", before);
      removeEventListener("afterprint", after);
    };
  }, []);

  // A new window size, for example a phone on its side, opens the place again unless the visitor moved something.
  useEffect(() => {
    if (!stage.w) return;
    if (opened.current !== introKey || steered.current === introKey) return setView((v) => clampPan(v, stage, image));
    const start = opening();
    setView(start.view);
    if (slid.current !== introKey) setSplit(start.split);
  }, [stage, image]);

  // The labels get their real size with the font. A visitor who moved the photo or the line keeps the view.
  useEffect(() => {
    const moved = steered.current === introKey || slid.current === introKey;
    if (!font || !stage.w || opened.current !== introKey || moved) return;
    const start = opening();
    setView(start.view);
    setSplit(start.split);
  }, [font]);

  // Measure each label's text once it has its font, so that the text can go where it fits.
  const names = marks.map((m) => m.label).join("|");
  useLayoutEffect(() => {
    let on = true;
    const measure = () => {
      if (on) setSizes(readSizes());
    };
    measure();
    void document.fonts.ready.then(measure);
    return () => void (on = false);
  }, [names, small, big, look.most]);

  const bothReady = loaded[left.src] === "yes" && loaded[right.src] === "yes";
  const failed = loaded[left.src] === "failed" || loaded[right.src] === "failed";
  const slow = loaded[left.src] === "slow" || loaded[right.src] === "slow";
  const retry = () => {
    const missing = [left.src, right.src].filter((src) => loaded[src] !== "yes");
    setTries((t) => ({ ...t, ...Object.fromEntries(missing.map((src) => [src, (t[src] ?? 0) + 1])) }));
    setLoaded((r) => Object.fromEntries(Object.entries(r).filter(([, state]) => state === "yes")));
  };
  const sharpen = () => {
    setBlurry([]);
    setAttempt((n) => n + 1);
  };

  const toggleWhole = () => {
    const done = whole ? document.exitFullscreen() : box.current!.requestFullscreen();
    // The browser can refuse, and then the picture stays as it is.
    done.catch(() => {});
  };

  // The end of the opening move depends on the labels, so the move waits for their font, but only for a second.
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    if (!bothReady || font) return;
    const timer = setTimeout(() => setWaited(true), FONT_MS);
    return () => clearTimeout(timer);
  }, [bothReady, font]);
  const go = bothReady && (font || waited);

  // The opening move: the past fills the screen, then the present slides in and stops beside its labels.
  useEffect(() => {
    // Another year loads a new picture. The move must not play again and take the line away from the visitor.
    if (!stage.w || opened.current === introKey) return;
    // A visitor who already zoomed or moved the photo keeps that view.
    const own = steered.current === introKey;
    const { view: home, split: end } = own ? { view: viewNow.current, split: restAt(viewNow.current) } : opening();
    const finish = () => {
      opened.current = introKey;
      // The font can come during the move, and then the labels have another size than at the start.
      const last = font || steered.current === introKey ? null : opening();
      if (last) setView(last.view);
      setSplit(last ? last.split : end);
      setRested(introKey);
    };
    setView(home);
    if (!introKey || still()) return finish();
    setSplit(1);
    if (!go) return;
    let moving = false;
    const pace = brisk ? 0.45 : 1;
    const t0 = performance.now() + HOLD_MS * pace;
    const run = (t: number) => {
      const k = Math.min(1, Math.max(0, (t - t0) / (MOVE_MS * pace)));
      if (k === 1) return finish();
      moving = k > 0;
      setSplit(1 - (1 - (1 - k) ** 3) * (1 - end));
      intro.current = requestAnimationFrame(run);
    };
    intro.current = requestAnimationFrame(run);
    return () => {
      cancelAnimationFrame(intro.current);
      if (moving && opened.current !== introKey) finish();
    };
    // Not `font`: a font that comes during the move must not start it again or cut it short.
  }, [introKey, go, stage, image]);

  // The nudge runs once for each visit of the page. A touch or a key ends it at once, also before it starts.
  const nudged = useRef(false);
  const halt = useRef(() => {});
  useEffect(() => {
    if (!nudge) return;
    nudged.current = false;
    const stop = () => {
      nudged.current = true;
      halt.current();
    };
    const signs = ["pointerdown", "keydown", "wheel"];
    for (const sign of signs) addEventListener(sign, stop, { capture: true, passive: true });
    return () => {
      for (const sign of signs) removeEventListener(sign, stop, { capture: true });
    };
  }, [nudge]);

  // After a second at rest, the line moves to the right and back.
  const ready = nudge && asks && bothReady && rested === introKey;
  useEffect(() => {
    if (!ready || nudged.current || still()) return;
    const from = splitNow.current;
    let frame = 0;
    let start = 0;
    const run = (t: number) => {
      start ||= t;
      const k = Math.min(1, (t - start) / NUDGE.time);
      setSplit(from + (Math.min(NUDGE.by, 1 - from) * (1 - Math.cos(2 * Math.PI * k))) / 2);
      if (k < 1) frame = requestAnimationFrame(run);
    };
    const timer = setTimeout(() => {
      nudged.current = true;
      frame = requestAnimationFrame(run);
    }, NUDGE.wait);
    const stop = () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
    };
    // When the visitor stops the move, the line stays. When something else does, the line goes back to its place.
    halt.current = () => {
      stop();
      start = 0;
    };
    const back = () => {
      stop();
      if (start && slid.current !== introKey) setSplit(from);
    };
    // A new window size gives the line a new resting place, but the toolbar of a phone only sends the event.
    addEventListener("resize", back);
    return () => {
      stop();
      removeEventListener("resize", back);
    };
  }, [ready]);

  // A new year must show, with its label if it has one. The line moves only when it hides them.
  const shown = useRef({ introKey, left: left.src, right: right.src });
  useEffect(() => {
    const was = shown.current;
    shown.current = { introKey, left: left.src, right: right.src };
    if (was.introKey !== introKey || opened.current !== introKey) return;
    // An earlier year can change the later one too.
    const changed: Mark["side"][] = [];
    if (was.left !== left.src) changed.push("then");
    if (was.right !== right.src) changed.push("now");
    if (!changed.length) return;
    const texts = readSizes();
    const next = uncover(changed, splitNow.current, setting((label) => texts[label]));
    if (next === splitNow.current) return;
    slid.current = introKey;
    setSplit(next);
  }, [introKey, left.src, right.src]);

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
    knows = true;
    setAsks(false);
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
    // One finger can scroll the page of a phone. Two fingers zoom the photo, also when they move up and down.
    const touch = (e: TouchEvent) => {
      if (e.touches.length > 1 && e.cancelable) e.preventDefault();
    };
    if (!plain) el.addEventListener("wheel", wheel, { passive: false });
    el.addEventListener("touchmove", touch, { passive: false });
    return () => {
      el.removeEventListener("wheel", wheel);
      el.removeEventListener("touchmove", touch);
    };
  }, [stage, image, introKey, plain]);

  const down = (e: PointerEvent) => {
    const target = e.target as HTMLElement;
    if (target.closest("button, a")) return;
    box.current!.setPointerCapture(e.pointerId);
    fingers.current.set(e.pointerId, here(e));
    pinch.current = 0;
    if (fingers.current.size > 1) holding.current = null;
    else if (target.closest("[role=slider]")) {
      holding.current = e.pointerId;
      // For a finger the line waits for the first move, because the finger can also start to scroll the page.
      if (e.pointerType === "mouse") slide(here(e).x / stage.w);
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
    if (whole && e.key === "Escape") return toggleWhole();
    if (e.target !== box.current || isShortcut(e)) return;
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
  const { before, after } = partsOf({ ...frame, split });

  // The size of the viewer decides which file to load, so nothing loads before the size is known.
  const shot = (side: Side) =>
    stage.w > 0 &&
    loaded[side.src] !== "failed" && (
      // A new picture gets a new element. A reused one shows the old picture under the new date until the load ends.
      <Shot
        key={`${side.src} ${tries[side.src] ?? 0}`}
        side={side}
        light={look.light}
        zoomed={view.zoom > 1}
        attempt={attempt}
        again={tries[side.src] ?? 0}
        style={placed}
        onEnd={(state) => setLoaded((r) => (state === "slow" && r[side.src] ? r : { ...r, [side.src]: state }))}
        onBlurry={(on) => setBlurry((all) => [...all.filter((src) => src !== side.src), ...(on ? [side.src] : [])])}
      />
    );

  /** Labels belong to their own photo, so the line hides them together with it. */
  const written = (side: Mark["side"]) => {
    const { src, label: year } = side === "then" ? left : right;
    const drawn = loaded[src] === "yes";
    const labels = placeSide(side, split, setting((label) => (drawn ? sizes[label] : undefined)), sides.current);
    return labels.map(({ note: m, p, text: at }) => {
      if (at) sides.current[m.label] = at.side;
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
          <em
            role="img"
            aria-label={m.label.includes(year) ? m.label : `${m.label}, ${year}`}
            style={at ? { transform: `translate(${at.x - p.x}px, ${at.y - p.y}px)` } : undefined}
          >
            {m.label}
          </em>
        </span>
      );
    });
  };

  const kinds = {
    small,
    short: look.short,
    // Where the page around the photo scrolls. In full screen it does not.
    swipes: (phone || plain) && !whole,
    zoomed: view.zoom > 1,
    whole,
  };
  const numbers = {
    "--ring": `${ring}px`,
    "--rim": `${look.rim}px`,
    "--foot": `${look.foot}px`,
    "--most": `${look.most}px`,
    "--big": big,
  } as CSSProperties;

  return (
    <div
      className={["viewer", ...Object.entries(kinds).flatMap(([name, on]) => (on ? name : []))].join(" ")}
      style={numbers}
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
      {left.thumb && !bothReady && <img className="thumb" src={left.thumb} alt="" style={placed} draggable={false} />}
      {shot(left)}
      <div className="reveal" style={{ clipPath: `inset(0 0 0 ${cut}%)` }}>
        {shot(right)}
      </div>

      {!bothReady && <Developing onRetry={failed || slow ? retry : undefined} slow={!failed} />}
      {bothReady && [left, right].some((s) => blurry.includes(s.src)) && (
        <div className="blurry" role="alert">
          <p>The sharper picture did not load.</p>
          <button type="button" onClick={sharpen}>
            Try again
          </button>
        </div>
      )}

      <div className="written" style={{ clipPath: `inset(0 ${100 - cut}% 0 0)` }}>
        {written("then")}
      </div>
      <div className="written" style={{ clipPath: `inset(0 0 0 ${cut}%)` }}>
        {written("now")}
      </div>

      <p className="tag left" style={{ opacity: before.on ? 1 : 0, maxWidth: before.w }}>
        <b>{left.label}</b> <span hidden={!before.full}>{detail(left.detail)}</span>
      </p>
      <p className="tag right" style={{ opacity: after.on ? 1 : 0, maxWidth: after.w }}>
        <b>{right.label}</b> <span hidden={!after.full}>{detail(right.detail)}</span>
      </p>

      {/* Until then the line can stand at an edge, with half of its handle cut off. */}
      <div
        className="line"
        hidden={!bothReady}
        style={{ left: `${cut}%` }}
        role="slider"
        tabIndex={0}
        aria-label={`Slide between ${left.label} and ${right.label}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(cut)}
        aria-valuetext={`${Math.round(cut)}% ${left.label}`}
        onKeyDown={(e) => {
          if (isShortcut(e)) return;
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
        {hint && (
          <span className={hintBefore(split * stage.w) ? "drag before" : "drag"} aria-hidden="true">
            Drag me
          </span>
        )}
      </div>

      {canFill && (
        <button type="button" className="fill" onClick={toggleWhole}>
          {whole ? "Leave full screen" : "Full screen"}
        </button>
      )}
      {buttons && (
        <div className="zoom" role="group" aria-label="Zoom">
          {/* Not `disabled`, because a disabled button drops the focus of the keyboard at the limit. */}
          <button
            type="button"
            aria-label="Zoom in"
            aria-disabled={view.zoom >= MAX_ZOOM}
            onClick={() => view.zoom < MAX_ZOOM && zoomBy(1.5)}
          >
            +
          </button>
          <button
            type="button"
            aria-label="Zoom out"
            aria-disabled={view.zoom <= 1}
            onClick={() => view.zoom > 1 && zoomBy(1 / 1.5)}
          >
            −
          </button>
        </div>
      )}
      {children}
    </div>
  );
}
