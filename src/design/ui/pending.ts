/*
 * What is typed in a field but not taken over yet. Picking another layer takes it over first, for the layer it was
 * typed for; otherwise it would be lost, or land on the layer that was picked.
 */
const waiting = new Set<() => void>();

export const holdBack = (take: () => void): (() => void) => { waiting.add(take); return () => { waiting.delete(take); }; };
export function takeOver(): void {
  if (!waiting.size) return;
  const all = [...waiting];
  waiting.clear();
  all.forEach((take) => take());
}
