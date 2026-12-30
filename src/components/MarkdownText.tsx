import React, { useMemo } from 'react';
import { readMarkdown, type Inline } from '../utils/markdown';

const words = (parts: Inline[]): React.ReactNode => parts.map((p, i) => {
  switch (p.type) {
    case 'text': return <React.Fragment key={i}>{p.text}</React.Fragment>;
    case 'code': return <code key={i}>{p.text}</code>;
    case 'strong': return <strong key={i}>{words(p.parts)}</strong>;
    case 'em': return <em key={i}>{words(p.parts)}</em>;
    case 'del': return <del key={i}>{words(p.parts)}</del>;
    case 'link': return <a key={i} href={p.url} target="_blank" rel="noopener noreferrer">{words(p.parts)}</a>;
  }
});

/** Markdown from Claude. HTML in it is shown as the text it is. */
export function MarkdownText({ text }: { text: string }) {
  const blocks = useMemo(() => readMarkdown(text), [text]);
  return (
    <div className="markdown">
      {blocks.map((b, i) => {
        switch (b.type) {
          case 'heading': return <p key={i} className="markdown__heading">{words(b.parts)}</p>;
          case 'text': return <p key={i}>{words(b.parts)}</p>;
          case 'quote': return <blockquote key={i}>{words(b.parts)}</blockquote>;
          case 'code': return <pre key={i} tabIndex={0}><code>{b.text}</code></pre>;
          case 'line': return <hr key={i} />;
          case 'list': return (
            <ul key={i}>
              {b.items.map((item, j) => (
                <li key={j} style={{ marginInlineStart: `${item.depth * 1.2}em` }}>
                  <span aria-hidden={item.mark || item.done !== null ? undefined : true}>{item.done === null ? item.mark ?? '•' : item.done ? '☑' : '☐'}</span>
                  <span>{words(item.parts)}</span>
                </li>
              ))}
            </ul>
          );
          case 'table': return (
            <div key={i} className="markdown__table" tabIndex={0}>
              <table>
                <thead><tr>{b.rows[0].map((c, j) => <th key={j} scope="col">{words(c)}</th>)}</tr></thead>
                <tbody>{b.rows.slice(1).map((row, r) => <tr key={r}>{row.map((c, j) => <td key={j}>{words(c)}</td>)}</tr>)}</tbody>
              </table>
            </div>
          );
        }
      })}
    </div>
  );
}
