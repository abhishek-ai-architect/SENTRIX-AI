import React from 'react';
import { Link } from 'react-router-dom';
import { clsx } from 'clsx';

/**
 * Small, safe markdown renderer (no HTML injection): headings, paragraphs, bold, italic, inline and
 * fenced code, ordered and unordered lists, block quotes, tables, rules and links (in-app paths
 * open in the router, external links in a new tab).
 */
const INLINE = /(\*\*[^*]+\*\*)|(`[^`]+`)|(\[[^\]]+\]\([^)\s]+\))|((?<![\w*])\*[^*\n]+\*(?![\w*]))|((?<![\w_])_[^_\n]+_(?![\w_]))/g;

export function renderInline(text: string, key = 'i'): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  let last = 0;
  let n = 0;
  for (const m of text.matchAll(INLINE)) {
    const start = m.index ?? 0;
    if (start > last) out.push(text.slice(last, start));
    const k = `${key}-${n++}`;
    const [whole, bold, code, link, italic, italic2] = m;
    if (bold) out.push(<strong key={k} className="font-semibold text-white">{renderInline(bold.slice(2, -2), k)}</strong>);
    else if (code) out.push(<code key={k} className="px-1 py-[1px] rounded bg-white/[0.07] text-[0.92em] font-mono text-indigo-200">{code.slice(1, -1)}</code>);
    else if (link) {
      const lm = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(link);
      const label = lm?.[1] ?? link;
      const href = lm?.[2] ?? '#';
      if (href.startsWith('/') && !href.startsWith('//')) out.push(<Link key={k} to={href} className="text-indigo-300 hover:text-indigo-200 underline underline-offset-2">{label}</Link>);
      else if (/^https?:\/\//.test(href)) out.push(<a key={k} href={href} target="_blank" rel="noreferrer noopener" className="text-indigo-300 hover:text-indigo-200 underline underline-offset-2">{label}</a>);
      else out.push(label);
    } else if (italic || italic2) out.push(<em key={k} className="text-neutral-300">{renderInline((italic || italic2).slice(1, -1), k)}</em>);
    else out.push(whole);
    last = start + whole.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const splitRow = (line: string) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));

export const Markdown: React.FC<{ text: string; className?: string; compact?: boolean }> = ({ text, className, compact }) => {
  const lines = (text || '').replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;
  const gap = compact ? 'mt-1.5' : 'mt-2.5';
  while (i < lines.length) {
    const line = lines[i];
    const k = `b${blocks.length}`;
    if (!line.trim()) {
      i++;
      continue;
    }
    if (line.trim().startsWith('```')) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) body.push(lines[i++]);
      i++;
      blocks.push(<pre key={k} className={clsx(gap, 'rounded-lg bg-black/40 border border-white/[0.06] p-3 text-[11.5px] font-mono text-sky-100 overflow-x-auto whitespace-pre')}>{body.join('\n')}</pre>);
      continue;
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) {
      const size = h[1].length === 1 ? 'text-[15px]' : h[1].length === 2 ? 'text-[14px]' : 'text-[13px]';
      blocks.push(<div key={k} role="heading" aria-level={h[1].length} className={clsx(gap, size, 'font-semibold text-white first:mt-0')}>{renderInline(h[2], k)}</div>);
      i++;
      continue;
    }
    if (/^\s*(---|\*\*\*)\s*$/.test(line)) {
      blocks.push(<hr key={k} className={clsx(gap, 'border-white/[0.08]')} />);
      i++;
      continue;
    }
    if (line.trim().startsWith('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
      const head = splitRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) rows.push(splitRow(lines[i++]));
      blocks.push(
        <div key={k} className={clsx(gap, 'overflow-x-auto rounded-lg border border-white/[0.07]')}>
          <table className="w-full text-[11.5px]">
            <thead className="bg-white/[0.03]">
              <tr>{head.map((c, n) => <th key={n} className="text-left font-semibold text-neutral-300 px-2.5 py-1.5 whitespace-nowrap">{renderInline(c, `${k}h${n}`)}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((r, rn) => (
                <tr key={rn} className="border-t border-white/[0.05]">
                  {head.map((_, cn) => <td key={cn} className="px-2.5 py-1.5 text-neutral-300 align-top">{renderInline(r[cn] ?? '', `${k}r${rn}c${cn}`)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    if (/^\s*>\s?/.test(line)) {
      const body: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) body.push(lines[i++].replace(/^\s*>\s?/, ''));
      blocks.push(<blockquote key={k} className={clsx(gap, 'border-l-2 border-indigo-400/50 pl-3 text-neutral-300')}>{renderInline(body.join(' '), k)}</blockquote>);
      continue;
    }
    const listRe = /^\s*([-*+]|\d+[.)])\s+(.*)$/;
    if (listRe.test(line)) {
      const ordered = /^\s*\d/.test(line);
      const items: React.ReactNode[] = [];
      while (i < lines.length && listRe.test(lines[i])) {
        const m = listRe.exec(lines[i])!;
        items.push(<li key={items.length} className="pl-0.5">{renderInline(m[2], `${k}l${items.length}`)}</li>);
        i++;
      }
      const Tag = ordered ? 'ol' : 'ul';
      blocks.push(<Tag key={k} className={clsx(gap, 'pl-5 space-y-1', ordered ? 'list-decimal marker:text-neutral-500' : 'list-disc marker:text-neutral-600')}>{items}</Tag>);
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|\s*([-*+]|\d+[.)])\s|\s*>|\s*```|\s*\|)/.test(lines[i])) para.push(lines[i++]);
    if (!para.length) para.push(lines[i++]);
    blocks.push(<p key={k} className={clsx(gap, 'first:mt-0 leading-relaxed')}>{renderInline(para.join(' '), k)}</p>);
  }
  return <div className={clsx('text-[12.5px] text-neutral-200 [&>*:first-child]:mt-0', className)}>{blocks}</div>;
};
