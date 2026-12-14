import React from 'react';
import { NODE_INK, SHAPE_PATHS, typeColor, typeMeta } from './graphEncoding';

/**
 * Miniature of a graph node for an entity type: the group-coloured circle with the type's
 * shape icon inside, exactly as the canvas draws it (legend, inspector, table).
 */
export const ShapeGlyph: React.FC<{ type: string; size?: number; muted?: boolean }> = ({
  type,
  size = 12,
  muted = false,
}) => {
  const { shape } = typeMeta(type);
  const color = muted ? '#4B5563' : typeColor(type);
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
      <circle cx="12" cy="12" r="12" fill={color} />
      <g transform="translate(5.5 5.5) scale(0.54)" fill={NODE_INK} fillOpacity={0.78}>
        {shape === 'circle' ? <circle cx="12" cy="12" r="9" /> : <path d={SHAPE_PATHS[shape]} />}
      </g>
    </svg>
  );
};
