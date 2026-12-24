import { useEffect, useState } from "react";
import { dayNumber, readSaved } from "./game";

/** Follows the date in Manila while the page stays open. */
export function useToday(): number {
  const [today, setToday] = useState(() => dayNumber(new Date()));
  useEffect(() => {
    const check = () => setToday(dayNumber(new Date()));
    // Each second, because an open map must not show the new answer after midnight.
    const timer = setInterval(check, 1000);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  return today;
}

/** The browser keeps the guesses of the game under this name. */
export const KEY = "dati-saan-ito";

function guessedOn(day: number): boolean {
  try {
    return !!readSaved(localStorage.getItem(KEY))[day]?.length;
  } catch {
    // Without storage nobody can tell, and a dot that never goes away does not help.
    return true;
  }
}

/** Tells whether the photo of today still waits for the first guess. It looks again at each new page. */
export function usePhotoWaits(today: number): boolean {
  const [, look] = useState(0);
  useEffect(() => {
    const again = () => look((n) => n + 1);
    // The browser sends this event after a guess in another tab.
    addEventListener("storage", again);
    return () => removeEventListener("storage", again);
  }, []);
  return !guessedOn(today);
}
