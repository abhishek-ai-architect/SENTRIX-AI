/**
 * Live screens: each desk monitor (mirrored on a wall display), the sandbox rack panel and the
 * pipeline status wall are canvases redrawn ~12 times a second while something on them moves.
 * They show the real content of the run: the threats found, detection names, the code the AI
 * wrote, each verification check, the admin's instruction.
 */
import * as THREE from 'three';
import type { ScreenContent } from '../planner';
import type { BoardState, Check } from '../storyboard';
import { canvasTexture, roundRect } from './textures';

const BG = '#0b1020';
const FONT = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

const KEYWORD = /^(def|for|in|range|return|yield|if|elif|else|import|from|while|with|as|not|and|or|None|True|False)$/;

function hashLine(n: number) {
  const s = Math.sin(n * 91.7) * 4375.5;
  return s - Math.floor(s);
}

export class Screen {
  readonly texture: THREE.CanvasTexture;
  private ctx: CanvasRenderingContext2D | null;
  private content: ScreenContent = { mode: 'idle' };
  private since = 0;
  private acc = 0;
  private dirty = true;
  constructor(
    readonly w: number,
    readonly h: number,
    private accent: string,
    private label: string,
  ) {
    this.texture = canvasTexture(w, h, () => undefined);
    this.ctx = (this.texture.image as HTMLCanvasElement).getContext('2d');
  }

  set(content: ScreenContent) {
    this.content = content;
    this.since = 0;
    this.dirty = true;
  }

  get mode() {
    return this.content.mode;
  }

  update(dt: number, time: number) {
    this.since += dt;
    this.acc += dt;
    if (!this.dirty && this.acc < 1 / 12) return;
    this.acc = 0;
    this.dirty = false;
    if (!this.ctx) return;
    this.draw(this.ctx, time);
    this.texture.needsUpdate = true;
  }

  private header(ctx: CanvasRenderingContext2D, title: string) {
    const { w } = this;
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, w, this.h);
    ctx.fillStyle = '#141b33';
    ctx.fillRect(0, 0, w, 34);
    for (const [i, c] of ['#ff5f57', '#febc2e', '#28c840'].entries()) {
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.arc(16 + i * 16, 17, 5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#c8d1ea';
    ctx.font = `600 15px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(title.slice(0, 44), 68, 17);
    ctx.fillStyle = this.accent;
    ctx.fillRect(0, 34, w, 2);
  }

  private draw(ctx: CanvasRenderingContext2D, time: number) {
    const { w, h } = this;
    const c = this.content;
    const t = this.since;
    switch (c.mode) {
      case 'idle': {
        ctx.fillStyle = BG;
        ctx.fillRect(0, 0, w, h);
        const g = ctx.createRadialGradient(w / 2, h / 2, 10, w / 2, h / 2, w * 0.6);
        g.addColorStop(0, `${this.accent}55`);
        g.addColorStop(1, 'transparent');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = `${this.accent}`;
        ctx.lineWidth = 3;
        const r = 34 + Math.sin(time * 1.2) * 4;
        ctx.beginPath();
        ctx.arc(w / 2, h / 2 - 14, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(w / 2, h / 2 - 14, r * 0.55, time % (Math.PI * 2), (time % (Math.PI * 2)) + 2);
        ctx.stroke();
        ctx.fillStyle = '#c8d1ea';
        ctx.font = `600 20px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.fillText(this.label, w / 2, h / 2 + 46);
        ctx.font = `14px ${FONT}`;
        ctx.fillStyle = '#7d89ad';
        ctx.fillText('SENTRIX AI · standing by', w / 2, h / 2 + 72);
        break;
      }
      case 'document': {
        this.header(ctx, c.title || 'Training document');
        const scan = (t * 60) % (h - 40);
        ctx.font = `13px ${FONT}`;
        for (let i = 0; i < 16; i++) {
          const y = 52 + i * 16;
          const len = 0.4 + hashLine(i + Math.floor(t / 2.5) * 16) * 0.55;
          ctx.fillStyle = Math.abs(y - 40 - scan) < 10 ? '#ffe28a' : '#5d6a90';
          ctx.fillRect(18, y, (w - 36) * len, 7);
        }
        ctx.fillStyle = `${this.accent}33`;
        ctx.fillRect(0, 36 + scan, w, 18);
        // highlights: chunk headings or extracted entities, as tags over the page
        ctx.font = `600 12px ${FONT}`;
        let hx = 18;
        let hy = h - 62;
        for (const tag of c.highlights.slice(0, 6)) {
          const label = tag.length > 22 ? `${tag.slice(0, 21)}…` : tag;
          const tw = ctx.measureText(label).width + 16;
          if (hx + tw > w - 12) {
            hx = 18;
            hy += 22;
            if (hy > h - 40) break;
          }
          ctx.fillStyle = `${this.accent}dd`;
          roundRect(ctx, hx, hy - 9, tw, 18, 9);
          ctx.fill();
          ctx.fillStyle = '#0a0f1e';
          ctx.textAlign = 'left';
          ctx.fillText(label, hx + 8, hy + 1);
          hx += tw + 6;
        }
        ctx.fillStyle = this.accent;
        ctx.font = `600 14px ${FONT}`;
        ctx.textAlign = 'left';
        ctx.fillText(`${c.caption ?? 'Scanning for attack techniques'}${'.'.repeat(1 + (Math.floor(t * 2) % 3))}`, 18, h - 16);
        break;
      }
      case 'threats': {
        this.header(ctx, 'Threats found');
        if (c.items.length === 0) {
          ctx.fillStyle = '#7d89ad';
          ctx.font = `16px ${FONT}`;
          ctx.textAlign = 'center';
          ctx.fillText('No attack techniques found', w / 2, h / 2);
          break;
        }
        c.items.slice(0, 5).forEach((it, i) => {
          const show = Math.min(1, Math.max(0, (t - i * 0.4) * 3));
          if (show <= 0) return;
          ctx.globalAlpha = show;
          const y = 50 + i * 48;
          ctx.fillStyle = it.isNew ? '#1e3a2a' : '#1b2340';
          roundRect(ctx, 14, y, w - 28, 40, 8);
          ctx.fill();
          ctx.fillStyle = it.isNew ? '#4cc38a' : '#6e8ff5';
          ctx.font = `700 12px ${FONT}`;
          ctx.textAlign = 'left';
          ctx.fillText(it.isNew ? 'NEW' : 'KNOWN', 26, y + 20);
          ctx.fillStyle = '#e6ebff';
          ctx.font = `600 15px ${FONT}`;
          ctx.fillText(it.name.slice(0, 30), 84, y + 20);
          ctx.globalAlpha = 1;
        });
        break;
      }
      case 'rules': {
        this.header(ctx, c.title);
        const rules = c.rules.length ? c.rules : ['writing signature…', 'tuning threshold…', 'replaying normal traffic…'];
        ctx.font = `14px ${FONT}`;
        ctx.textAlign = 'left';
        rules.slice(0, 7).forEach((r, i) => {
          const y = 58 + i * 30;
          const p = Math.min(1, Math.max(0, (t - i * 0.6) / 0.8));
          if (p <= 0) return;
          ctx.fillStyle = p >= 1 ? '#4cc38a' : '#febc2e';
          ctx.fillText(p >= 1 ? '✓' : '…', 18, y);
          ctx.fillStyle = '#c8d1ea';
          ctx.fillText(r.slice(0, Math.ceil(36 * p)), 40, y);
        });
        break;
      }
      case 'code': {
        this.header(ctx, c.title);
        const lines = c.code.split('\n');
        const chars = Math.floor(t * 38);
        let remaining = chars;
        ctx.font = `13px ${FONT}`;
        ctx.textAlign = 'left';
        let cursor: [number, number] = [40, 56];
        const maxLines = Math.floor((h - 50) / 17);
        const start = Math.max(0, lines.length - maxLines);
        lines.slice(start).forEach((line, i) => {
          if (remaining <= 0) return;
          const shown = line.slice(0, remaining);
          remaining -= line.length + 1;
          const y = 56 + i * 17;
          ctx.fillStyle = '#3d4a70';
          ctx.fillText(String(start + i + 1).padStart(2, ' '), 8, y);
          this.codeLine(ctx, shown, 40, y);
          cursor = [40 + ctx.measureText(shown).width, y];
        });
        if (Math.floor(time * 2.5) % 2 === 0) {
          ctx.fillStyle = this.accent;
          ctx.fillRect(cursor[0] + 1, cursor[1] - 7, 7, 14);
        }
        if (c.mode2 === 'rewrite') {
          ctx.fillStyle = '#febc2e';
          ctx.font = `700 11px ${FONT}`;
          ctx.textAlign = 'right';
          ctx.fillText('REWRITE MODE', w - 12, h - 12);
        }
        break;
      }
      case 'instruction': {
        this.header(ctx, 'Message from an administrator');
        ctx.fillStyle = '#1d2547';
        roundRect(ctx, 18, 54, w - 36, h - 84, 12);
        ctx.fill();
        ctx.fillStyle = '#febc2e';
        ctx.font = `700 13px ${FONT}`;
        ctx.textAlign = 'left';
        ctx.fillText(`REWRITE REQUEST${c.by ? ` · ${c.by}` : ''}`, 32, 78);
        ctx.fillStyle = '#e6ebff';
        ctx.font = `16px ${FONT}`;
        wrap(ctx, `"${c.text}"`, 32, 106, w - 64, 22, 6);
        break;
      }
      case 'logs': {
        this.header(ctx, c.title);
        const lh = 17;
        const max = Math.floor((h - 70) / lh);
        const lines = c.lines.slice(-max);
        ctx.font = `12px ${FONT}`;
        ctx.textAlign = 'left';
        const TONE = { ok: '#7d89ad', warn: '#febc2e', bad: '#ff8a85', hit: '#ff5f57' } as const;
        lines.forEach((l, i) => {
          const y = 52 + i * lh;
          if (l.tone === 'hit') {
            ctx.fillStyle = `rgba(255,95,87,${0.18 + 0.12 * Math.sin(time * 8)})`;
            ctx.fillRect(6, y - 9, w - 12, lh);
          }
          ctx.fillStyle = TONE[l.tone];
          ctx.fillText(l.text.slice(0, 58), 12, y);
        });
        if (c.stat) {
          ctx.fillStyle = '#141b33';
          ctx.fillRect(0, h - 26, w, 26);
          ctx.fillStyle = this.accent;
          ctx.font = `600 12px ${FONT}`;
          ctx.fillText(c.stat.slice(0, 60), 12, h - 12);
        }
        break;
      }
      case 'alert': {
        const flash = Math.floor(time * 4) % 2 === 0;
        ctx.fillStyle = flash ? '#3a0d10' : '#22070a';
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#ff5f57';
        ctx.lineWidth = 8;
        ctx.strokeRect(4, 4, w - 8, h - 8);
        ctx.fillStyle = '#ff5f57';
        ctx.font = `800 26px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.fillText('⚠ THREAT DETECTED', w / 2, 60);
        ctx.fillStyle = '#ffffff';
        ctx.font = `800 24px ${FONT}`;
        ctx.fillText(c.threat.slice(0, 30), w / 2, 112);
        ctx.fillStyle = '#ffb3b0';
        ctx.font = `15px ${FONT}`;
        // wrap() lays lines out from the left edge
        ctx.textAlign = 'left';
        wrap(ctx, c.detail, 26, 156, w - 52, 20, 4);
        ctx.textAlign = 'center';
        ctx.fillStyle = '#ffd7d5';
        ctx.font = `600 14px ${FONT}`;
        ctx.fillText(`${c.ip ? `source ${c.ip}` : ''}${c.count ? `  ·  ${c.count} hit${c.count === 1 ? '' : 's'}` : ''}`, w / 2, h - 26);
        break;
      }
      case 'attack': {
        ctx.fillStyle = '#05070a';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#ff5f57';
        ctx.font = `700 13px ${FONT}`;
        ctx.textAlign = 'left';
        ctx.fillText(`RED TEAM · lab simulation · ${c.threat.slice(0, 26)}`, 12, 20);
        ctx.fillStyle = '#2a0f12';
        ctx.fillRect(0, 28, w, 2);
        const shown = Math.min(c.lines.length, Math.floor(t * 6) + 1);
        const lh = 17;
        const max = Math.floor((h - 50) / lh);
        const lines = c.lines.slice(0, shown).slice(-max);
        ctx.font = `12px ${FONT}`;
        lines.forEach((l, i) => {
          ctx.fillStyle = l.startsWith('$') ? '#7cf3a0' : '#e6a3a0';
          ctx.fillText(l.slice(0, 60), 12, 48 + i * lh);
        });
        if (Math.floor(time * 2.5) % 2 === 0) {
          ctx.fillStyle = '#7cf3a0';
          ctx.fillRect(12, 48 + lines.length * lh - 10, 8, 13);
        }
        break;
      }
      case 'telemetry': {
        this.header(ctx, `Sandbox · ${c.threat}`);
        ctx.font = `12px ${FONT}`;
        ctx.textAlign = 'left';
        const rows = 13;
        const offset = Math.floor(t * 8);
        for (let i = 0; i < rows; i++) {
          const n = offset + i;
          const attack = hashLine(n) < 0.35;
          const caught = attack && (c.missed ? hashLine(n * 3) > 0.5 : hashLine(n * 3) > 0.15);
          const y = 54 + i * 17;
          ctx.fillStyle = attack ? (caught ? '#4cc38a' : '#ff6b6e') : '#5d6a90';
          const ip = attack ? '203.0.113.' + Math.floor(hashLine(n * 7) * 200) : '10.0.' + Math.floor(hashLine(n * 5) * 9) + '.' + Math.floor(hashLine(n * 11) * 250);
          ctx.fillText(`${ip.padEnd(15)} ${attack ? (caught ? 'DETECTED' : 'missed  ') : 'normal  '} GET /${attack ? 'search?q=…' : 'index'}`, 12, y);
        }
        break;
      }
      case 'checks': {
        this.header(ctx, 'Verification');
        const names = ['policy', 'execution', 'telemetry', 'detection', 'faithfulness'];
        const checks: Check[] = c.checks.length ? c.checks : names.map((n) => ({ name: n, status: 'pending' }));
        ctx.textAlign = 'left';
        checks.slice(0, 6).forEach((ch, i) => {
          const y = 62 + i * 34;
          const shown = c.passed === null ? false : t > 0.35 + i * 0.5;
          const status = shown ? ch.status : 'pending';
          ctx.fillStyle = '#141b33';
          roundRect(ctx, 14, y - 14, w - 28, 28, 6);
          ctx.fill();
          ctx.font = `700 15px ${FONT}`;
          ctx.fillStyle = status === 'pass' ? '#4cc38a' : status === 'fail' ? '#ff6b6e' : status === 'skip' ? '#7d89ad' : '#febc2e';
          const spin = '◐◓◑◒'[Math.floor(time * 8) % 4];
          ctx.fillText(status === 'pass' ? '✓' : status === 'fail' ? '✗' : status === 'skip' ? '–' : spin, 26, y + 1);
          ctx.fillStyle = '#e6ebff';
          ctx.font = `14px ${FONT}`;
          ctx.fillText(ch.name, 52, y + 1);
          if (shown && ch.detail) {
            ctx.fillStyle = '#7d89ad';
            ctx.font = `11px ${FONT}`;
            ctx.fillText(ch.detail.slice(0, 30), 170, y + 1);
          }
        });
        if (c.recall != null && t > 0.35 + checks.length * 0.5) {
          ctx.fillStyle = '#c8d1ea';
          ctx.font = `600 13px ${FONT}`;
          ctx.fillText(`detection recall ${Math.round(c.recall * 100)}%`, 18, h - 16);
          ctx.fillStyle = '#1b2340';
          ctx.fillRect(200, h - 22, w - 220, 10);
          ctx.fillStyle = c.recall >= 0.5 ? '#4cc38a' : '#ff6b6e';
          ctx.fillRect(200, h - 22, (w - 220) * c.recall, 10);
        }
        break;
      }
      case 'report': {
        // an email-style attack report being written: severity band, TLP mark, sections typed in
        const sev = ({ CRITICAL: '#ff4d4f', HIGH: '#ff8a3d', MEDIUM: '#ffb224', LOW: '#3e9bff' } as Record<string, string>)[c.severity] ?? '#ff8a3d';
        ctx.fillStyle = '#eef1f6';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#0b1020';
        ctx.fillRect(0, 0, w, 30);
        ctx.fillStyle = '#ffffff';
        ctx.font = `800 13px ${FONT}`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText('SENTRIX AI · attack report', 12, 15);
        ctx.fillStyle = '#000000';
        ctx.fillRect(w - 98, 7, 88, 16);
        ctx.fillStyle = '#ffc000';
        ctx.font = `700 11px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.fillText('TLP:AMBER', w - 54, 15);
        ctx.fillStyle = sev;
        ctx.fillRect(0, 30, w, 5);
        ctx.textAlign = 'left';
        ctx.fillStyle = sev;
        roundRect(ctx, 12, 44, 88, 18, 9);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.font = `800 10px ${FONT}`;
        ctx.fillText(c.severity, 22, 53.5);
        ctx.fillStyle = '#101828';
        ctx.font = `800 17px ${FONT}`;
        ctx.fillText(c.title.slice(0, 30), 12, 78);
        const shown = c.done ? c.lines.length : Math.min(c.lines.length, Math.floor(t * 2.2) + 1);
        ctx.font = `12px ${FONT}`;
        c.lines.slice(0, shown).forEach((l, i) => {
          const y = 102 + i * 19;
          ctx.fillStyle = i === 1 ? sev : '#98a2b3';
          ctx.fillRect(12, y - 5, 3, 10);
          ctx.fillStyle = i === 1 ? '#101828' : '#344054';
          ctx.fillText(l.slice(0, 46), 22, y);
        });
        if (!c.done && shown < c.lines.length && Math.floor(time * 3) % 2 === 0) {
          ctx.fillStyle = '#101828';
          ctx.fillRect(22, 102 + shown * 19 - 6, 8, 12);
        }
        const ok = c.footer.startsWith('✓');
        const bad = c.footer.startsWith('✗');
        ctx.fillStyle = ok ? '#027a48' : bad ? '#b42318' : c.done ? '#475467' : sev;
        ctx.fillRect(0, h - 30, w, 30);
        ctx.fillStyle = '#ffffff';
        ctx.font = `700 13px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.fillText(c.footer.slice(0, 52), w / 2, h - 15);
        break;
      }
      case 'verdict': {
        ctx.fillStyle = BG;
        ctx.fillRect(0, 0, w, h);
        const col = c.passed ? '#4cc38a' : '#ff6b6e';
        const pop = Math.min(1, t * 4);
        ctx.save();
        ctx.translate(w / 2, h / 2);
        ctx.rotate(-0.12);
        ctx.scale(0.6 + pop * 0.4, 0.6 + pop * 0.4);
        ctx.strokeStyle = col;
        ctx.lineWidth = 8;
        roundRect(ctx, -w * 0.38, -46, w * 0.76, 92, 12);
        ctx.stroke();
        ctx.fillStyle = col;
        ctx.font = `800 ${c.label.length > 12 ? 24 : 40}px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(c.label.slice(0, 26), 0, 2);
        ctx.restore();
        break;
      }
    }
  }

  private codeLine(ctx: CanvasRenderingContext2D, text: string, x: number, y: number) {
    // tiny syntax colouring: comments, strings, SDK calls, keywords, numbers
    if (/^\s*#/.test(text)) {
      ctx.fillStyle = '#5d6a90';
      ctx.fillText(text, x, y);
      return;
    }
    let cx = x;
    for (const tok of text.split(/("[^"]*"?|'[^']*'?|\bctx\.[a-z_]+|\b\w+\b)/g)) {
      if (!tok) continue;
      ctx.fillStyle = /^["']/.test(tok)
        ? '#a5e075'
        : /^ctx\./.test(tok)
          ? '#7cf3ff'
          : KEYWORD.test(tok)
            ? '#ff9de2'
            : /^\d/.test(tok)
              ? '#ffc580'
              : '#c8d1ea';
      ctx.fillText(tok, cx, y);
      cx += ctx.measureText(tok).width;
    }
  }
}

function wrap(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, lh: number, maxLines: number) {
  const words = text.split(/\s+/);
  let line = '';
  let n = 0;
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > maxW && line) {
      ctx.fillText(line, x, y + n * lh);
      line = word;
      n++;
      if (n >= maxLines) return;
    } else line = test;
  }
  if (line) ctx.fillText(line, x, y + n * lh);
}

const STAGES: { key: string; label: string }[] = [
  { key: 'READ', label: 'Read' },
  { key: 'DISCOVER', label: 'Discover' },
  { key: 'DETECT', label: 'Detect' },
  { key: 'EMULATE', label: 'Emulate' },
  { key: 'VERIFY', label: 'Verify' },
  { key: 'AWAITING_APPROVAL', label: 'Approve' },
  { key: 'PUBLISHED', label: 'Publish' },
];

/** The big "Pipeline status" wall screen. */
export class StatusBoard {
  readonly texture: THREE.CanvasTexture;
  private ctx: CanvasRenderingContext2D | null;
  private acc = 1;
  private state: { title: string; board: BoardState; stages: Record<string, string>; live: boolean } = {
    title: 'No training running',
    board: { stickies: [], reading: { chunks: 0, entities: 0, relations: 0, indexed: false }, detectionsLive: 0, attempts: 0, lastRecall: null, verdict: 'none', tray: 'empty', outcome: 'idle', stage: 'DISCOVER' },
    stages: {},
    live: false,
  };
  constructor() {
    this.texture = canvasTexture(1024, 512, () => undefined);
    this.ctx = (this.texture.image as HTMLCanvasElement).getContext('2d');
  }

  set(title: string, board: BoardState, stages: Record<string, string>, live: boolean) {
    this.state = { title, board, stages, live };
    this.acc = 1;
  }

  update(dt: number, time: number) {
    this.acc += dt;
    if (this.acc < 1 / 8 || !this.ctx) return;
    this.acc = 0;
    const ctx = this.ctx;
    const W = 1024;
    const H = 512;
    const { title, board, stages, live } = this.state;
    ctx.fillStyle = '#0a0f1e';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#e6ebff';
    ctx.font = `800 40px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('PIPELINE STATUS', 36, 48);
    if (live) {
      ctx.fillStyle = Math.floor(time * 2) % 2 ? '#ff5f57' : '#a83a35';
      ctx.beginPath();
      ctx.arc(W - 120, 48, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ff8a85';
      ctx.font = `700 26px ${FONT}`;
      ctx.fillText('LIVE', W - 100, 49);
    }
    ctx.fillStyle = '#7d89ad';
    ctx.font = `22px ${FONT}`;
    ctx.fillText(title.slice(0, 70), 36, 92);

    // stage rail
    const sw = (W - 72) / STAGES.length;
    STAGES.forEach((s, i) => {
      const st = stages[s.key];
      const x = 36 + i * sw;
      const col = st === 'done' ? '#4cc38a' : st === 'failed' ? '#ff6b6e' : st === 'running' ? '#6ec1ff' : st === 'waiting' ? '#febc2e' : '#2a3354';
      ctx.fillStyle = col;
      roundRect(ctx, x + 4, 130, sw - 8, 64, 12);
      ctx.fill();
      if (st === 'running' || st === 'waiting') {
        ctx.strokeStyle = `rgba(255,255,255,${0.35 + Math.sin(time * 5) * 0.3})`;
        ctx.lineWidth = 4;
        roundRect(ctx, x + 4, 130, sw - 8, 64, 12);
        ctx.stroke();
      }
      ctx.fillStyle = st ? '#0a0f1e' : '#7d89ad';
      ctx.font = `700 19px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.fillText(s.label, x + sw / 2, 163);
    });

    // counters
    const tiles: [string, string, string][] = [
      ['Threats', String(board.stickies.length), '#ff6b6e'],
      ['Detections live', String(board.detectionsLive), '#4cc38a'],
      ['Attempts', String(board.attempts), '#6e8ff5'],
      ['Recall', board.lastRecall == null ? '–' : `${Math.round(board.lastRecall * 100)}%`, '#ffc53d'],
    ];
    const tw = (W - 72) / tiles.length;
    tiles.forEach(([label, value, col], i) => {
      const x = 36 + i * tw;
      ctx.fillStyle = '#141b33';
      roundRect(ctx, x + 6, 226, tw - 12, 150, 16);
      ctx.fill();
      ctx.fillStyle = col;
      ctx.fillRect(x + 6, 226, 8, 150);
      ctx.fillStyle = '#e6ebff';
      ctx.font = `800 64px ${FONT}`;
      ctx.textAlign = 'left';
      ctx.fillText(value, x + 34, 290);
      ctx.fillStyle = '#7d89ad';
      ctx.font = `22px ${FONT}`;
      ctx.fillText(label, x + 34, 346);
    });

    // footer: tray / outcome
    const msg =
      board.outcome === 'published'
        ? ['Published to the simulators', '#4cc38a']
        : board.outcome === 'failed'
          ? ['Pipeline failed', '#ff6b6e']
          : board.tray === 'waiting'
            ? ['Waiting for an administrator to approve', '#febc2e']
            : board.tray === 'review'
              ? ['Best attempt saved for review', '#febc2e']
              : board.tray === 'approved'
                ? ['Approved by an administrator', '#4cc38a']
                : board.tray === 'rejected'
                  ? ['Rejected by an administrator', '#ff6b6e']
                  : board.outcome === 'idle'
                    ? ['Idle · train a document to start', '#7d89ad']
                    : ['Agents at work', '#6ec1ff'];
    ctx.fillStyle = '#141b33';
    roundRect(ctx, 42, 404, W - 84, 74, 16);
    ctx.fill();
    ctx.fillStyle = msg[1];
    ctx.font = `700 30px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText(msg[0], W / 2, 442);
    this.texture.needsUpdate = true;
  }
}
