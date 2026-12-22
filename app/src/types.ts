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
  check_2001: { patches: number; median_m: number; p80_m: number } | null;
};

export type Mark = {
  /** Position in picture pixels. */
  x: number;
  y: number;
  side: "then" | "now";
  label: string;
};

export type Source = { name: string; url: string };

export type Story = {
  id: string;
  title: string;
  lead: string;
  body: string[];
  limits: string;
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
  error_m: number;
  source?: string;
  today?: { date: string; satellite: string } | null;
};
