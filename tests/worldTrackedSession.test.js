import {it,expect,vi} from 'vitest';
import * as THREE from 'three';
import {startWorldTrackedSession} from '../src/ar/worldTrackedSession.js';
it('keeps the placed book in local space as the camera moves and the image disappears',async()=>{
  const session=new EventTarget(); session.end=async()=>session.dispatchEvent(new Event('end'));
  vi.stubGlobal('navigator',{xr:{requestSession:async()=>session}});
  try {
    let tick; const root=new THREE.Group();const pose={emulatedPosition:false,transform:{matrix:new THREE.Matrix4().makeTranslation(.2,.1,-.5).toArray()}};
    const renderer={xr:{setReferenceSpaceType(){},async setSession(){},getReferenceSpace:()=>({})},setAnimationLoop:f=>tick=f,render:vi.fn()};
    const element={classList:{add(){},remove(){}}};const app={assetsReady:true,arScene:{qrAnchorGroup:root,renderer,update(){}},stateMachine:{startScanning(){},onTargetFound:vi.fn(),update(){},resetToScanning(){}},permScreenEl:element,scanOverlayEl:element,btnStartEl:{}};
    await startWorldTrackedSession(app,{});
    const frame={getViewerPose:()=>({emulatedPosition:false}),getImageTrackingResults:()=>[{index:0,trackingState:'tracked',imageSpace:{}}],getPose:()=>pose};
    tick(0,frame);const placed=root.matrix.clone();
    frame.getImageTrackingResults=()=>[];frame.getViewerPose=()=>({emulatedPosition:false,transform:{position:{x:.5}}});
    tick(16,frame);expect(root.matrix.equals(placed)).toBe(true);expect(root.matrix.elements[12]).toBe(.2);
    expect(app.stateMachine.onTargetFound).toHaveBeenCalledTimes(1);await session.end();
  }finally{vi.unstubAllGlobals();}
});
