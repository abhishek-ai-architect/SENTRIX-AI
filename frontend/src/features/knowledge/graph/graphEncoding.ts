/**
 * Visual encoding for the knowledge graph.
 *
 * A network graph puts every node colour next to every other one (an "all-pairs" chart),
 * and only the first three slots of the validated categorical palette stay distinguishable
 * for colour-blind viewers under all-pairs comparison (dark surface #0B0D12: worst CVD
 * ΔE 12.8, normal-vision 19.4). So colour encodes three coarse GROUPS, and the specific
 * entity type is carried by node SHAPE (secondary encoding) plus the legend and labels.
 */

export type GroupKey = 'adversary' | 'exposure' | 'defense';
export type ShapeKey = 'circle' | 'square' | 'diamond' | 'triangle' | 'hexagon' | 'star' | 'shield';

export const GROUPS: Record<GroupKey, { label: string; color: string; description: string }> = {
  // Validated dark-mode categorical slots 2, 1, 3 (orange, blue, aqua).
  adversary: { label: 'Adversary & attack', color: '#e76624', description: 'Actors, malware, tools, techniques, tactics' },
  exposure: { label: 'Exposure & observables', color: '#338ced', description: 'Vulnerabilities, indicators, assets, protocols' },
  defense: { label: 'Defense & context', color: '#00a888', description: 'Mitigations, frameworks, organizations, concepts' },
};

export const ENTITY_TYPES: Record<string, { label: string; group: GroupKey; shape: ShapeKey }> = {
  THREAT_ACTOR: { label: 'Threat actor', group: 'adversary', shape: 'diamond' },
  MALWARE: { label: 'Malware', group: 'adversary', shape: 'triangle' },
  TOOL: { label: 'Tool', group: 'adversary', shape: 'square' },
  TECHNIQUE: { label: 'Technique', group: 'adversary', shape: 'circle' },
  TACTIC: { label: 'Tactic', group: 'adversary', shape: 'hexagon' },
  ATTACK_PATTERN: { label: 'Attack pattern', group: 'adversary', shape: 'star' },
  VULNERABILITY: { label: 'Vulnerability', group: 'exposure', shape: 'triangle' },
  INDICATOR: { label: 'Indicator (IOC)', group: 'exposure', shape: 'circle' },
  ASSET: { label: 'Asset', group: 'exposure', shape: 'square' },
  PROTOCOL: { label: 'Protocol', group: 'exposure', shape: 'diamond' },
  SOFTWARE: { label: 'Software', group: 'exposure', shape: 'hexagon' },
  MITIGATION: { label: 'Mitigation', group: 'defense', shape: 'shield' },
  FRAMEWORK: { label: 'Framework', group: 'defense', shape: 'square' },
  ORGANIZATION: { label: 'Organization', group: 'defense', shape: 'hexagon' },
  CONCEPT: { label: 'Concept', group: 'defense', shape: 'circle' },
};

export const GROUP_ORDER: GroupKey[] = ['adversary', 'exposure', 'defense'];

/** SVG paths in a 24×24 box; reused verbatim as ECharts `path://` symbols. */
export const SHAPE_PATHS: Record<Exclude<ShapeKey, 'circle'>, string> = {
  square: 'M3 3h18v18H3z',
  diamond: 'M12 1 23 12 12 23 1 12Z',
  triangle: 'M12 2 23 21H1Z',
  hexagon: 'M6.5 2.5h11L23 12l-5.5 9.5h-11L1 12Z',
  star: 'M12 1.5l3.1 6.6 7.2.9-5.3 5 1.4 7.1L12 17.6l-6.4 3.5 1.4-7.1-5.3-5 7.2-.9Z',
  shield: 'M12 1 21 4.5v7c0 5.5-3.9 9.9-9 11.5C6.9 21.4 3 17 3 11.5v-7Z',
};

export function typeMeta(type: string) {
  return ENTITY_TYPES[type] ?? { label: type.replace(/_/g, ' ').toLowerCase(), group: 'defense' as GroupKey, shape: 'circle' as ShapeKey };
}

export function typeColor(type: string): string {
  return GROUPS[typeMeta(type).group].color;
}

/** Node radius in graph units (area grows with degree), clamped for legibility. */
export function nodeRadius(degree: number): number {
  return Math.round((Math.min(18, 5 + Math.sqrt(Math.max(degree, 0)) * 2.4)) * 10) / 10;
}

/** Dark ink for the type icon drawn on the group colours (5.6-6.3:1 contrast on all three). */
export const NODE_INK = '#0B0D12';

/** Label text drawn under a node: whitespace collapsed, long names shortened. */
export function shortLabel(name: string, max = 28): string {
  const clean = name.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/** Edge caption from relation keywords: the first keyword as UPPER_SNAKE (e.g. COMMUNICATES_WITH). */
export function relationLabel(keywords: string): string {
  const first = (keywords.split(',')[0] ?? '').trim();
  const label = first.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').toUpperCase();
  if (!label) return 'RELATED_TO';
  return label.length > 22 ? `${label.slice(0, 21)}…` : label;
}

/** Types grouped for the legend, ordered by group then label. */
export function legendEntries() {
  return GROUP_ORDER.map((group) => ({
    group,
    ...GROUPS[group],
    types: Object.entries(ENTITY_TYPES)
      .filter(([, meta]) => meta.group === group)
      .map(([key, meta]) => ({ key, ...meta })),
  }));
}
