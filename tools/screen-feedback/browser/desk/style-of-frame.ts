import type { PageStyle } from "../../core/page-colors.ts";

const properties = {
  ground: "color",
  text: "color",
  accent: "color",
  onAccent: "color",
  font: "font-family",
} as const;

export function styleOfFrame(style: PageStyle): PageStyle {
  const isUnfit = ([name, property]: [string, string]): boolean => {
    const value = Reflect.get(style, name) as string | undefined;
    return value !== undefined && !CSS.supports(property, value);
  };
  const unfit = Object.entries(properties)
    .filter(isUnfit)
    .map(([name]) => [name, undefined]);
  return Object.fromEntries(
    Object.entries({ ...style, ...Object.fromEntries(unfit) }).filter(
      ([, value]) => value !== undefined,
    ),
  );
}
