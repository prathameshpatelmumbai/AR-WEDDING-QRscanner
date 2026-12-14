import * as THREE from 'three';

// XR image poses use an XZ image plane (+Y normal). The book uses XY (+Z normal).
const imageToBook = new THREE.Matrix4().makeRotationX(-Math.PI / 2);

export async function prepareTrackedImage(config) {
  if (!navigator.xr || !window.createImageBitmap || !window.XRFrame ||
      !('getImageTrackingResults' in XRFrame.prototype)) return null;
  if (!await navigator.xr.isSessionSupported('immersive-ar')) return null;
  const response = await fetch('./targets/wedding-card.jpg');
  if (!response.ok) return null;
  return { image: await createImageBitmap(await response.blob()),
    widthInMeters: config.tracking?.printedTargetWidthMeters ?? config.qr.cardWidthMeters };
}

export async function startWorldTrackedSession(app, target) {
  const session = await navigator.xr.requestSession('immersive-ar', {
    requiredFeatures: ['local', 'image-tracking'], optionalFeatures: ['anchors','dom-overlay'],
    trackedImages: [target], domOverlay: {root: app.mobileUiEl},
  });
  const scene = app.arScene;
  const renderer = scene.renderer;
  const root = scene.qrAnchorGroup;
  let anchor, pending = false, placed = false, ended = false, lastTime;
  const placement = new THREE.Matrix4();
  function reset() {
    anchor?.delete(); anchor = null; placed = false;
    root.visible = false;
    app.stateMachine.resetToScanning();
  }
  let generation = 0;
  app.worldSession = {reset() { generation++; reset(); }, stop: () => session.end()};
  session.addEventListener('end', () => {
    ended = true; generation++; anchor?.delete();
    renderer.setAnimationLoop(null); renderer.xr.enabled = false;
    root.matrixAutoUpdate = true; root.matrix.identity(); root.visible = false;
    scene.externalRenderer = false; app.worldSession = null;
    app.stateMachine.resetToScanning(); app.scanOverlayEl.classList.add('hidden');
    app.permScreenEl.classList.remove('hidden'); app.btnStartEl.disabled = false;
    app.btnStartEl.textContent = 'Open AR Camera';
  }, {once:true});
  try {
    renderer.xr.enabled = true; renderer.xr.setReferenceSpaceType('local');
    await renderer.xr.setSession(session);
    if (session.getTrackedImageScores && (await session.getTrackedImageScores())[0] === 'untrackable') {
      throw new Error('Image tracking unavailable');
    }
    scene.externalRenderer = true; root.matrixAutoUpdate = false;
    app.permScreenEl.classList.add('hidden'); app.stateMachine.startScanning();
    renderer.setAnimationLoop((time, frame) => {
      if (!frame || ended) return;
      const space = renderer.xr.getReferenceSpace();
      const viewer = frame.getViewerPose(space);
      const dt = lastTime == null ? 0 : (time-lastTime)/1000; lastTime=time;
      if (!viewer || viewer.emulatedPosition) {root.visible=false; return;}
      if (!placed && app.assetsReady) {
        const image = Array.from(frame.getImageTrackingResults()).find(r=>r.index===0 && r.trackingState==='tracked');
        const pose = image && frame.getPose(image.imageSpace,space);
        if (pose && !pose.emulatedPosition) {
          placement.fromArray(pose.transform.matrix); placed=true;
          app.stateMachine.onTargetFound();
          if (frame.createAnchor && !pending) {
            pending=true; const version=generation;
            frame.createAnchor(pose.transform,space).then(a=>{
              if (ended || generation!==version) a.delete(); else anchor=a;
            }).catch(()=>{}).finally(()=>{pending=false;});
          }
        }
      }
      if (placed) {
        const pose = anchor && frame.getPose(anchor.anchorSpace,space);
        if (pose && !pose.emulatedPosition) placement.fromArray(pose.transform.matrix);
        root.matrix.copy(placement).multiply(imageToBook);root.matrixWorldNeedsUpdate=true;
        scene.update(dt,time/1000,app.stateMachine.update(dt));
      }
      renderer.render(scene.scene,scene.camera);
    });
  } catch (error) { await session.end().catch(()=>{}); throw error; }
}
