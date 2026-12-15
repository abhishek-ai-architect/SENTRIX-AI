/** Walkable-floor grid with A* and string-pulling, so agents walk natural lines around furniture. */
import { OBSTACLES, ROOM, type Vec2 } from '../layout';

export class NavGrid {
  readonly cell = 0.2;
  readonly cols: number;
  readonly rows: number;
  private blocked: Uint8Array;

  constructor(obstacles = OBSTACLES, inflate = 0.3, wallMargin = 0.32) {
    this.cols = Math.round((ROOM.maxX - ROOM.minX) / this.cell);
    this.rows = Math.round((ROOM.maxZ - ROOM.minZ) / this.cell);
    this.blocked = new Uint8Array(this.cols * this.rows);
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const [x, z] = this.toWorld(c, r);
        let b = x < ROOM.minX + wallMargin || z < ROOM.minZ + wallMargin || x > ROOM.maxX - 0.2 || z > ROOM.maxZ - 0.2;
        for (const [x0, z0, x1, z1] of obstacles) {
          if (x > x0 - inflate && x < x1 + inflate && z > z0 - inflate && z < z1 + inflate) {
            b = true;
            break;
          }
        }
        this.blocked[r * this.cols + c] = b ? 1 : 0;
      }
    }
  }

  toCell(x: number, z: number): [number, number] {
    return [
      Math.max(0, Math.min(this.cols - 1, Math.floor((x - ROOM.minX) / this.cell))),
      Math.max(0, Math.min(this.rows - 1, Math.floor((z - ROOM.minZ) / this.cell))),
    ];
  }

  toWorld(c: number, r: number): Vec2 {
    return [ROOM.minX + (c + 0.5) * this.cell, ROOM.minZ + (r + 0.5) * this.cell];
  }

  free(c: number, r: number): boolean {
    return c >= 0 && r >= 0 && c < this.cols && r < this.rows && this.blocked[r * this.cols + c] === 0;
  }

  isFree(p: Vec2): boolean {
    const [c, r] = this.toCell(p[0], p[1]);
    return this.free(c, r);
  }

  nearestFree(p: Vec2): Vec2 {
    const [c0, r0] = this.toCell(p[0], p[1]);
    if (this.free(c0, r0)) return p;
    for (let rad = 1; rad < 30; rad++) {
      let best: [number, number] | null = null;
      let bestD = Infinity;
      for (let dr = -rad; dr <= rad; dr++) {
        for (let dc = -rad; dc <= rad; dc++) {
          if (Math.max(Math.abs(dr), Math.abs(dc)) !== rad) continue;
          if (!this.free(c0 + dc, r0 + dr)) continue;
          const d = dc * dc + dr * dr;
          if (d < bestD) {
            bestD = d;
            best = [c0 + dc, r0 + dr];
          }
        }
      }
      if (best) return this.toWorld(best[0], best[1]);
    }
    return p;
  }

  /** True when the straight segment a-b stays on walkable cells. */
  lineOfSight(a: Vec2, b: Vec2): boolean {
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const steps = Math.ceil(Math.hypot(dx, dz) / (this.cell * 0.5));
    for (let i = 1; i < steps; i++) {
      if (!this.isFree([a[0] + (dx * i) / steps, a[1] + (dz * i) / steps])) return false;
    }
    return true;
  }

  /** Waypoints from `from` to `to` (both exact; intermediate points on free cells). */
  path(from: Vec2, to: Vec2): Vec2[] {
    const start = this.nearestFree(from);
    const goal = this.nearestFree(to);
    if (this.lineOfSight(start, goal)) return this.finish([goal], to);
    const [sc, sr] = this.toCell(start[0], start[1]);
    const [gc, gr] = this.toCell(goal[0], goal[1]);
    const N = this.cols * this.rows;
    const g = new Float32Array(N).fill(Infinity);
    const came = new Int32Array(N).fill(-1);
    const closed = new Uint8Array(N);
    const heap: [number, number][] = [];
    const push = (f: number, i: number) => {
      heap.push([f, i]);
      let k = heap.length - 1;
      while (k > 0) {
        const p = (k - 1) >> 1;
        if (heap[p][0] <= heap[k][0]) break;
        [heap[p], heap[k]] = [heap[k], heap[p]];
        k = p;
      }
    };
    const pop = (): number => {
      const top = heap[0];
      const last = heap.pop()!;
      if (heap.length) {
        heap[0] = last;
        let k = 0;
        for (;;) {
          const l = 2 * k + 1;
          const r = l + 1;
          let m = k;
          if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
          if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
          if (m === k) break;
          [heap[m], heap[k]] = [heap[k], heap[m]];
          k = m;
        }
      }
      return top[1];
    };
    const h = (c: number, r: number) => Math.hypot(c - gc, r - gr);
    const si = sr * this.cols + sc;
    const gi = gr * this.cols + gc;
    g[si] = 0;
    push(h(sc, sr), si);
    const dirs = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
    let found = false;
    while (heap.length) {
      const i = pop();
      if (closed[i]) continue;
      if (i === gi) {
        found = true;
        break;
      }
      closed[i] = 1;
      const c = i % this.cols;
      const r = (i - c) / this.cols;
      for (const [dc, dr, cost] of dirs) {
        const nc = c + dc;
        const nr = r + dr;
        if (!this.free(nc, nr)) continue;
        if (dc && dr && (!this.free(c + dc, r) || !this.free(c, r + dr))) continue; // no corner cutting
        const ni = nr * this.cols + nc;
        const ng = g[i] + cost;
        if (ng < g[ni]) {
          g[ni] = ng;
          came[ni] = i;
          push(ng + h(nc, nr), ni);
        }
      }
    }
    if (!found) return this.finish([goal], to);
    const cells: Vec2[] = [];
    for (let i = gi; i !== -1 && i !== si; i = came[i]) {
      const c = i % this.cols;
      cells.push(this.toWorld(c, (i - c) / this.cols));
    }
    cells.reverse();
    // string pulling: keep only the waypoints needed for line of sight
    const out: Vec2[] = [];
    let anchor = start;
    for (let k = 0; k < cells.length; k++) {
      const next = cells[k + 1];
      if (!next || !this.lineOfSight(anchor, next)) {
        out.push(cells[k]);
        anchor = cells[k];
      }
    }
    return this.finish(out, to);
  }

  private finish(points: Vec2[], to: Vec2): Vec2[] {
    const last = points[points.length - 1];
    if (!last || Math.hypot(last[0] - to[0], last[1] - to[1]) > 0.02) points.push(to);
    return points;
  }
}
