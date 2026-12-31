import type { CanvasItem } from '../types/workspace';

/*
 * The order of the cards on the Board, highest first. A card nobody moved stands at the moment it was made, so new
 * cards come on top. A moved one gets a number between its new neighbours, so moving a card saves that card only.
 */

type Card = Pick<CanvasItem, 'id' | 'x' | 'y' | 'boardOrder'>;
const ROOM = 0.01;

/** Ids look like `ci-<time in base 36>-<random>`. */
const madeAt = (id: string): number => {
  const parsed = parseInt(id.split('-')[1] ?? '', 36);
  return Number.isFinite(parsed) ? parsed : 0;
};
const rank = (card: Card): number => card.boardOrder ?? madeAt(card.id);

export const sortBoard = <T extends Card>(cards: T[]): T[] =>
  [...cards].sort((a, b) => rank(b) - rank(a) || a.y - b.y || a.x - b.x || a.id.localeCompare(b.id));

/**
 * The new numbers after putting a card in front of another one, or at the end with `before` null. `cards` are all cards
 * of the board in their order. Mostly only the moved card changes; where there is no room its neighbours make some.
 */
export function moveOnBoard(cards: Card[], id: string, before: string | null): Map<string, number> {
  const moved = cards.find((c) => c.id === id);
  if (!moved || before === id) return new Map();
  const rest = cards.filter((c) => c.id !== id);
  const at = before === null ? rest.length : rest.findIndex((c) => c.id === before);
  if (at < 0 || cards.indexOf(moved) === at) return new Map();
  const line = [...rest.slice(0, at), moved, ...rest.slice(at)];
  const old = line.map((c, i) => (i === at ? NaN : rank(c)));
  // From the moved card outwards until the numbers around have room for everything in between.
  let from = at; let to = at;
  for (;;) {
    const high = from > 0 ? old[from - 1] : (to + 1 < line.length ? old[to + 1] : 0) + (to - from + 2) * 1000;
    const low = to + 1 < line.length ? old[to + 1] : high - (to - from + 2) * 1000;
    const step = (high - low) / (to - from + 2);
    if (step >= ROOM) return new Map(line.slice(from, to + 1).map((c, i) => [c.id, high - step * (i + 1)]));
    if (from > 0) from--;
    if (to + 1 < line.length) to++;
  }
}

/** The cards that are on the Board. They are on the canvas too: it is the same card in both places. */
export const BOARD_KINDS: ReadonlySet<string> = new Set(['image', 'swatch', 'link', 'font_pair', 'ui_snippet', 'before_after', 'gradient', 'icon', 'motion']);
