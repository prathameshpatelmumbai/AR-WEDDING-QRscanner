import {describe,it,expect} from 'vitest';
import * as THREE from 'three';
import {AnchorContinuity} from '../src/ar/anchorContinuity.js';
const pose=(x=0)=>new THREE.Matrix4().compose(new THREE.Vector3(x,0,-3),new THREE.Quaternion(),new THREE.Vector3(1,1,1));
describe('Anchor continuity',()=>{
 it('never invents an anchor before detection and clears it on rescan',()=>{
  const c=new AnchorContinuity();c.predict(new THREE.Quaternion());expect(c.hasPose).toBe(false);
  c.observe(pose(),new THREE.Quaternion());expect(c.hasPose).toBe(true);c.reset();expect(c.hasPose).toBe(false);
 });
 it('retains the last pose through repeated stationary gap frames',()=>{
  const c=new AnchorContinuity();const q=new THREE.Quaternion();c.observe(pose(.4),q);
  for(let i=0;i<600;i++)c.predict(q);
  expect(c.matrix.elements).toEqual(pose(.4).elements);expect(c.isEstimated).toBe(true);
 });
 it('keeps the world point fixed when the camera rotates and translates',()=>{
  const c=new AnchorContinuity();c.observe(pose(),new THREE.Quaternion());
  const q=new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),.3);
  const t=new THREE.Vector3(.2,0,.1);c.predict(q,t);
  const world=c.position.clone().applyQuaternion(q).add(t);
  expect(world.distanceTo(new THREE.Vector3(0,0,-3))).toBeLessThan(1e-10);
 });
 it('blends reacquisition without snapping and reaches the measured pose',()=>{
  const c=new AnchorContinuity();const q=new THREE.Quaternion();c.observe(pose(),q);c.predict(q);
  c.observe(pose(1),q,.05);expect(c.position.x).toBeGreaterThan(0);expect(c.position.x).toBeLessThan(1);
  for(let i=0;i<10;i++)c.observe(pose(1),q,.05);
  expect(c.position.x).toBeCloseTo(1,8);expect(c.isEstimated).toBe(false);
 });
});
