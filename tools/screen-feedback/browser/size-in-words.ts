const step = 1000;
const units = ["byte", "kilobyte", "megabyte", "gigabyte"] as const;

export function sizeInWords(bytes: number): string {
  const digitsOf = (power: number): number => (power > 1 ? 1 : 0);
  const rounded = (power: number): number =>
    Number((bytes / step ** power).toFixed(digitsOf(power)));
  const filled = units.findLastIndex((_, at) => at === 0 || bytes >= step ** at);
  const power = rounded(filled) >= step && filled < units.length - 1 ? filled + 1 : filled;
  return new Intl.NumberFormat("en", {
    style: "unit",
    unit: units[power],
    unitDisplay: power === 0 ? "long" : "short",
    maximumFractionDigits: digitsOf(power),
  }).format(bytes / step ** power);
}
