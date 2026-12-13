import { chromium } from '@playwright/test';
import fs from 'node:fs/promises';
const browser = await chromium.launch({headless:true, args:['--enable-unsafe-swiftshader']});
try {
 const page = await browser.newPage();
 page.on('pageerror',e=>console.error(e.message));
 await page.goto('http://127.0.0.1:5173');
 const result = await page.evaluate(async()=>{
  await import('/src/vendor/mindar/mindar-image-three.prod.js');
  const {Compiler}=await import('/src/vendor/mindar/mindar-image.prod.js');
  const image = new Image(); image.src='/targets/wedding-card.jpg'; await image.decode();
  const compiler=new Compiler();
  const data=await compiler.compileImageTargets([image],()=>{});
  return {bytes:Array.from(new Uint8Array(compiler.exportData())), targets:data.length};
 });
 await fs.writeFile('public/targets/wedding-card.mind',Buffer.from(result.bytes));
 console.log(`Compiled ${result.targets} target, ${result.bytes.length} bytes`);
} finally {await browser.close();}
