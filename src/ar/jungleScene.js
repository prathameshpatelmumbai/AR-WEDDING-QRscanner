import * as THREE from 'three';

function easeOutBack(x) {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

/**
 * Low-poly WebGL2-friendly Page 2 Jungle Diorama + Animated Wildlife:
 * - Static scenery: 4 stylized trees & sculpted granite rock cluster (< 900 tris total)
 * - Running animals (Dog, Wolf, Lion, Fawn) + 5 random flapping birds that animate
 *   naturally for 10 seconds and then smoothly disappear, leaving the jungle trees & rock.
 */
export class JungleScene {
  constructor(config) {
    this.config = config;
    this.group = new THREE.Group();
    this.group.name = 'Page2JungleScene';
    this.group.visible = false;

    this.sceneryGroup = new THREE.Group();
    this.sceneryGroup.name = 'JungleTreesAndRock';
    this.group.add(this.sceneryGroup);

    this.wildlifeGroup = new THREE.Group();
    this.wildlifeGroup.name = 'JungleRunningAnimalsAndBirds';
    this.group.add(this.wildlifeGroup);

    // Shared base low-poly geometries (minimizes VBO allocations & draw-call switches on budget Androids)
    this._boxGeo = new THREE.BoxGeometry(1, 1, 1);
    this._blobGeo = new THREE.IcosahedronGeometry(1, 1);
    this._rockGeo = new THREE.DodecahedronGeometry(1, 0);
    this._coneGeo = new THREE.ConeGeometry(1, 1, 5);
    this._cylGeo = new THREE.CylinderGeometry(0.72, 1.0, 1, 6);

    // Shared palette materials (lightweight, flatShading crisp low-poly storybook look)
    this._mats = [];
    this._sceneryMats = [];
    this._wildlifeMats = [];

    this._buildJungleScenery();
    this._buildRunningAnimals();
    this._buildFlappingBirds();
  }

  _makeMat(colorHex, opts = {}, isWildlife = false) {
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(colorHex),
      roughness: opts.roughness ?? 0.78,
      metalness: opts.metalness ?? 0.05,
      flatShading: true,
      transparent: true,
      opacity: 1,
      side: opts.doubleSide ? THREE.DoubleSide : THREE.FrontSide,
    });
    this._mats.push(mat);
    if (isWildlife) this._wildlifeMats.push(mat);
    else this._sceneryMats.push(mat);
    return mat;
  }

  _buildJungleScenery() {
    const trunkMat = this._makeMat('#6D4C3D', { roughness: 0.9 });
    const leafDarkMat = this._makeMat('#1F6E43', { roughness: 0.76 });
    const leafBrightMat = this._makeMat('#3B9E52', { roughness: 0.72 });
    const rockMat = this._makeMat('#78808A', { roughness: 0.92 });
    const mossMat = this._makeMat('#4E8C45', { roughness: 0.85 });

    // 4 stylized jungle trees placed cleanly near corners so middle meadow trail stays open
    const cardW = this.config.qr?.cardWidthMeters ?? 0.148;
    const cardH = this.config.qr?.cardHeightMeters ?? 0.113;
    const tx = cardW * 0.34;
    const ty = cardH * 0.34;
    const treeSpecs = [
      { x: -tx, y: ty, scale: 1.05, rotZ: 0.2 },
      { x: tx, y: ty * 0.92, scale: 0.95, rotZ: 1.4 },
      { x: tx, y: -ty * 0.96, scale: 0.88, rotZ: 2.6 },
      { x: -tx * 0.95, y: -ty, scale: 0.82, rotZ: 0.9 },
    ];

    for (const spec of treeSpecs) {
      const tree = new THREE.Group();
      tree.position.set(spec.x, spec.y, 0.001);
      tree.rotation.z = spec.rotZ;
      tree.scale.setScalar(spec.scale);

      // Trunk pointing +Z (cylinder default axis is Y -> rotate +90 deg X)
      const trunk = new THREE.Mesh(this._cylGeo, trunkMat);
      trunk.rotation.x = Math.PI * 0.5;
      trunk.scale.set(0.0042, 0.026, 0.0042);
      trunk.position.set(0, 0, 0.013);
      trunk.castShadow = true;
      trunk.receiveShadow = true;
      tree.add(trunk);

      // Layered leafy canopy puffs
      const crownMain = new THREE.Mesh(this._blobGeo, leafDarkMat);
      crownMain.scale.set(0.0145, 0.0145, 0.0125);
      crownMain.position.set(0, 0, 0.031);
      crownMain.castShadow = true;
      tree.add(crownMain);

      const crownTop = new THREE.Mesh(this._blobGeo, leafBrightMat);
      crownTop.scale.set(0.0105, 0.0105, 0.0098);
      crownTop.position.set(0.002, -0.0015, 0.040);
      crownTop.castShadow = true;
      tree.add(crownTop);

      const crownSide = new THREE.Mesh(this._blobGeo, leafBrightMat);
      crownSide.scale.set(0.009, 0.009, 0.008);
      crownSide.position.set(-0.007, 0.004, 0.028);
      tree.add(crownSide);

      // Small moss base mound
      const moss = new THREE.Mesh(this._blobGeo, mossMat);
      moss.scale.set(0.010, 0.010, 0.003);
      moss.position.set(0, 0, 0.001);
      tree.add(moss);

      this.sceneryGroup.add(tree);
    }

    // Center-left sculpted rock outcrop + 2 natural pebbles
    const rockCluster = new THREE.Group();
    rockCluster.position.set(-0.012, 0.014, 0.001);

    const mainBoulder = new THREE.Mesh(this._rockGeo, rockMat);
    mainBoulder.scale.set(0.013, 0.0105, 0.0092);
    mainBoulder.rotation.set(0.3, 0.5, 0.2);
    mainBoulder.position.set(0, 0, 0.0065);
    mainBoulder.castShadow = true;
    mainBoulder.receiveShadow = true;
    rockCluster.add(mainBoulder);

    const sideRock = new THREE.Mesh(this._rockGeo, rockMat);
    sideRock.scale.set(0.0085, 0.0072, 0.0065);
    sideRock.rotation.set(-0.2, 0.9, 0.4);
    sideRock.position.set(0.010, -0.005, 0.0042);
    sideRock.castShadow = true;
    rockCluster.add(sideRock);

    const pebble = new THREE.Mesh(this._rockGeo, mossMat);
    pebble.scale.set(0.0055, 0.005, 0.0032);
    pebble.position.set(-0.009, -0.007, 0.002);
    rockCluster.add(pebble);

    this.sceneryGroup.add(rockCluster);
  }

  _createQuadruped({
    name,
    bodyColor,
    accentColor,
    darkColor = '#271C19',
    scale = 1.0,
    earStyle = 'pointed',
    tailStyle = 'bushy',
    hasMane = false,
  }) {
    const coatMat = this._makeMat(bodyColor, { roughness: 0.74 }, true);
    const accentMat = this._makeMat(accentColor, { roughness: 0.78 }, true);
    const darkMat = this._makeMat(darkColor, { roughness: 0.65 }, true);

    const root = new THREE.Group();
    root.name = name;
    root.scale.setScalar(scale);

    // Local coordinates: +X = forward snout, +Y = left/right width, +Z = vertical UP!
    const bodyRig = new THREE.Group();
    root.add(bodyRig);

    // Sleek sculpted torso (unit: ~1.8cm long)
    const torso = new THREE.Mesh(this._boxGeo, coatMat);
    torso.scale.set(0.019, 0.0082, 0.0084);
    torso.position.set(0, 0, 0.0105);
    torso.castShadow = true;
    bodyRig.add(torso);

    // Chest fur highlight
    const chest = new THREE.Mesh(this._boxGeo, accentMat);
    chest.scale.set(0.007, 0.0086, 0.0072);
    chest.position.set(0.0065, 0, 0.0102);
    bodyRig.add(chest);

    // Articulated neck + head pivot
    const headGroup = new THREE.Group();
    headGroup.position.set(0.0105, 0, 0.0145);
    bodyRig.add(headGroup);

    if (hasMane) {
      // Iconic radial lion mane framing head
      const maneMat = accentMat;
      const mane = new THREE.Mesh(this._blobGeo, maneMat);
      mane.scale.set(0.0068, 0.0082, 0.0084);
      mane.position.set(-0.001, 0, 0.0015);
      mane.castShadow = true;
      headGroup.add(mane);
    }

    const cranium = new THREE.Mesh(this._boxGeo, coatMat);
    cranium.scale.set(0.0088, 0.0076, 0.0076);
    cranium.position.set(0.0032, 0, 0.0022);
    cranium.castShadow = true;
    headGroup.add(cranium);

    const snout = new THREE.Mesh(this._boxGeo, earStyle === 'slender' ? coatMat : accentMat);
    snout.scale.set(0.0068, 0.0046, 0.0042);
    snout.position.set(0.0088, 0, 0.0012);
    headGroup.add(snout);

    const nose = new THREE.Mesh(this._boxGeo, darkMat);
    nose.scale.set(0.0022, 0.0024, 0.0020);
    nose.position.set(0.0124, 0, 0.0022);
    headGroup.add(nose);

    // Eyes
    for (const side of [-1, 1]) {
      const eye = new THREE.Mesh(this._boxGeo, darkMat);
      eye.scale.set(0.0014, 0.0014, 0.0014);
      eye.position.set(0.0068, side * 0.0035, 0.0035);
      headGroup.add(eye);
    }

    // Ears
    for (const side of [-1, 1]) {
      if (earStyle === 'floppy') {
        const ear = new THREE.Mesh(this._boxGeo, accentMat);
        ear.scale.set(0.0034, 0.0018, 0.0052);
        ear.position.set(0.0015, side * 0.0044, 0.002);
        ear.rotation.x = side * 0.28;
        headGroup.add(ear);
      } else if (earStyle === 'round') {
        const ear = new THREE.Mesh(this._blobGeo, coatMat);
        ear.scale.set(0.0022, 0.0018, 0.0026);
        ear.position.set(0.0015, side * 0.0036, 0.0066);
        headGroup.add(ear);
      } else {
        // Pointed upright ears (wolf / fawn)
        const ear = new THREE.Mesh(this._coneGeo, coatMat);
        ear.scale.set(0.0022, 0.0048, 0.0020);
        ear.rotation.x = Math.PI * 0.5;
        ear.position.set(0.0012, side * 0.0028, 0.0076);
        headGroup.add(ear);
      }
    }

    // Tail pivot
    const tailPivot = new THREE.Group();
    tailPivot.position.set(-0.0095, 0, 0.0128);
    bodyRig.add(tailPivot);

    const tailMesh = new THREE.Mesh(this._boxGeo, tailStyle === 'curled' ? coatMat : accentMat);
    if (tailStyle === 'curled') {
      tailMesh.scale.set(0.0028, 0.0026, 0.0076);
      tailMesh.position.set(-0.0022, 0, 0.0032);
      tailMesh.rotation.y = -0.45;
    } else if (tailStyle === 'tuft') {
      tailMesh.scale.set(0.0095, 0.0018, 0.0018);
      tailMesh.position.set(-0.0048, 0, -0.001);
      const tuft = new THREE.Mesh(this._blobGeo, accentMat);
      tuft.scale.set(0.0028, 0.0022, 0.0022);
      tuft.position.set(-0.0098, 0, -0.0012);
      tailPivot.add(tuft);
    } else {
      tailMesh.scale.set(0.0092, 0.0030, 0.0032);
      tailMesh.position.set(-0.0046, 0, -0.0012);
      tailMesh.rotation.y = 0.25;
    }
    tailPivot.add(tailMesh);

    // 4 Articulated Legs pivoting at hip/shoulder around Y-axis
    const legs = [];
    const legSpecs = [
      { x: 0.0068, y: 0.0028, phaseOffset: 0.0 },    // front-left
      { x: 0.0068, y: -0.0028, phaseOffset: 0.5 },   // front-right
      { x: -0.0068, y: 0.0028, phaseOffset: Math.PI },       // back-left
      { x: -0.0068, y: -0.0028, phaseOffset: Math.PI + 0.5 }, // back-right
    ];
    for (const ls of legSpecs) {
      const legPivot = new THREE.Group();
      legPivot.position.set(ls.x, ls.y, 0.0078);
      const legMesh = new THREE.Mesh(this._boxGeo, coatMat);
      legMesh.scale.set(0.0030, 0.0026, 0.0080);
      legMesh.position.set(0, 0, -0.0040);
      legMesh.castShadow = true;
      legPivot.add(legMesh);
      bodyRig.add(legPivot);
      legs.push({ pivot: legPivot, offset: ls.phaseOffset });
    }

    return { root, bodyRig, headGroup, tailPivot, legs };
  }

  _buildRunningAnimals() {
    const cardW = this.config.qr?.cardWidthMeters ?? 0.148;
    const cardH = this.config.qr?.cardHeightMeters ?? 0.113;
    const sx = cardW / 0.148;
    const sy = cardH / 0.113;

    this.animals = [
      {
        rig: this._createQuadruped({
          name: 'Dog',
          bodyColor: '#E59A3E',
          accentColor: '#7C3E18',
          earStyle: 'floppy',
          tailStyle: 'curled',
          scale: 0.92,
        }),
        rx: 0.041 * sx,
        ry: 0.031 * sy,
        speed: 1.55,
        phase: 0.0,
        gaitHz: 11.5,
      },
      {
        rig: this._createQuadruped({
          name: 'Wolf',
          bodyColor: '#788292',
          accentColor: '#CBD5E1',
          earStyle: 'pointed',
          tailStyle: 'bushy',
          scale: 1.02,
        }),
        rx: 0.045 * sx,
        ry: 0.034 * sy,
        speed: -1.42,
        phase: 1.9,
        gaitHz: 10.5,
      },
      {
        rig: this._createQuadruped({
          name: 'Lion',
          bodyColor: '#D98A2B',
          accentColor: '#78350F',
          earStyle: 'round',
          tailStyle: 'tuft',
          hasMane: true,
          scale: 1.15,
        }),
        rx: 0.036 * sx,
        ry: 0.027 * sy,
        speed: 1.28,
        phase: 3.4,
        gaitHz: 9.2,
      },
      {
        rig: this._createQuadruped({
          name: 'JungleFawn',
          bodyColor: '#C5753C',
          accentColor: '#F3E5CE',
          earStyle: 'slender',
          tailStyle: 'bushy',
          scale: 0.96,
        }),
        rx: 0.048 * sx,
        ry: 0.036 * sy,
        speed: -1.65,
        phase: 4.8,
        gaitHz: 12.2,
      },
    ];

    for (const a of this.animals) {
      this.wildlifeGroup.add(a.rig.root);
    }
  }

  _buildFlappingBirds() {
    const birdPalette = ['#0EA5E9', '#22C55E', '#FACC15', '#F43F5E', '#818CF8'];
    const beakMat = this._makeMat('#F59E0B', { roughness: 0.5 }, true);

    this.birds = [];
    for (let i = 0; i < birdPalette.length; i++) {
      const featherMat = this._makeMat(birdPalette[i], { roughness: 0.6, doubleSide: true }, true);
      const bird = new THREE.Group();
      bird.name = `FlappingBird_${i}`;

      // Sleek body along +X
      const body = new THREE.Mesh(this._blobGeo, featherMat);
      body.scale.set(0.0052, 0.0024, 0.0024);
      body.castShadow = true;
      bird.add(body);

      const beak = new THREE.Mesh(this._coneGeo, beakMat);
      beak.scale.set(0.0014, 0.0032, 0.0014);
      beak.rotation.z = -Math.PI * 0.5;
      beak.position.set(0.0062, 0, 0.0004);
      bird.add(beak);

      const tail = new THREE.Mesh(this._coneGeo, featherMat);
      tail.scale.set(0.0026, 0.0046, 0.0010);
      tail.rotation.z = Math.PI * 0.5;
      tail.position.set(-0.0062, 0, 0.0005);
      bird.add(tail);

      // Left (+Y) & Right (-Y) flapping wings pivoting from shoulders
      const leftWingPivot = new THREE.Group();
      leftWingPivot.position.set(0.0005, 0.0018, 0.0006);
      const leftWing = new THREE.Mesh(this._boxGeo, featherMat);
      leftWing.scale.set(0.0048, 0.0095, 0.0007);
      leftWing.position.set(-0.0008, 0.0048, 0);
      leftWing.rotation.z = -0.25;
      leftWing.castShadow = true;
      leftWingPivot.add(leftWing);
      bird.add(leftWingPivot);

      const rightWingPivot = new THREE.Group();
      rightWingPivot.position.set(0.0005, -0.0018, 0.0006);
      const rightWing = new THREE.Mesh(this._boxGeo, featherMat);
      rightWing.scale.set(0.0048, 0.0095, 0.0007);
      rightWing.position.set(-0.0008, -0.0048, 0);
      rightWing.rotation.z = 0.25;
      rightWing.castShadow = true;
      rightWingPivot.add(rightWing);
      bird.add(rightWingPivot);

      this.wildlifeGroup.add(bird);
      this.birds.push({
        root: bird,
        leftWing: leftWingPivot,
        rightWing: rightWingPivot,
        rx: 0.025 + (i % 3) * 0.011,
        ry: 0.036 + (i % 2) * 0.015,
        baseZ: 0.052 + i * 0.010,
        speed: (i % 2 === 0 ? 1 : -1) * (1.2 + i * 0.22),
        phase: i * 1.25,
        flapHz: 11.5 + (i % 3) * 1.6,
      });
    }
  }

  /**
   * Update Page 2 jungle diorama and 10-second animated wildlife lifecycle.
   * @param {number} page2FlipProgress 0..1 opening progress of Page 2 leaf
   * @param {number} wildlifeElapsedSec seconds since Page 2 wildlife began (0..10s active)
   * @param {number} wildlifeDurationSec total duration before animals & birds disappear (10s)
   * @param {number} timeSec global render clock
   * @param {number} globalOpacity global anchor fade (e.g., LOST fade)
   */
  update(page2FlipProgress, wildlifeElapsedSec, wildlifeDurationSec, timeSec, globalOpacity = 1.0) {
    if (page2FlipProgress <= 0.12) {
      this.group.visible = false;
      return;
    }

    this.group.visible = true;

    // Trees & Rock rise smoothly out of the Page 2 jungle meadow and stay permanently
    const sceneryIn = Math.min(1, Math.max(0.001, (page2FlipProgress - 0.12) / 0.88));
    const sceneryScale = Math.max(0.001, easeOutBack(sceneryIn));
    this.sceneryGroup.scale.set(1, 1, sceneryScale);
    for (const mat of this._sceneryMats) {
      mat.opacity = Math.min(1, sceneryIn * 1.4) * globalOpacity;
    }

    // Running animals & flapping birds appear once Page 2 opens, run for 10s, then disappear cleanly
    if (wildlifeElapsedSec >= wildlifeDurationSec) {
      this.wildlifeGroup.visible = false;
      return;
    }

    this.wildlifeGroup.visible = true;
    const appear = Math.min(1, wildlifeElapsedSec / 0.65);
    const disappear =
      wildlifeElapsedSec > wildlifeDurationSec - 1.15
        ? Math.max(0, (wildlifeDurationSec - wildlifeElapsedSec) / 1.15)
        : 1.0;
    const lifeScale = Math.max(0.001, easeOutBack(appear) * disappear);
    const lifeAlpha = Math.min(1, appear * 1.5) * disappear * globalOpacity;

    for (const mat of this._wildlifeMats) {
      mat.opacity = lifeAlpha;
    }

    // Update 4 articulated quadruped animals along smooth non-colliding jungle trails
    for (const a of this.animals) {
      const theta = a.phase + wildlifeElapsedSec * a.speed;
      const dtTheta = a.speed;
      const x = Math.cos(theta) * a.rx + 0.004;
      const y = Math.sin(theta) * a.ry;
      const vx = -Math.sin(theta) * a.rx * dtTheta;
      const vy = Math.cos(theta) * a.ry * dtTheta;

      const stridePhase = wildlifeElapsedSec * a.gaitHz + a.phase;
      const bounce = Math.abs(Math.sin(stridePhase)) * 0.0038;

      a.rig.root.position.set(x, y, 0.001 + bounce);
      a.rig.root.rotation.z = Math.atan2(vy, vx);
      a.rig.root.scale.setScalar(lifeScale);

      // Pitch torso & head naturally with gallop stride
      a.rig.bodyRig.rotation.y = Math.cos(stridePhase) * 0.14;
      a.rig.headGroup.rotation.y = -Math.cos(stridePhase) * 0.12;
      a.rig.tailPivot.rotation.z = Math.sin(stridePhase * 1.4) * 0.35;

      // Swing legs around joint pivots
      for (const leg of a.rig.legs) {
        leg.pivot.rotation.y = Math.sin(stridePhase + leg.offset) * 0.72;
      }
    }

    // Update 5 random flapping birds soaring above trees
    for (const b of this.birds) {
      const theta = b.phase + wildlifeElapsedSec * b.speed;
      const x = Math.cos(theta) * b.rx + Math.sin(theta * 2) * 0.006;
      const y = Math.sin(theta) * b.ry;
      const vx = (-Math.sin(theta) * b.rx + Math.cos(theta * 2) * 0.012) * b.speed;
      const vy = Math.cos(theta) * b.ry * b.speed;

      const flap = Math.sin(timeSec * b.flapHz + b.phase);
      // Rise slightly near disappear to soar gracefully away as they fade
      const flyAwayLift = disappear < 1 ? (1 - disappear) * 0.045 : 0;
      const z = b.baseZ + Math.sin(theta * 2 + b.phase) * 0.008 + flap * 0.0018 + flyAwayLift;

      b.root.position.set(x, y, z);
      b.root.rotation.z = Math.atan2(vy, vx);
      b.root.rotation.x = Math.sin(theta) * (b.speed > 0 ? -0.22 : 0.22); // wing bank into turns
      b.root.scale.setScalar(lifeScale);

      b.leftWing.rotation.x = flap * 0.88;
      b.rightWing.rotation.x = -flap * 0.88;
    }
  }

  dispose() {
    this._boxGeo.dispose();
    this._blobGeo.dispose();
    this._rockGeo.dispose();
    this._coneGeo.dispose();
    this._cylGeo.dispose();
    for (const m of this._mats) m.dispose();
  }
}
