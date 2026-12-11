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
    this.gltfLoader = new GLTFLoader();

    this.dracoLoader = new DRACOLoader();
    this.dracoLoader.setDecoderPath(config.models?.dracoDecoderPath || './draco/');
    this.dracoLoader.setWorkerLimit(1); // Avoid spawning multiple WASM worker heaps on iOS/budget phones
    this.dracoLoader.preload();
    this.gltfLoader.setDRACOLoader(this.dracoLoader);

    if (renderer) {
      this.ktx2Loader = new KTX2Loader();
      this.ktx2Loader.setTranscoderPath('./basis/');
      this.ktx2Loader.detectSupport(renderer);
      this.gltfLoader.setKTX2Loader(this.ktx2Loader);
    }

    this.assets = {
      groom: null,
      bride: null,
      popper: null,
    };
    this.loadingPromise = null;
  }

  preloadAll(onProgress) {
    if (this.loadingPromise) return this.loadingPromise;

    const entries = [
      ['groom', this.config.models?.groom || './models/groom.glb'],
      ['bride', this.config.models?.bride || './models/bride.glb'],
      ['popper', this.config.models?.popper || './models/popper.glb'],
    ];

    const progressMap = { groom: 0, bride: 0, popper: 0 };
    const report = () => {
      const avg = (progressMap.groom + progressMap.bride + progressMap.popper) / 3;
      onProgress?.(Math.min(1, avg));
    };

    const loadWithRetry = async ([key, url]) => {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const asset = await this._loadNormalizedGLB(url, (p) => {
            progressMap[key] = p;
            report();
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

  _loadNormalizedGLB(url, onProgress) {
    return new Promise((resolve, reject) => {
      this.gltfLoader.load(
        url,
        (gltf) => {
          const root = gltf.scene;
          const materials = [];

          root.traverse((obj) => {
            if (obj.isMesh) {
              obj.castShadow = true;
              obj.receiveShadow = true;
              const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
              for (const mat of mats) {
                if (!mat) continue;
                mat.transparent = mat.transparent || mat.opacity < 1.0;
                mat.userData.baseOpacity = mat.opacity ?? 1.0;
                // Keep soft warm doll-like surface feel
                if (typeof mat.envMapIntensity === 'number') {
                  mat.envMapIntensity = 0.9;
                }
                materials.push(mat);
              }
            }
          });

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

          let mixer = null;
          if (gltf.animations && gltf.animations.length > 0) {
            mixer = new THREE.AnimationMixer(root);
            const action = mixer.clipAction(gltf.animations[0]);
            action.play();
          }

          resolve({
            scene: wrapper,
            innerRoot: root,
            mixer,
            animations: gltf.animations || [],
            materials,
            setOpacity(alpha) {
              for (const mat of materials) {
                const base = mat.userData.baseOpacity ?? 1.0;
                mat.transparent = alpha < 0.99 || base < 1.0;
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

  dispose() {
    for (const key of Object.keys(this.assets)) {
      const asset = this.assets[key];
      if (!asset) continue;
      asset.scene.traverse((obj) => {
        if (obj.isMesh) {
          obj.geometry?.dispose();
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) m?.dispose();
        }
      });
      asset.mixer?.stopAllAction();
      this.assets[key] = null;
    }
    this.dracoLoader?.dispose();
    this.ktx2Loader?.dispose();
  }
}
