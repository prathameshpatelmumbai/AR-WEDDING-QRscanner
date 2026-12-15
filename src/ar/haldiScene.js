import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Reference-inspired volumetric haldi decor. Y-up, with the front toward +Z.
export function createHaldiScene(maxAnisotropy = 16) {
  const group=new THREE.Group();group.name='HaldiCeremonyPage';
  const decor=new THREE.Group();decor.name='HaldiBackdropAndSofa';group.add(decor);
  const materials=[],textures=[];
  const mat=(color,metalness=0,roughness=.7)=>{const m=new THREE.MeshStandardMaterial({color,metalness,roughness});materials.push(m);return m;};
  const cream=mat('#fff3d5'),white=mat('#fffdf0'),yellow=mat('#f5c737'),gold=mat('#bb8934',.72,.28),green=mat('#536334'),brown=mat('#b69b70'),water=mat('#c77c16',.3,.2);
  const ballGeo=new THREE.SphereGeometry(1,16,12),boxGeo=new THREE.BoxGeometry(1,1,1);
  const add=(parent,geo,m,x,y,z,sx=1,sy=sx,sz=sx)=>{const o=new THREE.Mesh(geo,m);o.position.set(x,y,z);o.scale.set(sx,sy,sz);o.castShadow=true;o.receiveShadow=true;parent.add(o);return o;};
  const ball=(p,m,x,y,z,sx,sy=sx,sz=sx)=>add(p,ballGeo,m,x,y,z,sx,sy,sz);
  const box=(p,m,x,y,z,sx,sy,sz)=>add(p,boxGeo,m,x,y,z,sx,sy,sz);
  const rod=(p,m,a,b,r)=>{const va=new THREE.Vector3(...a),vb=new THREE.Vector3(...b),v=vb.clone().sub(va);const o=add(p,new THREE.CylinderGeometry(r,r,v.length(),10),m,0,0,0);o.position.copy(va.add(vb).multiplyScalar(.5));o.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),v.normalize());return o;};
  const ring=(p,m,x,y,z,r,t)=>{const o=add(p,new THREE.TorusGeometry(r,t,8,40),m,x,y,z);return o;};
  const flowerData=[];
  const flower=(x,y,z,r=.09,whitePetals=false)=>flowerData.push({x,y,z,r,whitePetals});
  const bouquet=(x,y,z,r=.25)=>{
    for(let i=0;i<13;i++){const a=i*2.399,rr=r*Math.sqrt(i/13);flower(x+Math.cos(a)*rr,y+Math.sin(a)*rr,z+.025*Math.sin(i),.055+(i%3)*.012,i%3!==0);}
    for(let i=0;i<7;i++){const a=i*Math.PI*2/7;const o=ball(group,green,x+Math.cos(a)*r,y+Math.sin(a)*r,z-.03,.035,.13,.018);o.rotation.z=a-.6;}
  };
  // Cream plinth and woven rug under the seating arrangement.
  box(decor,cream,.18,.025,.08,3.12,.05,1.95);
  box(decor,brown,.36,.065,.22,2.55,.025,1.55);
  for(let i=0;i<48;i++)box(decor,cream,-.88+i*.052,.081,.22,.007,.002,1.53);
  // Structural frame, white pleated curtain, and tied yellow drapes.
  for(const x of [-.89,1.27])rod(decor,gold,[x,.07,-.61],[x,2.18,-.61],.025);
  rod(decor,gold,[-.91,2.18,-.61],[1.29,2.18,-.61],.025);
  const cloth=(center,width,yellowDrape)=>{
    const geo=new THREE.PlaneGeometry(width,2.04,40,35),pos=geo.attributes.position;
    for(let i=0;i<pos.count;i++){
      const x=pos.getX(i),y=pos.getY(i),t=(y+1.02)/2.04;
      const pinch=yellowDrape ? .25+.75*Math.pow(Math.abs(t-.34)/.66,.7):1;
      pos.setXYZ(i,center+x*pinch,y+1.12,-.58+Math.cos(x/width*Math.PI*18)*.022+(yellowDrape?.07:0));
    }
    geo.computeVertexNormals();const material=yellowDrape?yellow:white;material.side=THREE.DoubleSide;
    add(decor,geo,material,0,0,0);
  };
  cloth(.19,2.12,false);cloth(-.73,.47,true);cloth(1.11,.47,true);
  for(const x of [-.73,1.11]){const tie=ring(decor,gold,x,.80,-.5,.065,.014);tie.scale.y=.5;}
  // Marigold strings with hanging mirrored accents.
  for(let col=0;col<7;col++){
    const x=-.52+col*.235, length=col%2?1.04:1.24;
    rod(decor,gold,[x,2.09,-.51],[x,2.09-length,-.51],.005);
    for(let j=0;j<16;j++){
      if(col%2===0)flower(x,2.06-j*length/16,-.48,.027,false);
      else {const diamond=box(decor,gold,x,2.01-j*length/16,-.47,.032,.032,.009);diamond.rotation.z=Math.PI/4;}
    }
  }
  for(const x of [-.23,.68]){
    ring(decor,gold,x,1.48,-.45,.115,.025);
    add(decor,new THREE.CircleGeometry(.09,24),mat('#dbe6df',.7,.2),x,1.48,-.43);
    for(let i=0;i<20;i++){const a=i*Math.PI/10;rod(decor,gold,[x+Math.cos(a)*.11,1.48+Math.sin(a)*.11,-.45],[x+Math.cos(a)*.16,1.48+Math.sin(a)*.16,-.45],.005);}
  }
  bouquet(-.87,2.12,-.46,.28);bouquet(1.25,2.12,-.46,.28);
  // Upholstered sofa: rounded cushions, carved legs, piping and pillows.
  const sofa=new THREE.Group();sofa.name='IvoryHaldiSofa';decor.add(sofa);
  for(const x of [-.55,.94])for(const z of [-.22,.29])rod(sofa,gold,[x,.09,z],[x,.35,z],.035);
  box(sofa,gold,.2,.32,.04,1.63,.08,.67);
  ball(sofa,cream,.2,.42,.04,.81,.15,.35);
  ball(sofa,cream,.2,.76,-.23,.83,.38,.12);
  for(const x of [-.63,1.03])ball(sofa,cream,x,.58,.035,.12,.28,.38);
  for(const x of [-.36,-.04,.47,.79]){
    const pillow=box(sofa,(x<0?yellow:cream),x,.67,-.025,.29,.30,.12);pillow.rotation.z=x<.2?.17:-.17;
    for(let i=0;i<3;i++)for(let j=0;j<3;j++)ball(sofa,gold,x-.075+i*.075,.59+j*.075,.044,.012,.012,.004);
  }
  // Brass urli bowl with a visible hollow profile, water and floating petals.
  const bowl=new THREE.Group();bowl.name='BrassHaldiUrli';bowl.position.set(.22,.085,.78);decor.add(bowl);
  const profile=[[.22,0],[.37,.035],[.49,.13],[.50,.23],[.47,.27],[.44,.25],[.43,.16],[.32,.10],[0,.10]].map(v=>new THREE.Vector2(...v));
  add(bowl,new THREE.LatheGeometry(profile,48),gold,0,0,0);
  const disk=add(bowl,new THREE.CircleGeometry(.438,48),water,0,.185,0);disk.rotation.x=-Math.PI/2;
  const rim=ring(bowl,gold,0,.245,0,.477,.025);rim.rotation.x=Math.PI/2;
  for(let i=0;i<40;i++){const a=i*Math.PI/20;flower(.22+Math.cos(a)*.477,.335,.78+Math.sin(a)*.477,.032,false);}
  for(let i=0;i<27;i++){const a=i*2.399,r=.37*Math.sqrt(i/27);const petal=ball(bowl,i%3?white:yellow,Math.cos(a)*r,.196,Math.sin(a)*r,.037,.006,.015);petal.rotation.y=a;}
  for(const side of [-1,1]){const handle=ring(bowl,gold,side*.51,.19,0,.075,.018);handle.rotation.y=Math.PI/2;}
  // Brass pots and small lanterns flank the sofa.
  for(const x of [-.99,1.37]){
    add(decor,new THREE.LatheGeometry([[0,0],[.10,.02],[.17,.14],[.13,.24],[.09,.27],[.13,.30]].map(v=>new THREE.Vector2(...v)),24),gold,x,.08,.35);
    bouquet(x,.56,.36,.20);
    const lx=x+(x<0?.22:-.22);
    box(decor,gold,lx,.10,.64,.16,.035,.16);
    for(const dx of [-.065,.065])for(const dz of [-.065,.065])rod(decor,gold,[lx+dx,.12,.64+dz],[lx+dx,.36,.64+dz],.009);
    add(decor,new THREE.ConeGeometry(.12,.12,4),gold,lx,.41,.64).rotation.y=Math.PI/4;
    add(decor,new THREE.CylinderGeometry(.028,.028,.13,12),cream,lx,.19,.64);
  }
  // Separate freestanding arched sign and easel, readable from the front.
  const standee=new THREE.Group();standee.name='Haldi11AMStandee';standee.position.set(-1.43,.06,.52);standee.rotation.y=.12;group.add(standee);
  for(const x of [-.25,.25])rod(standee,gold,[x,0,.09],[x*.6,1.03,-.025],.022);
  rod(standee,gold,[0,1.05,-.04],[0,0,-.33],.022);
  rod(standee,gold,[-.25,.20,.09],[.25,.20,.09],.018);
  const arch=(w,h)=>{const s=new THREE.Shape();s.moveTo(-w/2,0);s.lineTo(w/2,0);s.lineTo(w/2,h-w/2);s.absarc(0,h-w/2,w/2,0,Math.PI,false);s.lineTo(-w/2,0);return s;};
  add(standee,new THREE.ExtrudeGeometry(arch(.67,1.22),{depth:.035,bevelEnabled:true,bevelSegments:2,steps:1,bevelSize:.012,bevelThickness:.008,curveSegments:24}),gold,0,.35,0);
  add(standee,new THREE.ShapeGeometry(arch(.615,1.16),24),cream,0,.38,.048);
  // Power-of-two 2048x2048 canvas ensures native mip0 sharpness on iOS Safari Metal WebGL
  const canvas=document.createElement('canvas');canvas.width=2048;canvas.height=2048;
  const ctx=canvas.getContext('2d');ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';ctx.scale(2048/768,2048/1024);
  ctx.clearRect(0,0,768,1024);ctx.textAlign='center';ctx.fillStyle='#4B2F0E';
  ctx.font='600 68px Georgia, serif';ctx.fillText('HALDI',384,360);
  ctx.font='italic 64px Georgia, serif';ctx.fillText('Ceremony',384,452);
  ctx.fillStyle='#9C6D18';ctx.fillRect(216,514,336,4);
  ctx.fillStyle='#3D2409';ctx.font='bold 100px Georgia, serif';ctx.fillText('11 AM',384,660);
  const tex=new THREE.CanvasTexture(canvas);tex.colorSpace=THREE.SRGBColorSpace;tex.anisotropy=maxAnisotropy;tex.generateMipmaps=true;tex.minFilter=THREE.LinearMipmapLinearFilter;tex.magFilter=THREE.LinearFilter;textures.push(tex);
  const textMat=new THREE.MeshStandardMaterial({map:tex,transparent:true,alphaTest:0.06,roughness:0.9,depthWrite:false});materials.push(textMat);
  add(standee,new THREE.PlaneGeometry(.57,.99),textMat,0,.93,.053);
  bouquet(-1.64,1.52,.57,.17);

  // Batch hundreds of dimensional petals into three draw calls.
  const tmp=new THREE.Object3D();
  for(const [material,which] of [[yellow,false],[white,true]]){
    const flowers=flowerData.filter(f=>f.whitePetals===which);
    const petals=new THREE.InstancedMesh(ballGeo,material,flowers.length*8);
    let idx=0;
    for(const f of flowers)for(let j=0;j<8;j++){
      const a=j*Math.PI/4;tmp.position.set(f.x+Math.cos(a)*f.r*.6,f.y+Math.sin(a)*f.r*.6,f.z);
      tmp.rotation.set(0,0,a-Math.PI/2);tmp.scale.set(f.r*.29,f.r*.62,f.r*.2);tmp.updateMatrix();petals.setMatrixAt(idx++,tmp.matrix);
    }
    petals.castShadow=true;petals.receiveShadow=true;group.add(petals);
  }
  const centers=new THREE.InstancedMesh(ballGeo,gold,flowerData.length);
  flowerData.forEach((f,i)=>{tmp.position.set(f.x,f.y,f.z+f.r*.14);tmp.rotation.set(0,0,0);tmp.scale.set(f.r*.32,f.r*.32,f.r*.21);tmp.updateMatrix();centers.setMatrixAt(i,tmp.matrix);});centers.castShadow=true;group.add(centers);
  // All decor is static. Merge by material so hundreds of small trim pieces
  // cost one draw call per finish instead of one per flower stem / rug thread.
  group.updateMatrixWorld(true);
  const batches=new Map(),originals=[],sourceGeometries=new Set();
  group.traverse(o=>{
    if(!o.isMesh || o.isInstancedMesh)return;
    const geo=o.geometry.index?o.geometry.toNonIndexed():o.geometry.clone();
    geo.applyMatrix4(o.matrixWorld);
    if(!batches.has(o.material))batches.set(o.material,[]);
    batches.get(o.material).push(geo);originals.push(o);sourceGeometries.add(o.geometry);
  });
  for(const o of originals)o.removeFromParent();
  for(const [material,geometries] of batches){
    const merged=new THREE.Mesh(mergeGeometries(geometries),material);
    merged.castShadow=true;merged.receiveShadow=true;group.add(merged);
    for(const geo of geometries)geo.dispose();
  }
  for(const geo of sourceGeometries)if(geo!==ballGeo)geo.dispose();
  group.rotation.x=Math.PI/2;group.scale.setScalar(.034);group.position.set(.002,0,.0011);group.visible=false;
  return {group,standee,decor,
    update(reveal,leave,opacity=1){const a=Math.max(0,Math.min(1,(reveal-.25)/.75))*(1-Math.min(1,leave*2));group.visible=a>.001;group.scale.setScalar(.034*Math.max(.001,a));for(const m of materials){m.opacity=opacity*a;m.transparent=!!m.map||m.opacity<.999;}},
    dispose(){const geos=new Set();group.traverse(o=>{if(o.isMesh)geos.add(o.geometry);});for(const g of geos)g.dispose();for(const m of materials)m.dispose();for(const t of textures)t.dispose();},
  };
}
