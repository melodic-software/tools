/**
 * Calls `tell` each time the computer turns light or dark, for what is painted with colors of the
 * look and does not follow by itself. Answers with a way to stop.
 */
export function onNewColorScheme(tell: () => void): () => void {
  const isLight = matchMedia("(prefers-color-scheme: light)");
  isLight.addEventListener("change", tell);
  return () => isLight.removeEventListener("change", tell);
}
