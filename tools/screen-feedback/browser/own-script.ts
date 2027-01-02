export function ownScript(): { readonly src: string; readonly tag: DOMStringMap } | undefined {
  const { currentScript: script } = document;
  return script instanceof HTMLScriptElement && script.src !== ""
    ? { src: script.src, tag: script.dataset }
    : undefined;
}
