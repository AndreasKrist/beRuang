import { useEffect } from 'react';
import type { Actions } from '../actions';
import { Actions as ActionsClass } from '../actions';
import type { Tool } from '../editorStore';
import { focusCanvas } from './controls';

interface Extra {
  pickImage: () => void;
  addFiles: (files: File[]) => void;
  rename: () => void;
  find: () => void;
  outlineText: () => void;
  quickActions: () => void;
  copyStyle: () => void;
  pasteStyle: () => void;
  /** A whole web page was pasted as code. */
  importHtml: (html: string) => void;
  /** Something was copied in Figma that only Figma can read. */
  figmaPasted: () => void;
}

const TOOLS: Record<string, Tool> = {
  v: 'select', k: 'scale', h: 'hand', f: 'frame', r: 'rectangle', o: 'ellipse', l: 'line', t: 'text', p: 'pen', b: 'brush', c: 'comment', e: 'eraser', q: 'lasso',
};

/** A drawing as code, like what Figma's "Copy as SVG" gives. It goes the way of a file, so pictures in it come along. */
export const isSvg = (text: string): boolean => /^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!doctype svg[^>]*>\s*)?<svg[\s>][\s\S]*<\/svg>\s*$/i.test(text);

/** Fields keep their own keys; so does anything inside an open dialog or menu. */
const busyElsewhere = (t: EventTarget | null): boolean =>
  t instanceof HTMLElement && !!t.closest('input, textarea, select, dialog, [role=menu], [role=dialog]');

export function useShortcuts(actions: Actions, extra: Extra): void {
  useEffect(() => {
    const { editor } = actions;
    /** When Ctrl+Shift+V was pressed: the paste that follows goes to the same place as the original. */
    let inPlace = 0;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || busyElsewhere(e.target) || document.querySelector('dialog[open]')) return;
      const ctrl = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      const on = (run: () => void) => { e.preventDefault(); e.stopPropagation(); run(); };
      // Enter and arrows on a focused button should work that button.
      const onButton = e.target instanceof HTMLElement && !!e.target.closest('button');
      const devMode = editor.state.devMode;

      if (e.shiftKey && !ctrl && !e.altKey && key === 'd') return on(() => editor.setDevMode(!devMode));
      if (e.shiftKey && !ctrl && !e.altKey && key === 'r') return on(() => editor.set({ showRulers: !editor.state.showRulers }));
      if (ctrl && (e.code === 'Slash' || key === '/')) return on(extra.quickActions);

      if (devMode) {
        if (ctrl) {
          if (key === 'f') return on(extra.find);
          if (e.code === 'Backslash') return on(() => editor.set({ panelsHidden: !editor.state.panelsHidden }));
          if (e.code === 'Equal') return on(() => editor.zoomStep(1));
          if (e.code === 'Minus') return on(() => editor.zoomStep(-1));
          if (key === '0') return on(() => editor.zoomTo(1));
          if (key === 's' || (key === 'k' && !e.shiftKey)) return on(() => {});
          return;
        }
        if (e.shiftKey) {
          if (e.code === 'Digit0') return on(() => editor.zoomTo(1));
          if (e.code === 'Digit1') return on(() => editor.zoomToFit());
          if (e.code === 'Digit2') return on(() => editor.zoomToSelection());
        }
        if (key === 'escape') return on(() => editor.select([]));
        if (key === '+' || key === '=') return on(() => editor.zoomStep(1));
        if (key === '-') return on(() => editor.zoomStep(-1));
        return;
      }

      if (ctrl) {
        if (key === 'z') return on(() => (e.shiftKey ? editor.redo() : editor.undo()));
        if (e.shiftKey && key === 'o') return on(actions.outlineStroke);
        if (key === 'e') return on(actions.isText ? extra.outlineText : actions.flatten);
        if (e.altKey && key === 'c') return on(extra.copyStyle);
        if (e.altKey && key === 'v') return on(extra.pasteStyle);
        if (e.altKey && e.shiftKey && key === 'm') return on(() => actions.clipBelow());
        if (e.altKey && key === 'm') return on(actions.mask);
        if (key === 'f') return on(extra.find);
        if (key === 'y') return on(() => editor.redo());
        if (key === 'a') return on(actions.selectAll);
        // From here on the keys are about the copy, not about the list the original was picked in.
        if (key === 'd') return on(() => { actions.duplicate(); focusCanvas(); });
        if (e.shiftKey && key === 'v') { inPlace = Date.now(); return; }
        if (e.altKey && key === 'k') return on(actions.makeComponents);
        if (e.altKey && key === 'b') return on(actions.detachInstances);
        if (key === 'g') return on(e.altKey ? actions.frame : e.shiftKey ? actions.ungroup : actions.group);
        // Saving is automatic and the app's own search sits behind the editor: keep both quiet.
        if (key === 's' || (key === 'k' && !e.shiftKey)) return on(() => {});
        if (e.code === 'BracketRight') return on(() => actions.arrange(e.altKey || e.shiftKey ? 'front' : 'forward'));
        if (e.code === 'BracketLeft') return on(() => actions.arrange(e.altKey || e.shiftKey ? 'back' : 'backward'));
        if (e.code === 'Backslash') return on(() => editor.set({ panelsHidden: !editor.state.panelsHidden }));
        if (e.shiftKey && key === 'h') return on(actions.toggleHidden);
        if (e.shiftKey && key === 'l') return on(actions.toggleLocked);
        if (e.shiftKey && key === 'k') return on(extra.pickImage);
        if (e.code === 'Equal') return on(() => editor.zoomStep(1));
        if (e.code === 'Minus') return on(() => editor.zoomStep(-1));
        if (key === '0') return on(() => editor.zoomTo(1));
        return;
      }
      if (e.altKey && e.shiftKey && actions.canCombine) {
        const op = ({ KeyU: 'union', KeyS: 'subtract', KeyI: 'intersect', KeyE: 'exclude' } as const)[e.code as 'KeyU'];
        if (op) return on(() => actions.combineShapes(op));
      }
      if (e.altKey) {
        const to = ({ KeyA: 'left', KeyH: 'center', KeyD: 'right', KeyW: 'top', KeyV: 'middle', KeyS: 'bottom' } as const)[e.code as 'KeyA'];
        if (to) on(() => actions.align(to));
        return;
      }
      if (e.shiftKey) {
        if (e.code === 'Digit0') return on(() => editor.zoomTo(1));
        if (e.code === 'Digit1') return on(() => editor.zoomToFit());
        if (e.code === 'Digit2') return on(() => editor.zoomToSelection());
        if (key === 'l') return on(() => actions.setTool('arrow'));
        if (key === 'p') return on(() => actions.setTool('pencil'));
        if (key === 'm') return on(() => actions.setTool('shape-builder'));
        if (key === 'w') return on(() => actions.setTool('width-tool'));
        if (key === 'k') return on(() => actions.setTool('knife'));
        if (key === 'c') return on(() => actions.setTool('scissors'));
        if (key === 'b') return on(() => actions.setTool('bucket'));
        if (key === 'a') return on(actions.autoLayout);
        if (key === 'h') return on(() => actions.flip('x'));
        if (key === 'v') return on(() => actions.flip('y'));
      }
      const step = e.shiftKey ? 10 : 1;
      const arrows: Record<string, [number, number]> = {
        arrowleft: [-step, 0], arrowright: [step, 0], arrowup: [0, -step], arrowdown: [0, step],
      };
      if (arrows[key]) {
        if (actions.has && !(e.target as HTMLElement).closest?.('[role=tree]')) on(() => actions.nudge({ x: arrows[key][0], y: arrows[key][1] }));
        return;
      }
      if (key === 'delete' || key === 'backspace') return on(actions.delete);
      if (key === 'escape') {
        return on(() => {
          if (editor.state.tool !== 'select') actions.setTool('select');
          else editor.select([]);
        });
      }
      if (key === 'f2') return on(extra.rename);
      if (key === 'enter' && !onButton) return on(e.shiftKey ? actions.selectParent : actions.selectChildren);
      // Tab walks through layers on the canvas only, so panels stay reachable by keyboard.
      if (key === 'tab' && (e.target as HTMLElement).classList?.contains('de-canvas') && actions.has) {
        return on(() => actions.selectSibling(e.shiftKey ? -1 : 1));
      }
      if (e.code === 'BracketRight') return on(() => actions.arrange('front'));
      if (e.code === 'BracketLeft') return on(() => actions.arrange('back'));
      if (key === '+' || key === '=') return on(() => editor.zoomStep(1));
      if (key === '-') return on(() => editor.zoomStep(-1));
      if (TOOLS[key] && !e.shiftKey) return on(() => actions.setTool(TOOLS[key]));
      if (/^\d$/.test(key) && actions.has) return on(() => actions.patch({ opacity: key === '0' ? 1 : Number(key) / 10 }));
    };

    const onCopy = (e: ClipboardEvent) => {
      if (busyElsewhere(e.target) || !actions.has || editor.state.devMode) return;
      const text = actions.clipboardText();
      if (!text) return;
      e.preventDefault();
      e.clipboardData?.setData('text/plain', text);
      if (e.type === 'cut') actions.delete();
    };
    const onPaste = (e: ClipboardEvent) => {
      if (busyElsewhere(e.target) || document.querySelector('dialog[open]') || editor.state.devMode) return;
      e.preventDefault();
      e.stopPropagation();
      const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'));
      if (files.length) { extra.addFiles(files); return; }
      const text = e.clipboardData?.getData('text/plain') ?? '';
      const clip = ActionsClass.readClip(text);
      if (clip) actions.paste(clip, Date.now() - inPlace < 1000);
      else if (!text.trim() && /\(figma\)|figmeta/.test(e.clipboardData?.getData('text/html') ?? '')) extra.figmaPasted();
      else if (/^\s*(<!doctype html|<html[\s>]|<(body|main|section|header|footer|div|article|nav|form|table|ul)[\s>])/i.test(text) && /<\/\w+>\s*$/.test(text)) extra.importHtml(text);
      else if (isSvg(text)) extra.addFiles([new File([text], 'SVG.svg', { type: 'image/svg+xml' })]);
      else if (text.trim()) actions.pasteText(text.trim().slice(0, /<svg/i.test(text) ? 2_000_000 : 20_000));
    };
    // F6 goes from one part of the screen to the next, also out of a field or the canvas.
    const onPart = (e: KeyboardEvent) => {
      if (e.key !== 'F6' || document.querySelector('dialog[open], [role=menu]')) return;
      const first = (what: string) => [...document.querySelectorAll<HTMLElement>(what)].find((el) => el.offsetParent !== null);
      const stops = [first('.de-side--left [role=tab][aria-selected=true]'), first('.de-canvas'), first('.de-toolbar button:not(:disabled)'), first('.de-side--right .de-zoom button')].filter((el) => el !== undefined);
      if (!stops.length) return;
      const now = stops.findIndex((el) => el.closest('.de-side, .de-canvas, .de-toolbar')?.contains(document.activeElement));
      e.preventDefault();
      e.stopPropagation();
      // From nowhere in particular it goes to the canvas, so that is never more than one press away.
      stops[now < 0 ? Math.max(0, stops.findIndex((el) => el.classList.contains('de-canvas'))) : (now + (e.shiftKey ? -1 : 1) + stops.length) % stops.length].focus();
    };
    window.addEventListener('keydown', onPart, true);
    document.addEventListener('keydown', onKey);
    document.addEventListener('copy', onCopy);
    document.addEventListener('cut', onCopy);
    document.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('keydown', onPart, true);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('copy', onCopy);
      document.removeEventListener('cut', onCopy);
      document.removeEventListener('paste', onPaste);
    };
  }, [actions, extra]);
}
