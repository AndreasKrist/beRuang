import type { Actions } from './actions';
import { insertChart, newChart } from './model/charts';
import { insertQr } from './model/qr';
import { insertTable } from './model/table';
import type { ChartKind } from './model/types';
import type { Say } from './strings';

/** Starts a table, chart or QR code with something in it, to be replaced. */
export function placeData(actions: Actions, kind: ChartKind | 'table' | 'qr', say: Say): void {
  const { parentId, x, y, room } = actions.spot();
  const { editor } = actions;
  if (kind === 'qr') {
    const size = Math.round(Math.max(96, Math.min(400, room * 0.35)));
    editor.edit((e) => { const id = insertQr(e, { text: 'https://getberuang.com', level: 'M', soft: false, quiet: true }, parentId, Math.round(x - size / 2), Math.round(y - size / 2), size, say('qr')); return id ? [id] : undefined; });
    return;
  }
  const months = say('dataMonths').split(',');
  if (kind === 'table') {
    const width = Math.round(Math.max(360, Math.min(760, room * 0.85)));
    const words = say('dataTable').split('|').map((r) => r.split(','));
    editor.edit((e) => [insertTable(e, parentId, Math.round(x - width / 2), Math.round(y - (words.length * 40) / 2), width, say('table'), words)]);
    return;
  }
  const round = kind === 'pie' || kind === 'donut';
  const data = round
    ? [['', say('dataSales')], ...months.slice(0, 4).map((m, i) => [m, String([42, 28, 18, 12][i])])]
    : [['', `${say('dataSales')} A`, `${say('dataSales')} B`], ...months.map((m, i) => [m, String([32, 45, 38, 60, 52, 74][i]), String([20, 28, 41, 36, 48, 55][i])])];
  const width = Math.round(Math.max(320, Math.min(720, room * 0.8)));
  const height = Math.round(width * (round ? 0.85 : 0.62));
  editor.edit((e) => [insertChart(e, newChart(kind, data), parentId, Math.round(x - width / 2), Math.round(y - height / 2), width, height, say('chart'))]);
}
