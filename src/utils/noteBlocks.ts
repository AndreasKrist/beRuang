import { plainTitle } from './plainTitle.ts';
// Keep notes interoperable with existing backups and synced plain-text bodies.
// Prefixes are kept verbatim so opening or editing one row never rewrites its neighbors.
export type NoteBlock = {
  kind: 'text' | 'check' | 'quote';
  prefix: string;
  text: string;
  done: boolean;
};

export function parseNote(body: string): NoteBlock[] {
  const blocks: NoteBlock[] = [];
  for (const line of body.split(/\r?\n/)) {
    const check = line.match(/^\s*(?:[-*]\s+)?\[([ xX]?)\][ \t]?/);
    const quote = line.match(/^\s*>[ \t]/);
    if (check) {
      blocks.push({ kind: 'check', prefix: check[0], text: line.slice(check[0].length), done: check[1].toLowerCase() === 'x' });
    } else if (quote) {
      blocks.push({ kind: 'quote', prefix: quote[0], text: line.slice(quote[0].length), done: false });
    } else {
      const last = blocks[blocks.length - 1];
      if (last?.kind === 'text') last.text += '\n' + line;
      else blocks.push({ kind: 'text', text: line, prefix: '', done: false });
    }
  }
  return blocks;
}

export function noteBody(blocks: NoteBlock[]) {
  return blocks.map((row) => row.prefix + row.text).join('\n');
}

export function newBlock(kind: NoteBlock['kind'], text = ''): NoteBlock {
  return { kind, text, done: false, prefix: kind === 'check' ? '[ ] ' : kind === 'quote' ? '> ' : '' };
}

export function toggleCheck(row: NoteBlock): NoteBlock {
  if (row.kind !== 'check') return row;
  const prefix = row.prefix.replace(/\[[ xX]?\]/, row.done ? '[ ]' : '[x]');
  return { ...row, prefix, done: !row.done };
}

export function moveCheck(rows: NoteBlock[], from: number, to: number) {
  if (from === to || rows[from]?.kind !== 'check' || rows[to]?.kind !== 'check'
    || rows[from].done !== rows[to].done) return rows;
  // Reorder within this group only, preserving text, quotes and completed positions.
  const slots = rows.flatMap((row, i) =>
    row.kind === 'check' && row.done === rows[from].done ? [i] : []
  );
  const items = slots.map((i) => rows[i]);
  items.splice(slots.indexOf(to), 0, ...items.splice(slots.indexOf(from), 1));
  const result = [...rows];
  slots.forEach((slot, i) => { result[slot] = items[i]; });
  return result;
}

export function editBlock(rows: NoteBlock[], index: number, text: string) {
  const row = rows[index];
  const [first, ...rest] = text.split(/\r?\n/);
  if (row.kind === 'text' || !rest.length) {
    return rows.map((item, i) => i === index ? { ...item, text } : item);
  }
  // A soft keyboard may produce a newline without an Enter key event.
  const extra = rest.map((line) => {
    const parsed = parseNote(line)[0];
    return row.kind === 'check' && parsed.kind === 'text' ? newBlock('check', line) : parsed;
  });
  return [...rows.slice(0, index), { ...row, text: first }, ...extra, ...rows.slice(index + 1)];
}

export function notePreview(body: string) {
  const rows = parseNote(body);
  const items = rows.filter((row) => row.kind === 'check' && row.text.trim().length > 0);
  const done = items.filter((row) => row.done).length;
  const text = rows.map((row) => row.text.trim().split('\n').map(plainTitle).join('\n')).filter(Boolean).join(' · ');
  return { text, done, total: items.length };
}
