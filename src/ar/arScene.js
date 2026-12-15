import * as THREE from 'three';
import { createInvitationCard } from './invitationCard.js';
import { CelebrationEffects } from './celebrationEffects.js';
import { createHaldiScene } from './haldiScene.js';
import { JungleScene } from './jungleScene.js';
import { createSeatedCouple } from './seatedCouple.js';
import { createRitikaJeetStandee } from './page1Standee.js';
import { AR_STATES } from './stateMachine.js';

function easeOutBack(x) {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

/**
 * Manages the Three.js transparent WebAR overlay, lighting, shadow catcher,
 * QR-anchored 6DoF hierarchy, card hinge, couple pop-out & celebration.
 */
export class WeddingARScene {
  constructor(canvas, config) {
    this.canvas = canvas;
    this.config = config;

    const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
    const isIOS =
      /iP(hone|ad|od)/i.test(ua) ||
      (typeof navigator !== 'undefined' &&
        navigator.platform === 'MacIntel' &&
        navigator.maxTouchPoints > 1);
    const smallDevice =
      !isIOS &&
      ((navigator.deviceMemory > 0 && navigator.deviceMemory <= 4) ||
        (navigator.hardwareConcurrency > 0 && navigator.hardwareConcurrency <= 4));
    this._isIOS = isIOS;
    this._smallDevice = smallDevice;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: !smallDevice,
      powerPreference: 'high-performance',
    });
    this.maxDpr = Math.min(window.devicePixelRatio || 1, smallDevice ? 2.0 : 3.0);
    this.currentDpr = this.maxDpr;
    this.maxAnisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy?.() || 8);
    this.renderer.setPixelRatio(this.currentDpr);
    this.renderer.setClearColor(0x000000, 0);
    // Keep real-time model shadows active across all phones for grounded realism
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this._lightEma = 1.0;

    this._emaFrameMs = 16.7;
    this._lowPerfFrames = 0;
    this._shadowFrameIdx = 0;
    this._shadowEveryNFrames = smallDevice ? 3 : 2; // throttle shadow pass cadence on budget GPUs without turning shadows off
    this._lastViewportW = 390;
    this._lastViewportH = 844;

    this.scene = new THREE.Scene();
    this._buildNaturalEnvironment();

    // Camera stays fixed at origin looking down -Z; qrAnchorGroup carries 6DoF QR pose
    this.camera = new THREE.PerspectiveCamera(62, 9 / 16, 0.01, 20);
    this.camera.position.set(0, 0, 0);
    this.camera.lookAt(0, 0, -1);

    this._setupLights();

    // Root anchor locked to QR code in 6DoF camera coordinates
    this.qrAnchorGroup = new THREE.Group();
    this.qrAnchorGroup.name = 'QRAnchor6DoF';
    this.qrAnchorGroup.visible = false;
    this.scene.add(this.qrAnchorGroup);

    // Shadow-catcher right on the physical surface plane (z = 0)
    const shadowGeo = new THREE.PlaneGeometry(0.56, 0.56);
    const shadowMat = new THREE.ShadowMaterial({ opacity: 0.48, transparent: true });
    this.shadowPlane = new THREE.Mesh(shadowGeo, shadowMat);
    this.shadowPlane.receiveShadow = true;
    this.shadowPlane.position.set(0, 0, 0.0005);
    this.qrAnchorGroup.add(this.shadowPlane);
    this._shadowGeo = shadowGeo;
    this._shadowMat = shadowMat;

    // Pinch-to-zoom & 2-finger circular rotation wrapper (anchored to QR / flat surface)
    this.pinchGroup = new THREE.Group();
    this.qrAnchorGroup.add(this.pinchGroup);
    this.baseModelScale = this.config.models?.defaultScale ?? 3.0;
    this.pinchScale = 1.0;
    this.userRotationRad = 0;
    this._applyModelScaleAndShadowBounds();

    // Grounded soft contact AO shadow beneath the card & cover on the surface
    this._setupContactShadow();

    // 2D/3D Surface Borderline Reticle shown after QR scan while locking a flat surface
    this._setupSurfaceReticle();

    // Floating stage (~2.4cm above QR + sine bob)
    this.floatGroup = new THREE.Group();
    this.pinchGroup.add(this.floatGroup);

    // Invitation Card
    this.card = createInvitationCard(config, this.maxAnisotropy);
    this.floatGroup.add(this.card.group);

    // Couple Stage (rises along +Z out of opened card; rotated +90 deg X so model +Y -> QR +Z)
    this.coupleAlignGroup = new THREE.Group();
    this.coupleAlignGroup.rotation.x = Math.PI * 0.5;
    this.coupleAlignGroup.position.set(-0.008, 0.004, 0.002);
    this.coupleAlignGroup.visible = false;
    this.floatGroup.add(this.coupleAlignGroup);

    this.coupleSpinGroup = new THREE.Group();
    this.coupleAlignGroup.add(this.coupleSpinGroup);
    this.coupleCutoutMesh = null;
    this.coupleCutoutGeo = null;
    this.coupleCutoutMat = null;

    this.mandapAsset = null;
    this.page1Standee = null;
    this.groomAsset = null;
    this.brideAsset = null;
    if (config.models?.coupleDisplayMode === 'mandap') {
      this.coupleAlignGroup.position.set(0, 0, 0.0022);
      this.page1Standee = createRitikaJeetStandee(this.maxAnisotropy);
      this.page1Standee.group.position.set(-0.051, 0, 0.013);
      this.page1Standee.group.rotation.y = 0.26;
      this.coupleSpinGroup.add(this.page1Standee.group);

      // Soft contact AO shadows directly beneath standee & mandap base on Page 1
      this._standeeContactMat = new THREE.MeshBasicMaterial({
        map: this._contactTex,
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
      });
      this._standeeContactGeo = new THREE.PlaneGeometry(0.052, 0.024);
      this._standeeContactMesh = new THREE.Mesh(this._standeeContactGeo, this._standeeContactMat);
      this._standeeContactMesh.rotation.x = -Math.PI * 0.5;
      this._standeeContactMesh.rotation.z = -0.26;
      this._standeeContactMesh.position.set(-0.051, 0.0003, 0.013);
      this.coupleSpinGroup.add(this._standeeContactMesh);

      this._mandapContactMat = new THREE.MeshBasicMaterial({
        map: this._contactTex,
        transparent: true,
        opacity: 0.38,
        depthWrite: false,
      });
      this._mandapContactGeo = new THREE.PlaneGeometry(0.112, 0.088);
      this._mandapContactMesh = new THREE.Mesh(this._mandapContactGeo, this._mandapContactMat);
      this._mandapContactMesh.rotation.x = -Math.PI * 0.5;
      this._mandapContactMesh.position.set(0.020, 0.0003, -0.002);
      this.coupleSpinGroup.add(this._mandapContactMesh);
    } else if (config.models?.coupleDisplayMode === 'seated') {
      this.seatedCouple = createSeatedCouple();
      this.coupleSpinGroup.add(this.seatedCouple.group);
      this.coupleAlignGroup.position.set(0, this.card.dimensions.height * .5 - .005, .0025);
      // Soft local contact shadow supplements the directional mesh shadows.
      this.coupleContactMaterial = new THREE.MeshBasicMaterial({map:this._contactTex, transparent:true, opacity:.3, depthWrite:false});
      this.coupleContactGeometry = new THREE.PlaneGeometry(.064,.032);
      this.coupleContactShadow = new THREE.Mesh(this.coupleContactGeometry,this.coupleContactMaterial);
      this.coupleContactShadow.position.set(0,this.coupleAlignGroup.position.y,.0021);
      this.coupleContactShadow.visible=false;
      this.floatGroup.add(this.coupleContactShadow);
    }

    // Celebration effects (poppers, confetti, streamers, blue light pops & persistent aura)
    this.celebration = new CelebrationEffects(config);
    this.floatGroup.add(this.celebration.group);

    // Page 2 Jungle diorama (trees, rock, 4 running animals & 5 flapping birds)
    this.haldiScene = null;
    this.jungleScene = null;

    this._lastCardOpacity = 1;
    this._lastCoupleOpacity = 1;
  }

  _buildNaturalEnvironment() {
    try {
      const c = document.createElement('canvas');
      c.width = 128;
      c.height = 64;
      const ctx = c.getContext('2d');
      const grad = ctx.createLinearGradient(0, 0, 0, 64);
      grad.addColorStop(0.0, '#eef5ff');  // soft daylight zenith
      grad.addColorStop(0.42, '#fff5e4'); // warm natural interior walls
      grad.addColorStop(0.52, '#ffe4b5'); // horizon bounce for metallic gold foil glint
      grad.addColorStop(0.75, '#7c5c4a'); // warm wood/table bounce
      grad.addColorStop(1.0, '#3e2723');  // deep warm ground shadow
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 128, 64);

      // Add a soft sunlit window highlight patch for realistic satin/gold reflection
      const sunGrad = ctx.createRadialGradient(92, 18, 2, 92, 18, 24);
      sunGrad.addColorStop(0, 'rgba(255, 252, 240, 0.95)');
      sunGrad.addColorStop(1, 'rgba(255, 252, 240, 0)');
      ctx.fillStyle = sunGrad;
      ctx.fillRect(64, 0, 64, 48);

      const envTex = new THREE.CanvasTexture(c);
      envTex.mapping = THREE.EquirectangularReflectionMapping;
      envTex.colorSpace = THREE.SRGBColorSpace;

      const pmrem = new THREE.PMREMGenerator(this.renderer);
      this._envRT = pmrem.fromEquirectangular(envTex);
      this.scene.environment = this._envRT.texture;
      if ('environmentIntensity' in this.scene) {
        this.scene.environmentIntensity = 0.42;
      }
      envTex.dispose();
      pmrem.dispose();
    } catch {
      this._envRT = null;
    }
  }

  _setupContactShadow() {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d');
    const grad = ctx.createRadialGradient(128, 128, 18, 128, 128, 124);
    grad.addColorStop(0.0, 'rgba(10, 4, 6, 0.62)');
    grad.addColorStop(0.52, 'rgba(14, 6, 8, 0.34)');
    grad.addColorStop(0.82, 'rgba(14, 6, 8, 0.08)');
    grad.addColorStop(1.0, 'rgba(14, 6, 8, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);

    this._contactTex = new THREE.CanvasTexture(c);
    const cardW = this.config.qr?.cardWidthMeters ?? 0.148;
    const cardH = this.config.qr?.cardHeightMeters ?? 0.113;
    this._contactGeo = new THREE.PlaneGeometry(cardW * 1.38, cardH * 1.38);
    this._contactMat = new THREE.MeshBasicMaterial({
      map: this._contactTex,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
    });
    this.contactShadowMesh = new THREE.Mesh(this._contactGeo, this._contactMat);
    this.contactShadowMesh.position.set(0, 0, 0.0008);
    this.pinchGroup.add(this.contactShadowMesh);
  }

  _setupLights() {
    // Natural daylight + warm interior floor bounce
    this.hemiLight = new THREE.HemisphereLight(0xfff8ee, 0x6b4c3e, 1.18);
    this.scene.add(this.hemiLight);

    // Warm sunlight / soft key lamp casting realistic feathered shadow onto surface
    this.dirLight = new THREE.DirectionalLight(0xfff4e0, 1.92);
    this.dirLight.position.set(0.24, 0.36, 0.56);
    this.dirLight.castShadow = true;
    const shadowSize = this._smallDevice ? 512 : 1024;
    this.dirLight.shadow.mapSize.set(shadowSize, shadowSize);
    this.dirLight.shadow.camera.near = 0.04;
    this.dirLight.shadow.camera.far = 2.2;
    const d = 0.25;
    this.dirLight.shadow.camera.left = -d;
    this.dirLight.shadow.camera.right = d;
    this.dirLight.shadow.camera.top = d;
    this.dirLight.shadow.camera.bottom = -d;
    this.dirLight.shadow.bias = -0.00045;
    this.dirLight.shadow.normalBias = 0.0014;
    this.dirLight.shadow.radius = 2.8;
    this.scene.add(this.dirLight);
    this.scene.add(this.dirLight.target);

    // Soft cool sky fill light so shaded sides keep subtle natural depth
    this.rimLight = new THREE.DirectionalLight(0xcbe4ff, 0.48);
    this.rimLight.position.set(-0.38, -0.18, 0.32);
    this.scene.add(this.rimLight);
  }

  adaptNaturalLighting(meanLuma = 128) {
    const target = THREE.MathUtils.clamp(meanLuma / 145, 0.68, 1.24);
    this._lightEma = this._lightEma * 0.94 + target * 0.06;
    this.hemiLight.intensity = 1.18 * this._lightEma;
    this.dirLight.intensity = 1.92 * this._lightEma;
    this.renderer.toneMappingExposure = 1.04 + 0.12 * (this._lightEma - 0.85);
  }

  attachModels(assets) {
    if (!assets) return;
    if (assets.invitationInside) this.card.attachInsidePhoto(assets.invitationInside);

    if (assets.cover) {
      this.card?.attachCoverModel?.(assets.cover);
    }

    if (assets.coupleTexture && !this.coupleCutoutMesh) {
      const texInfo = assets.coupleTexture;
      const cardHeight = this.card?.dimensions?.height || this.config.qr?.cardHeightMeters || 0.148;
      const cutoutW = this.config.models?.cutoutWidthMeters || 0.095;
      const cutoutH = cutoutW / Math.max(0.2, texInfo.aspect || 0.8612);

      const geo = new THREE.PlaneGeometry(cutoutW, cutoutH);
      // Anchor bottom edge cleanly at y = 0 so it sits flush on top edge of card
      geo.translate(0, cutoutH * 0.5, 0);

      const mat = new THREE.MeshStandardMaterial({
        map: texInfo.texture,
        emissive: new THREE.Color('#ffffff'),
        emissiveMap: texInfo.texture,
        emissiveIntensity: 0.22,
        transparent: true,
        alphaTest: 0.24,
        roughness: 0.68,
        metalness: 0.04,
        side: THREE.DoubleSide,
      });
      mat.userData.baseOpacity = 1.0;

      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = 'CoupleCutoutStandee';
      mesh.castShadow = true;
      mesh.receiveShadow = false;

      // Stand 90 degrees perpendicular to card surface along topmost side when seen from front
      this.coupleAlignGroup.rotation.x = Math.PI * 0.5;
      this.coupleAlignGroup.position.set(0, cardHeight * 0.5 - 0.002, 0.001);
      this.coupleSpinGroup.add(mesh);

      this.coupleCutoutGeo = geo;
      this.coupleCutoutMat = mat;
      this.coupleCutoutMesh = mesh;
    }

    if (assets.mandap && !this.mandapAsset) {
      this.mandapAsset = assets.mandap;
      const m = assets.mandap.scene;
      m.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(m);
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(center);

      // Fit 9.0cm wide mandap cleanly onto right/center-right of Page 1 next to the standee
      const mandapScale = 0.090 / Math.max(size.x, 1e-4);
      m.scale.multiplyScalar(mandapScale);
      m.position.set(
        0.020 - center.x * mandapScale,
        -box.min.y * mandapScale,
        -0.002 - center.z * mandapScale
      );
      this.coupleSpinGroup.add(m);
    }

    if (assets.groom && !this.groomAsset) {
      this.groomAsset = assets.groom;
      const g = assets.groom.scene;
      g.scale.setScalar(0.072); // ~7.2cm compact chibi doll (~1.7 in smaller)
      g.position.set(-0.019, 0, 0);
      g.rotation.y = 0.14; // slightly turned inward toward bride
      this.coupleSpinGroup.add(g);
    }

    if (assets.bride && !this.brideAsset) {
      this.brideAsset = assets.bride;
      const b = assets.bride.scene;
      b.scale.setScalar(0.070); // ~7.0cm compact chibi doll
      b.position.set(0.019, 0, 0);
      b.rotation.y = -0.14; // slightly turned inward toward groom
      this.coupleSpinGroup.add(b);
    }

    if (assets.popper) {
      this.celebration.attachPopperModel(assets.popper);
    }
  }

  _setupSurfaceReticle() {
    this.surfaceReticleGroup = new THREE.Group();
    this.surfaceReticleGroup.name = 'SurfaceReticleGroup';
    this.surfaceReticleGroup.visible = false;
    this.scene.add(this.surfaceReticleGroup);

    // High-contrast 2D square borderline texture with dark halo + sharp corners (visible on glass, wood, bed, paper)
    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');

    ctx.clearRect(0, 0, size, size);
    const pad = 34;
    const span = size - pad * 2;
    const cornerLen = 96;

    // Outer contrast shadow halo for readability on light/glass surfaces
    ctx.strokeStyle = 'rgba(12, 4, 8, 0.72)';
    ctx.lineWidth = 22;
    ctx.strokeRect(pad, pad, span, span);

    // Thin dashed outer square borderline
    ctx.save();
    ctx.setLineDash([20, 14]);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
    ctx.lineWidth = 6;
    ctx.strokeRect(pad, pad, span, span);
    ctx.restore();

    // Bold glowing corner L-brackets
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 14;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const corners = [
      [pad, pad, 1, 1],
      [pad + span, pad, -1, 1],
      [pad + span, pad + span, -1, -1],
      [pad, pad + span, 1, -1],
    ];
    for (const [cx, cy, sx, sy] of corners) {
      ctx.beginPath();
      ctx.moveTo(cx + sx * cornerLen, cy);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx, cy + sy * cornerLen);
      ctx.stroke();
    }

    // Subtle 3x3 spatial anchor dots showing active plane tracking points (DEVAR/WebAR style)
    const gridOffsets = [-0.28, 0, 0.28];
    ctx.fillStyle = 'rgba(255, 255, 255, 0.78)';
    for (const gy of gridOffsets) {
      for (const gx of gridOffsets) {
        if (gx === 0 && gy === 0) continue;
        ctx.beginPath();
        ctx.arc(size * 0.5 + gx * span, size * 0.5 + gy * span, 5.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Subtle inner center target ring & dot
    ctx.beginPath();
    ctx.arc(size * 0.5, size * 0.5, 24, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
    ctx.lineWidth = 6;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(size * 0.5, size * 0.5, 8, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();

    this._reticleTex = new THREE.CanvasTexture(canvas);
    this._reticleTex.colorSpace = THREE.SRGBColorSpace;

    // 0.22m fixed physical world footprint so reticle naturally grows big when close and shrinks when far
    this._reticleGeo = new THREE.PlaneGeometry(0.22, 0.22);
    this._reticleMat = new THREE.MeshBasicMaterial({
      map: this._reticleTex,
      color: new THREE.Color('#ffd97d'),
      transparent: true,
      opacity: 0.94,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this._reticleMesh = new THREE.Mesh(this._reticleGeo, this._reticleMat);
    this._reticleMesh.position.z = 0.002;
    this.surfaceReticleGroup.add(this._reticleMesh);

    // Sweeping laser scan bar inside the square while searching for flat surface lock
    this._reticleSweepGeo = new THREE.PlaneGeometry(0.18, 0.0045);
    this._reticleSweepMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#38bdf8'),
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this._reticleSweepMesh = new THREE.Mesh(this._reticleSweepGeo, this._reticleSweepMat);
    this._reticleSweepMesh.position.z = 0.003;
    this.surfaceReticleGroup.add(this._reticleSweepMesh);

    this._reticleReady = false;
  }

  setSurfaceReticle({ visible, position = null, quaternion = null, ready = false, confidence = 0 } = {}) {
    const wasVisible = this.surfaceReticleGroup.visible;
    this.surfaceReticleGroup.visible = Boolean(visible);
    if (!visible) return;

    if (position) {
      if (wasVisible) this.surfaceReticleGroup.position.lerp(position, 0.34);
      else this.surfaceReticleGroup.position.copy(position);
    }
    if (quaternion) {
      if (wasVisible) this.surfaceReticleGroup.quaternion.slerp(quaternion, 0.34).normalize();
      else this.surfaceReticleGroup.quaternion.copy(quaternion);
    }
    this._reticleReady = Boolean(ready);

    if (ready) {
      this._reticleMat.color.set('#38f9d7'); // bright turquoise lock
      this._reticleMat.opacity = 0.98;
      this._reticleSweepMesh.visible = false;
    } else {
      this._reticleMat.color.set('#ffd97d'); // warm scanning gold
      this._reticleMat.opacity = 0.65 + 0.3 * Math.min(1, confidence);
      this._reticleSweepMesh.visible = true;
    }
  }

  setUserRotationRad(rad) {
    this.userRotationRad = Number.isFinite(rad) ? rad : 0;
    this.pinchGroup.rotation.z = this.userRotationRad;
  }

  resize(width, height, fovDeg = null, aspect = null) {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    this._lastViewportW = w;
    this._lastViewportH = h;
    this.renderer.setPixelRatio(this.currentDpr);
    this.renderer.setSize(w, h, false);

    if (fovDeg !== null) this.camera.fov = fovDeg;
    if (aspect !== null) this.camera.aspect = aspect;
    else this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  _applyModelScaleAndShadowBounds() {
    const effScale = this.baseModelScale * this.pinchScale;
    this.pinchGroup.scale.setScalar(effScale);
    const shadowScale = Math.max(1.0, effScale);
    this.shadowPlane.scale.setScalar(shadowScale);
    if (this.dirLight?.shadow?.camera) {
      const d = 0.26 * shadowScale;
      this.dirLight.shadow.camera.left = -d;
      this.dirLight.shadow.camera.right = d;
      this.dirLight.shadow.camera.top = d;
      this.dirLight.shadow.camera.bottom = -d;
      this.dirLight.shadow.camera.far = Math.max(2.4, shadowScale * 1.5);
      this.dirLight.shadow.camera.updateProjectionMatrix();
    }
    this.renderer.shadowMap.needsUpdate = true;
  }

  setPinchScale(scale) {
    const minS = this.config.ui?.pinchMinScale ?? 0.45;
    const maxS = this.config.ui?.pinchMaxScale ?? 2.4;
    this.pinchScale = Math.min(maxS, Math.max(minS, scale));
    this._applyModelScaleAndShadowBounds();
  }

  setCameraWorldPose(position, quat) {
    if (position) this.camera.position.copy(position);
    else this.camera.position.set(0, 0, 0);
    this.camera.quaternion.copy(quat);
    this.camera.updateMatrixWorld();
  }

  setCameraWorldQuaternion(quat) {
    this.setCameraWorldPose(null, quat);
  }

  resetAnchor() {
    this.camera.position.set(0, 0, 0);
    this.camera.quaternion.identity();
    this.camera.updateMatrixWorld();
    this.qrAnchorGroup.visible = false;
    this.surfaceReticleGroup.visible = false;
    this.userRotationRad = 0;
    this.pinchGroup.rotation.z = 0;
    this.celebration.reset();
    if (!this.externalRenderer) this.renderer.render(this.scene, this.camera);
  }

  applyAnchorPose(position, quaternion) {
    this.qrAnchorGroup.position.copy(position);
    this.qrAnchorGroup.quaternion.copy(quaternion);

    // Keep shadow directional light casting diagonal realistic shadow onto the physical surface
    const lightDistScale = Math.max(1.0, (this.baseModelScale * this.pinchScale) * 0.55);
    const lightOffset = new THREE.Vector3(0.18, 0.22, 0.36)
      .multiplyScalar(lightDistScale)
      .applyQuaternion(quaternion);
    this.dirLight.position.copy(position).add(lightOffset);
    this.dirLight.target.position.copy(position);
    this.dirLight.target.updateMatrixWorld();
  }

  _adaptPerformance(dtSec) {
    const frameMs = Math.min(100, dtSec * 1000);
    this._emaFrameMs = this._emaFrameMs * 0.92 + frameMs * 0.08;
    // Allow normal 30fps AR camera sync (~33ms) without dropping Retina DPR on iOS Safari
    const minRetinaDpr = (window.devicePixelRatio || 1) >= 2 ? 2.0 : 1.5;
    if (this._emaFrameMs > 46) {
      this._lowPerfFrames += 1;
      if (this._lowPerfFrames > 45 && this.currentDpr > minRetinaDpr) {
        this.currentDpr = Math.max(minRetinaDpr, this.currentDpr - 0.5);
        this._shadowEveryNFrames = 3;
        const activeRenderer = this.trackingRenderer || this.renderer;
        if (!activeRenderer.xr.isPresenting) {
          activeRenderer.setPixelRatio(this.currentDpr);
          activeRenderer.setSize(this._lastViewportW, this._lastViewportH, false);
        }
        this._lowPerfFrames = 0;
      }
    } else {
      this._lowPerfFrames = Math.max(0, this._lowPerfFrames - 1);
    }
  }

  update(dtSec, timeSec, snapshot) {
    this._adaptPerformance(dtSec);

    if (this.surfaceReticleGroup.visible) {
      if (this._reticleReady) {
        const pulse = 1.0 + 0.025 * Math.sin(timeSec * 4.2);
        this.surfaceReticleGroup.scale.setScalar(pulse);
      } else {
        this.surfaceReticleGroup.scale.setScalar(1.0);
        this._reticleSweepMesh.position.y = Math.sin(timeSec * 3.4) * 0.085;
      }
    }

    if (!snapshot.isVisible) {
      if (this.qrAnchorGroup.visible || this.surfaceReticleGroup.visible) {
        this.qrAnchorGroup.visible = false;
        if (!this.externalRenderer) this.renderer.render(this.scene, this.camera);
      }
      return;
    }

    this.qrAnchorGroup.visible = true;

    // Subtle surface hover (~8mm) keeps card grounded with realistic contact & directional shadow
    const floatZ = this.config.qr?.floatHeightMeters ?? 0.008;
    const bobAmp = this.config.qr?.bobAmplitudeMeters ?? 0.0014;
    const bobFreq = this.config.qr?.bobFrequencyHz ?? 0.65;
    const bobOffset = Math.sin(timeSec * Math.PI * 2 * bobFreq) * bobAmp;
    this.floatGroup.position.set(0, 0, floatZ + bobOffset);

    // Card scale grow (0 -> 1, easeOutBack)
    const growScale =
      snapshot.state === AR_STATES.QR_FOUND
        ? 0.01
        : Math.max(0.001, easeOutBack(snapshot.growProgress));
    this.floatGroup.scale.setScalar(growScale);

    // Grow and widen soft contact AO shadow smoothly as cover hinges open
    const opacity = snapshot.opacity;
    if (this.contactShadowMesh) {
      const baseScale = Math.min(1.05, growScale);
      const openWiden = 1.0 + 0.68 * snapshot.openProgress;
      this.contactShadowMesh.scale.set(baseScale * openWiden, baseScale, 1);
      const cardW = this.card?.dimensions?.width || 0.148;
      this.contactShadowMesh.position.x = -cardW * 0.4 * snapshot.openProgress * baseScale;
      this._contactMat.opacity = 0.52 * Math.min(1, growScale) * opacity;
    }

    // Card hinge open & automatic Page 2 flip
    this.card.setOpenProgress(snapshot.openProgress);
    this.card.setPage2FlipProgress(snapshot.page2FlipProgress || 0);
    this.card.setPage3FlipProgress(snapshot.page3FlipProgress || 0);
    if (snapshot.page2FlipProgress > 0 && !this.haldiScene) {
      this.haldiScene = createHaldiScene(this.maxAnisotropy);
      this.floatGroup.add(this.haldiScene.group);
    }
    this.haldiScene?.update(snapshot.page2FlipProgress || 0,snapshot.page3FlipProgress || 0,snapshot.opacity);

    // Couple springy pop-out rise from inside Page 1 (fades smoothly as Page 1 flips to Page 2)
    const coupleAlpha = opacity * (snapshot.page1CoupleOpacity ?? 1.0);
    if (snapshot.riseProgress > 0 && (snapshot.page1CoupleOpacity ?? 1.0) > 0.01) {
      this.coupleAlignGroup.visible = true;
      const r = snapshot.riseProgress;
      const spring = easeOutBack(r);
      const popScale = Math.max(0.001, spring * (snapshot.page1CoupleOpacity ?? 1.0));
      this.coupleAlignGroup.scale.setScalar(popScale);

      // Arc upward during rise and settle neatly on card (keep standee flush on top rim)
      if (this.mandapAsset || this.page1Standee) {
        this.coupleAlignGroup.position.z = 0.0022;
        this.coupleSpinGroup.rotation.y = 0;
      } else if (this.seatedCouple) {
        this.coupleAlignGroup.position.z = .0025;
        this.coupleSpinGroup.rotation.y = 0;
      } else if (this.coupleCutoutMesh) {
        this.coupleAlignGroup.position.z = 0.001;
        const spinMode = this.config.models?.cutoutSpinMode || 'sway';
        this.coupleSpinGroup.rotation.y =
          spinMode === 'spin'
            ? snapshot.coupleSpinAngleRad
            : Math.sin(snapshot.coupleSpinAngleRad * 2.4) * 0.18;
      } else {
        const arcBoost = Math.sin(r * Math.PI) * 0.012;
        this.coupleAlignGroup.position.z = 0.002 + arcBoost;
        // Continuous Y-axis rotation in ROTATE_LOOP (~20 deg/sec)
        this.coupleSpinGroup.rotation.y = snapshot.coupleSpinAngleRad;
      }

      // Subtle breathing bob + embedded AnimationMixer
      const breathe = this.mandapAsset || this.seatedCouple ? 1 : 1 + 0.018 * Math.sin(timeSec * 3.1);
      this.coupleSpinGroup.scale.set(1, breathe, 1);

      if (snapshot.state !== AR_STATES.LOST) {
        this.groomAsset?.mixer?.update(dtSec);
        this.brideAsset?.mixer?.update(dtSec);
      }
    } else {
      this.coupleAlignGroup.visible = false;
    }

    if (this.coupleContactShadow) {
      this.coupleContactShadow.visible = this.coupleAlignGroup.visible;
      this.coupleContactMaterial.opacity = .3 * coupleAlpha * snapshot.riseProgress;
    }
    if (this._standeeContactMat) {
      this._standeeContactMat.opacity = 0.34 * coupleAlpha;
    }
    if (this._mandapContactMat) {
      this._mandapContactMat.opacity = 0.38 * coupleAlpha;
    }
    if (Math.abs(coupleAlpha - this._lastCoupleOpacity) > 0.005) {
      if (this.coupleCutoutMat) {
        this.coupleCutoutMat.opacity = coupleAlpha;
      }
      this.mandapAsset?.setOpacity(coupleAlpha);
      this.page1Standee?.setOpacity(coupleAlpha);
      this.seatedCouple?.setOpacity(coupleAlpha);
      this.groomAsset?.setOpacity(coupleAlpha);
      this.brideAsset?.setOpacity(coupleAlpha);
      this._lastCoupleOpacity = coupleAlpha;
    }

    // Opacity fade when QR tracking is LOST -> resumes smoothly on re-detect
    if (Math.abs(opacity - this._lastCardOpacity) > 0.005) {
      this.card.setOpacity(opacity);
      this._shadowMat.opacity = 0.48 * opacity;
      this._lastCardOpacity = opacity;
    }

    // Show persistent soft blue aura during Page 1 couple display; clear cleanly for Page 2 Jungle
    const showAura =
      !snapshot.isPage2 &&
      (snapshot.riseProgress > 0.5 ||
        snapshot.isCelebrating ||
        snapshot.isRotatingLoop);
    this.celebration.update(dtSec, timeSec, showAura, opacity);

    // Update Page 2 Jungle scenery + 10s running animals & flapping birds
    if (snapshot.page3FlipProgress > 0 && !this.jungleScene) {
      this.jungleScene = new JungleScene(this.config);
      this.floatGroup.add(this.jungleScene.group);
    }
    this.jungleScene?.update(
      snapshot.page3FlipProgress || 0,
      snapshot.wildlifeElapsedSec || 0,
      snapshot.wildlifeDurationSec || 10.0,
      timeSec,
      opacity
    );

    this._shadowFrameIdx = (this._shadowFrameIdx + 1) % this._shadowEveryNFrames;
    if (this._shadowFrameIdx === 0) {
      this.renderer.shadowMap.needsUpdate = true;
    }

    if (!this.externalRenderer) this.renderer.render(this.scene, this.camera);
  }

  renderEmpty() {
    this.qrAnchorGroup.visible = false;
    this._shadowFrameIdx = (this._shadowFrameIdx + 1) % this._shadowEveryNFrames;
    if (this._shadowFrameIdx === 0) {
      this.renderer.shadowMap.needsUpdate = true;
    }

    if (!this.externalRenderer) this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.page1Standee?.dispose();
    this._standeeContactGeo?.dispose();
    this._standeeContactMat?.dispose();
    this._mandapContactGeo?.dispose();
    this._mandapContactMat?.dispose();
    this.seatedCouple?.dispose();
    this.coupleContactGeometry?.dispose();
    this.coupleContactMaterial?.dispose();
    this.card.dispose();
    this.coupleCutoutGeo?.dispose();
    this.coupleCutoutMat?.dispose();
    this._envRT?.dispose();
    this._contactTex?.dispose();
    this._contactGeo?.dispose();
    this._contactMat?.dispose();
    this._reticleTex?.dispose();
    this._reticleGeo?.dispose();
    this._reticleMat?.dispose();
    this._reticleSweepGeo?.dispose();
    this._reticleSweepMat?.dispose();
    this.celebration.dispose();
    this.haldiScene?.dispose();
    this.jungleScene?.dispose();
    this._shadowGeo.dispose();
    this._shadowMat.dispose();
    this.renderer.dispose();
  }
}
