import * as THREE from 'three';

// Camera-relative target pose continuity, not a SLAM/world-tracking system.
// A confirmed image pose is authoritative; inertial/visual estimates only bridge gaps.
export class AnchorContinuity {
  constructor({reacquireSeconds=.3}={}) {
    this.reacquireSeconds=reacquireSeconds;
    this.matrix=new THREE.Matrix4();this.lastMeasured=new THREE.Matrix4();
    this.position=new THREE.Vector3();this.rotation=new THREE.Quaternion();this.scale=new THREE.Vector3();
    this.targetPosition=new THREE.Vector3();this.targetRotation=new THREE.Quaternion();this.targetScale=new THREE.Vector3();
    this.referenceCamera=new THREE.Quaternion();this.inverseCamera=new THREE.Quaternion();
    this.worldPosition=new THREE.Vector3();this.worldRotation=new THREE.Quaternion();
    this.reset();
  }
  reset(){this.hasPose=false;this.isEstimated=false;this.blendRemaining=0;}
  observe(matrix,cameraQuaternion,dt=1/60) {
    const wasEstimated=this.isEstimated;
    matrix.decompose(this.targetPosition,this.targetRotation,this.targetScale);
    if(!this.targetPosition.toArray().every(Number.isFinite)||this.targetPosition.z>=0) return;
    this.lastMeasured.copy(matrix);this.referenceCamera.copy(cameraQuaternion);
    this.worldPosition.copy(this.targetPosition).applyQuaternion(cameraQuaternion);
    this.worldRotation.copy(cameraQuaternion).multiply(this.targetRotation);
    if(wasEstimated)this.blendRemaining=this.reacquireSeconds;
    if(!this.hasPose||this.blendRemaining<=0) {
      this.position.copy(this.targetPosition);this.rotation.copy(this.targetRotation);this.scale.copy(this.targetScale);
    } else {
      const alpha=Math.min(1,Math.max(0,dt)/Math.max(.001,this.blendRemaining));
      this.position.lerp(this.targetPosition,alpha);this.rotation.slerp(this.targetRotation,alpha);this.scale.lerp(this.targetScale,alpha);
      this.blendRemaining=Math.max(0,this.blendRemaining-dt);
    }
    this.hasPose=true;this.isEstimated=false;
    this.matrix.compose(this.position,this.rotation,this.scale);
  }
  predict(cameraQuaternion,cameraTranslation=new THREE.Vector3()) {
    if(!this.hasPose)return;
    this.isEstimated=true;this.blendRemaining=0;
    this.inverseCamera.copy(cameraQuaternion).invert();
    this.position.copy(this.worldPosition).sub(cameraTranslation).applyQuaternion(this.inverseCamera);
    this.rotation.copy(this.inverseCamera).multiply(this.worldRotation);
    this.matrix.compose(this.position,this.rotation,this.scale);
  }
}
