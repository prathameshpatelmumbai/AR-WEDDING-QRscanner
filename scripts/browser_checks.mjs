import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||undefined,args:['--enable-unsafe-swiftshader']});
const base=process.env.TEST_URL || 'http://127.0.0.1:5173/';
await fs.mkdir('test-results',{recursive:true});
const errors=[];
try {
 const desktop=await browser.newPage({viewport:{width:1280,height:900}});
 desktop.on('pageerror',e=>errors.push(e.message));
 await desktop.goto(base);
 await desktop.locator('#desktop-fallback:not(.hidden)').waitFor();
 assert.equal(await desktop.locator('.target-preview').evaluate(i=>i.complete&&i.naturalWidth>0),true);
 await desktop.screenshot({path:'test-results/desktop.png'});
 const page=await browser.newPage({viewport:{width:390,height:844}});
 page.on('pageerror',e=>errors.push(e.message));
 await page.goto(base+'?demo=1');
 await page.waitForFunction(()=>window.__weddingARApp?.assetsReady);
 await page.evaluate(()=>{const a=window.__weddingARApp;a.stateMachine.durations.cardGrow=60;a.stateMachine.onTargetFound();a.stateMachine.setState("CARD_GROW");a.stateMachine.stateElapsed=55;});
 await page.waitForTimeout(500);
 const cover=await page.evaluate(()=>{const a=window.__weddingARApp;return {loaded:!!a.preloader.assets.cover, children:a.arScene.card.coverPivot.children.map(c=>c.name),height:a.arScene.card.dimensions.height};});
 assert(cover.loaded);assert(cover.children.includes('CoverGLBHolder'));
 await page.screenshot({path:'test-results/cover.png'});
 await page.evaluate(()=>{const a=window.__weddingARApp;a.stateMachine.durations.cardGrow=0.1;a.stateMachine.replay();});
 await page.waitForTimeout(5000);
 await page.evaluate(()=>{
  const a=window.__weddingARApp;
  a.stateMachine.setState('ROTATE_LOOP');a.stateMachine.stateElapsed=0;
  a.stateMachine.page1OpenElapsed=0;a.stateMachine.durations.page2Delay=120;
  a.arScene.celebration.reset();
 });
 await page.waitForTimeout(750);
 const inside=await page.evaluate(()=>{
  const a=window.__weddingARApp;
  let meshCount=0;a.arScene.mandapAsset?.scene?.traverse(o=>{if(o.isMesh)meshCount++;});
  return {mandap:!!a.preloader.assets.mandap,standee:!!a.arScene.page1Standee,cutout:!!a.arScene.coupleCutoutMesh,
    meshes:meshCount,standeeName:a.arScene.page1Standee?.group?.name,
    cardHeight:a.arScene.card.dimensions.height};
 });
 assert(inside.mandap && inside.standee && !inside.cutout && inside.meshes>=10);
 assert.equal(inside.standeeName, 'RitikaWedsJeetStandee');
 await page.screenshot({path:'test-results/open.png'});
 await page.evaluate(()=>window.__weddingARApp.stateMachine.jumpToPage2());
 await page.waitForTimeout(2000);
 await page.screenshot({path:'test-results/jungle.png'});
 await page.goto(base+'?preview=mobile');
 await page.evaluate(()=>{navigator.mediaDevices.getUserMedia=async()=>{throw new DOMException('Denied','NotAllowedError')};});
 await page.locator('#btn-start-ar').click();
 await page.locator('#permission-error:not(.hidden)').waitFor({timeout:45000});
 assert.equal(await page.locator('#btn-start-ar').isEnabled(),true);
 console.log('Desktop, custom cover, opening, jungle, camera-denial retry passed');
 // Exercise actual MindAR matching and tracking with a synthetic camera stream.
 await page.goto(base+'?preview=mobile');
 await page.evaluate(async()=>{
  const image=new Image();image.src='./targets/wedding-card.jpg';await image.decode();
  const c=document.createElement('canvas');c.width=960;c.height=720;
  const ctx=c.getContext('2d');window.__showTarget=true;
  const draw=()=>{ctx.fillStyle='#ddd';ctx.fillRect(0,0,960,720);if(window.__showTarget)ctx.drawImage(image,120,80,720,560);};
  draw();window.__cameraTimer=setInterval(draw,33);
  navigator.mediaDevices.getUserMedia=async()=>c.captureStream(30);
 });
 await page.locator('#btn-start-ar').click();
 await page.waitForFunction(()=>window.__weddingARApp?.mindarCtrl?.targetVisible,{},{timeout:90000});
 await page.waitForTimeout(2500);
 await page.screenshot({path:'test-results/tracked.png'});
 const first=await page.evaluate(()=>{const a=window.__weddingARApp;return {running:a.mindarCtrl.running,scale:a.mindarCtrl.wrapper.scale.x,visible:a.mindarCtrl.anchor.group.visible,started:a.stateMachine.hasStartedExperience};});
 assert(first.running&&first.visible&&first.started);assert(Math.abs(first.scale-1/0.148)<1e-6);
 await page.evaluate(()=>window.__showTarget=false);
 await page.waitForFunction(()=>window.__weddingARApp.mindarCtrl.continuity.isEstimated,{},{timeout:45000});
 const holdStart=await page.evaluate(()=>window.__weddingARApp.mindarCtrl.renderAnchor.matrix.toArray());
 await page.waitForTimeout(6000);
 const held=await page.evaluate(()=>{const a=window.__weddingARApp;return {visible:a.mindarCtrl.renderAnchor.visible,state:a.stateMachine.state,matrix:a.mindarCtrl.renderAnchor.matrix.toArray(),started:a.stateMachine.hasStartedExperience};});
 assert(held.visible && held.started && held.state!=='LOST');
 for(let i=0;i<16;i++) assert(Math.abs(held.matrix[i]-holdStart[i])<.001,'Blank camera must not accumulate imaginary motion');
 await page.screenshot({path:'test-results/tracking-gap.png'});
 await page.evaluate(()=>window.__showTarget=true);
 await page.waitForFunction(()=>window.__weddingARApp.mindarCtrl.targetVisible&&window.__weddingARApp.stateMachine.state!=='LOST',{},{timeout:45000});
 await page.waitForTimeout(500);
 assert.equal(await page.evaluate(()=>window.__weddingARApp.mindarCtrl.continuity.isEstimated),false);
 assert.equal(await page.locator('#lost-overlay').isVisible(),false);
 await page.locator('#btn-rescan').click();
 await page.waitForFunction(()=>window.__weddingARApp.stateMachine.hasStartedExperience);
 console.log('Actual MindAR target acquisition, persistent visibility during a six-second loss, recovery, rescan and normalized scale passed');
 assert.deepEqual(errors,[]);
 console.log('No browser JavaScript errors');
} finally {await browser.close();}
