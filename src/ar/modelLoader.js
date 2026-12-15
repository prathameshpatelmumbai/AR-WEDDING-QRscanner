import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';

/**
 * Preload Draco/KTX2-compressed GLB models during scanning so QR reveal has zero delay.
 */
export class AssetPreloader {
  constructor(renderer, config) {
    this.config = config;
    this.maxAnisotropy = Math.min(8, renderer?.capabilities?.getMaxAnisotropy?.() || 8);
    this.gltfLoader = new GLTFLoader();

    this.dracoLoader = new DRACOLoader();
    this.dracoLoader.setDecoderPath(config.models?.dracoDecoderPath || './draco/');
    this.dracoLoader.setWorkerLimit(1); // Avoid spawning multiple WASM worker heaps on iOS/budget phones
    // GLTFLoader requests the decoder only when a compressed mesh needs it.
    this.gltfLoader.setDRACOLoader(this.dracoLoader);

    if (renderer) {
      this.ktx2Loader = new KTX2Loader();
      this.ktx2Loader.setTranscoderPath('./basis/');
      this.ktx2Loader.detectSupport(renderer);
      this.gltfLoader.setKTX2Loader(this.ktx2Loader);
    }

    this.assets = {
      cover: null,
      mandap: null,
      groom: null,
      bride: null,
      popper: null,
      coupleTexture: null,
      invitationInside: null,
    };
    this.textureLoader = new THREE.TextureLoader();
    this.loadingPromise = null;
  }

  preloadAll(onProgress) {
    if (this.loadingPromise) return this.loadingPromise;

    const displayMode = this.config.models?.coupleDisplayMode || 'models';
    const cutoutUrl = this.config.models?.coupleCutout;
    const saveData = Boolean(navigator.connection?.saveData);
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
    const isIOS =
      /iP(hone|ad|od)/i.test(ua) ||
      (typeof navigator !== 'undefined' &&
        navigator.platform === 'MacIntel' &&
        navigator.maxTouchPoints > 1);
    const models = this.config.models;
    // Use 2048x2048 sharpened cover-mobile.glb on iOS Safari so Metal GPU keeps full mip0 clarity without 4K VRAM eviction
    const mandapUrl = (saveData && models?.mobileMandap) || models?.mandap;
    const coverUrl = ((saveData || isIOS) && models?.mobileCover) || models?.cover;
    const entries = displayMode === 'mandap' && mandapUrl
      ? [
          ['mandap', mandapUrl, 'raw-glb-shadow'],
          ['popper', this.config.models?.popper || './models/popper.glb', 'glb'],
        ]
      : displayMode === 'seated'
      ? [['popper', this.config.models?.popper || './models/popper.glb', 'glb']]
      : displayMode === 'cutout' && cutoutUrl
        ? [
            ['coupleTexture', cutoutUrl, 'texture'],
            ['popper', this.config.models?.popper || './models/popper.glb', 'glb'],
          ]
        : [
            ['groom', this.config.models?.groom || './models/groom.glb', 'glb'],
            ['bride', this.config.models?.bride || './models/bride.glb', 'glb'],
            ['popper', this.config.models?.popper || './models/popper.glb', 'glb'],
          ];

    if (this.config.models?.invitationInside) entries.push(['invitationInside', this.config.models.invitationInside, 'texture']);

    if (coverUrl) {
      entries.push(['cover', coverUrl, 'raw-glb']);
    }

    const progressMap = Object.fromEntries(entries.map(([key]) => [key, 0]));
    const report = () => {
      const vals = Object.values(progressMap);
      const avg = vals.reduce((s, v) => s + v, 0) / Math.max(1, vals.length);
      onProgress?.(Math.min(1, avg));
    };

    const loadWithRetry = async ([key, url, kind]) => {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const onAssetProgress = (p) => {
            progressMap[key] = p;
            report();
          };
          const asset =
            kind === 'texture'
              ? await this._loadCutoutTexture(url, onAssetProgress)
              : await this._loadNormalizedGLB(url, onAssetProgress, {
                  normalizeHeight: kind !== 'raw-glb' && kind !== 'raw-glb-shadow',
                  receiveShadow: kind !== 'raw-glb',
                });
          this.assets[key] = asset;
          progressMap[key] = 1;
          report();
          return asset;
        } catch (err) {
          if (attempt === 1) {
            console.warn(`Asset ${key} failed after retry:`, err);
            progressMap[key] = 1;
            report();
            return null;
          }
        }
      }
      return null;
    };

    this.loadingPromise = Promise.allSettled(entries.map(loadWithRetry)).then(() => this.assets);

    return this.loadingPromise;
  }

  _loadNormalizedGLB(url, onProgress, { normalizeHeight = true, receiveShadow = normalizeHeight } = {}) {
    return new Promise((resolve, reject) => {
      this.gltfLoader.load(
        url,
        (gltf) => {
          const root = gltf.scene;
          const materials = [];

          root.traverse((obj) => {
            if (obj.isMesh) {
              obj.castShadow = true;
              // Photo-textured cover relief already contains baked shadows and thin layers
              // can cause self-shadow acne; 3D scenes like mandap receive real shadows cleanly.
              obj.receiveShadow = receiveShadow;
              const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
              for (const mat of mats) {
                if (!mat) continue;
                mat.transparent = mat.transparent || mat.opacity < 1.0;
                mat.userData.baseOpacity = mat.opacity ?? 1.0;
                // Keep soft warm doll-like surface feel
                if (normalizeHeight && typeof mat.envMapIntensity === 'number') {
                  mat.envMapIntensity = 0.9;
                }
                for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap']) {
                  const tex = mat[key];
                  if (tex && tex.isTexture) {
                    tex.anisotropy = this.maxAnisotropy;
                    tex.minFilter = THREE.LinearMipmapLinearFilter;
                    tex.magFilter = THREE.LinearFilter;
                    tex.needsUpdate = true;
                  }
                }
                materials.push(mat);
              }
            }
          });

          let sceneRoot = root;
          if (normalizeHeight) {
            // Normalize bounding height to 1.0 meter, feet seated at y = 0
            const box = new THREE.Box3().setFromObject(root);
            const size = new THREE.Vector3();
            const center = new THREE.Vector3();
            box.getSize(size);
            box.getCenter(center);

            const height = Math.max(size.y, 1e-4);
            const normScale = 1.0 / height;

            const wrapper = new THREE.Group();
            root.scale.multiplyScalar(normScale);
            root.position.set(
              -center.x * normScale,
              -box.min.y * normScale,
              -center.z * normScale
            );
            wrapper.add(root);
            sceneRoot = wrapper;
          }

          let mixer = null;
          if (gltf.animations && gltf.animations.length > 0) {
            mixer = new THREE.AnimationMixer(root);
            const action = mixer.clipAction(gltf.animations[0]);
            action.play();
          }

          resolve({
            scene: sceneRoot,
            innerRoot: root,
            mixer,
            animations: gltf.animations || [],
            materials,
            setOpacity(alpha) {
              for (const mat of materials) {
                const base = mat.userData.baseOpacity ?? 1.0;
                const nextTrans = alpha < 0.99 || base < 1.0;
                if (mat.transparent !== nextTrans) {
                  mat.transparent = nextTrans;
                  mat.needsUpdate = true;
                }
                mat.opacity = base * alpha;
              }
            },
          });
        },
        (evt) => {
          if (evt.lengthComputable && evt.total > 0) {
            onProgress?.(evt.loaded / evt.total);
          }
        },
        (err) => reject(err)
      );
    });
  }

  _loadCutoutTexture(url, onProgress) {
    return new Promise((resolve, reject) => {
      this.textureLoader.load(
        url,
        (tex) => {
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.anisotropy = this.maxAnisotropy;
          tex.generateMipmaps = true;
          tex.minFilter = THREE.LinearMipmapLinearFilter;
          tex.magFilter = THREE.LinearFilter;
          tex.needsUpdate = true;
          onProgress?.(1);
          const width = tex.image?.naturalWidth || tex.image?.width || 881;
          const height = tex.image?.naturalHeight || tex.image?.height || 1023;
          resolve({
            texture: tex,
            width,
            height,
            aspect: width / Math.max(1, height),
          });
        },
        (evt) => {
          if (evt.lengthComputable && evt.total > 0) {
            onProgress?.(evt.loaded / evt.total);
          }
        },
        (err) => reject(err)
      );
    });
  }

  dispose() {
    for (const key of Object.keys(this.assets)) {
      const asset = this.assets[key];
      if (!asset) continue;
      if (asset.texture) {
        asset.texture.dispose();
      }
      if (asset.scene) {
        asset.scene.traverse((obj) => {
          if (obj.isMesh) {
            obj.geometry?.dispose();
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            for (const m of mats) m?.dispose();
          }
        });
        asset.mixer?.stopAllAction();
      }
      this.assets[key] = null;
    }
    this.dracoLoader?.dispose();
    this.ktx2Loader?.dispose();
  }
}
