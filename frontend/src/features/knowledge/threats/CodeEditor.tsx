import React, { useMemo, useRef } from 'react';
import { clsx } from 'clsx';

/** Token classes for a small Python highlighter (enough for emulation modules). */
export type TokenKind = 'comment' | 'string' | 'keyword' | 'builtin' | 'number' | 'sdk' | 'def' | 'plain';

const KEYWORDS = new Set([
  'def', 'return', 'yield', 'for', 'in', 'if', 'elif', 'else', 'while', 'break', 'continue', 'import', 'from',
  'as', 'and', 'or', 'not', 'is', 'None', 'True', 'False', 'pass', 'lambda', 'with', 'try', 'except', 'finally',
  'raise', 'assert', 'del',
]);
const BUILTINS = new Set(['range', 'len', 'min', 'max', 'int', 'float', 'str', 'list', 'dict', 'set', 'tuple', 'enumerate', 'zip', 'sum', 'round', 'abs', 'sorted', 'print', 'any', 'all']);

const TOKEN_RE =
  /(#[^\n]*)|("""[\s\S]*?"""|'''[\s\S]*?'''|[rbfRBF]{0,2}"(?:\\.|[^"\\\n])*"|[rbfRBF]{0,2}'(?:\\.|[^'\\\n])*')|(\bctx\.[A-Za-z_]+)|(\b\d+(?:\.\d+)?\b)|([A-Za-z_][A-Za-z0-9_]*)/g;

export function tokenize(code: string): { text: string; kind: TokenKind }[] {
  const out: { text: string; kind: TokenKind }[] = [];
  let last = 0;
  let prev = '';
  for (const m of code.matchAll(TOKEN_RE)) {
    const idx = m.index ?? 0;
    if (idx > last) out.push({ text: code.slice(last, idx), kind: 'plain' });
    const [text, comment, str, sdk, num, word] = m;
    let kind: TokenKind = 'plain';
    if (comment) kind = 'comment';
    else if (str) kind = 'string';
    else if (sdk) kind = 'sdk';
    else if (num) kind = 'number';
    else if (word) kind = prev === 'def' ? 'def' : KEYWORDS.has(word) ? 'keyword' : BUILTINS.has(word) ? 'builtin' : 'plain';
    out.push({ text, kind });
    if (word) prev = word;
    last = idx + text.length;
  }
  if (last < code.length) out.push({ text: code.slice(last), kind: 'plain' });
  return out;
}

const TONE: Record<TokenKind, string> = {
  comment: 'text-neutral-500 italic',
  string: 'text-[#9fd8a6]',
  keyword: 'text-[#c4a7ff]',
  builtin: 'text-[#7cc7ff]',
  number: 'text-[#f8b08d]',
  sdk: 'text-[#fdd27a]',
  def: 'text-[#7cc7ff] font-semibold',
  plain: 'text-neutral-200',
};

const FONT = 'font-mono text-[12px] leading-[20px]';

/**
 * Code viewer/editor: a transparent textarea over a highlighted copy, with line numbers and an
 * optional error line. Tab inserts four spaces.
 */
export const CodeEditor: React.FC<{
  value: string;
  onChange?: (value: string) => void;
  readOnly?: boolean;
  errorLine?: number | null;
  label: string;
  minRows?: number;
}> = ({ value, onChange, readOnly, errorLine, label, minRows = 18 }) => {
  const highlightRef = useRef<HTMLPreElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const tokens = useMemo(() => tokenize(value), [value]);
  const lines = Math.max(minRows, value.split('\n').length);

  const syncScroll = (e: React.UIEvent<HTMLTextAreaElement>) => {
    if (highlightRef.current) {
      highlightRef.current.scrollTop = e.currentTarget.scrollTop;
      highlightRef.current.scrollLeft = e.currentTarget.scrollLeft;
    }
    if (gutterRef.current) gutterRef.current.scrollTop = e.currentTarget.scrollTop;
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Tab' || readOnly || !onChange) return;
    e.preventDefault();
    const el = e.currentTarget;
    const { selectionStart: start, selectionEnd: end } = el;
    const next = `${value.slice(0, start)}    ${value.slice(end)}`;
    onChange(next);
    requestAnimationFrame(() => el.setSelectionRange(start + 4, start + 4));
  };

  return (
    <div
      className={clsx(
        'relative flex rounded-lg border bg-[#0B0D13] overflow-hidden',
        readOnly ? 'border-white/[0.06]' : 'border-indigo-500/40'
      )}
      style={{ height: Math.min(lines, 34) * 20 + 16 }}
    >
      <div
        ref={gutterRef}
        aria-hidden
        className={clsx(FONT, 'select-none overflow-hidden py-2 pl-2 pr-2 text-right text-neutral-600 bg-black/20 border-r border-white/[0.05]')}
      >
        {Array.from({ length: lines }, (_, i) => (
          <div key={i} className={clsx(errorLine === i + 1 && 'text-[#ff8a8b] bg-[#dc3c3d]/15')}>
            {i + 1}
          </div>
        ))}
      </div>
      <div className="relative flex-1 min-w-0">
        <pre
          ref={highlightRef}
          aria-hidden
          className={clsx(FONT, 'absolute inset-0 m-0 overflow-hidden whitespace-pre px-3 py-2 pointer-events-none')}
        >
          {tokens.map((t, i) => (
            <span key={i} className={TONE[t.kind]}>
              {t.text}
            </span>
          ))}
          {'\n'}
        </pre>
        <textarea
          aria-label={label}
          value={value}
          readOnly={readOnly}
          onChange={(e) => onChange?.(e.target.value)}
          onScroll={syncScroll}
          onKeyDown={onKeyDown}
          spellCheck={false}
          wrap="off"
          className={clsx(
            FONT,
            'absolute inset-0 w-full h-full resize-none bg-transparent px-3 py-2 text-transparent caret-white outline-none whitespace-pre overflow-auto selection:bg-indigo-500/30'
          )}
        />
      </div>
    </div>
  );
};
