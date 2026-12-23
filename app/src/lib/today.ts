import { useEffect, useState } from "react";
import { dayNumber } from "./game";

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
