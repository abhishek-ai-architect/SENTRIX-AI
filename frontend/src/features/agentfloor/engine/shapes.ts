/** Smooth geometry builders and shared materials (vinyl, plastic, wood, metal, glass). */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { speckle } from './textures';

let speckleTex: THREE.Texture | null = null;
function roughnessMap(): THREE.Texture {
  if (!speckleTex) speckleTex = speckle();
  return speckleTex;
}

/** Glossy vinyl, the "designer toy" look: clear-coated, slightly translucent sheen. */
export function vinyl(color: string, opts: { map?: THREE.Texture; roughness?: number; clearcoat?: number } = {}): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    color: opts.map ? '#ffffff' : color,
    map: opts.map ?? null,
    roughness: opts.roughness ?? 0.38,
    roughnessMap: roughnessMap(),
    metalness: 0,
    clearcoat: opts.clearcoat ?? 0.9,
    clearcoatRoughness: 0.18,
    sheen: 0.25,
    sheenColor: new THREE.Color('#ffffff'),
    sheenRoughness: 0.5,
  });
}

export function plastic(color: string, roughness = 0.5): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness: 0, roughnessMap: roughnessMap() });
}

export function metal(color: string, roughness = 0.35): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness: 0.85 });
}

export function matte(color: string, map?: THREE.Texture): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color: map ? '#ffffff' : color, map: map ?? null, roughness: 0.85, metalness: 0 });
}

export function glass(): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({ color: '#dff1ff', roughness: 0.05, transmission: 0.6, transparent: true, opacity: 0.35, metalness: 0 });
}

export function screenMat(tex: THREE.Texture): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({ map: tex, toneMapped: false });
}

export function roundedBox(w: number, h: number, d: number, r = 0.04, seg = 4): THREE.BufferGeometry {
  return new RoundedBoxGeometry(w, h, d, seg, Math.min(r, w / 2, h / 2, d / 2));
}

/** Lathe from [radius, y] pairs, with the seam at the back (front of the texture is u = 0.5). */
export function lathe(points: [number, number][], segments = 40): THREE.LatheGeometry {
  return new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(Math.max(0.0001, r), y)), segments, Math.PI, Math.PI * 2);
}

/**
 * A tapered limb hanging down from its joint at y = 0: rounded at both ends, radius r0 at the
 * top and r1 at the bottom, length `len` between the two sphere centres.
 */
export function limb(r0: number, r1: number, len: number, segments = 24): THREE.LatheGeometry {
  const pts: [number, number][] = [];
  const steps = 8;
  for (let i = 0; i <= steps; i++) {
    const a = -Math.PI / 2 + (i / steps) * (Math.PI / 2);
    pts.push([Math.cos(a) * r1, -len + Math.sin(a) * r1]);
  }
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * (Math.PI / 2);
    pts.push([Math.cos(a) * r0, Math.sin(a) * r0]);
  }
  return lathe(pts, segments);
}

/** A smooth egg / pebble from a superellipse profile: used for heads, hands and shoes. */
export function pebble(radius: number, height: number, opts: { power?: number; bulge?: number; flatBottom?: number } = {}): THREE.LatheGeometry {
  const p = opts.power ?? 2.2;
  const bulge = opts.bulge ?? 0;
  const pts: [number, number][] = [];
  const steps = 28;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps; // 0 bottom .. 1 top
    const y = -Math.cos(t * Math.PI);
    let r = Math.pow(Math.max(0, 1 - Math.pow(Math.abs(y), p)), 1 / p);
    r *= 1 + bulge * Math.sin(t * Math.PI) * (1 - t) * 1.4; // fuller low cheeks
    let yy = (y * height) / 2;
    if (opts.flatBottom && yy < -height / 2 + opts.flatBottom) yy = -height / 2 + opts.flatBottom * (0.6 + 0.4 * t);
    pts.push([r * radius, yy]);
  }
  return lathe(pts, 48);
}

/** Rounded-rectangle slab, extruded with a soft bevel (folders, cards, tablets, signs). */
export function slab(w: number, h: number, depth: number, r: number, bevel = 0.006): THREE.ExtrudeGeometry {
  const s = new THREE.Shape();
  const x = -w / 2;
  const y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: 6 });
  g.translate(0, 0, -depth / 2);
  return g;
}

export function mesh(geo: THREE.BufferGeometry, mat: THREE.Material | THREE.Material[], opts: { cast?: boolean; receive?: boolean } = {}): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = opts.cast ?? true;
  m.receiveShadow = opts.receive ?? true;
  return m;
}
