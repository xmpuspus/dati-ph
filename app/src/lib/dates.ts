const MONTHS = "January February March April May June July August September October November December".split(" ");

const parts = (iso: string) => iso.split("-").map(Number) as [number, number, number];

export function longDate(iso: string): string {
  const [y, m, d] = parts(iso);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

export function dayMonth(iso: string): string {
  const [, m, d] = parts(iso);
  return `${d} ${MONTHS[m - 1]}`;
}

/** The style printed on the film edge. */
export function shortDate(iso: string): string {
  const [y, m, d] = parts(iso);
  return `${String(d).padStart(2, "0")} ${MONTHS[m - 1]!.slice(0, 3).toUpperCase()} ${String(y).slice(2)}`;
}
