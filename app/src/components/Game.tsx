import { useEffect, useMemo, useRef, useState } from "react";
import { dayMonth, longDate } from "../lib/dates";
import {
  addGuess,
  bearing,
  dayDate,
  distanceKm,
  grade,
  isOver,
  kmText,
  readSaved,
  recordText,
  sceneOfDay,
  shareText,
  TRIES,
  WIN_KM,
  type Saved,
  type Spot,
} from "../lib/game";
import type { Shapes } from "../lib/map";
import { copy, share } from "../lib/take";
import { useToday } from "../lib/today";
import type { Scene } from "../types";
import { Developing } from "./Developing";
import { GuessMap } from "./GuessMap";
import { Viewer } from "./Viewer";

const KEY = "dati-saan-ito";
const IMAGE = { w: 1200, h: 900 };
const GROUP: Record<Scene["group"], string> = {
  Luzon: "It is in the Luzon group, which includes Mindoro and Palawan.",
  Visayas: "It is in the Visayas.",
  Mindanao: "It is in Mindanao.",
};

function load(): Saved {
  try {
    return readSaved(localStorage.getItem(KEY));
  } catch {
    return {};
  }
}

function save(day: number, guesses: Spot[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...load(), [day]: guesses }));
  } catch {
    // Private windows can refuse storage. The game still works for this visit.
  }
}

export function Game({ scenes, shapes }: { scenes: Scene[]; shapes: Shapes }) {
  const today = useToday();
  const [day, setDay] = useState(today);
  const scene = useMemo(() => {
    const id = sceneOfDay(
      scenes.map((s) => s.id),
      day,
    );
    return scenes.find((s) => s.id === id)!;
  }, [scenes, day]);
  const record = day === today ? recordText(load(), scenes, today) : "";
  // The key gives each day its own guesses, pin and map view.
  return <Round key={day} day={day} today={today} record={record} scene={scene} shapes={shapes} onDay={setDay} />;
}

type RoundProps = {
  day: number;
  today: number;
  /** The games and the wins in a row before this puzzle. */
  record: string;
  scene: Scene;
  shapes: Shapes;
  onDay: (day: number) => void;
};

function Round({ day, today, record, scene, shapes, onDay }: RoundProps) {
  const [guesses, setGuesses] = useState<Spot[]>(() => load()[day] ?? []);
  const [pin, setPin] = useState<Spot | null>(null);
  const [copied, setCopied] = useState("");
  const [film, setFilm] = useState<"loading" | "ready" | "failed">("loading");
  const photo = useRef<HTMLElement>(null);
  const startedToday = useRef(day === today);

  useEffect(() => {
    const other = (e: StorageEvent) => e.key === KEY && setGuesses(load()[day] ?? []);
    addEventListener("storage", other);
    return () => removeEventListener("storage", other);
  }, [day]);

  // Midnight passed on a puzzle that nobody touched, so show the new one.
  useEffect(() => {
    if (startedToday.current && day < today && !guesses.length && !pin) onDay(today);
  }, [day, today, guesses.length, pin, onDay]);

  const kms = guesses.map((g) => distanceKm(g, scene));
  const won = kms.some((k) => k <= WIN_KM);
  const over = isOver(guesses, scene);
  const misses = guesses.length - (won ? 1 : 0);
  const taken = longDate(scene.date);

  const guess = () => {
    if (!pin || over) return;
    const next = addGuess(guesses, load()[day] ?? [], pin, scene);
    setGuesses(next);
    save(day, next);
    setPin(null);
    // On a phone the photo sits above the map. Bring it back when the comparison opens.
    if (isOver(next, scene) && photo.current!.getBoundingClientRect().top < 0) {
      const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      photo.current!.scrollIntoView({ block: "start", behavior: calm ? "auto" : "smooth" });
    }
  };

  const send = async () => {
    const text = `${shareText(day, kms, won)}\n${location.origin}/saan-ito`;
    // The button says "Copy", so only a phone or a tablet opens its share menu.
    const touch = window.matchMedia("(pointer: coarse)").matches;
    const sent = await (touch ? share({ text }, text) : copy(text));
    setCopied({ shared: "", closed: "", copied: "Copied. Paste it anywhere.", failed: text }[sent]);
  };

  const hints = [
    GROUP[scene.group],
    scene.hint,
    `The province starts with the letter ${scene.province[0]}.`,
    `It is in ${scene.province}.`,
  ].slice(0, over ? 0 : misses);

  const old = {
    src: `/game/scenes/${scene.id}.webp`,
    label: scene.date.slice(0, 4),
    // The date would help a player too much, so it comes with the answer.
    detail: over ? `Spy satellite, ${taken}` : "Spy satellite",
    alt: over ? `${scene.label} from space on ${taken}` : "The mystery place, seen from space",
  };

  const toToday = day < today && (
    <button type="button" onClick={() => onDay(today)}>
      Go to today's puzzle
    </button>
  );

  return (
    <main className={over ? "game over" : "game"}>
      <section className="puzzle" aria-label="The photo" ref={photo}>
        {over && scene.today ? (
          <Viewer
            left={old}
            right={{
              src: `/game/today/${scene.id}.webp`,
              label: scene.today.date.slice(0, 4),
              detail: `Sentinel-2, ${longDate(scene.today.date)}`,
              alt: `${scene.label} from space on ${longDate(scene.today.date)}`,
            }}
            image={IMAGE}
            introKey={`${scene.id}-solved`}
          />
        ) : (
          <figure className="film">
            {film !== "failed" && (
              <img
                src={old.src}
                alt={old.alt}
                width={IMAGE.w}
                height={IMAGE.h}
                onLoad={() => setFilm("ready")}
                onError={() => setFilm("failed")}
              />
            )}
            {film !== "ready" && <Developing onRetry={film === "failed" ? () => setFilm("loading") : undefined} />}
          </figure>
        )}
      </section>

      <section className="play" aria-label="Your guess">
        <header>
          {!over && record && <p className="record">{record}</p>}
          <h1>
            Saan ito?{" "}
            <span>
              #{day}, {dayMonth(dayDate(day))}
            </span>
          </h1>
          {!over && (
            <p>
              Where is this? A US spy satellite took the photo in {scene.date.slice(0, 4)}. It shows 12 by 9 km, with
              north up. Tap the map to guess. You have {TRIES} tries. To win, the place must be inside the ring around
              your pin, within {WIN_KM} km.
            </p>
          )}
        </header>

        <GuessMap shapes={shapes} pin={pin} past={guesses} answer={over ? scene : null} onPin={setPin} />

        <div className="talk" aria-live="polite">
          {over && (
            <div className="result">
              {!won && <p>No tries left. The answer is:</p>}
              <h2>{scene.label}</h2>
              <p>
                {scene.province}, photographed on {taken}. {scene.hint}
              </p>
              <div className="acts">
                <button type="button" className="go" onClick={send}>
                  Copy your result
                </button>
                <p role="status">{copied}</p>
              </div>
            </div>
          )}
          {guesses.length > 0 && (
            <ol className="tries">
              {guesses.map((g, i) => (
                <li key={i} className={grade(kms[i]!)}>
                  {kms[i]! <= WIN_KM ? (
                    <b>You found it, {kmText(kms[i]!)} from the centre.</b>
                  ) : (
                    <>
                      <b>{kmText(kms[i]!)} off.</b> {i < TRIES - 1 && `Go ${bearing(g, scene)}.`}
                    </>
                  )}
                </li>
              ))}
            </ol>
          )}
          {hints.length > 0 && <p className="hint">{hints[hints.length - 1]}</p>}
        </div>

        <div className="acts">
          {over ? (
            <>
              {day > 1 && (
                <button type="button" onClick={() => onDay(day - 1)}>
                  Play the puzzle before this
                </button>
              )}
              {toToday}
              {day === today && <p className="next">The next photo comes at midnight, Manila time.</p>}
            </>
          ) : (
            <>
              {guesses.length > 0 && (
                <p className="last" aria-hidden="true">
                  <b>{kmText(kms[kms.length - 1]!)} off.</b> Go {bearing(guesses[guesses.length - 1]!, scene)}.{" "}
                  {hints[hints.length - 1]}
                </p>
              )}
              <button type="button" className="go" disabled={!pin || film !== "ready"} onClick={guess}>
                {pin ? `Guess here (${guesses.length + 1} of ${TRIES})` : "Tap the map to place your pin"}
              </button>
              {toToday}
            </>
          )}
        </div>
      </section>
    </main>
  );
}
