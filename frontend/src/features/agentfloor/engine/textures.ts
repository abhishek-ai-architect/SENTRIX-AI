/**
 * Procedural canvas textures: wood floor, rugs, painted walls, fabric, shirts with role emblems,
 * signs and sticky notes. Everything is drawn at start-up; nothing is downloaded.
 */
import * as THREE from 'three';

export type Painter = (ctx: CanvasRenderingContext2D, w: number, h: number) => void;

export function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

export function canvasTexture(w: number, h: number, paint: Painter, opts: { repeat?: [number, number]; srgb?: boolean } = {}): THREE.CanvasTexture {
  const canvas = makeCanvas(w, h);
  const ctx = canvas.getContext('2d');
  if (ctx) paint(ctx, w, h);
  const tex = new THREE.CanvasTexture(canvas);
  if (opts.srgb !== false) tex.colorSpace = THREE.SRGBColorSpace;
  if (opts.repeat) {
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(opts.repeat[0], opts.repeat[1]);
  }
  tex.anisotropy = 8;
  return tex;
}

/** Deterministic random for textures, so the office looks the same on every load. */
function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

export function shade(hex: string, amount: number): string {
  const c = new THREE.Color(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  c.setHSL(hsl.h, hsl.s, Math.min(1, Math.max(0, hsl.l + amount)));
  return `#${c.getHexString()}`;
}

export function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function woodFloor(): THREE.CanvasTexture {
  return canvasTexture(
    1024,
    1024,
    (ctx, w, h) => {
      const rnd = seeded(7);
      const plankH = h / 8;
      for (let row = 0; row < 8; row++) {
        let x = -rnd() * 300;
        while (x < w) {
          const len = 260 + rnd() * 320;
          const tone = 0.9 + rnd() * 0.16;
          const base = new THREE.Color('#c99a6b').multiplyScalar(tone);
          ctx.fillStyle = `#${base.getHexString()}`;
          ctx.fillRect(x, row * plankH, len, plankH);
          // grain
          ctx.globalAlpha = 0.12;
          for (let g = 0; g < 14; g++) {
            ctx.strokeStyle = rnd() > 0.5 ? '#8a5a35' : '#e6c39b';
            ctx.lineWidth = 1 + rnd() * 1.6;
            ctx.beginPath();
            const gy = row * plankH + rnd() * plankH;
            ctx.moveTo(x, gy);
            for (let s = 0; s <= 6; s++) ctx.lineTo(x + (len * s) / 6, gy + Math.sin(s + rnd() * 2) * 3);
            ctx.stroke();
          }
          ctx.globalAlpha = 1;
          ctx.fillStyle = 'rgba(70,40,20,0.55)';
          ctx.fillRect(x, row * plankH, 3, plankH);
          x += len;
        }
        ctx.fillStyle = 'rgba(60,35,18,0.6)';
        ctx.fillRect(0, row * plankH, w, 3);
      }
    },
    { repeat: [3, 2.3] },
  );
}

export function paintedWall(color: string): THREE.CanvasTexture {
  return canvasTexture(
    512,
    512,
    (ctx, w, h) => {
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, w, h);
      const rnd = seeded(11);
      for (let i = 0; i < 9000; i++) {
        ctx.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.03)';
        ctx.fillRect(rnd() * w, rnd() * h, 2, 2);
      }
    },
    { repeat: [4, 1.4] },
  );
}

export function rugTexture(kind: 'meeting' | 'stripes'): THREE.CanvasTexture {
  return canvasTexture(1024, 768, (ctx, w, h) => {
    if (kind === 'meeting') {
      ctx.fillStyle = '#3a4a6b';
      roundRect(ctx, 0, 0, w, h, 90);
      ctx.fill();
      ctx.strokeStyle = '#e8d9b5';
      ctx.lineWidth = 18;
      roundRect(ctx, 40, 40, w - 80, h - 80, 70);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(232,217,181,0.5)';
      ctx.lineWidth = 6;
      roundRect(ctx, 80, 80, w - 160, h - 160, 50);
      ctx.stroke();
      ctx.fillStyle = 'rgba(232,217,181,0.18)';
      for (let i = 0; i < 6; i++) {
        ctx.beginPath();
        ctx.arc(w / 2, h / 2, 60 + i * 40, 0, Math.PI * 2);
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(232,217,181,0.16)';
        ctx.stroke();
      }
    } else {
      const colors = ['#d9654b', '#f2d4a7', '#2f6f73', '#f2d4a7', '#e9a23b'];
      const band = w / 14;
      for (let i = 0; i < 14; i++) {
        ctx.fillStyle = colors[i % colors.length];
        ctx.fillRect(i * band, 0, band, h);
      }
    }
    // pile noise
    const rnd = seeded(3);
    for (let i = 0; i < 26000; i++) {
      ctx.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.07)';
      ctx.fillRect(rnd() * w, rnd() * h, 2, 2);
    }
  });
}

export function fabric(color: string): THREE.CanvasTexture {
  return canvasTexture(
    256,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 4) {
        ctx.fillStyle = y % 8 === 0 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.06)';
        ctx.fillRect(0, y, w, 2);
      }
      for (let x = 0; x < w; x += 4) {
        ctx.fillStyle = 'rgba(0,0,0,0.04)';
        ctx.fillRect(x, 0, 2, h);
      }
    },
    { repeat: [2, 2] },
  );
}

/** Subtle speckle used as a roughness map: makes vinyl and plastic read as real material. */
export function speckle(): THREE.CanvasTexture {
  return canvasTexture(
    256,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = '#7a7a7a';
      ctx.fillRect(0, 0, w, h);
      const rnd = seeded(19);
      for (let i = 0; i < 5000; i++) {
        const v = Math.floor(100 + rnd() * 70);
        ctx.fillStyle = `rgb(${v},${v},${v})`;
        ctx.fillRect(rnd() * w, rnd() * h, 1 + rnd() * 2, 1 + rnd() * 2);
      }
    },
    { repeat: [3, 3], srgb: false },
  );
}

export type Emblem = 'eye' | 'radar' | 'code' | 'scales';

function drawEmblem(ctx: CanvasRenderingContext2D, kind: Emblem, cx: number, cy: number, s: number, color: string) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = s * 0.12;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (kind === 'eye') {
    ctx.beginPath();
    ctx.moveTo(-s, 0);
    ctx.quadraticCurveTo(0, -s * 0.85, s, 0);
    ctx.quadraticCurveTo(0, s * 0.85, -s, 0);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, s * 0.3, 0, Math.PI * 2);
    ctx.fill();
  } else if (kind === 'radar') {
    for (const r of [0.35, 0.65, 0.95]) {
      ctx.beginPath();
      ctx.arc(0, 0, s * r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(s * 0.7, -s * 0.7);
    ctx.stroke();
  } else if (kind === 'code') {
    ctx.beginPath();
    ctx.moveTo(-s * 0.35, -s * 0.6);
    ctx.lineTo(-s, 0);
    ctx.lineTo(-s * 0.35, s * 0.6);
    ctx.moveTo(s * 0.35, -s * 0.6);
    ctx.lineTo(s, 0);
    ctx.lineTo(s * 0.35, s * 0.6);
    ctx.moveTo(s * 0.15, -s * 0.75);
    ctx.lineTo(-s * 0.15, s * 0.75);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.moveTo(0, -s * 0.9);
    ctx.lineTo(0, s * 0.8);
    ctx.moveTo(-s * 0.9, -s * 0.5);
    ctx.lineTo(s * 0.9, -s * 0.5);
    ctx.moveTo(-s * 0.5, s * 0.8);
    ctx.lineTo(s * 0.5, s * 0.8);
    ctx.stroke();
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(side * s * 0.75, -s * 0.1, s * 0.3, 0, Math.PI);
      ctx.fill();
    }
  }
  ctx.restore();
}

/**
 * Torso texture for a lathe body: u wraps around (front at u = 0.5), v runs bottom to top.
 * The bottom band is trousers, then a belt, then the shirt with its collar and role emblem.
 */
export function outfitTexture(opts: {
  shirt: string;
  trousers: string;
  emblem: Emblem;
  emblemColor: string;
  collar: 'v' | 'crew' | 'blazer' | 'hoodie';
  trim: string;
}): THREE.CanvasTexture {
  return canvasTexture(1024, 512, (ctx, w, h) => {
    const belt = h * 0.74;
    ctx.fillStyle = opts.shirt;
    ctx.fillRect(0, 0, w, h);
    // knit / weave texture
    for (let y = 0; y < belt; y += 6) {
      ctx.fillStyle = 'rgba(0,0,0,0.035)';
      ctx.fillRect(0, y, w, 2);
    }
    ctx.fillStyle = opts.trousers;
    ctx.fillRect(0, belt, w, h - belt);
    ctx.fillStyle = shade(opts.trousers, -0.08);
    ctx.fillRect(0, belt - 14, w, 16);
    ctx.fillStyle = '#d9c38c';
    roundRect(ctx, w / 2 - 22, belt - 18, 44, 24, 5);
    ctx.fill();
    // side seams
    ctx.fillStyle = 'rgba(0,0,0,0.12)';
    ctx.fillRect(w * 0.25 - 2, 0, 4, belt);
    ctx.fillRect(w * 0.75 - 2, 0, 4, belt);
    const cx = w / 2;
    if (opts.collar === 'v') {
      ctx.fillStyle = opts.trim;
      ctx.beginPath();
      ctx.moveTo(cx - 70, 0);
      ctx.lineTo(cx, 120);
      ctx.lineTo(cx + 70, 0);
      ctx.lineTo(cx + 46, 0);
      ctx.lineTo(cx, 86);
      ctx.lineTo(cx - 46, 0);
      ctx.fill();
    } else if (opts.collar === 'blazer') {
      ctx.fillStyle = '#f4f1ea';
      ctx.beginPath();
      ctx.moveTo(cx - 60, 0);
      ctx.lineTo(cx, 150);
      ctx.lineTo(cx + 60, 0);
      ctx.fill();
      ctx.fillStyle = shade(opts.shirt, -0.07);
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(cx + side * 60, 0);
        ctx.lineTo(cx + side * 12, 170);
        ctx.lineTo(cx + side * 110, 60);
        ctx.fill();
      }
      ctx.fillStyle = '#e8d38a';
      for (const by of [210, 270]) {
        ctx.beginPath();
        ctx.arc(cx, by, 7, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (opts.collar === 'hoodie') {
      ctx.fillStyle = shade(opts.shirt, -0.06);
      roundRect(ctx, cx - 120, 220, 240, 90, 30);
      ctx.fill();
      ctx.strokeStyle = opts.trim;
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(cx - 24, 10);
      ctx.lineTo(cx - 30, 120);
      ctx.moveTo(cx + 24, 10);
      ctx.lineTo(cx + 30, 120);
      ctx.stroke();
    } else {
      ctx.fillStyle = opts.trim;
      ctx.fillRect(0, 0, w, 16);
    }
    if (opts.collar === 'blazer') {
      drawEmblem(ctx, opts.emblem, cx + 130, 150, 26, opts.emblemColor);
    } else {
      drawEmblem(ctx, opts.emblem, cx, opts.collar === 'hoodie' ? 170 : 190, 46, opts.emblemColor);
    }
  });
}

/** A text sign, sticky note or label, as a texture. */
export function labelTexture(
  text: string,
  opts: { w?: number; h?: number; bg?: string; fg?: string; font?: string; radius?: number; align?: CanvasTextAlign; sub?: string } = {},
): THREE.CanvasTexture {
  const w = opts.w ?? 512;
  const h = opts.h ?? 128;
  return canvasTexture(w, h, (ctx) => {
    if (opts.bg) {
      ctx.fillStyle = opts.bg;
      roundRect(ctx, 0, 0, w, h, opts.radius ?? 18);
      ctx.fill();
    }
    ctx.fillStyle = opts.fg ?? '#111';
    ctx.font = opts.font ?? `bold ${Math.floor(h * 0.42)}px Inter, system-ui, sans-serif`;
    ctx.textAlign = opts.align ?? 'center';
    ctx.textBaseline = 'middle';
    const x = ctx.textAlign === 'center' ? w / 2 : 24;
    if (opts.sub) {
      ctx.fillText(text, x, h * 0.38, w - 32);
      ctx.font = `${Math.floor(h * 0.2)}px Inter, system-ui, sans-serif`;
      ctx.globalAlpha = 0.75;
      ctx.fillText(opts.sub, x, h * 0.72, w - 32);
      ctx.globalAlpha = 1;
    } else {
      ctx.fillText(text, x, h / 2, w - 32);
    }
  });
}

/** Sticky note with wrapped handwriting-style text. */
export function stickyTexture(text: string, color: string, tag: string): THREE.CanvasTexture {
  return canvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, w, h);
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, 'rgba(255,255,255,0.25)');
    g.addColorStop(1, 'rgba(0,0,0,0.12)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.font = 'bold 26px "Comic Sans MS", "Segoe Print", cursive';
    ctx.textAlign = 'left';
    ctx.fillText(tag, 18, 40);
    ctx.fillStyle = '#1d1d1d';
    ctx.font = 'bold 34px "Comic Sans MS", "Segoe Print", cursive';
    const words = text.split(/\s+/);
    let line = '';
    let y = 92;
    for (const word of words) {
      const test = line ? `${line} ${word}` : word;
      if (ctx.measureText(test).width > w - 32 && line) {
        ctx.fillText(line, 16, y);
        line = word;
        y += 40;
      } else line = test;
    }
    if (line) ctx.fillText(line, 16, y);
  });
}

export function windowView(): THREE.CanvasTexture {
  return canvasTexture(512, 512, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#8fc4f0');
    g.addColorStop(0.6, '#cfe6f7');
    g.addColorStop(1, '#f4e6cf');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    const rnd = seeded(5);
    let x = 0;
    while (x < w) {
      const bw = 30 + rnd() * 60;
      const bh = 120 + rnd() * 220;
      ctx.fillStyle = rnd() > 0.5 ? '#9db3c8' : '#b5c6d6';
      ctx.fillRect(x, h - bh, bw, bh);
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      for (let yy = h - bh + 10; yy < h - 10; yy += 18) {
        for (let xx = x + 6; xx < x + bw - 8; xx += 12) if (rnd() > 0.3) ctx.fillRect(xx, yy, 6, 9);
      }
      x += bw + 4;
    }
  });
}

export function bookSpines(): THREE.CanvasTexture {
  return canvasTexture(512, 128, (ctx, w, h) => {
    const rnd = seeded(23);
    const colors = ['#c44536', '#3d5a80', '#e0a458', '#2a9d8f', '#6d597a', '#f4f1de', '#264653'];
    let x = 0;
    while (x < w) {
      const bw = 14 + rnd() * 22;
      const bh = h * (0.7 + rnd() * 0.3);
      ctx.fillStyle = colors[Math.floor(rnd() * colors.length)];
      ctx.fillRect(x, h - bh, bw - 2, bh);
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.fillRect(x + 3, h - bh + 10, bw - 8, 3);
      x += bw;
    }
  });
}

/**
 * One shelf of the knowledge library: a spine per knowledge document with its title written
 * along it. Documents in training glow amber; untrained drafts are pale.
 */
export function librarySpines(docs: { title: string; status: string }[], emptyNote = false): THREE.CanvasTexture {
  return canvasTexture(1024, 256, (ctx, w, h) => {
    const colors = ['#c44536', '#3d5a80', '#2a9d8f', '#6d597a', '#264653', '#8d5a2b', '#3b6e4f'];
    // the back of the shelf, so an empty row reads as empty wood (not a black hole)
    ctx.fillStyle = '#6b5640';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.fillRect(0, 0, w, 14);
    const n = Math.max(1, docs.length);
    const bw = Math.min(150, Math.floor(w / Math.max(n, 6)));
    docs.forEach((d, i) => {
      const x = i * bw;
      const bh = h * (0.86 + ((i * 37) % 10) / 80);
      const training = d.status === 'PROCESSING' || d.status === 'QUEUED';
      ctx.fillStyle = training ? '#e0a458' : d.status === 'INDEXED' ? colors[i % colors.length] : '#cfc8b8';
      ctx.fillRect(x + 2, h - bh, bw - 4, bh);
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.fillRect(x + 8, h - bh + 10, bw - 16, 4);
      ctx.fillRect(x + 8, h - 14, bw - 16, 4);
      // the title runs up the spine on up to two lines
      ctx.save();
      ctx.translate(x + bw / 2, h - bh / 2);
      ctx.rotate(-Math.PI / 2);
      ctx.fillStyle = d.status === 'INDEXED' ? '#fdfaf2' : '#2a2a2a';
      const size = Math.max(16, Math.min(24, bw * 0.2));
      ctx.font = `700 ${size}px Inter, system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const max = bh - 34;
      const words = d.title.split(/\s+/);
      const lines: string[] = [];
      let cur = '';
      for (const word of words) {
        const next = cur ? `${cur} ${word}` : word;
        if (ctx.measureText(next).width <= max || !cur) cur = next;
        else {
          lines.push(cur);
          cur = word;
        }
      }
      if (cur) lines.push(cur);
      const shown = lines.slice(0, 2);
      if (lines.length > 2) shown[1] = `${shown[1]}…`;
      shown.forEach((ln, li) => {
        let t = ln;
        while (t.length > 3 && ctx.measureText(t).width > max) t = `${t.slice(0, -2)}…`;
        ctx.fillText(t, 0, (li - (shown.length - 1) / 2) * (size + 4));
      });
      ctx.restore();
    });
    if (docs.length === 0 && emptyNote) {
      ctx.fillStyle = 'rgba(255,255,255,0.6)';
      ctx.font = '600 34px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('empty shelf · train knowledge to fill it', w / 2, h / 2);
    }
  });
}

/** Soft round shadow for grounding characters and props. */
export function blobShadow(): THREE.CanvasTexture {
  return canvasTexture(128, 128, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2);
    g.addColorStop(0, 'rgba(0,0,0,0.45)');
    g.addColorStop(0.6, 'rgba(0,0,0,0.18)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  });
}
