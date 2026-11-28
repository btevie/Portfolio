/** Bracketed blanks left in a draft, like [account number]. Shown so nobody sends a letter that still has them. */
export const unfilledBlanks = (text: string): string[] => [...new Set(text.match(/\[[A-Za-z][A-Za-z ]{1,30}\]/g) ?? [])];

export function UnfilledNotice({ text }: { text: string }) {
  const blanks = unfilledBlanks(text);
  if (!blanks.length) return null;
  return (
    <p role="status" data-testid="unfilled-notice" className="rounded-lg bg-warn-bg px-3 py-2 text-xs text-warn ring-1 ring-warn-line">
      Still to fill in before you send: {blanks.map((b) => <mark key={b} className="mx-0.5 rounded bg-warn/20 px-1 font-mono text-warn">{b}</mark>)}
    </p>
  );
}
