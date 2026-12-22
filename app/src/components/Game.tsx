import { useEffect, useMemo, useState } from "react";
import { longDate } from "../lib/dates";
import { bearing, dayNumber, distanceKm, grade, order, shareText, TRIES, WIN_KM, type Spot } from "../lib/game";
import type { Shapes } from "../lib/map";
import type { Scene } from "../types";
import { GuessMap } from "./GuessMap";
import { Viewer } from "./Viewer";

const KEY = "dati-saan-ito";
const IMAGE = { w: 1200, h: 900 };
const GROUP: [number, string][] = [
  [12.6, "It is in Luzon or nearby."],
  [9.8, "It is in the Visayas, or near that latitude."],
  [0, "It is in the south, near Mindanao or Palawan."],
];

type Saved = Record<string, Spot[]>;

function load(): Saved {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Saved;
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

const kmText = (km: number) => (km < 10 ? "under 10 km" : `${Math.round(km / 5) * 5} km`);

export function Game({ scenes, shapes }: { scenes: Scene[]; shapes: Shapes }) {
  const today = dayNumber(new Date());
  const [day, setDay] = useState(today);
  const [guesses, setGuesses] = useState<Spot[]>(() => load()[today] ?? []);
  const [pin, setPin] = useState<Spot | null>(null);
  const [copied, setCopied] = useState("");

  const scene = useMemo(() => {
    const ids = order(scenes.map((s) => s.id));
    const id = ids[(day - 1) % ids.length];
    return scenes.find((s) => s.id === id)!;
  }, [scenes, day]);

  useEffect(() => {
    setGuesses(load()[day] ?? []);
    setPin(null);
    setCopied("");
  }, [day]);

  const kms = guesses.map((g) => distanceKm(g, scene));
  const won = kms.some((k) => k <= WIN_KM);
  const over = won || guesses.length >= TRIES;
  const misses = guesses.length - (won ? 1 : 0);
  const taken = longDate(scene.date);

  const guess = () => {
    if (!pin || over) return;
    const next = [...guesses, pin];
    setGuesses(next);
    save(day, next);
    setPin(null);
  };

  const share = async () => {
    const text = `${shareText(day, kms, won)}\n${location.origin}/saan-ito`;
    try {
      await navigator.clipboard.writeText(text);
      setCopied("Copied. Paste it anywhere.");
    } catch {
      setCopied(text);
    }
  };

  const hints = [
    GROUP.find(([lat]) => scene.lat >= lat)![1],
    scene.hint,
    `The province starts with the letter ${scene.province[0]}.`,
    `It is in ${scene.province}.`,
  ].slice(0, over ? 0 : misses);

  const old = {
    src: `/game/scenes/${scene.id}.webp`,
    label: scene.date.slice(0, 4),
    detail: "Spy satellite",
    alt: over ? `${scene.label} from space on ${taken}` : "The mystery place, seen from space",
  };

  return (
    <main className="game">
      <section className="puzzle" aria-label="The photo">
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
            <img src={old.src} alt={old.alt} width={IMAGE.w} height={IMAGE.h} />
          </figure>
        )}
      </section>

      <section className="play" aria-label="Your guess">
        <header>
          <h1>Saan ito?</h1>
          <p>
            Where is this? A US spy satellite took the photo in {scene.date.slice(0, 4)}. It shows 12 by 9 km, with north
            up. You have {TRIES} tries, and a guess within {WIN_KM} km wins.
          </p>
        </header>

        <GuessMap shapes={shapes} pin={pin} past={guesses} answer={over ? scene : null} onPin={setPin} />

        <div className="talk" aria-live="polite">
          {guesses.length > 0 && (
            <ol className="tries">
              {guesses.map((g, i) => (
                <li key={i} className={grade(kms[i]!)}>
                  {kms[i]! <= WIN_KM ? (
                    <b>You found it, {kmText(kms[i]!)} from the centre.</b>
                  ) : (
                    <>
                      <b>{kmText(kms[i]!)} off.</b> Go {bearing(g, scene)}.
                    </>
                  )}
                </li>
              ))}
            </ol>
          )}
          {hints.length > 0 && <p className="hint">{hints[hints.length - 1]}</p>}
          {over && (
            <div className="result">
              <h2>{scene.label}</h2>
              <p>
                {scene.province}, photographed on {taken}. {scene.hint}
              </p>
            </div>
          )}
        </div>

        {over ? (
          <div className="acts">
            <button type="button" className="go" onClick={share}>
              Copy your result
            </button>
            {day > 1 && (
              <button type="button" onClick={() => setDay(day - 1)}>
                Play the puzzle before this
              </button>
            )}
            {day < today && (
              <button type="button" onClick={() => setDay(today)}>
                Go to today's puzzle
              </button>
            )}
            {copied && (
              <p role="status" className="copied">
                {copied}
              </p>
            )}
            {day === today && <p className="next">The next photo comes at midnight, Manila time.</p>}
          </div>
        ) : (
          <button type="button" className="go" disabled={!pin} onClick={guess}>
            {pin ? `Guess here (${guesses.length + 1} of ${TRIES})` : "Tap the map to place your pin"}
          </button>
        )}
      </section>
    </main>
  );
}
