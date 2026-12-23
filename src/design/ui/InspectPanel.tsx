import React, { useMemo, useState } from 'react';
import { Check, Component, Copy } from 'lucide-react';
import { useStore } from 'zustand';
import type { Actions } from '../actions';
import { copyWithPicture, screenshot } from '../copyForAi';
import type { Engine } from '../engine/engine';
import { inspectNode, toHandoffJson, toNodeCss, toReactComponent, toTailwindClasses } from '../model/tokenExport';
import { useSay, shownName, type StringKey } from '../strings';
import { moveInRow, Section } from './controls';

interface Props {
  actions: Actions;
  spaceName?: string;
  onNotice: (message: string) => void;
  /** With it, "Copy for AI" brings a picture along. */
  engine?: Engine | null;
  children?: React.ReactNode;
}

type CodeTab = 'css' | 'tailwind' | 'react' | 'ai';

const ROLES: Record<string, StringKey> = {
  typography: 'roleTypography', radius: 'roleRadius', gap: 'roleGap', shadow: 'roleShadow', visibility: 'roleVisibility', fill: 'roleFill', stroke: 'roleStroke',
  'padding-top': 'rolePadding', 'padding-right': 'rolePadding', 'padding-bottom': 'rolePadding', 'padding-left': 'rolePadding',
};

export function InspectPanel({ actions, spaceName, onNotice, engine, children }: Props) {
  const say = useSay();
  const doc = useStore(actions.editor.store, (s) => s.doc);
  const selection = useStore(actions.editor.store, (s) => s.selection);
  const [codeTab, setCodeTab] = useState<CodeTab>('css');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const targetId = selection[0] ?? null;
  const info = useMemo(() => (targetId ? inspectNode(doc, targetId) : null), [doc, targetId]);

  const codeSnippet = useMemo(() => {
    if (!targetId || !info) return '';
    if (codeTab === 'tailwind') return toTailwindClasses(doc, targetId);
    if (codeTab === 'react') return toReactComponent(doc, targetId);
    if (codeTab === 'ai') return toHandoffJson(doc, targetId, { spaceName });
    return toNodeCss(doc, targetId);
  }, [doc, targetId, info, codeTab, spaceName]);

  const copyText = async (key: string, text: string) => {
    try {
      const picture = key === 'code' && codeTab === 'ai' && engine && targetId && await copyWithPicture(text, () => screenshot(engine, doc, targetId));
      if (!picture) await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      onNotice(say(picture ? 'copiedWithShot' : 'copied'));
      setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1600);
    } catch {
      onNotice(say('copyFailed'));
    }
  };

  if (!info) {
    return (
      <div className="de-props de-inspect">
        <h2 className="de-props__title">{say('inspectTitle')}</h2>
        <p className="de-hint de-inspect__empty">{say('inspectEmpty')}</p>
      </div>
    );
  }

  const padText = info.layout ? info.layout.padding.map((v) => `${Math.round(v)}`).join(' / ') : null;
  const radText = info.radius.every((r) => r === info.radius[0])
    ? `${Math.round(info.radius[0])}px`
    : info.radius.map((r) => `${Math.round(r)}px`).join(' ');

  return (
    <div className="de-props de-inspect">
      <div className="de-inspect__head">
        <h2 className="de-props__title">{shownName(info.name)}</h2>
        <span className="de-inspect__badge">{info.type}</span>
      </div>

      {info.component && (
        <div className="de-inspect__component">
          <Component size={13} aria-hidden="true" />
          <strong>{shownName(info.component.name)}</strong>
          {info.component.variant && (
            <div className="de-inspect__variants">
              {Object.entries(info.component.variant).map(([k, v]) => (
                <span key={k} className="de-inspect__pill">{k}: {v}</span>
              ))}
            </div>
          )}
        </div>
      )}

      <Section title={say('inspectBox')}>
        <dl className="de-inspect__grid">
          <div><dt>W</dt><dd>{info.width}px</dd></div>
          <div><dt>H</dt><dd>{info.height}px</dd></div>
          <div><dt>X</dt><dd>{info.x}px</dd></div>
          <div><dt>Y</dt><dd>{info.y}px</dd></div>
          {info.rotation !== 0 && <div><dt>{say('boxRotation')}</dt><dd>{info.rotation}°</dd></div>}
          {info.opacity < 1 && <div><dt>{say('opacity')}</dt><dd>{Math.round(info.opacity * 100)}%</dd></div>}
          {info.radius.some((r) => r > 0) && <div><dt>{say('radiusName')}</dt><dd>{radText}</dd></div>}
          {info.layout && (
            <>
              <div><dt>{say('boxLayout')}</dt><dd>{say(info.layout.direction === 'row' ? 'boxRow' : 'boxColumn')}{info.layout.wrap ? `, ${say('boxWrap')}` : ''}</dd></div>
              <div><dt>{say('boxGap')}</dt><dd>{Math.round(info.layout.gap)}px</dd></div>
              {padText && <div><dt>{say('boxPadding')}</dt><dd>{padText}</dd></div>}
            </>
          )}
        </dl>
      </Section>

      <Section title={say('inspectTokens')}>
        {info.tokens.length === 0 ? (
          <p className="de-hint">{say('inspectNoTokens')}</p>
        ) : (
          <ul className="de-inspect__tokens">
            {info.tokens.map((tok, i) => (
              <li key={`${ROLES[tok.role] ? say(ROLES[tok.role]) : tok.role}-${tok.cssVar}-${i}`}>
                <button
                  type="button"
                  className="de-inspect__token-row"
                  onClick={() => void copyText(`tok-${i}`, `var(${tok.cssVar})`)}
                  title={`${tok.cssVar}: ${tok.value}`}
                >
                  {tok.swatch && <span className="de-ref-dot" style={{ background: tok.swatch }} aria-hidden="true" />}
                  <div className="de-inspect__token-meta">
                    <strong>{tok.cssVar}</strong>
                    <small>
                      {ROLES[tok.role] ? say(ROLES[tok.role]) : tok.role}
                      {tok.primitive ? ` · → ${tok.primitive}` : ''}
                      {` · ${tok.value}`}
                    </small>
                  </div>
                  {copiedKey === `tok-${i}` ? <Check size={12} /> : <Copy size={12} />}
                </button>
              </li>
            ))}
          </ul>
        )}
      </Section>

      {info.typography && (
        <Section
          title={say('inspectTypography')}
          action={info.textContent ? (
            <button type="button" className="de-link" onClick={() => void copyText('text', info.textContent!)}>
              {copiedKey === 'text' ? <Check size={11} /> : <Copy size={11} />} {say('inspectCopyText')}
            </button>
          ) : undefined}
        >
          <dl className="de-inspect__grid">
            <div><dt>{say('font')}</dt><dd>{info.typography.fontFamily}</dd></div>
            <div><dt>{say('weight')}</dt><dd>{info.typography.fontWeight}</dd></div>
            <div><dt>{say('size')}</dt><dd>{info.typography.fontSize}px</dd></div>
            <div><dt>{say('boxLine')}</dt><dd>{info.typography.lineHeight}</dd></div>
            {info.typography.letterSpacing !== 0 && <div><dt>{say('boxTrack')}</dt><dd>{info.typography.letterSpacing}px</dd></div>}
            {info.contrast && (
              <div>
                <dt>{say('contrastLabel')}</dt>
                <dd className={info.contrast.result.aa ? 'de-contrast-ok' : 'de-contrast-low'}>
                  {info.contrast.result.ratio}:1 · {info.contrast.result.aaa ? 'AAA' : info.contrast.result.aa ? 'AA' : say('contrastLow')}
                </dd>
              </div>
            )}
          </dl>
        </Section>
      )}

      {info.colors.length > 0 && (
        <Section title={say('inspectColors')}>
          <ul className="de-inspect__colors">
            {info.colors.map((c, i) => (
              <li key={`${c.role}-${c.hex}-${i}`}>
                <button
                  type="button"
                  className="de-inspect__token-row"
                  onClick={() => void copyText(`col-${i}`, c.cssVar ? `var(${c.cssVar})` : c.hex)}
                >
                  <span className="de-ref-dot" style={{ background: c.hex }} aria-hidden="true" />
                  <div className="de-inspect__token-meta">
                    <strong>{c.tokenName ?? c.hex.toUpperCase()}</strong>
                    <small>{c.role} · {c.hex.toUpperCase()}{c.opacity < 1 ? ` · ${Math.round(c.opacity * 100)}%` : ''}</small>
                  </div>
                  {copiedKey === `col-${i}` ? <Check size={12} /> : <Copy size={12} />}
                </button>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section
        title={say('inspectCode')}
        action={(
          <button type="button" className="de-link" onClick={() => void copyText('code', codeSnippet)}>
            {copiedKey === 'code' ? <Check size={11} /> : <Copy size={11} />} {say('copyCode')}
          </button>
        )}
      >
        <div className="de-tabs" role="tablist" aria-label={say('inspectCode')} onKeyDown={(e) => moveInRow(e, true)}>
          {(['css', 'tailwind', 'react', 'ai'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={codeTab === tab}
              aria-controls="de-code"
              tabIndex={codeTab === tab ? 0 : -1}
              onClick={() => setCodeTab(tab)}
            >
              {say(tab === 'css' ? 'inspectCss' : tab === 'tailwind' ? 'inspectTailwind' : tab === 'react' ? 'inspectReact' : 'inspectAiJson')}
            </button>
          ))}
        </div>
        <pre className="de-code-box" id="de-code" role="tabpanel" tabIndex={0} aria-label={say('inspectCode')}><code>{codeSnippet}</code></pre>
      </Section>

      {children}
    </div>
  );
}
