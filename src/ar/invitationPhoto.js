import * as THREE from 'three';

// Project page UVs onto the photographed paper quadrilateral. This preserves
// every original glyph while excluding the laptop and correcting orientation.
export function invitationPhotoMatrix() {
  const p00=[906/960,1-1176/1280], p10=[907/960,1-25/1280];
  const p01=[105/960,1-1124/1280], p11=[97/960,1-88/1280];
  const [x0,y0]=p00,[x1,y1]=p10,[x2,y2]=p11,[x3,y3]=p01;
  const dx1=x1-x2,dx2=x3-x2,dx3=x0-x1+x2-x3;
  const dy1=y1-y2,dy2=y3-y2,dy3=y0-y1+y2-y3;
  const det=dx1*dy2-dx2*dy1;
  const g=(dx3*dy2-dx2*dy3)/det,h=(dx1*dy3-dx3*dy1)/det;
  return new THREE.Matrix3().set(x1-x0+g*x1,x3-x0+h*x3,x0,y1-y0+g*y1,y3-y0+h*y3,y0,g,h,1);
}

export function applyInvitationPhoto(material, texture) {
  material.map=texture;
  material.metalnessMap=null;
  material.metalness=0;
  material.roughness=.94;
  material.onBeforeCompile=shader=>{
    shader.uniforms.invitationPhotoMatrix={value:invitationPhotoMatrix()};
    shader.fragmentShader='uniform mat3 invitationPhotoMatrix;\n'+shader.fragmentShader;
    const mapChunk=THREE.ShaderChunk.map_fragment.replace('vMapUv','(invitationPhotoUv.xy / invitationPhotoUv.z)');
    shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>', 'vec3 invitationPhotoUv = invitationPhotoMatrix * vec3(vMapUv, 1.0);\n'+mapChunk);
  };
  material.customProgramCacheKey=()=> 'invitation-photo-projective-v1';
  material.needsUpdate=true;
}
