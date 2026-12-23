import { follow } from "../lib/input";

type Props = { go: (to: string) => void };

/** Links to the two stories that start with a Landsat picture. captions.test.ts compares them with the data. */
export function CebuAndTacloban({ go }: Props) {
  const link = (to: string, name: string) => (
    <a href={to} onClick={follow(() => go(to))}>
      {name}
    </a>
  );
  return (
    <>
      {link("/cebu", "Cebu")} and {link("/tacloban", "Tacloban")}
    </>
  );
}
