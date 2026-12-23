import { escape } from "./pages";
import type { Size } from "./view";

export const fileName = (id: string, from: string, to: string) => `dati-${id}-${from}-${to}.jpg`;

/** The code that puts a story on another site. */
export const embedCode = (site: string, path: string, title: string) =>
  `<iframe src="${escape(site + path)}" title="${escape(title)}" width="640" height="480" loading="lazy" style="border:0;max-width:100%"></iframe>`;

/** Sizes of the picture file. One unit is one pixel when the file is 1,200 px wide. */
export function posterLayout(image: Size) {
  if (!(image.w > 0 && image.h > 0 && Number.isFinite(image.w * image.h))) throw new Error("The pictures have no size");
  const gap = Math.round(image.w / 100);
  const right = image.w + gap;
  const width = right + image.w;
  const unit = width / 1200;
  return { width, height: image.h + Math.round(130 * unit), unit, right };
}

type PosterSide = { src: string; label: string; detail: string };
export type Poster = { name: string; image: Size; sides: [PosterSide, PosterSide]; credit: string; address: string };

async function load(src: string) {
  const img = new Image();
  img.src = src;
  await img.decode();
  return img;
}

/** Draws the two full-size pictures side by side, with the place, the dates, the credit and the address under them. */
export async function drawPoster({ name, image, sides, credit, address }: Poster): Promise<Blob> {
  const { width, height, unit, right } = posterLayout(image);
  const font = (weight: number, size: number, family = "B612") => `${weight} ${size * unit}px "${family}", sans-serif`;
  const [pictures] = await Promise.all([
    Promise.all(sides.map((s) => load(s.src))),
    // A canvas does not wait for a font that the page has not used yet.
    Promise.all([font(400, 13), font(700, 24), font(400, 34, "Covered By Your Grace")].map((f) => document.fonts.load(f))),
  ]);

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const pen = canvas.getContext("2d")!;
  pen.fillStyle = "#0e0f0c";
  pen.fillRect(0, 0, width, height);

  const edge = 14 * unit;
  const write = (text: string, x: number, y: number, style: string, colour: string, room: number) => {
    pen.font = style;
    pen.fillStyle = colour;
    pen.fillText(text, x, image.h + y * unit, room);
    return pen.measureText(text).width;
  };
  sides.forEach((side, i) => {
    const x = i * right;
    pen.drawImage(pictures[i]!, x, 0, image.w, image.h);
    const used = write(side.label, x + edge, 32, font(700, 24), "#ece8db", image.w);
    write(side.detail, x + edge + used + 12 * unit, 32, font(400, 15), "#ece8db", image.w - used - 3 * edge);
  });
  const room = width - 2 * edge;
  write(name, edge, 72, font(400, 34, "Covered By Your Grace"), "#f5cf3d", room);
  write(credit, edge, 96, font(400, 13), "#ece8db", room);
  write(address, edge, 117, font(400, 13), "#ece8db", room);

  return new Promise((done, fail) =>
    canvas.toBlob((blob) => (blob ? done(blob) : fail(new Error("The browser made no file"))), "image/jpeg", 0.85),
  );
}

export function saveFile(file: Blob, name: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = name;
  link.click();
  // Some browsers read the file after the click has ended.
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

export type Sent = "shared" | "closed" | "copied" | "failed";

export async function copy(text: string): Promise<Sent> {
  try {
    await navigator.clipboard.writeText(text);
    return "copied";
  } catch {
    return "failed";
  }
}

/** Opens the share menu of the device. Without a menu, it copies the text. */
export async function share(data: ShareData, text: string): Promise<Sent> {
  if (!navigator.share) return copy(text);
  try {
    await navigator.share(data);
    return "shared";
  } catch (e) {
    return (e as Error).name === "AbortError" ? "closed" : copy(text);
  }
}
