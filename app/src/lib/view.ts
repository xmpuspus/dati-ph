export type Size = { w: number; h: number };
export type Point = { x: number; y: number };
/** x and y move the picture's centre away from the stage's centre, in screen pixels. */
export type View = { x: number; y: number; zoom: number };

export const MAX_ZOOM = 5;

export function coverScale(stage: Size, image: Size): number {
  return Math.max(stage.w / image.w, stage.h / image.h);
}

export function clampPan(v: View, stage: Size, image: Size): View {
  const s = coverScale(stage, image) * v.zoom;
  const roomX = Math.max(0, (image.w * s - stage.w) / 2);
  const roomY = Math.max(0, (image.h * s - stage.h) / 2);
  return {
    zoom: v.zoom,
    x: Math.min(roomX, Math.max(-roomX, v.x)),
    y: Math.min(roomY, Math.max(-roomY, v.y)),
  };
}

export function toStage(p: Point, v: View, stage: Size, image: Size): Point {
  const s = coverScale(stage, image) * v.zoom;
  return {
    x: stage.w / 2 + v.x + (p.x - image.w / 2) * s,
    y: stage.h / 2 + v.y + (p.y - image.h / 2) * s,
  };
}

export function zoomAt(v: View, zoom: number, at: Point, stage: Size, image: Size): View {
  const next = Math.min(MAX_ZOOM, Math.max(1, zoom));
  const k = next / v.zoom;
  const cx = at.x - stage.w / 2;
  const cy = at.y - stage.h / 2;
  return clampPan({ zoom: next, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k }, stage, image);
}
