// Course: a spiral of floating islands with push-off walls, Sparks to collect, a Crown at the top.
import * as THREE from 'three';

export function buildWorld(scene) {
  const solids = [];        // {min:Vector3,max:Vector3}
  const sparks = [];        // {mesh,collected}
  const pal = [0x3fd0ff, 0xffc83d, 0xff6b4a, 0x9b6bff, 0x3de0a0];
  const addBox = (cx, cy, cz, sx, sy, sz, color, trim) => {
    const g = new THREE.BoxGeometry(sx, sy, sz);
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: .8 }));
    m.position.set(cx, cy, cz); scene.add(m);
    if (trim !== false) {   // glowing top edge for readability from across the room
      const t = new THREE.Mesh(new THREE.BoxGeometry(sx + .06, .08, sz + .06), new THREE.MeshBasicMaterial({ color: 0xffffff }));
      t.position.set(cx, cy + sy / 2, cz); scene.add(t);
    }
    solids.push({ min: new THREE.Vector3(cx - sx / 2, cy - sy / 2, cz - sz / 2), max: new THREE.Vector3(cx + sx / 2, cy + sy / 2, cz + sz / 2) });
    // hanging rock under islands
    if (sy < 1.5) { const r = new THREE.Mesh(new THREE.ConeGeometry(Math.min(sx, sz) * .5, 2.5 + sx * .3, 6), new THREE.MeshStandardMaterial({ color: 0x4a3f6b, flatShading: true }));
      r.rotation.x = Math.PI; r.position.set(cx, cy - sy / 2 - 1.4 - sx * .15, cz); scene.add(r); }
    return m;
  };
  // start island
  addBox(0, -1.4, 0, 7, 2.8, 7, 0x4cc38a);
  addBox(1.3, 2.7, 0, .6, 5.5, 3, 0xffd84a); addBox(-1.3, 2.7, 0, .6, 5.5, 3, 0xffd84a);   // tutorial pillars
  const R = 7.2, N = 16; const checkpoints = [{ x: 0, y: 0.45, z: 0 }];
  const heads = [];
  for (let i = 1; i <= N; i++) {
    const a = i * 0.55 + 0.9, h = i * 1.2;
    const x = Math.cos(a) * R, z = Math.sin(a) * R * 1.0, y = h - .4;
    const size = i === N ? 5 : 3.2 - (i % 4) * .25;
    addBox(x, y, z, size, .8, size, pal[i % pal.length]);
    checkpoints.push({ x, y: y + .85, z });
    // wall to kick off every 4th island, on the outer side (hands reach sideways)
    if (i % 4 === 2) addBox(x + Math.cos(a) * (size / 2 + 1.1), y + 2.6, z + Math.sin(a) * (size / 2 + 1.1), 0.6, 5.5, 3, 0xf4efe6);
    if (i % 3 === 0 && i < N) {
      const s = new THREE.Mesh(new THREE.OctahedronGeometry(.42), new THREE.MeshBasicMaterial({ color: 0xffe14a }));
      s.position.set(x, y + 2.7, z); scene.add(s); sparks.push({ mesh: s, got: false });
    }
    heads.push({ x, y, z });
  }
  // crown at the top
  const top = heads[heads.length - 1];
  const crown = new THREE.Mesh(new THREE.TorusKnotGeometry(.6, .16, 80, 10), new THREE.MeshBasicMaterial({ color: 0xff4fa0 }));
  crown.position.set(top.x, top.y + 3.2, top.z); scene.add(crown);
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(.08, .08, 40, 8), new THREE.MeshBasicMaterial({ color: 0xff4fa0, transparent: true, opacity: .55 }));
  beam.position.set(top.x, top.y + 22, top.z); scene.add(beam);

  // background: cloud sea + distant rocks
  const cloudMat = new THREE.MeshStandardMaterial({ color: 0xffffff, flatShading: true, roughness: 1 });
  const rnd = mulberry(7);
  for (let i = 0; i < 90; i++) {
    const c = new THREE.Mesh(new THREE.IcosahedronGeometry(5 + rnd() * 8, 0), cloudMat);
    const ang = rnd() * 6.283, rad = 10 + rnd() * 90;
    c.position.set(Math.cos(ang) * rad, -14 - rnd() * 4, Math.sin(ang) * rad); c.scale.y = .45; scene.add(c);
  }
  for (let i = 0; i < 22; i++) {
    const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(3 + rnd() * 6, 0), new THREE.MeshStandardMaterial({ color: 0x6d5aa6, flatShading: true }));
    const ang = rnd() * 6.283, rad = 40 + rnd() * 50; rock.position.set(Math.cos(ang) * rad, -2 + rnd() * 30, Math.sin(ang) * rad); scene.add(rock);
  }
  return { solids, sparks, crown, checkpoints, top };
}

function mulberry(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
