import { isColor, type PageStyle } from "../../core/page-colors.ts";

const colors: readonly (keyof PageStyle)[] = ["ground", "text", "accent", "onAccent"];

export function styleOfFrame(style: PageStyle): PageStyle {
  const isFit = (name: string, value: unknown): boolean => {
    if (colors.some((one) => one === name)) {
      return typeof value === "string" && isColor(value);
    }
    return name !== "font" || (typeof value === "string" && CSS.supports("font-family", value));
  };
  return Object.fromEntries(
    Object.entries(style).filter(([name, value]) => value !== undefined && isFit(name, value)),
  );
}
