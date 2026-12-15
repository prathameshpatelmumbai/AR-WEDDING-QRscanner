import * as THREE from 'three';

function drawLotusEmblem(ctx, cx, cy, scale, color) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2.6;

  // Center upright petal
  ctx.beginPath();
  ctx.moveTo(0, -34);
  ctx.quadraticCurveTo(14, -14, 0, 8);
  ctx.quadraticCurveTo(-14, -14, 0, -34);
  ctx.stroke();

  // Symmetrical side petals
  for (const dir of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(0, 8);
    ctx.quadraticCurveTo(dir * 26, -18, dir * 24, -26);
    ctx.quadraticCurveTo(dir * 8, -14, 0, 8);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, 10);
    ctx.quadraticCurveTo(dir * 38, -2, dir * 36, -12);
    ctx.quadraticCurveTo(dir * 16, -2, 0, 10);
    ctx.stroke();
  }

  // Base arc
  ctx.beginPath();
  ctx.moveTo(-26, 14);
  ctx.quadraticCurveTo(0, 22, 26, 14);
  ctx.stroke();
  ctx.restore();
}

function drawFiligreeCorner(ctx, x, y, sx, sy, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(sx, sy);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2.2;

  ctx.beginPath();
  ctx.moveTo(0, 48);
  ctx.quadraticCurveTo(6, 10, 48, 0);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(8, 34);
  ctx.bezierCurveTo(12, 14, 14, 12, 34, 8);
  ctx.stroke();

  for (const [dx, dy, r] of [
    [12, 12, 3.6],
    [26, 8, 2.3],
    [8, 26, 2.3],
  ]) {
    ctx.beginPath();
    ctx.arc(dx, dy, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function makeStandeeFaceTextures(maxAnisotropy = 8) {
  // Power-of-two 2048x2048 texture guarantees native hardware mipmaps on iOS Metal WebGL without NPOT blur
  const w = 512;
  const h = 700;
  const texW = 2048;
  const texH = 2048;
  const canvas = document.createElement('canvas');
  canvas.width = texW;
  canvas.height = texH;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.scale(texW / w, texH / h);

  const gold = '#9C7228';
  const ink = '#2F1B0C';
  const softInk = '#4E331E';

  // Warm champagne-ivory parchment card matching reference easel
  const bg = ctx.createRadialGradient(w * 0.5, h * 0.45, 30, w * 0.5, h * 0.5, h * 0.65);
  bg.addColorStop(0.0, '#FDF7EC');
  bg.addColorStop(0.75, '#F6EAD7');
  bg.addColorStop(1.0, '#E9D6BA');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Double gold border + filigree corners
  ctx.strokeStyle = gold;
  ctx.lineWidth = 5;
  ctx.strokeRect(20, 20, w - 40, h - 40);
  ctx.lineWidth = 2;
  ctx.strokeRect(30, 30, w - 60, h - 60);

  for (const [cx, cy, sx, sy] of [
    [34, 34, 1, 1],
    [w - 34, 34, -1, 1],
    [34, h - 34, 1, -1],
    [w - 34, h - 34, -1, -1],
  ]) {
    drawFiligreeCorner(ctx, cx, cy, sx, sy, gold);
  }

  // Lotus motif at top center
  drawLotusEmblem(ctx, w * 0.5, 118, 1.05, gold);

  ctx.textAlign = 'center';

  // Subtitle
  ctx.fillStyle = softInk;
  ctx.font = '500 30px Georgia, "Times New Roman", serif';
  ctx.fillText('The Wedding of', w * 0.5, 196);

  // Calligraphic couple names: Ritika weds Jeet
  ctx.fillStyle = ink;
  ctx.font = 'italic bold 78px Georgia, "Times New Roman", serif';
  ctx.fillText('Ritika', w * 0.5, 302);

  ctx.fillStyle = gold;
  ctx.font = 'italic 36px Georgia, "Times New Roman", serif';
  ctx.fillText('weds', w * 0.5, 368);

  ctx.fillStyle = ink;
  ctx.font = 'italic bold 78px Georgia, "Times New Roman", serif';
  ctx.fillText('Jeet', w * 0.5, 464);

  // Fine gold divider
  ctx.strokeStyle = gold;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(116, 515);
  ctx.lineTo(w - 116, 515);
  ctx.stroke();

  // Tagline matching reference standee
  ctx.fillStyle = softInk;
  ctx.font = '500 26px Georgia, "Times New Roman", serif';
  ctx.fillText('Two Hearts. One Forever.', w * 0.5, 578);

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAnisotropy;
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  return map;
}

function addFloralAccentCluster(parent, center, scale, mats, geos, rng) {
  const cluster = new THREE.Group();
  cluster.position.copy(center);

  // Small 3D multi-petal rose blossoms + foliage leaves + baby's breath
  const roseOffsets = [
    [0.0, 0.0, 0.0, 1.0, 0],
    [-0.0042, 0.0038, 0.0008, 0.85, 1],
    [0.0045, 0.0028, 0.0005, 0.82, 2],
    [0.0012, -0.0038, 0.0012, 0.78, 3],
    [-0.0026, -0.0032, 0.0008, 0.70, 0],
  ];

  for (const [ox, oy, oz, rs, ci] of roseOffsets) {
    const rose = new THREE.Group();
    rose.position.set(ox * scale, oy * scale, oz * scale);
    rose.rotation.set(rng(-0.3, 0.3), rng(-0.3, 0.3), rng(0, Math.PI * 2));

    const rMat = mats.roses[ci % mats.roses.length];
    const bud = new THREE.Mesh(geos.sphere, rMat);
    bud.scale.setScalar(0.0016 * scale * rs);
    bud.castShadow = true;
    rose.add(bud);

    for (let p = 0; p < 5; p++) {
      const ang = (p / 5) * Math.PI * 2;
      const petal = new THREE.Mesh(geos.petal, rMat);
      petal.scale.set(0.0015 * scale * rs, 0.0018 * scale * rs, 0.0007 * scale * rs);
      petal.position.set(
        Math.cos(ang) * 0.0017 * scale * rs,
        Math.sin(ang) * 0.0017 * scale * rs,
        0.0005 * scale * rs
      );
      petal.rotation.set(0.55, 0, ang + Math.PI * 0.5);
      petal.castShadow = true;
      rose.add(petal);
    }
    cluster.add(rose);
  }

  // Green leaf sprigs peeking around cluster
  for (let l = 0; l < 6; l++) {
    const ang = (l / 6) * Math.PI * 2 + 0.3;
    const leaf = new THREE.Mesh(geos.leaf, mats.leaf);
    leaf.scale.set(0.0022 * scale, 0.0044 * scale, 0.0006 * scale);
    leaf.position.set(Math.cos(ang) * 0.0048 * scale, Math.sin(ang) * 0.0048 * scale, -0.0004 * scale);
    leaf.rotation.set(rng(-0.2, 0.2), rng(-0.2, 0.2), ang - Math.PI * 0.5);
    cluster.add(leaf);
  }

  // Tiny white baby's breath dots
  for (let b = 0; b < 5; b++) {
    const ang = (b / 5) * Math.PI * 2 + 0.7;
    const dot = new THREE.Mesh(geos.sphere, mats.white);
    dot.scale.setScalar(0.0009 * scale);
    dot.position.set(Math.cos(ang) * 0.0052 * scale, Math.sin(ang) * 0.0052 * scale, 0.0012 * scale);
    cluster.add(dot);
  }

  parent.add(cluster);
}

/**
 * Create the cute gold-framed easel standee ("The Wedding of / Ritika weds Jeet")
 * with corner rose & foliage accents matching the reference photo.
 * Anchored with bottom at y = 0 in Three.js Y-up coordinates.
 */
export function createRitikaJeetStandee(maxAnisotropy = 16) {
  const group = new THREE.Group();
  group.name = 'RitikaWedsJeetStandee';

  const cardW = 0.034;
  const cardH = 0.046;
  const frameT = 0.0018;
  const rim = 0.0016;
  const tiltRad = -0.19; // gentle backward easel lean (~11 deg)

  const faceTex = makeStandeeFaceTextures(maxAnisotropy);

  const goldMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#CFA252'),
    roughness: 0.26,
    metalness: 0.86,
    transparent: false,
    opacity: 1,
  });
  const backMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#EFE2CC'),
    roughness: 0.75,
    metalness: 0.05,
    transparent: false,
    opacity: 1,
  });
  const faceMat = new THREE.MeshStandardMaterial({
    map: faceTex,
    emissive: new THREE.Color('#fff8ed'),
    emissiveMap: faceTex,
    emissiveIntensity: 0.28,
    roughness: 0.48,
    metalness: 0.10,
    transparent: false,
    opacity: 1,
  });

  const roseColors = ['#EFE0CE', '#D99396', '#AE6368', '#E0A083'];
  const roseMats = roseColors.map(
    (hex) =>
      new THREE.MeshStandardMaterial({
        color: new THREE.Color(hex),
        roughness: 0.62,
        metalness: 0.02,
        transparent: false,
        opacity: 1,
      })
  );
  const leafMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#354F24'),
    roughness: 0.68,
    metalness: 0.02,
    transparent: false,
    opacity: 1,
  });
  const whiteMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#FAF4EA'),
    roughness: 0.65,
    transparent: false,
    opacity: 1,
  });

  const allMaterials = [goldMat, backMat, faceMat, leafMat, whiteMat, ...roseMats];

  // Tilted frame assembly hinged at bottom edge y = 0
  const framePivot = new THREE.Group();
  framePivot.rotation.x = tiltRad;
  group.add(framePivot);

  const panelGeo = new THREE.BoxGeometry(cardW, cardH, frameT);
  const panelMats = [goldMat, goldMat, goldMat, goldMat, faceMat, backMat];
  const panelMesh = new THREE.Mesh(panelGeo, panelMats);
  panelMesh.position.set(0, cardH * 0.5, 0);
  panelMesh.castShadow = true;
  panelMesh.receiveShadow = true;
  framePivot.add(panelMesh);

  // Raised gold picture frame moldings around all 4 sides
  const barHGeo = new THREE.BoxGeometry(cardW + rim * 2, rim, frameT + 0.0012);
  const barVGeo = new THREE.BoxGeometry(rim, cardH + rim * 2, frameT + 0.0012);
  for (const yPos of [rim * 0.5, cardH - rim * 0.5]) {
    const bar = new THREE.Mesh(barHGeo, goldMat);
    bar.position.set(0, yPos, 0.0003);
    bar.castShadow = true;
    framePivot.add(bar);
  }
  for (const xPos of [-cardW * 0.5 - rim * 0.3, cardW * 0.5 + rim * 0.3]) {
    const bar = new THREE.Mesh(barVGeo, goldMat);
    bar.position.set(xPos, cardH * 0.5, 0.0003);
    bar.castShadow = true;
    framePivot.add(bar);
  }

  // Slim gold easel back strut supporting the tilted frame
  const strutGeo = new THREE.BoxGeometry(0.0032, cardH * 0.58, 0.0014);
  const strut = new THREE.Mesh(strutGeo, goldMat);
  strut.position.set(0, cardH * 0.25, -0.0075);
  strut.rotation.x = 0.42;
  strut.castShadow = true;
  group.add(strut);

  // 3D Floral corner accents matching the reference standee
  const sphereGeo = new THREE.IcosahedronGeometry(1, 1);
  const petalGeo = new THREE.BoxGeometry(1, 1, 1);
  const leafGeo = new THREE.ConeGeometry(0.65, 1, 4);
  const geos = { sphere: sphereGeo, petal: petalGeo, leaf: leafGeo };
  const fMats = { roses: roseMats, leaf: leafMat, white: whiteMat };

  let seed = 77;
  const rng = (a, b) => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return a + (seed / 4294967296) * (b - a);
  };

  // Bottom-left lush rose cluster, top-right corner cluster, bottom-right base accent
  addFloralAccentCluster(framePivot, new THREE.Vector3(-cardW * 0.44, 0.0075, 0.0032), 1.05, fMats, geos, rng);
  addFloralAccentCluster(framePivot, new THREE.Vector3(cardW * 0.46, cardH - 0.004, 0.0028), 0.85, fMats, geos, rng);
  addFloralAccentCluster(framePivot, new THREE.Vector3(cardW * 0.46, 0.0045, 0.0025), 0.68, fMats, geos, rng);

  const allGeometries = [panelGeo, barHGeo, barVGeo, strutGeo, sphereGeo, petalGeo, leafGeo];

  return {
    group,
    setOpacity(alpha) {
      const nextTrans = alpha < 0.99;
      for (const m of allMaterials) {
        if (m.transparent !== nextTrans) {
          m.transparent = nextTrans;
          m.needsUpdate = true;
        }
        m.opacity = alpha;
      }
    },
    dispose() {
      for (const g of allGeometries) g.dispose();
      for (const m of allMaterials) m.dispose();
      faceTex.dispose();
    },
  };
}
