import { year } from "../lib/address";
import { follow } from "../lib/input";
import { byTheme } from "../lib/themes";
import type { Place, Story } from "../types";
import { Split } from "./Split";

/** App.tsx leaves out a story without a place, so each story here has one. */
type Props = { places: Place[]; stories: Story[]; go: (to: string) => void };

/** Every story on one page, for someone who looks for a subject. */
export function Stories({ places, stories, go }: Props) {
  const years = (id: string) => {
    const { stops } = places.find((p) => p.id === id)!;
    return `${year(stops[0]!)} to ${year(stops.at(-1)!)}`;
  };
  return (
    <main className="stories">
      <h1>All {stories.length} stories</h1>
      {byTheme(stories).map(([theme, list]) => (
        <section key={theme}>
          <h2>{theme}</h2>
          <ul>
            {list.map((s) => (
              <li key={s.id}>
                <a href={`/${s.id}`} onClick={follow(() => go(`/${s.id}`))}>
                  <Split id={s.id} />
                  <b>{s.title}</b>
                  <span>{years(s.id)}</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </main>
  );
}
