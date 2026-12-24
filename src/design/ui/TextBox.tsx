import React, { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { useStore } from 'zustand';
import type { Editor } from '../editorStore';
import { fontAlias, hasItalic } from '../engine/fonts';
import { isRtlText, SIGN_FONTS } from '../model/fontCatalog';
import { fontFeatureSettingsCss, fontVariationSettingsCss } from '../model/typography';
import { setText } from '../model/commands';
import { worldMatrix } from '../model/document';
import { multiply } from '../model/geometry';
import { hasParagraphs, parasOf, setList } from '../model/paragraphs';
import { looksIn, piecesOf, styleRange, styleWith } from '../model/richText';
import type { DesignNode, TextRunLook, TextStyle } from '../model/types';
import { cameraMatrix } from './pointer';

const SCRIPT_FALLBACK_CSS = [
  '"Design Fallback emoji"',
  '"Design Fallback arabic"',
  '"Design Fallback cjk-sc"',
  '"Design Fallback cjk-jp"',
  '"Design Fallback cjk-kr"',
  '"Design Fallback devanagari"',
  '"Design Fallback thai"',
  ...SIGN_FONTS.map((k) => `"Design Fallback ${k}"`),
].join(', ');

const familyCss = (s: TextStyle): string =>
  `"${fontAlias(s.fontFamily, s.italic && hasItalic(s.fontFamily), s.fontWeight)}", "${fontAlias('Inter', false)}", ${SCRIPT_FALLBACK_CSS}, sans-serif`;

let ruler: CanvasRenderingContext2D | null = null;
/** Browsers give an upright Latin letter the height of its line in the font. On the canvas it gets a square. */
function uprightGap(s: TextStyle, text: string): number {
  if (/[\u3000-\u9fff\uac00-\ud7af\uff00-\uffef]/.test(text)) return 0;
  ruler ??= document.createElement('canvas').getContext('2d');
  if (!ruler) return 0;
  ruler.font = `${s.fontWeight} 100px ${familyCss(s)}`;
  const m = ruler.measureText('A');
  return s.fontSize * (1 - (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent) / 100);
}

/** Controls that may be used while text stays selected. */
const PANELS = '.de-side--right, .de-popover';

/** Text before a spot in the box, counted over its text only. */
function offsetOf(root: HTMLElement, node: Node, offset: number): number {
  const range = document.createRange();
  range.selectNodeContents(root);
  range.setEnd(node, offset);
  return range.toString().length;
}

function spotAt(root: HTMLElement, offset: number): [Node, number] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let left = offset;
  let last: Node | null = null;
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    const words = t.textContent!;
    const { length } = words;
    // Right after a line break is the start of the next paragraph, when that has a box of its own.
    if (left === length && left > 0 && words.endsWith('\n') && t.parentElement?.closest('[data-para]') !== root && t.parentElement?.closest('[data-para]')?.nextSibling) { left = 0; last = t; continue; }
    if (left <= length) return [t, left];
    left -= length;
    last = t;
  }
  return last ? [last, last.textContent!.length] : [root, 0];
}

/**
 * Real, editable text laid exactly over the layer being typed in, so the cursor, selection and
 * IME just work. The document decides what it shows: every change is read out, stored, and
 * written back as plain spans.
 */
export function TextBox({ editor }: { editor: Editor }) {
  const id = useStore(editor.store, (s) => s.editingText);
  return id ? <OpenTextBox key={id} id={id} editor={editor} /> : null;
}

function OpenTextBox({ id, editor }: { id: string; editor: Editor }) {
  const node = useStore(editor.store, (s) => s.doc.nodes[id]) as DesignNode | undefined;
  const nodes = useStore(editor.store, (s) => s.doc.nodes);
  const camera = useStore(editor.store, (s) => s.camera);
  const range = useStore(editor.store, (s) => s.textRange);
  const ref = useRef<HTMLDivElement>(null);
  const composing = useRef(false);
  /** Where the cursor belongs after the box is written again. */
  const caret = useRef<{ start: number; end: number } | null>(null);

  /** What the box shows, while it has the focus. */
  const written = useRef<Pick<DesignNode, 'text' | 'runs'> & { style?: TextStyle } | null>(null);

  const restore = useCallback(() => {
    const el = ref.current;
    const at = caret.current ?? editor.state.textRange;
    if (!el || !at) return;
    const [a, b] = [spotAt(el, at.start), spotAt(el, at.end)];
    document.getSelection()?.setBaseAndExtent(a[0], a[1], b[0], b[1]);
  }, [editor]);

  useLayoutEffect(() => {
    const length = editor.state.doc.nodes[id]?.text?.length ?? 0;
    caret.current = { start: 0, end: length };
    editor.set({ textRange: caret.current });
    // Checked a moment later: React may take the box away and put it right back.
    return () => queueMicrotask(() => {
      if (editor.state.editingText === id) return;
      if (!editor.state.editingText) editor.set({ textRange: null });
      const n = editor.state.doc.nodes[id];
      if (n && !n.text?.trim()) editor.edit((e) => { e.remove(id); return []; });
    });
  }, [id, editor]);

  const away = !!range && range.start !== range.end;
  const text = node?.text;
  const runs = node?.runs;
  const style = node?.textStyle;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !node?.textStyle || composing.current) return;
    // Never take the focus back from here: the key that closed a field would be typed into the text.
    const focused = el.contains(document.activeElement) || caret.current !== null;
    // Only the cursor moved: writing the same words again could lose the next key's place.
    const old = written.current;
    if (focused && caret.current === null && old && old.text === text && old.runs === runs && old.style === style) return;
    written.current = focused ? { text, runs, style } : null;
    const value = node.text ?? '';
    const parts: Node[] = [];
    // Lists and spaced paragraphs get a box each; otherwise all of the text is one flow.
    const boxes = hasParagraphs(node) ? parasOf(node).map((para, i, all) => {
      const box = document.createElement('div');
      box.dataset.para = String(para.start);
      box.style.paddingLeft = `${para.indent}px`;
      if (i < all.length - 1) box.style.marginBottom = `${node.textStyle!.paragraphSpacing ?? 0}px`;
      if (para.mark) { box.dataset.mark = para.mark; box.style.setProperty('--mark', `${para.indent - styleWith(node.textStyle!, para.look).fontSize * 0.4}px`); }
      return { box, start: para.start, end: i < all.length - 1 ? para.end + 1 : para.end };
    }) : null;
    for (const p of piecesOf(node)) {
      // The browser hides a selection it doesn't own, so mark it while a panel is being used.
      const marks = [p.start, p.end, ...(!focused && range ? [range.start, range.end] : []), ...(boxes?.map((b) => b.start) ?? [])];
      const cuts = [...new Set(marks.filter((c) => c >= p.start && c <= p.end))].sort((a, b) => a - b);
      if (cuts.length === 1) cuts.push(cuts[0]);
      for (let i = 1; i < cuts.length; i++) {
        if (cuts[i - 1] >= cuts[i] && value) continue;
        const span = document.createElement('span');
        const s = styleWith(node.textStyle, p.look);
        if (p.look.fontFamily || p.look.italic !== undefined || p.look.fontWeight !== undefined) span.style.fontFamily = familyCss(s);
        if (p.look.fontWeight) span.style.fontWeight = String(s.fontWeight);
        if (p.look.fontSize) span.style.fontSize = `${s.fontSize}px`;
        if (p.look.letterSpacing !== undefined) span.style.letterSpacing = `${s.letterSpacing}px`;
        if (p.look.decoration) span.style.textDecoration = s.decoration;
        if (p.look.color) span.style.color = p.look.color;
        if (p.look.openType) {
          span.style.fontFeatureSettings = fontFeatureSettingsCss(p.look.openType) ?? 'normal';
          span.style.fontVariantCaps = p.look.openType.smallCaps ? 'small-caps' : 'normal';
        }
        if (!focused && range && cuts[i - 1] >= range.start && cuts[i] <= range.end) span.className = 'is-picked';
        const words = value.slice(cuts[i - 1], cuts[i]);
        const home = boxes?.filter((b) => cuts[i - 1] >= b.start).at(-1);
        if (!home) { span.append(words); parts.push(span); continue; }
        // The box already ends the line. Its break stays in the text but takes no part in the layout.
        const broken = words.endsWith('\n');
        span.append(broken ? words.slice(0, -1) : words);
        if (span.textContent) home.box.append(span);
        if (broken) {
          if (!home.box.hasChildNodes()) home.box.append(document.createTextNode(''), document.createElement('br'));
          const end = document.createElement('span');
          end.hidden = true;
          end.append('\n');
          home.box.append(end);
        }
      }
    }
    // A last empty line has no height of its own.
    if (boxes) {
      const last = boxes[boxes.length - 1];
      if (last.start === value.length) last.box.append(document.createTextNode(''), document.createElement('br'));
      el.replaceChildren(...boxes.map((b) => b.box));
    } else {
      if (!value || value.endsWith('\n')) parts.push(document.createElement('br'));
      el.replaceChildren(...parts);
    }
    if (focused) {
      el.focus({ preventScroll: true });
      restore();
      caret.current = null;
    }
  }, [text, runs, style, range, restore]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Takes over where the cursor is. The browser tells about that a moment late, so keys ask first. */
  const onSelect = useCallback(() => {
    const el = ref.current;
    const s = document.getSelection();
    if (!el || !s?.anchorNode || !s.focusNode || composing.current || !el.contains(s.anchorNode) || !el.contains(s.focusNode)) return;
    const [a, b] = [offsetOf(el, s.anchorNode, s.anchorOffset), offsetOf(el, s.focusNode, s.focusOffset)];
    const next = { start: Math.min(a, b), end: Math.max(a, b) };
    const old = editor.state.textRange;
    if (!old || old.start !== next.start || old.end !== next.end) editor.set({ textRange: next });
  }, [editor]);

  useEffect(() => {
    // Done with a field in the panel: carry on typing where the selection was.
    const onLeave = (e: FocusEvent) => {
      if (e.relatedTarget || !(e.target as HTMLElement).closest?.(PANELS)) return;
      requestAnimationFrame(() => {
        if (document.activeElement !== document.body || !ref.current) return;
        caret.current = editor.state.textRange;
        ref.current.focus({ preventScroll: true });
        restore();
        caret.current = null;
      });
    };
    document.addEventListener('selectionchange', onSelect);
    document.addEventListener('focusout', onLeave);
    return () => {
      document.removeEventListener('selectionchange', onSelect);
      document.removeEventListener('focusout', onLeave);
    };
  }, [editor, restore, onSelect]);

  /** Puts in words with line breaks. */
  const lines = useRef<(words: string) => void>(() => {});
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // A line break can come without a key: from a phone, dictation or a program that types. The browser would make a
    // box or a <br> of it, which the text knows nothing about.
    const before = (e: InputEvent) => {
      if (e.isComposing || composing.current) return;
      const words = e.inputType === 'insertParagraph' || e.inputType === 'insertLineBreak' ? '\n' : e.data ?? e.dataTransfer?.getData('text/plain') ?? '';
      if (!/^insert/.test(e.inputType) || !/[\r\n]/.test(words)) return;
      e.preventDefault();
      lines.current(words.replace(/\r\n?/g, '\n').slice(0, 50_000));
    };
    el.addEventListener('beforeinput', before);
    return () => el.removeEventListener('beforeinput', before);
  }, [id]);

  if (!node?.textStyle) return null;

  const write = (next: string, at: number) => {
    caret.current = { start: at, end: at };
    editor.edit((e) => setText(e, id, next, at), `text:${id}`);
    editor.set({ textRange: { start: at, end: at } });
  };
  const type = (words: string) => {
    const old = node.text ?? '';
    const r = editor.state.textRange ?? { start: old.length, end: old.length };
    write(old.slice(0, r.start) + words + old.slice(r.end), r.start + words.length);
  };
  /** Takes over whatever the browser just did to the box. */
  const read = () => {
    const el = ref.current!;
    const s = document.getSelection();
    const value = el.textContent ?? '';
    const at = s?.focusNode && el.contains(s.focusNode) ? offsetOf(el, s.focusNode, s.focusOffset) : value.length;
    // "- " or "1. " and a letter at the start of a line begin a list.
    const begin = value.lastIndexOf('\n', at - 1) + 1;
    const typed = /^(?:([-*•])|1[.)])[ \u00a0]\S$/u.exec(value.slice(begin, at));
    if (typed && value.length === (node.text?.length ?? 0) + 1 && !parasOf({ ...node, text: value }).find((p) => p.start === begin)?.list) {
      caret.current = { start: begin + 1, end: begin + 1 };
      editor.edit((e) => {
        setText(e, id, value.slice(0, begin) + value.slice(at - 1), begin + 1);
        e.patch(id, setList(e.nodes[id], begin, begin + 1, typed[1] ? 'bullet' : 'number'));
      });
      editor.set({ textRange: { start: begin + 1, end: begin + 1 } });
      return;
    }
    write(value, at);
  };
  /** Keys that work on whole paragraphs. True when the browser has nothing left to do. */
  const paragraphKey = (key: string): boolean => {
    const r = editor.state.textRange;
    if (!r || !hasParagraphs(node)) return false;
    const text = node.text ?? '';
    if (r.start !== r.end) { if (key === 'enter') return false; type(''); return true; }
    const para = parasOf(node).find((p) => r.start >= p.start && r.start <= p.end)!;
    const leaves = para.list && ((key === 'enter' && para.start === para.end) || (key === 'backspace' && r.start === para.start));
    if (leaves) {
      caret.current = r;
      editor.edit((e) => e.patch(id, setList(e.nodes[id], para.start, para.end, null)));
      return true;
    }
    if (key === 'backspace' && r.start === para.start && r.start > 0) { write(text.slice(0, r.start - 1) + text.slice(r.start), r.start - 1); return true; }
    if (key === 'delete' && r.start === para.end && r.start < text.length) { write(text.slice(0, r.start) + text.slice(r.start + 1), r.start); return true; }
    return false;
  };

  lines.current = (words) => { onSelect(); if (words !== '\n' || !paragraphKey('enter')) type(words); };

  const s = node.textStyle;
  const m = multiply(cameraMatrix(camera), worldMatrix(nodes, id));
  const fill = node.fills.find((f) => f.visible);
  const single = node.textResize === 'auto-width';
  // Room for the caret and the next letter before the layer has been measured again.
  const extra = single && !s.vertical ? s.fontSize : 0;
  const shift = { left: 0, center: extra / 2, right: extra }[s.align];
  return (
    <div
      className="de-textbox" data-picked={away || undefined}
      style={{
        transform: `matrix(${m.join(',')}) translate(${-shift}px, 0)`, width: node.width + extra, height: node.height + (single && s.vertical ? s.fontSize : 0),
        justifyContent: { top: 'flex-start', middle: 'center', bottom: 'flex-end' }[s.verticalAlign],
        ...(s.vertical ? { flexDirection: s.vertical === 'rl' ? 'row-reverse' as const : 'row' as const } : {}),
      }}
    >
      <div
        ref={ref} contentEditable suppressContentEditableWarning role="textbox" aria-multiline="true" aria-label={node.name} spellCheck={false}
        dir={isRtlText(node.text ?? '') ? 'rtl' : undefined}
        style={{
          fontFamily: familyCss(s), fontWeight: s.fontWeight, fontSize: s.fontSize, lineHeight: s.lineHeight, letterSpacing: s.letterSpacing,
          textAlign: s.align, textDecoration: s.decoration, whiteSpace: single ? 'pre' : 'pre-wrap', color: fill?.type === 'solid' ? fill.color : '#16161A',
          ...(s.vertical ? { writingMode: `vertical-${s.vertical}` as const, textOrientation: 'upright' as const, height: '100%', width: 'auto', letterSpacing: s.letterSpacing + uprightGap(s, node.text ?? '') } : {}),
          fontFeatureSettings: fontFeatureSettingsCss(s.openType) ?? undefined,
          fontVariantCaps: s.openType?.smallCaps ? 'small-caps' : undefined,
          fontVariationSettings: fontVariationSettingsCss(s.fontAxes) ?? undefined,
        }}
        onInput={() => { if (!composing.current) read(); }}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={() => { composing.current = false; read(); }}
        onPaste={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onSelect();
          type(e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n').slice(0, 50_000));
        }}
        onDrop={(e) => e.preventDefault()}
        onBlur={(e) => {
          // Another window, or a control that works on the selected words: not done yet.
          if (!document.hasFocus() || (e.relatedTarget as HTMLElement | null)?.closest(PANELS)) return;
          editor.set({ editingText: null });
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.nativeEvent.isComposing) return;
          onSelect();
          const ctrl = e.ctrlKey || e.metaKey;
          const key = e.key.toLowerCase();
          const on = (run: () => void) => { e.preventDefault(); run(); };
          if (key === 'escape' || (key === 'enter' && ctrl)) on(() => (e.currentTarget.closest('.de-canvas') as HTMLElement | null)?.focus());
          else if (['enter', 'backspace', 'delete'].includes(key) && !ctrl && !e.altKey && paragraphKey(key)) e.preventDefault();
          else if (key === 'enter') on(() => type('\n'));
          else if (key === 'tab') e.preventDefault();
          else if (ctrl && key === 'z') on(() => { caret.current = editor.state.textRange; if (e.shiftKey) editor.redo(); else editor.undo(); });
          else if (ctrl && key === 'y') on(() => { caret.current = editor.state.textRange; editor.redo(); });
          else if (ctrl && key === 'b') on(() => toggleLook(editor, id, 'bold'));
          else if (ctrl && key === 'i') on(() => toggleLook(editor, id, 'italic'));
          else if (ctrl && key === 'u') on(() => toggleLook(editor, id, 'underline'));
        }}
      />
    </div>
  );
}

/** The stretch of text that style changes should apply to, or null for the whole layer. */
export function pickedRange(editor: Editor, id: string): { start: number; end: number } | null {
  const { editingText, textRange, doc } = editor.state;
  const length = doc.nodes[id]?.text?.length ?? 0;
  if (editingText !== id || !textRange || textRange.start === textRange.end) return null;
  // Everything selected is the same as nothing in particular: style the layer itself.
  return textRange.start === 0 && textRange.end >= length ? null : textRange;
}

/** Changes the look of the selected words, or of the whole layer. */
export function applyLook(editor: Editor, id: string, look: TextRunLook, key?: string): void {
  const r = pickedRange(editor, id);
  if (!r) return;
  editor.edit((e) => e.patch(id, { runs: styleRange(e.nodes[id], r.start, r.end, look) }), key && `${key}:${id}:${r.start}`);
}

function toggleLook(editor: Editor, id: string, what: 'bold' | 'italic' | 'underline'): void {
  const n = editor.state.doc.nodes[id];
  const r = pickedRange(editor, id) ?? { start: 0, end: n.text?.length ?? 0 };
  if (!editor.state.textRange || editor.state.textRange.start === editor.state.textRange.end) return;
  const looks = looksIn(n, r.start, r.end).map((l) => styleWith(n.textStyle!, l));
  const change: TextRunLook = what === 'bold' ? { fontWeight: looks.every((l) => l.fontWeight >= 600) ? 400 : 700 }
    : what === 'italic' ? { italic: !looks.every((l) => l.italic) } : { decoration: looks.every((l) => l.decoration === 'underline') ? 'none' : 'underline' };
  editor.edit((e) => e.patch(id, { runs: styleRange(e.nodes[id], r.start, r.end, change) }));
}
