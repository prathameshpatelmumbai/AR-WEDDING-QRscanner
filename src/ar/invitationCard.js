import * as THREE from 'three';

/**
 * Draw an ornamental Indian mandala / lotus medallion onto a 2D canvas context.
 */
function drawMandala(ctx, cx, cy, radius, color, alpha = 0.22, petals = 16) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.fillStyle = color;

  for (let ring = 0; ring < 3; ring++) {
    const r = radius * (0.42 + ring * 0.28);
    ctx.lineWidth = 2.2 - ring * 0.4;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  for (let i = 0; i < petals; i++) {
    const ang = (i * Math.PI * 2) / petals;
    ctx.save();
    ctx.rotate(ang);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -radius * 0.26);
    ctx.quadraticCurveTo(radius * 0.14, -radius * 0.62, 0, -radius * 0.96);
    ctx.quadraticCurveTo(-radius * 0.14, -radius * 0.62, 0, -radius * 0.26);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, -radius * 0.82, 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Inner lotus bud
  for (let i = 0; i < 8; i++) {
    ctx.save();
    ctx.rotate((i * Math.PI * 2) / 8);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(radius * 0.12, -radius * 0.22, 0, -radius * 0.38);
    ctx.quadraticCurveTo(-radius * 0.12, -radius * 0.22, 0, 0);
    ctx.fill();
    ctx.restore();
  }

  ctx.restore();
}

/**
 * Draw ornate Indian gold corner paisley flourishes.
 */
function drawCornerFlourishes(ctx, w, h, pad, color) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2.5;

  const corners = [
    [pad, pad, 1, 1],
    [w - pad, pad, -1, 1],
    [pad, h - pad, 1, -1],
    [w - pad, h - pad, -1, -1],
  ];

  for (const [x, y, sx, sy] of corners) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(sx, sy);

    ctx.beginPath();
    ctx.moveTo(0, 62);
    ctx.quadraticCurveTo(10, 14, 62, 0);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(10, 44);
    ctx.bezierCurveTo(16, 18, 18, 16, 44, 10);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(16, 16, 5, 0, Math.PI * 2);
    ctx.fill();

    ctx.beginPath();
    ctx.arc(34, 10, 3, 0, Math.PI * 2);
    ctx.fill();

    ctx.beginPath();
    ctx.arc(10, 34, 3, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }
  ctx.restore();
}

function wrapTextLines(ctx, text, maxWidth) {
  const words = String(text || '').split(/\s+/);
  const lines = [];
  let line = '';
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function createCanvas(w = 1008, h = 768) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return { canvas, ctx: canvas.getContext('2d') };
}

function makeFrontCoverTextures(config) {
  const w = 1008;
  const h = 768;
  const { canvas, ctx } = createCanvas(w, h);
  const { canvas: metalCanvas, ctx: mCtx } = createCanvas(w, h);

  const maroon = config.colors?.maroon || '#6E0E24';
  const deepMaroon = config.colors?.deepMaroon || '#3E0614';
  const gold = config.colors?.gold || '#E5B84B';
  const brightGold = config.colors?.brightGold || '#FFD97D';

  // Rich radial velvet gradient
  const grad = ctx.createRadialGradient(w * 0.5, h * 0.45, 40, w * 0.5, h * 0.5, w * 0.6);
  grad.addColorStop(0, maroon);
  grad.addColorStop(1, deepMaroon);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Metalness base = matte velvet
  mCtx.fillStyle = '#080808';
  mCtx.fillRect(0, 0, w, h);

  // Ornamental borders
  ctx.strokeStyle = gold;
  ctx.lineWidth = 6;
  ctx.strokeRect(28, 28, w - 56, h - 56);
  ctx.lineWidth = 2;
  ctx.strokeRect(42, 42, w - 84, h - 84);

  mCtx.strokeStyle = '#ffffff';
  mCtx.lineWidth = 6;
  mCtx.strokeRect(28, 28, w - 56, h - 56);

  drawCornerFlourishes(ctx, w, h, 46, gold);
  drawCornerFlourishes(mCtx, w, h, 46, '#ffffff');

  // Grand center mandala
  drawMandala(ctx, w * 0.5, h * 0.44, 175, gold, 0.34, 16);
  drawMandala(mCtx, w * 0.5, h * 0.44, 175, '#d0d0d0', 0.45, 16);

  // Gold monogram crest circle
  ctx.save();
  ctx.beginPath();
  ctx.arc(w * 0.5, h * 0.44, 92, 0, Math.PI * 2);
  ctx.fillStyle = deepMaroon;
  ctx.fill();
  ctx.lineWidth = 5;
  ctx.strokeStyle = brightGold;
  ctx.stroke();

  mCtx.beginPath();
  mCtx.arc(w * 0.5, h * 0.44, 92, 0, Math.PI * 2);
  mCtx.lineWidth = 5;
  mCtx.strokeStyle = '#ffffff';
  mCtx.stroke();
  ctx.restore();

  // Blessing at top
  ctx.textAlign = 'center';
  ctx.fillStyle = brightGold;
  ctx.font = '600 28px Georgia, "Times New Roman", serif';
  ctx.fillText(config.couple?.blessing || '॥ श्री गणेशाय नमः ॥', w * 0.5, 108);

  // Monogram initials
  ctx.fillStyle = brightGold;
  ctx.font = 'bold 56px Georgia, "Times New Roman", serif';
  ctx.fillText(config.couple?.monogram || 'A & M', w * 0.5, h * 0.468);

  mCtx.textAlign = 'center';
  mCtx.fillStyle = '#ffffff';
  mCtx.font = 'bold 56px Georgia, "Times New Roman", serif';
  mCtx.fillText(config.couple?.monogram || 'A & M', w * 0.5, h * 0.468);

  // Title below medallion
  ctx.fillStyle = '#FDE68A';
  ctx.font = 'italic 32px Georgia, "Times New Roman", serif';
  ctx.fillText('Shubh Vivah', w * 0.5, h * 0.74);

  ctx.fillStyle = '#E5B84B';
  ctx.font = '500 20px system-ui, -apple-system, sans-serif';
  ctx.fillText('WEDDING INVITATION', w * 0.5, h * 0.80);

  ctx.fillStyle = 'rgba(255, 224, 150, 0.75)';
  ctx.font = '400 17px system-ui, -apple-system, sans-serif';
  ctx.fillText('TAP TO CELEBRATE • AR EXPERIENCE', w * 0.5, h - 62);

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  const metalnessMap = new THREE.CanvasTexture(metalCanvas);
  metalnessMap.anisotropy = 4;

  return { map, metalnessMap };
}

function makeInsideLeftTexture(config) {
  const w = 1008;
  const h = 768;
  const { canvas, ctx } = createCanvas(w, h);

  const maroon = config.colors?.maroon || '#6E0E24';
  const deepMaroon = config.colors?.deepMaroon || '#3E0614';
  const gold = config.colors?.gold || '#E5B84B';
  const ivory = config.colors?.ivory || '#FDF6E3';

  ctx.fillStyle = deepMaroon;
  ctx.fillRect(0, 0, w, h);

  // Cream framed inner card
  ctx.fillStyle = ivory;
  ctx.fillRect(36, 36, w - 72, h - 72);

  ctx.strokeStyle = maroon;
  ctx.lineWidth = 4;
  ctx.strokeRect(48, 48, w - 96, h - 96);

  ctx.strokeStyle = gold;
  ctx.lineWidth = 3;
  ctx.strokeRect(58, 58, w - 116, h - 116);

  drawCornerFlourishes(ctx, w, h, 64, maroon);
  drawMandala(ctx, w * 0.5, h * 0.42, 155, gold, 0.35, 16);
  drawMandala(ctx, w * 0.5, h * 0.42, 100, maroon, 0.25, 12);

  ctx.textAlign = 'center';
  ctx.fillStyle = maroon;
  ctx.font = '600 28px Georgia, serif';
  ctx.fillText(config.couple?.blessing || '॥ श्री गणेशाय नमः ॥', w * 0.5, 128);

  ctx.fillStyle = '#7C2D12';
  ctx.font = 'italic 24px Georgia, serif';
  const blessingQuote = [
    'Two hearts, two families,',
    'one sacred bond of love',
    'and eternal togetherness.',
  ];
  blessingQuote.forEach((line, idx) => {
    ctx.fillText(line, w * 0.5, 535 + idx * 36);
  });

  ctx.fillStyle = maroon;
  ctx.font = 'bold 40px Georgia, serif';
  ctx.fillText(config.couple?.monogram || 'A & M', w * 0.5, h * 0.44);

  ctx.fillStyle = '#92400E';
  ctx.font = '500 21px system-ui, sans-serif';
  ctx.fillText(config.event?.rsvpNote || 'With Love & Warm Regards', w * 0.5, h - 82);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makeInsideRightTextures(config) {
  const w = 1008;
  const h = 768;
  const { canvas, ctx } = createCanvas(w, h);
  const { canvas: metalCanvas, ctx: mCtx } = createCanvas(w, h);

  const maroon = config.colors?.maroon || '#6E0E24';
  const deepMaroon = config.colors?.deepMaroon || '#3E0614';
  const gold = config.colors?.gold || '#E5B84B';
  const ivory = config.colors?.ivory || '#FDF6E3';

  // Royal maroon border with ivory center
  ctx.fillStyle = deepMaroon;
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = ivory;
  ctx.fillRect(34, 34, w - 68, h - 68);

  mCtx.fillStyle = '#050505';
  mCtx.fillRect(0, 0, w, h);

  // Double gold & maroon border
  ctx.strokeStyle = gold;
  ctx.lineWidth = 6;
  ctx.strokeRect(46, 46, w - 92, h - 92);
  ctx.strokeStyle = maroon;
  ctx.lineWidth = 2.5;
  ctx.strokeRect(58, 58, w - 116, h - 116);

  mCtx.strokeStyle = '#ffffff';
  mCtx.lineWidth = 6;
  mCtx.strokeRect(46, 46, w - 92, h - 92);

  drawCornerFlourishes(ctx, w, h, 64, gold);
  drawCornerFlourishes(mCtx, w, h, 64, '#ffffff');
  drawMandala(ctx, w * 0.5, h * 0.50, 200, gold, 0.16, 16);

  ctx.textAlign = 'center';

  // Header
  ctx.fillStyle = maroon;
  ctx.font = '600 22px system-ui, sans-serif';
  ctx.fillText((config.couple?.subtitle || 'Together with their families').toUpperCase(), w * 0.5, 110);

  ctx.fillStyle = '#6B2D36';
  ctx.font = 'italic 22px Georgia, serif';
  const inviteLines = wrapTextLines(
    ctx,
    config.couple?.invitationLine || 'Request the honour of your presence at the wedding celebration of',
    w - 220
  );
  inviteLines.forEach((line, idx) => {
    ctx.fillText(line, w * 0.5, 148 + idx * 30);
  });

  // Couple Names (hero typography)
  const groom = config.couple?.groomName || 'Aarav';
  const bride = config.couple?.brideName || 'Meera';

  ctx.fillStyle = maroon;
  ctx.font = 'bold 64px Georgia, "Times New Roman", serif';
  ctx.fillText(groom, w * 0.5, 266);

  ctx.fillStyle = gold;
  ctx.font = 'italic 40px Georgia, serif';
  ctx.fillText('&', w * 0.5, 316);

  ctx.fillStyle = maroon;
  ctx.font = 'bold 64px Georgia, "Times New Roman", serif';
  ctx.fillText(bride, w * 0.5, 374);

  // Shimmer on names
  mCtx.textAlign = 'center';
  mCtx.fillStyle = '#c8c8c8';
  mCtx.font = 'bold 64px Georgia, "Times New Roman", serif';
  mCtx.fillText(groom, w * 0.5, 266);
  mCtx.fillText(bride, w * 0.5, 374);

  // Ornamental gold divider
  ctx.strokeStyle = gold;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(220, 412);
  ctx.lineTo(w - 220, 412);
  ctx.stroke();

  // Event Date & Time
  ctx.fillStyle = '#4A0E1B';
  ctx.font = 'bold 29px Georgia, serif';
  ctx.fillText(config.event?.date || 'Saturday, 12 December 2026', w * 0.5, 458);

  ctx.fillStyle = '#7C2D12';
  ctx.font = '500 22px system-ui, sans-serif';
  ctx.fillText(config.event?.time || '6:30 PM Onwards • Baraat & Pheras', w * 0.5, 496);

  // Venue Box
  ctx.fillStyle = 'rgba(110, 14, 36, 0.06)';
  ctx.fillRect(150, 526, w - 300, 126);
  ctx.strokeStyle = gold;
  ctx.lineWidth = 2;
  ctx.strokeRect(150, 526, w - 300, 126);

  ctx.fillStyle = maroon;
  ctx.font = 'bold 28px Georgia, serif';
  ctx.fillText(config.event?.venue || 'The Royal Rajwada Palace', w * 0.5, 578);

  ctx.fillStyle = '#5C1B26';
  ctx.font = '500 23px system-ui, sans-serif';
  ctx.fillText(config.event?.city || 'Udaipur, Rajasthan', w * 0.5, 622);

  // Footer
  ctx.fillStyle = '#92400E';
  ctx.font = 'italic 21px Georgia, serif';
  ctx.fillText('Warmest welcome awaits you', w * 0.5, h - 76);

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  const metalnessMap = new THREE.CanvasTexture(metalCanvas);
  metalnessMap.anisotropy = 4;

  return { map, metalnessMap };
}

function makePage2JungleTextures(config) {
  const gold = config.colors?.gold || '#E5B84B';
  const brightGold = config.colors?.brightGold || '#FFD97D';

  // Left spread (seen on the left leaf when Page 1 turns open) - lightweight 720x550 landscape canvas
  const w = 720;
  const h = 550;
  const leftC = document.createElement('canvas');
  leftC.width = w;
  leftC.height = h;
  const lctx = leftC.getContext('2d');

  const lbg = lctx.createLinearGradient(0, 0, w, h);
  lbg.addColorStop(0, '#FCF8EB');
  lbg.addColorStop(1, '#EFF6EB');
  lctx.fillStyle = lbg;
  lctx.fillRect(0, 0, w, h);

  lctx.strokeStyle = '#2F6F4E';
  lctx.lineWidth = 4;
  lctx.strokeRect(20, 20, w - 40, h - 40);
  lctx.strokeStyle = gold;
  lctx.lineWidth = 2;
  lctx.strokeRect(30, 30, w - 60, h - 60);

  drawCornerFlourishes(lctx, w, h, 36, '#2F6F4E');
  drawMandala(lctx, w * 0.5, h * 0.44, 118, '#2F6F4E', 0.14, 16);

  lctx.textAlign = 'center';
  lctx.fillStyle = '#1E5138';
  lctx.font = 'bold 28px Georgia, serif';
  lctx.fillText('Wilderness Blessing', w * 0.5, 162);

  lctx.fillStyle = '#5B432C';
  lctx.font = 'italic 20px Georgia, serif';
  lctx.fillText('Forest spirits, joyful birds &', w * 0.5, 336);
  lctx.fillText('untamed nature celebrate with us', w * 0.5, 368);

  lctx.fillStyle = gold;
  lctx.font = 'bold 24px Georgia, serif';
  lctx.fillText('✦  Chapter Two  ✦', w * 0.5, 456);

  // Right base meadow (Jungle 3D scene ground plane revealed under Page 1)
  const rightC = document.createElement('canvas');
  rightC.width = w;
  rightC.height = h;
  const rctx = rightC.getContext('2d');

  const meadowGrad = rctx.createRadialGradient(w * 0.5, h * 0.52, 24, w * 0.5, h * 0.5, w * 0.65);
  meadowGrad.addColorStop(0, '#5A8F49');
  meadowGrad.addColorStop(0.55, '#3E6E3B');
  meadowGrad.addColorStop(1, '#254727');
  rctx.fillStyle = meadowGrad;
  rctx.fillRect(0, 0, w, h);

  // Soft sunlit forest clearing dirt oval trail for running animals
  rctx.save();
  rctx.strokeStyle = 'rgba(196, 164, 112, 0.55)';
  rctx.lineWidth = 42;
  rctx.beginPath();
  rctx.ellipse(w * 0.52, h * 0.52, w * 0.30, h * 0.30, 0.08, 0, Math.PI * 2);
  rctx.stroke();

  rctx.strokeStyle = 'rgba(222, 194, 142, 0.35)';
  rctx.lineWidth = 18;
  rctx.beginPath();
  rctx.ellipse(w * 0.52, h * 0.52, w * 0.30, h * 0.30, 0.08, 0, Math.PI * 2);
  rctx.stroke();
  rctx.restore();

  // Ornate gold storybook border around jungle meadow
  rctx.strokeStyle = brightGold;
  rctx.lineWidth = 6;
  rctx.strokeRect(16, 16, w - 32, h - 32);
  drawCornerFlourishes(rctx, w, h, 24, brightGold);

  const page2LeftMap = new THREE.CanvasTexture(leftC);
  page2LeftMap.colorSpace = THREE.SRGBColorSpace;
  const page2RightMap = new THREE.CanvasTexture(rightC);
  page2RightMap.colorSpace = THREE.SRGBColorSpace;
  return { page2LeftMap, page2RightMap };
}

/**
 * Create a hinged two-page landscape Indian Wedding Invitation Book:
 * - Cover uses the custom 3D GLB model when attached (with fallback cover until loaded)
 * - Cover opens to reveal Page 1 (couple & wedding details)
 * - Page 1 leaf hinges open after 20s to reveal Page 2 (Jungle Meadow)
 */
export function createInvitationCard(config) {
  const width = config.qr?.cardWidthMeters ?? 0.148;
  const height = config.qr?.cardHeightMeters ?? 0.113;
  const thickness = 0.0020;

  const group = new THREE.Group();
  group.name = 'InvitationCard';

  const { map: coverFrontMap, metalnessMap: coverFrontMetal } = makeFrontCoverTextures(config);
  const insideLeftMap = makeInsideLeftTexture(config);
  const { map: insideRightMap, metalnessMap: insideRightMetal } = makeInsideRightTextures(config);
  const { page2LeftMap, page2RightMap } = makePage2JungleTextures(config);

  const maroonEdgeMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(config.colors?.deepMaroon || '#3E0614'),
    roughness: 0.55,
    metalness: 0.15,
    transparent: true,
    opacity: 1,
  });

  const goldTrimMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(config.colors?.gold || '#E5B84B'),
    roughness: 0.25,
    metalness: 0.85,
    transparent: true,
    opacity: 1,
  });

  const insideRightMat = new THREE.MeshStandardMaterial({
    map: insideRightMap,
    metalnessMap: insideRightMetal,
    metalness: 0.75,
    roughness: 0.38,
    transparent: true,
    opacity: 1,
  });

  const coverFrontMat = new THREE.MeshStandardMaterial({
    map: coverFrontMap,
    metalnessMap: coverFrontMetal,
    metalness: 0.80,
    roughness: 0.36,
    transparent: true,
    opacity: 1,
  });

  const insideLeftMat = new THREE.MeshStandardMaterial({
    map: insideLeftMap,
    roughness: 0.48,
    metalness: 0.12,
    transparent: true,
    opacity: 1,
  });

  const page2LeftMat = new THREE.MeshStandardMaterial({
    map: page2LeftMap,
    roughness: 0.55,
    metalness: 0.1,
    transparent: true,
    opacity: 1,
  });

  const page2RightMat = new THREE.MeshStandardMaterial({
    map: page2RightMap,
    roughness: 0.72,
    metalness: 0.08,
    transparent: true,
    opacity: 1,
  });

  // Base cover (sits flat at z <= 0); +Z face holds Page 2 Jungle floor revealed after Page 1 turns!
  const baseGeo = new THREE.BoxGeometry(width, height, thickness);
  const baseMats = [
    goldTrimMat,
    maroonEdgeMat,
    goldTrimMat,
    goldTrimMat,
    page2RightMat,  // +Z Page 2 jungle meadow base
    maroonEdgeMat,  // -Z back of card
  ];
  const baseMesh = new THREE.Mesh(baseGeo, baseMats);
  baseMesh.position.set(0, 0, -thickness * 0.5);
  baseMesh.castShadow = true;
  baseMesh.receiveShadow = true;
  group.add(baseMesh);

  // Decorative gold spine rod along left edge
  const spineGeo = new THREE.CylinderGeometry(thickness * 0.72, thickness * 0.72, height + 0.002, 12);
  const spineMesh = new THREE.Mesh(spineGeo, goldTrimMat);
  spineMesh.position.set(-width * 0.5, 0, 0.0005);
  spineMesh.castShadow = true;
  group.add(spineMesh);

  // Middle Page 1 Leaf Pivot (sits cleanly at z = +0.0010 above base, flips left to reveal Page 2!)
  const pageLeafPivot = new THREE.Group();
  pageLeafPivot.name = 'CardPageLeafPivot';
  pageLeafPivot.position.set(-width * 0.5, 0, 0.0010);
  group.add(pageLeafPivot);

  const pageLeafThick = 0.0010;
  const pageLeafGeo = new THREE.BoxGeometry(width - 0.002, height - 0.002, pageLeafThick);
  const pageLeafMats = [
    goldTrimMat,
    maroonEdgeMat,
    goldTrimMat,
    goldTrimMat,
    insideRightMat, // +Z Page 1 wedding invitation (front of turning leaf)
    page2LeftMat,   // -Z Page 2 left spread (back of turning leaf)
  ];
  const pageLeafMesh = new THREE.Mesh(pageLeafGeo, pageLeafMats);
  pageLeafMesh.position.set((width - 0.002) * 0.5, 0, pageLeafThick * 0.5);
  pageLeafMesh.castShadow = true;
  pageLeafMesh.receiveShadow = true;
  pageLeafPivot.add(pageLeafMesh);

  // Hinged Front Cover pivot along left spine (clears page leaf at z = +0.0022)
  const coverPivot = new THREE.Group();
  coverPivot.name = 'CardCoverPivot';
  coverPivot.position.set(-width * 0.5, 0, 0.0022);
  group.add(coverPivot);

  const coverGeo = new THREE.BoxGeometry(width, height, thickness);
  const coverMats = [
    goldTrimMat,
    maroonEdgeMat,
    goldTrimMat,
    goldTrimMat,
    coverFrontMat,  // +Z front ornate cover when closed
    insideLeftMat,  // -Z inside left page when opened!
  ];
  const coverMesh = new THREE.Mesh(coverGeo, coverMats);
  coverMesh.position.set(width * 0.5, 0, thickness * 0.5);
  coverMesh.castShadow = true;
  coverMesh.receiveShadow = true;
  coverPivot.add(coverMesh);

  const allMaterials = [
    maroonEdgeMat,
    goldTrimMat,
    insideRightMat,
    coverFrontMat,
    insideLeftMat,
    page2LeftMat,
    page2RightMat,
  ];
  const allTextures = [
    coverFrontMap,
    coverFrontMetal,
    insideLeftMap,
    insideRightMap,
    insideRightMetal,
    page2LeftMap,
    page2RightMap,
  ];
  const allGeometries = [baseGeo, spineGeo, pageLeafGeo, coverGeo];

  let attachedCoverAsset = null;
  let coverHolder = null;

  return {
    group,
    coverPivot,
    pageLeafPivot,
    dimensions: { width, height, thickness },
    /**
     * Attach a loaded 3D GLB model as the front cover of the invitation card as-is,
     * preserving its original aspect ratio and geometry while hinging cleanly at the spine.
     */
    attachCoverModel(coverAsset) {
      if (!coverAsset || !coverAsset.scene || attachedCoverAsset === coverAsset) return;
      attachedCoverAsset = coverAsset;

      // Hide fallback procedural box cover so the custom 3D cover model is used as-is
      coverMesh.visible = false;

      if (coverHolder) {
        coverPivot.remove(coverHolder);
      }

      coverHolder = new THREE.Group();
      coverHolder.name = 'CoverGLBHolder';

      const modelScene = coverAsset.scene;
      // GLB coordinates: +X right, +Y up/relief, -Z top of card -> Rx(+90deg) maps to +X right, +Y top, +Z front
      modelScene.rotation.set(Math.PI * 0.5, 0, 0);
      coverHolder.add(modelScene);
      coverHolder.updateMatrixWorld(true);

      const box = new THREE.Box3().setFromObject(coverHolder);
      const size = new THREE.Vector3();
      box.getSize(size);

      const uniformScale = width / Math.max(size.x, 1e-4);
      coverHolder.scale.setScalar(uniformScale);
      coverHolder.updateMatrixWorld(true);

      const scaledBox = new THREE.Box3().setFromObject(coverHolder);
      const scaledCenter = new THREE.Vector3();
      scaledBox.getCenter(scaledCenter);

      // Align left edge flush with spine hinge (x = 0), centered vertically (y = 0), bottom flush at z = 0
      coverHolder.position.set(
        -scaledBox.min.x,
        -scaledCenter.y,
        -scaledBox.min.z
      );
      coverPivot.add(coverHolder);
    },
    /**
     * Set cover opening progress (0 = closed, 1 = opened ~140 degrees like a book).
     */
    setOpenProgress(t) {
      const clamped = Math.min(1, Math.max(0, t));
      const eased = easeInOutCubic(clamped);
      // Negative Y rotation swings +X cover out toward +Z and left toward -X
      coverPivot.rotation.y = -eased * (Math.PI * 0.78);
    },
    /**
     * Flip Page 1 leaf open to the left (0 = showing Page 1, 1 = opened onto Page 2 Jungle).
     */
    setPage2FlipProgress(t) {
      const clamped = Math.min(1, Math.max(0, t));
      const eased = easeInOutCubic(clamped);
      pageLeafPivot.rotation.y = -eased * (Math.PI * 0.745);
    },
    setOpacity(opacity) {
      for (const m of allMaterials) {
        m.opacity = opacity;
      }
      attachedCoverAsset?.setOpacity?.(opacity);
    },
    dispose() {
      if (coverHolder) {
        coverPivot.remove(coverHolder);
        coverHolder = null;
      }
      attachedCoverAsset = null;
      for (const g of allGeometries) g.dispose();
      for (const m of allMaterials) m.dispose();
      for (const tex of allTextures) tex.dispose();
    },
  };
}

function easeInOutCubic(x) {
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}
