import { ArrowDownToLine, ArrowLeftToLine, ArrowRightToLine, ArrowUpToLine, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';
import type { Actions } from '../actions';
import { CHART_KINDS, chartNumbers, drawChart, skippedRows } from '../model/charts';
import { readCells } from '../model/dataText';
import { childrenOf } from '../model/document';
import { drawQr, qrCode } from '../model/qr';
import { cellAt, changeTable, dressTable, setTableData, tableAbove, tableData, type TableChange } from '../model/table';
import type { ChartKind, ChartSpec, DesignNode, QrSpec, TableLook } from '../model/types';
import type { StringKey } from '../strings';
import { IconButton, Popover, Section, SelectField } from './controls';
import { ColorArea, useUsedColors } from './PaintEditor';
import type { Part } from './PropertiesPanel';

/** A small spreadsheet. Pasting several cells at once fills it from where the cursor is. */
function DataGrid({ data, label, say, onChange }: { data: string[][]; label: string; say: Part['say']; onChange: (data: string[][]) => void }) {
  const columns = Math.max(1, ...data.map((r) => r.length));
  const set = (row: number, column: number, value: string) => onChange(data.map((r, i) => (i === row ? Array.from({ length: columns }, (_, c) => (c === column ? value : r[c] ?? '')) : r)));
  const paste = (row: number, column: number, text: string): boolean => {
    const cells = readCells(text);
    if (cells.length < 2 && (cells[0]?.length ?? 0) < 2) return false;
    const width = Math.max(columns, column + Math.max(...cells.map((r) => r.length)));
    onChange(Array.from({ length: Math.max(data.length, row + cells.length) }, (_, i) => Array.from({ length: width }, (_, c) => cells[i - row]?.[c - column] ?? data[i]?.[c] ?? '')));
    return true;
  };
  const move = (e: React.KeyboardEvent<HTMLInputElement>, row: number, column: number) => {
    if (e.key !== 'Enter' && e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    (e.currentTarget.closest('table')?.rows[row + (e.key === 'ArrowUp' ? -1 : 1)]?.cells[column]?.querySelector('input') as HTMLInputElement | null)?.focus();
  };
  return (
    <div className="de-data">
      <div className="de-data__scroll">
        <table aria-label={label}>
          <tbody>
            {data.map((row, i) => (
              <tr key={i}>
                {Array.from({ length: columns }, (_, c) => (
                  <td key={c}><input aria-label={`${i + 1}, ${c + 1}`} value={row[c] ?? ''} onChange={(e) => set(i, c, e.target.value)} onKeyDown={(e) => move(e, i, c)}
                    onPaste={(e) => { if (paste(i, c, e.clipboardData.getData('text/plain'))) e.preventDefault(); }} /></td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="de-scale-bar">
        <button type="button" className="btn btn--secondary btn--sm" onClick={() => onChange([...data, Array(columns).fill('') as string[]])}>{say('dataAddRow')}</button>
        <button type="button" className="btn btn--secondary btn--sm" onClick={() => onChange(data.map((r) => [...Array.from({ length: columns }, (_, c) => r[c] ?? ''), '']))}>{say('dataAddColumn')}</button>
        <button type="button" className="btn btn--secondary btn--sm" disabled={data.length < 2} onClick={() => onChange(data.slice(0, -1))}>{say('dataLessRow')}</button>
        <button type="button" className="btn btn--secondary btn--sm" disabled={columns < 2} onClick={() => onChange(data.map((r) => r.slice(0, columns - 1)))}>{say('dataLessColumn')}</button>
      </div>
      <p className="de-hint">{say('dataPaste')}</p>
    </div>
  );
}

/** One swatch that opens a color picker. */
function Swatch({ actions, color, label, onChange }: { actions: Actions; color: string; label: string; onChange: (hex: string) => void }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const used = useUsedColors(actions.editor);
  return (
    <>
      <button type="button" className="de-chip" aria-label={label} title={label} aria-expanded={!!anchor} style={{ background: color }} onClick={(e) => setAnchor(anchor ? null : e.currentTarget)} />
      {anchor && <Popover anchor={anchor} label={label} onClose={() => setAnchor(null)}><ColorArea color={color} opacity={1} used={used} solidOnly onChange={onChange} /></Popover>}
    </>
  );
}

function TableSettings({ actions, table, picked, say }: { actions: Actions; table: string; picked: string; say: Part['say'] }) {
  const nodes = useStore(actions.editor.store, (s) => s.doc.nodes);
  const look = nodes[table].table!;
  const at = cellAt(nodes, table, picked);
  const dress = (change: Partial<TableLook>, key?: string) => actions.editor.edit((e) => { dressTable(e, table, { ...look, ...change }); }, key);
  const change = (what: TableChange) => actions.editor.edit((e) => { changeTable(e, table, at ?? { row: tableData(e.nodes, table).length - 1, column: tableData(e.nodes, table)[0].length - 1 }, what); return e.nodes[picked] ? [picked] : [table]; });
  const button = (what: TableChange, label: StringKey, icon: React.ReactNode) => <IconButton label={say(label)} onClick={() => change(what)}>{icon}</IconButton>;
  return (
    <Section title={say('table')} action={picked !== table && <button type="button" className="de-link" onClick={() => actions.editor.select([table])}>{say('tableSelect')}</button>}>
      <div className="de-buttons">
        <div role="group" aria-label={say('tableRows')}>
          {button('row-before', 'tableRowBefore', <ArrowUpToLine size={15} />)}{button('row-after', 'tableRowAfter', <ArrowDownToLine size={15} />)}{button('row-remove', 'tableRowRemove', <Trash2 size={14} />)}
        </div>
        <div role="group" aria-label={say('tableColumns')}>
          {button('column-before', 'tableColumnBefore', <ArrowLeftToLine size={15} />)}{button('column-after', 'tableColumnAfter', <ArrowRightToLine size={15} />)}{button('column-remove', 'tableColumnRemove', <Trash2 size={14} />)}
        </div>
      </div>
      <SelectField<TableLook['borders']> label={say('tableLines')} value={look.borders} options={[{ value: 'all', label: say('tableLinesAll') }, { value: 'rows', label: say('tableLinesRows') }, { value: 'none', label: say('tableLinesNone') }]} onChange={(borders) => dress({ borders })} />
      <label className="de-check"><input type="checkbox" checked={look.header} onChange={(e) => dress({ header: e.target.checked })} /><span>{say('tableHeader')}</span></label>
      <div className="de-paint-row">
        {look.header && <Swatch actions={actions} color={look.headFill} label={say('tableHeadFill')} onChange={(headFill) => dress({ headFill }, 'table-fill')} />}
        {look.header && <Swatch actions={actions} color={look.headText} label={say('tableHeadText')} onChange={(headText) => dress({ headText }, 'table-text')} />}
        {look.borders !== 'none' && <Swatch actions={actions} color={look.line} label={say('tableLineColor')} onChange={(line) => dress({ line }, 'table-line')} />}
      </div>
      <details className="de-fold"><summary>{say('dataEdit')}</summary><DataGrid data={tableData(nodes, table)} label={say('table')} say={say} onChange={(data) => actions.editor.edit((e) => { setTableData(e, table, data); return e.nodes[picked] ? [picked] : [table]; }, `table:${table}`)} /></details>
    </Section>
  );
}

const KIND_NAMES: Record<ChartKind, StringKey> = { bar: 'chartBar', line: 'chartLine', area: 'chartArea', pie: 'chartPie', donut: 'chartDonut' };
function ChartSettings({ actions, node, say }: { actions: Actions; node: DesignNode; say: Part['say'] }) {
  const spec = node.chart!;
  const set = (change: Partial<ChartSpec>, key?: string) => actions.editor.edit((e) => { drawChart(e, node.id, { ...spec, ...change }); return [node.id]; }, key && `${key}:${node.id}`);
  // Stretching the frame stretches what is in it; drawn again, everything has its right shape.
  const drawn = useRef({ width: node.width, height: node.height });
  const busy = useStore(actions.editor.store, (s) => s.busy);
  useEffect(() => {
    if (busy || (drawn.current.width === node.width && drawn.current.height === node.height)) return;
    drawn.current = { width: node.width, height: node.height };
    actions.editor.edit((e) => { if (e.nodes[node.id]?.chart) drawChart(e, node.id, e.nodes[node.id].chart!); return [node.id]; }, `chart-size:${node.id}`);
  }, [busy, node.width, node.height, node.id, actions]);
  const round = spec.kind === 'pie' || spec.kind === 'donut';
  const skipped = round ? skippedRows(spec.data) : 0;
  const { labels, series } = chartNumbers(spec.data);
  const count = round || (spec.kind === 'bar' && spec.varied && series.length === 1) ? labels.length : series.length;
  const check = (key: 'legend' | 'grid' | 'values' | 'smooth' | 'varied', label: StringKey) => <label className="de-check"><input type="checkbox" checked={!!spec[key]} onChange={(e) => set({ [key]: e.target.checked })} /><span>{say(label)}</span></label>;
  return (
    <Section title={say('chart')}>
      <div className="de-pills" role="group" aria-label={say('chart')}>
        {CHART_KINDS.map((k) => <button key={k} type="button" aria-pressed={spec.kind === k} onClick={() => set({ kind: k })}>{say(KIND_NAMES[k])}</button>)}
      </div>
      {check('legend', 'chartLegend')}
      {check('values', 'chartValues')}
      {!round && check('grid', 'chartGrid')}
      {(spec.kind === 'line' || spec.kind === 'area') && check('smooth', 'chartSmooth')}
      {spec.kind === 'bar' && series.length === 1 && check('varied', 'chartVaried')}
      <div className="de-paint-row">
        {Array.from({ length: Math.min(count, 12) }, (_, i) => <Swatch key={i} actions={actions} color={spec.colors[i % spec.colors.length]} label={say('colorMapColor', { n: i + 1 })} onChange={(hex) => set({ colors: Array.from({ length: Math.max(spec.colors.length, i + 1) }, (_, k) => (k === i ? hex : spec.colors[k % spec.colors.length])) }, 'chart-color')} />)}
        <Swatch actions={actions} color={spec.ink} label={say('chartInk')} onChange={(ink) => set({ ink }, 'chart-ink')} />
      </div>
      <DataGrid data={spec.data} label={say('chart')} say={say} onChange={(data) => set({ data }, 'chart-data')} />
      {round && skipped > 0 && <p className="de-hint" role="status">{say('chartSkipped', { count: skipped })}</p>}
    </Section>
  );
}

function QrSettings({ actions, node, say }: { actions: Actions; node: DesignNode; say: Part['say'] }) {
  const spec = node.qr!;
  const [draft, setDraft] = useState(spec.text);
  const [tooLong, setTooLong] = useState(false);
  const code = useStore(actions.editor.store, (s) => qrCode({ nodes: s.doc.nodes, children: (id) => childrenOf(s.doc.nodes, id) }, node.id));
  const ink = code?.fills.find((p) => p.type === 'solid');
  const paper = node.type === 'frame' ? node.fills.find((p) => p.type === 'solid' && p.visible) : undefined;
  useEffect(() => { setDraft(spec.text); }, [spec.text]);
  const set = (change: Partial<QrSpec>, key?: string) => {
    let drawn: string | null = null;
    actions.editor.edit((e) => { drawn = drawQr(e, node.id, { ...spec, ...change }); return [drawn ?? node.id]; }, key && `${key}:${node.id}`);
    setTooLong(!drawn);
  };
  return (
    <Section title={say('qr')}>
      <textarea className="de-hex de-qr" rows={3} aria-label={say('qrText')} placeholder="https://" value={draft} onChange={(e) => { setDraft(e.target.value); if (e.target.value.trim()) set({ text: e.target.value }, 'qr-text'); }} />
      {tooLong && <p className="de-hint" role="alert">{say('qrTooLong')}</p>}
      <SelectField<QrSpec['level']> label={say('qrLevel')} value={spec.level} options={[{ value: 'L', label: say('qrL') }, { value: 'M', label: say('qrM') }, { value: 'Q', label: say('qrQ') }, { value: 'H', label: say('qrH') }]} onChange={(level) => set({ level })} />
      <label className="de-check"><input type="checkbox" checked={spec.soft} onChange={(e) => set({ soft: e.target.checked })} /><span>{say('qrDots')}</span></label>
      <label className="de-check"><input type="checkbox" checked={!!spec.quiet} onChange={(e) => set({ quiet: e.target.checked })} /><span>{say('qrQuiet')}</span></label>
      {!spec.quiet && <p className="de-hint">{say('qrQuietHint')}</p>}
      <div className="de-paint-row">
        {code && ink?.type === 'solid' && <Swatch actions={actions} color={ink.color} label={say('qrInk')} onChange={(color) => actions.editor.edit((e) => { e.patch(code.id, { fills: [{ ...ink, color }] }); }, 'qr-ink')} />}
        {paper?.type === 'solid' && <Swatch actions={actions} color={paper.color} label={say('qrPaper')} onChange={(color) => actions.editor.edit((e) => { e.patch(node.id, { fills: [{ ...paper, color }] }); }, 'qr-paper')} />}
      </div>
      <p className="de-hint">{say('qrHint')}</p>
    </Section>
  );
}

/** Settings for layers that are made from data. */
export default function DataSettings({ actions, node, say }: { actions: Actions; node: DesignNode; say: Part['say'] }) {
  const nodes = useStore(actions.editor.store, (s) => s.doc.nodes);
  if (node.chart) return <ChartSettings key={node.id} actions={actions} node={node} say={say} />;
  if (node.qr) return <QrSettings key={node.id} actions={actions} node={node} say={say} />;
  const table = tableAbove(nodes, node.id);
  return table ? <TableSettings actions={actions} table={table} picked={node.id} say={say} /> : null;
}
