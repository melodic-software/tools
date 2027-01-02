const question = "screen-feedback: is there a tool around this frame?";
const answer = "screen-feedback: there is a tool around this frame.";
const patienceMilliseconds = 1000;
const pauseMilliseconds = 100;

function pagesAround(): readonly Window[] {
  const around: Window[] = [];
  for (let at: Window = window; at !== top; at = at.parent) {
    around.push(at.parent);
  }
  return around;
}

export function tellFrames(signal?: AbortSignal): void {
  addEventListener(
    "message",
    ({ data, source }) => {
      if (data === question) {
        source?.postMessage(answer, { targetOrigin: "*" });
      }
    },
    { ...(signal && { signal }) },
  );
}

export function unlessToolAround(open: () => void): void {
  const around = pagesAround();
  if (around.length === 0) {
    open();
    return;
  }
  const over = new AbortController();
  const ask = (): void => {
    for (const page of around) {
      page.postMessage(question, "*");
    }
  };
  addEventListener(
    "message",
    ({ data, source }) => {
      if (data === answer && around.some((page) => page === source)) {
        over.abort();
      }
    },
    { signal: over.signal },
  );
  const asking = setInterval(ask, pauseMilliseconds);
  const waiting = setTimeout(() => {
    over.abort();
    open();
  }, patienceMilliseconds);
  over.signal.addEventListener("abort", () => {
    clearInterval(asking);
    clearTimeout(waiting);
  });
  ask();
}
