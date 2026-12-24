export type Stop = {
  id: string;
  file: string;
  date: string;
  satellite: string;
  source: "spy" | "landsat" | "sentinel";
  photos: string[];
  native_m: number;
};

export type Place = {
  id: string;
  name: string;
  width: number;
  height: number;
  pixel_m: number;
  corners: [number, number][];
  stops: Stop[];
  spy_cover: number;
  check_2001: { patches: number; median_m: number; p80_m: number; wide_median_m: number; near_share: number } | null;
};

/** One of the two pictures in the viewer. */
export type Side = {
  src: string;
  /** A smaller copy, for a narrow viewer. */
  small?: string;
  /** A tiny copy of this same picture, which shows while the photos load. */
  thumb?: string;
  label: string;
  detail: string;
  alt: string;
};

export type Mark = {
  /** Position in picture pixels. */
  x: number;
  y: number;
  side: "then" | "now";
  /** The picture that this label belongs to. Without it: the oldest picture for "then", the newest one for "now". */
  on?: string;
  label: string;
};

export type Source = { name: string; url: string };

export type Theme =
  | "Volcanoes and mudflows"
  | "Rivers that moved"
  | "Dams and lakes"
  | "New land and lost land by the sea"
  | "Growing towns and cities"
  | "Airports and old bases"
  | "Factories, mines and power";

export type Story = {
  id: string;
  theme: Theme;
  title: string;
  lead: string;
  body: string[];
  limits: string;
  /** Opens the place with this picture on the left. The oldest picture stays one tap away. */
  left?: string;
  /** Where the line rests, as an x in picture pixels. Without it, the line rests beside the labels of today. */
  rest?: number;
  marks: Mark[];
  sources: Source[];
};

export type Scene = {
  id: string;
  lon: number;
  lat: number;
  date: string;
  group: "Luzon" | "Visayas" | "Mindanao";
  province: string;
  town: string;
  label: string;
  hint: string;
  difficulty: 1 | 2 | 3;
  photo: string;
  /** A photo that came from the map does not have it. */
  error_m?: number;
  source?: string;
  today?: { date: string; satellite: string } | null;
};
