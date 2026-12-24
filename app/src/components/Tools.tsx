import { useState } from "react";
import { copy, drawPoster, fileName, saveFile, share, type Poster, type Sent } from "../lib/take";

type Props = {
  id: string;
  title: string;
  picture: Poster;
  /** The code that puts the two pictures on another site. */
  embed: string;
};

/** The row under the two pictures: send them, save them, or put them on another site. */
export function Tools({ id, title, picture, embed }: Props) {
  const [said, setSaid] = useState("");
  const [busy, setBusy] = useState(false);
  const { address, sides, credit } = picture;

  /** Without a clipboard, the visitor gets the text to copy by hand. */
  const tell = (sent: Sent, what: string, text: string) =>
    setSaid({ shared: "", closed: "", copied: `${what} copied.`, failed: `Copy this: ${text}` }[sent]);

  const download = async () => {
    setBusy(true);
    setSaid("Making the file…");
    try {
      saveFile(await drawPoster(picture), fileName(id, sides[0].label, sides[1].label));
      setSaid("File saved.");
    } catch {
      setSaid("The pictures did not load. Try again.");
    }
    setBusy(false);
  };

  return (
    <div className="tools">
      <div className="acts-row">
        <button
          type="button"
          onClick={async () => tell(await share({ title, url: address }, address), "Address", address)}
        >
          Share
        </button>
        <button type="button" onClick={download} disabled={busy}>
          Download
        </button>
        <button type="button" onClick={async () => tell(await copy(embed), "Code", embed)}>
          Embed
        </button>
        <p role="status">{said}</p>
      </div>
      <p className="credit">{credit}</p>
      {/* Only on paper, so that a reader of a handout can find the page. */}
      <p className="address">This page: {address}</p>
    </div>
  );
}
