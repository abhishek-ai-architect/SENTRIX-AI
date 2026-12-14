// Minimal typings for d3-force-3d (ships without types): the forces used by the 3D graph.
declare module 'd3-force-3d' {
  type Accessor<N, T> = T | ((node: N, index: number, nodes: N[]) => T);
  interface Force<N> {
    (alpha: number): void;
    initialize?: (nodes: N[], ...args: unknown[]) => void;
  }
  export interface CollideForce<N> extends Force<N> {
    radius(radius: Accessor<N, number>): this;
    iterations(n: number): this;
    strength(s: number): this;
  }
  export interface PositionForce<N> extends Force<N> {
    strength(s: Accessor<N, number>): this;
  }
  export function forceCollide<N>(radius?: Accessor<N, number>): CollideForce<N>;
  export function forceX<N>(x?: Accessor<N, number>): PositionForce<N>;
  export function forceY<N>(y?: Accessor<N, number>): PositionForce<N>;
  export function forceZ<N>(z?: Accessor<N, number>): PositionForce<N>;
}
