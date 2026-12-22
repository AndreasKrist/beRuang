import { createNode, solid, type Edit, type Nodes } from './document.ts';
import { ancestorsOf, childrenOf } from './document.ts';
import type { DesignNode, TableLook } from './types.ts';

/*
 * Tables. A table is a column of rows, and a row is a row of cells with a text in each: ordinary auto
 * layout that can be restyled and nested like anything else. `table` on the outer frame remembers how it
 * should look, so rows and columns that are added later match.
 */

export const NEW_TABLE: TableLook = { header: true, borders: 'all', line: '#D9D2C3', headFill: '#16161A', headText: '#FFFFFF' };
const CELL = { pad: 12, min: 40 };

/** The table a layer is, or is in. */
export function tableAbove(nodes: Nodes, id: string): string | null {
  return [id, ...ancestorsOf(nodes, id)].find((a) => nodes[a]?.table) ?? null;
}
export const rowsOf = (nodes: Nodes, id: string): DesignNode[] => childrenOf(nodes, id).filter((r) => r.type === 'frame' && r.layout?.direction === 'row');
export const cellsOf = (nodes: Nodes, row: string): DesignNode[] => childrenOf(nodes, row).filter((c) => c.type === 'frame');
const textIn = (nodes: Nodes, id: string): DesignNode | undefined => {
  for (const k of childrenOf(nodes, id)) { const t = k.type === 'text' ? k : textIn(nodes, k.id); if (t) return t; }
  return undefined;
};

/** The words in every cell, for editing them all at once. */
export const tableData = (nodes: Nodes, id: string): string[][] => rowsOf(nodes, id).map((r) => cellsOf(nodes, r.id).map((c) => textIn(nodes, c.id)?.text ?? ''));

/** Where in a table a layer is. */
export function cellAt(nodes: Nodes, table: string, id: string): { row: number; column: number } | null {
  const chain = new Set([id, ...ancestorsOf(nodes, id)]);
  const rows = rowsOf(nodes, table);
  const row = rows.findIndex((r) => chain.has(r.id));
  if (row < 0) return null;
  return { row, column: cellsOf(nodes, rows[row].id).findIndex((c) => chain.has(c.id)) };
}

function addCell(edit: Edit, row: string, width: number, text: string, like?: DesignNode): string {
  const sample = like && textIn(edit.nodes, like.id);
  const { parentId: _p, order: _o, id: _i, ...look } = like ?? ({} as Partial<DesignNode>);
  const cell = edit.insert(createNode('frame', {
    fills: [], clip: false, layout: { direction: 'column', gap: 0, padding: [CELL.pad * 0.75, CELL.pad, CELL.pad * 0.75, CELL.pad], justify: 'center', align: 'start', wrap: false },
    sizeX: 'fill', sizeY: 'hug', minHeight: CELL.min, height: CELL.min, ...look, name: 'Cell', parentId: row, order: edit.topOrder(row), width,
  })).id;
  const { parentId: _q, order: _r, id: _s, runs: _u, ...words } = sample ?? ({} as Partial<DesignNode>);
  const base = createNode('text', { parentId: cell, order: 'V' });
  edit.insert(createNode('text', {
    textResize: 'auto-height', sizeX: 'fill', fills: [solid('#16161A')], textStyle: { ...base.textStyle!, fontSize: 15, lineHeight: 1.35 }, ...words,
    name: 'Text', parentId: cell, order: 'V', width: Math.max(1, width - CELL.pad * 2), text,
  }));
  return cell;
}

/** Lines and header colors, on every row and cell. */
export function dressTable(edit: Edit, id: string, look: TableLook): void {
  edit.patch(id, { table: look, strokes: look.borders === 'none' ? [] : [solid(look.line)], strokeWidth: look.borders === 'all' ? 1 : 0, strokeSides: look.borders === 'rows' ? [1, 0, 1, 0] : undefined, strokeAlign: 'inside' });
  const rows = rowsOf(edit.nodes, id);
  rows.forEach((row, i) => {
    const head = look.header && i === 0;
    const last = i === rows.length - 1;
    const wasHead = row.name === 'Header';
    edit.patch(row.id, {
      name: head ? 'Header' : 'Row',
      ...(head ? { fills: [solid(look.headFill)] } : wasHead ? { fills: [] } : {}),
      strokes: look.borders === 'none' || last ? [] : [solid(look.line)], strokeWidth: 0, strokeSides: look.borders === 'none' || last ? undefined : [0, 0, 1, 0], strokeAlign: 'inside',
    });
    const cells = cellsOf(edit.nodes, row.id);
    cells.forEach((cell, c) => {
      const line = look.borders === 'all' && c < cells.length - 1;
      edit.patch(cell.id, { strokes: line ? [solid(look.line)] : [], strokeWidth: 0, strokeSides: line ? [0, 1, 0, 0] : undefined, strokeAlign: 'inside' });
      const text = textIn(edit.nodes, cell.id);
      if (text && head) edit.patch(text.id, { fills: [solid(look.headText)], textStyle: { ...text.textStyle!, fontWeight: 700 } });
      else if (text && wasHead) edit.patch(text.id, { fills: [solid('#16161A')], textStyle: { ...text.textStyle!, fontWeight: 400 } });
    });
  });
}

function addRow(edit: Edit, table: string, texts: string[], widths: number[], like?: DesignNode): string {
  const width = edit.nodes[table].width;
  const { parentId: _p, order: _o, id: _i, ...look } = like ?? ({} as Partial<DesignNode>);
  const row = edit.insert(createNode('frame', {
    fills: [], clip: false, layout: { direction: 'row', gap: 0, padding: [0, 0, 0, 0], justify: 'start', align: 'start', wrap: false }, sizeX: 'fill', sizeY: 'hug', height: CELL.min,
    ...look, name: 'Row', parentId: table, order: edit.topOrder(table), width,
  })).id;
  const samples = like ? cellsOf(edit.nodes, like.id) : [];
  texts.forEach((t, c) => addCell(edit, row, widths[c] ?? width / texts.length, t, samples[c] ?? samples.at(-1)));
  return row;
}

export function insertTable(edit: Edit, parentId: string, x: number, y: number, width: number, name: string, data: string[][], look: TableLook = NEW_TABLE): string {
  const id = edit.insert(createNode('frame', {
    parentId, order: edit.topOrder(parentId), name, x, y, width, height: data.length * CELL.min, fills: [solid('#FFFFFF')], radius: [10, 10, 10, 10], clip: true, sizeY: 'hug', table: look,
    layout: { direction: 'column', gap: 0, padding: [0, 0, 0, 0], justify: 'start', align: 'start', wrap: false },
  })).id;
  const columns = Math.max(1, ...data.map((r) => r.length));
  for (const row of data) addRow(edit, id, Array.from({ length: columns }, (_, c) => row[c] ?? ''), []);
  dressTable(edit, id, look);
  return id;
}

/** Writes new words into the cells, adding and removing rows and columns to fit. What stays keeps its look. */
export function setTableData(edit: Edit, id: string, data: string[][]): void {
  const columns = Math.max(1, ...data.map((r) => r.length));
  const lines = data.length ? data : [['']];
  for (const extra of rowsOf(edit.nodes, id).slice(lines.length)) edit.remove(extra.id);
  for (const row of rowsOf(edit.nodes, id)) {
    const cells = cellsOf(edit.nodes, row.id);
    for (const extra of cells.slice(columns)) edit.remove(extra.id);
    for (let c = cells.length; c < columns; c++) addCell(edit, row.id, cells.at(-1)?.width ?? 80, '', cells.at(-1));
  }
  lines.forEach((line, i) => {
    const rows = rowsOf(edit.nodes, id);
    const texts = Array.from({ length: columns }, (_, c) => line[c] ?? '');
    if (!rows[i]) { const like = rows.at(-1); addRow(edit, id, texts, cellsOf(edit.nodes, like?.id ?? '').map((c) => c.width), like?.name === 'Header' ? undefined : like); return; }
    cellsOf(edit.nodes, rows[i].id).forEach((cell, c) => {
      const t = textIn(edit.nodes, cell.id);
      if (t && t.text !== texts[c]) edit.patch(t.id, { text: texts[c], runs: undefined });
    });
  });
  dressTable(edit, id, edit.nodes[id].table ?? NEW_TABLE);
}

export type TableChange = 'row-before' | 'row-after' | 'row-remove' | 'column-before' | 'column-after' | 'column-remove';
/** Adds or removes at a spot, by moving the words: every cell keeps the look of its place. */
export function changeTable(edit: Edit, id: string, at: { row: number; column: number }, what: TableChange): void {
  const data = tableData(edit.nodes, id);
  const { row, column } = { row: Math.max(0, at.row), column: Math.max(0, at.column) };
  const blank = () => data[0].map(() => '');
  if (what === 'row-before') data.splice(row, 0, blank());
  else if (what === 'row-after') data.splice(row + 1, 0, blank());
  else if (what === 'row-remove') { if (data.length > 1) data.splice(row, 1); }
  else if (what === 'column-remove') { if (data[0].length > 1) data.forEach((r) => r.splice(column, 1)); }
  else data.forEach((r) => r.splice(column + (what === 'column-after' ? 1 : 0), 0, ''));
  setTableData(edit, id, data);
}
