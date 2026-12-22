/* Small tables of words and numbers as people paste them: from a spreadsheet, or typed with commas. */

/** Tabs win over semicolons, and those over commas. Quoted cells may hold any of them. */
export function readCells(text: string): string[][] {
  const clean = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  if (!clean) return [];
  const mark = clean.includes('\t') ? '\t' : clean.includes(';') ? ';' : ',';
  const rows: string[][] = [['']];
  let quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i];
    const row = rows[rows.length - 1];
    if (quoted) {
      if (c === '"' && clean[i + 1] === '"') { row[row.length - 1] += '"'; i++; } else if (c === '"') quoted = false; else row[row.length - 1] += c;
    } else if (c === '"' && row[row.length - 1] === '') quoted = true;
    else if (c === mark) row.push('');
    else if (c === '\n') rows.push(['']);
    else row[row.length - 1] += c;
  }
  return rows.map((r) => r.map((c) => c.trim()));
}

/** Reads 1200, 1,200.5, 1.200,5, "Rp 1.200" and 45%. Anything else is 0. */
export function readAmount(text: string): number {
  let s = text.replace(/[^\d.,-]/g, '');
  const [dot, comma] = [s.lastIndexOf('.'), s.lastIndexOf(',')];
  if (dot >= 0 && comma >= 0) s = dot > comma ? s.replace(/,/g, '') : s.replace(/\./g, '').replace(',', '.');
  else {
    const mark = dot >= 0 ? '.' : ',';
    // Several of them, or three digits after one, group thousands. "0.125" doesn't.
    const thousands = s.split(mark).length > 2 || new RegExp(`^-?[1-9]\\d{0,2}\\${mark}\\d{3}$`).test(s);
    s = thousands ? s.split(mark).join('') : s.replace(',', '.');
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}
