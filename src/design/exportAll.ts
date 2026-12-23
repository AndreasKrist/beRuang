import type { Engine } from './engine/engine.ts';
import { creditLines } from './model/credits.ts';
import type { DesignDocument, DesignNode, ExportSetting } from './model/types.ts';

/* Exporting everything that has saved settings, in one go. */

export const savedExports = (doc: DesignDocument): { node: DesignNode; setting: ExportSetting }[] =>
  Object.values(doc.nodes).flatMap((node) => (node.exports ?? []).map((setting) => ({ node, setting })));

export const cleanName = (name: string): string => name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').trim().slice(0, 80) || 'design';

export async function exportOne(engine: Engine, doc: DesignDocument, id: string, s: Pick<ExportSetting, 'format' | 'scale'>): Promise<Blob> {
  if (s.format === 'pdf') return await engine.exportPdf(doc, [id]);
  if (s.format === 'svg') return await engine.exportSvg(doc, id);
  return await engine.exportNode(doc, id, s.scale, s.format);
}

/** Files by name. Pictures are packed as they are: they don't get any smaller. */
export async function zipFiles(files: { name: string; blob: Blob }[]): Promise<Blob> {
  const { zipSync } = await import('fflate');
  const used = new Map<string, number>();
  const entries: Record<string, [Uint8Array, { level: 0 | 6 }]> = {};
  for (const { name, blob } of files) {
    const n = (used.get(name.toLowerCase()) ?? 0) + 1;
    used.set(name.toLowerCase(), n);
    const at = name.lastIndexOf('.');
    entries[n > 1 ? `${name.slice(0, at)} ${n}${name.slice(at)}` : name] = [new Uint8Array(await blob.arrayBuffer()), { level: /\.(svg|pdf|txt)$/i.test(name) ? 6 : 0 }];
  }
  return new Blob([zipSync(entries) as Uint8Array<ArrayBuffer>], { type: 'application/zip' });
}

export async function exportAll(engine: Engine, doc: DesignDocument, nameOf: (n: DesignNode) => string): Promise<Blob> {
  const files: { name: string; blob: Blob }[] = [];
  for (const { node, setting } of savedExports(doc)) {
    files.push({ name: `${cleanName(nameOf(node))}${setting.suffix}.${setting.format}`, blob: await exportOne(engine, doc, node.id, setting) });
  }
  const credits = creditLines(doc, savedExports(doc).map((e) => e.node.id));
  if (credits.length) files.push({ name: 'CREDITS.txt', blob: new Blob([`${credits.join('\n')}\n`], { type: 'text/plain' }) });
  return await zipFiles(files);
}

export const sizeText = (bytes: number, lang: string): string => {
  const [value, unit] = bytes < 1024 * 1024 ? [Math.max(1, bytes / 1024), 'KB'] : [bytes / 1024 / 1024, 'MB'];
  return `${new Intl.NumberFormat(lang, { maximumFractionDigits: value < 10 ? 1 : 0 }).format(value)} ${unit}`;
};
