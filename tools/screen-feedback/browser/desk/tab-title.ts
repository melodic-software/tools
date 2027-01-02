export function openTabTitle() {
  let title = document.title;
  let written = title;
  let count = 0;
  const ownTitles = new Map<string, string>();
  const changes = new MutationObserver(follow);

  function write(): void {
    const next = count > 0 ? `(${count}) ${title}` : title;
    if (next !== written) {
      document.title = next;
      written = document.title;
      ownTitles.set(written, title);
    }
  }
  function follow(): void {
    if (document.title !== written) {
      written = document.title;
      title = ownTitles.get(written) ?? written;
      write();
    }
  }
  return {
    ofPage(): string {
      follow();
      return title;
    },
    count(next: number): void {
      changes.observe(document.head, { childList: true, subtree: true, characterData: true });
      follow();
      count = next;
      write();
    },
    stop(): void {
      changes.disconnect();
      count = 0;
      follow();
      write();
    },
  };
}
