import { type Box, isTouching, type Point, type Size } from "./shapes.ts";

function besides(wanted: Box, y: number, others: readonly Box[], gap: number): Box {
  let place = { ...wanted, y };
  for (
    let other = others.find((one) => isTouching(place, one, gap));
    other;
    other = others.find((one) => isTouching(place, one, gap))
  ) {
    place = { ...place, x: other.x + other.width + gap };
  }
  return place;
}

function freePlace(wanted: Box, others: readonly Box[], room: Size, gap: number): Box | undefined {
  const row = wanted.height + gap;
  for (let away = 0; away <= room.height; away += row) {
    for (const y of [wanted.y + away, wanted.y - away]) {
      const place = besides(wanted, y, others, gap);
      if (y >= 0 && y + wanted.height <= room.height && place.x + wanted.width <= room.width) {
        return place;
      }
    }
  }
  return undefined;
}

export function movedApart<One extends Box>(
  all: readonly One[],
  room: Size,
  gap: number,
): readonly (One & Point)[] {
  const placed: One[] = [];
  for (const one of all) {
    const isFree = !placed.some((other) => isTouching(one, other, 0));
    const { x, y } = isFree ? one : (freePlace(one, placed, room, gap) ?? one);
    placed.push({ ...one, x, y });
  }
  return placed;
}
