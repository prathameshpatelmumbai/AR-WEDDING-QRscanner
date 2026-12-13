import {describe,it,expect} from 'vitest';
import * as THREE from 'three';
import {invitationPhotoMatrix} from '../src/ar/invitationPhoto.js';
import {createSeatedCouple} from '../src/ar/seatedCouple.js';

describe('Invitation artwork and seated couple',()=>{
 it('maps page corners to the upright photographed paper without surrounding laptop',()=>{
   const m=invitationPhotoMatrix();
   for(const [u,v,x,y] of [[0,0,906,1176],[1,0,907,25],[0,1,105,1124],[1,1,97,88]]) {
     const p=new THREE.Vector3(u,v,1).applyMatrix3(m);
     expect(p.x/p.z).toBeCloseTo(x/960,6);expect(p.y/p.z).toBeCloseTo(1-y/1280,6);
   }
 });
 it('has two seated volumetric figures, furniture, grounded feet and shadow-casting meshes',()=>{
   const asset=createSeatedCouple();
   expect(asset.group.getObjectByName('SeatedBride')).toBeTruthy();
   expect(asset.group.getObjectByName('SeatedGroom')).toBeTruthy();
   expect(asset.group.getObjectByName('GoldAndVelvetWeddingChair')).toBeTruthy();
   const box=new THREE.Box3().setFromObject(asset.group),size=box.getSize(new THREE.Vector3());
   expect(Math.abs(box.min.y)).toBeLessThan(.001);
   expect(size.z).toBeGreaterThan(.02);expect(size.y).toBeGreaterThan(.05);
   asset.group.traverse(o=>{if(o.isMesh)expect(o.castShadow).toBe(true);});
   asset.setOpacity(.4);asset.group.traverse(o=>{if(o.isMesh)expect(o.material.opacity).toBe(.4);});
   asset.dispose();
 });
});
