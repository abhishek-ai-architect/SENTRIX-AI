/** Hand-held props: documents, folders, code cards, envelopes, mugs, tablets, books, stamps. */
import * as THREE from 'three';
import type { PropKind } from '../planner';
import { canvasTexture, roundRect } from './textures';
import { lathe, limb, mesh, metal, plastic, slab, vinyl } from './shapes';

/** How a prop is held. */
export const GRIP: Record<PropKind, 'right' | 'both'> = {
  document: 'both',
  folder: 'both',
  tablet: 'both',
  book: 'both',
  envelope: 'both',
  codeCard: 'right',
  mug: 'right',
  stamp: 'right',
  magnifier: 'right',
};

let paperTex: THREE.Texture | null = null;
function paper(): THREE.Texture {
  if (!paperTex) {
    paperTex = canvasTexture(256, 340, (ctx, w, h) => {
      ctx.fillStyle = '#fbfaf5';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#c0392b';
      ctx.fillRect(20, 22, 120, 14);
      ctx.fillStyle = '#9aa3ad';
      for (let y = 56; y < h - 20; y += 16) ctx.fillRect(20, y, 40 + ((y * 37) % 170), 6);
    });
  }
  return paperTex;
}

let cardTex: THREE.Texture | null = null;
function cardFace(): THREE.Texture {
  if (!cardTex) {
    cardTex = canvasTexture(256, 160, (ctx, w, h) => {
      const g = ctx.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, '#1d2b64');
      g.addColorStop(1, '#2d5bd8');
      ctx.fillStyle = g;
      roundRect(ctx, 0, 0, w, h, 18);
      ctx.fill();
      ctx.fillStyle = '#7cf3ff';
      ctx.font = 'bold 34px monospace';
      ctx.fillText('</>', 18, 52);
      ctx.fillStyle = 'rgba(124,243,255,0.6)';
      for (let i = 0; i < 4; i++) ctx.fillRect(18, 76 + i * 18, 90 + ((i * 53) % 120), 7);
      ctx.fillStyle = '#ffd36b';
      roundRect(ctx, w - 70, h - 50, 50, 30, 6);
      ctx.fill();
    });
  }
  return cardTex;
}

export function buildProp(kind: PropKind): THREE.Object3D {
  const g = new THREE.Group();
  g.name = `prop:${kind}`;
  switch (kind) {
    case 'document': {
      const sheet = mesh(new THREE.BoxGeometry(0.2, 0.004, 0.27), plastic('#fbfaf5', 0.9));
      const top = mesh(new THREE.PlaneGeometry(0.19, 0.26), new THREE.MeshStandardMaterial({ map: paper(), roughness: 0.9 }), { cast: false });
      top.rotation.x = -Math.PI / 2;
      top.position.y = 0.0025;
      const sheet2 = sheet.clone();
      sheet2.position.set(0.008, -0.005, 0.006);
      sheet2.rotation.y = 0.05;
      g.add(sheet, top, sheet2);
      g.rotation.x = -1.1;
      break;
    }
    case 'folder': {
      const body = mesh(slab(0.26, 0.2, 0.025, 0.02), vinyl('#e8a33d', { roughness: 0.55, clearcoat: 0.3 }));
      const tab = mesh(slab(0.08, 0.03, 0.02, 0.008), vinyl('#e8a33d', { roughness: 0.55, clearcoat: 0.3 }));
      tab.position.set(-0.06, 0.11, 0);
      const label = mesh(new THREE.PlaneGeometry(0.12, 0.04), plastic('#ffffff', 0.8), { cast: false });
      label.position.set(0, 0.04, 0.0185);
      g.add(body, tab, label);
      g.rotation.x = -0.25;
      break;
    }
    case 'codeCard': {
      const body = mesh(slab(0.14, 0.09, 0.016, 0.012), new THREE.MeshPhysicalMaterial({ color: '#203a8c', roughness: 0.25, clearcoat: 1, emissive: '#1a3bb8', emissiveIntensity: 0.35 }));
      const face = mesh(new THREE.PlaneGeometry(0.13, 0.08), new THREE.MeshBasicMaterial({ map: cardFace(), toneMapped: false }), { cast: false });
      face.position.z = 0.0145;
      g.add(body, face);
      g.rotation.set(-0.4, 0, 0.1);
      break;
    }
    case 'envelope': {
      const body = mesh(slab(0.24, 0.15, 0.012, 0.01), plastic('#f6efe2', 0.85));
      const flapGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-0.12, 0.075, 0.012), new THREE.Vector3(0, -0.01, 0.012), new THREE.Vector3(0.12, 0.075, 0.012)]);
      flapGeo.computeVertexNormals();
      const flap = new THREE.Mesh(flapGeo, plastic('#e6dcc6', 0.85));
      const seal = mesh(new THREE.CircleGeometry(0.018, 20), vinyl('#c0392b'), { cast: false });
      seal.position.set(0, 0.0, 0.0135);
      g.add(body, flap, seal);
      g.rotation.x = -0.3;
      break;
    }
    case 'mug': {
      const cup = mesh(lathe([[0, 0], [0.034, 0], [0.038, 0.01], [0.04, 0.085], [0.036, 0.087], [0.034, 0.012], [0, 0.012]], 28), vinyl('#ffffff', { roughness: 0.25 }));
      const handle = mesh(new THREE.TorusGeometry(0.022, 0.007, 10, 20, Math.PI * 1.3), vinyl('#ffffff', { roughness: 0.25 }));
      handle.position.set(0.042, 0.045, 0);
      handle.rotation.z = -Math.PI * 0.65;
      const coffee = mesh(new THREE.CircleGeometry(0.034, 20), plastic('#4a2c1a', 0.3), { cast: false });
      coffee.rotation.x = -Math.PI / 2;
      coffee.position.y = 0.075;
      g.add(cup, handle, coffee);
      g.position.y = -0.04;
      break;
    }
    case 'tablet': {
      const body = mesh(slab(0.22, 0.15, 0.012, 0.016), plastic('#1f2430', 0.35));
      const scr = mesh(new THREE.PlaneGeometry(0.2, 0.13), new THREE.MeshBasicMaterial({ color: '#7ad7ff', toneMapped: false }), { cast: false });
      scr.position.z = 0.0125;
      g.add(body, scr);
      g.rotation.x = -0.6;
      break;
    }
    case 'book': {
      const cover = mesh(slab(0.18, 0.24, 0.035, 0.008), vinyl('#3d5a80', { roughness: 0.6, clearcoat: 0.2 }));
      const pages = mesh(new THREE.BoxGeometry(0.165, 0.225, 0.03), plastic('#fbf7ea', 0.9));
      pages.position.x = 0.005;
      g.add(cover, pages);
      g.rotation.x = -0.6;
      break;
    }
    case 'stamp': {
      const handle = mesh(lathe([[0, 0.16], [0.022, 0.155], [0.028, 0.13], [0.014, 0.09], [0.014, 0.05], [0, 0.05]], 20), vinyl('#7a3b1f', { roughness: 0.45 }));
      const base = mesh(lathe([[0, 0], [0.045, 0], [0.047, 0.01], [0.045, 0.05], [0, 0.05]], 24), metal('#c9ccd3'));
      const pad = mesh(new THREE.CylinderGeometry(0.044, 0.044, 0.008, 24), plastic('#b3261e', 0.6));
      pad.position.y = -0.004;
      const all = new THREE.Group();
      all.add(handle, base, pad);
      all.position.y = -0.12;
      g.add(all);
      break;
    }
    case 'magnifier': {
      const rim = mesh(new THREE.TorusGeometry(0.05, 0.008, 12, 32), metal('#d4a93c', 0.3));
      const lens = mesh(new THREE.CircleGeometry(0.05, 28), new THREE.MeshPhysicalMaterial({ color: '#cfefff', transmission: 0.7, transparent: true, opacity: 0.45, roughness: 0.05 }), { cast: false });
      const handle = mesh(limb(0.012, 0.014, 0.1), vinyl('#2b2b2b'));
      handle.position.y = -0.055;
      const top = new THREE.Group();
      top.add(rim, lens);
      top.position.y = 0.06;
      g.add(top, handle);
      g.rotation.x = -0.3;
      break;
    }
  }
  return g;
}
