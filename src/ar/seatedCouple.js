import * as THREE from 'three';

// Real mesh figurines: Y up, +Z facing guests. Feet and chair legs meet Y=0.
export function createSeatedCouple() {
  const group = new THREE.Group(); group.name = 'SeatedIndianWeddingCouple';
  const materials = [];
  const mat = (color, metalness=0, roughness=0.58) => {
    const m = new THREE.MeshStandardMaterial({color,metalness,roughness}); materials.push(m); return m;
  };
  const skin=mat('#c68b60'), blush=mat('#c66b65'), hair=mat('#24170f'), eye=mat('#211719',0,.22);
  const ivory=mat('#fff0cc'), red=mat('#a51d37'), gold=mat('#d9aa43',.65,.3), pearl=mat('#fff7e5',.1,.28);
  const velvet=mat('#6b1831',0,.88), shoe=mat('#794125');
  const sphere = new THREE.SphereGeometry(1,24,16);
  const box = new THREE.BoxGeometry(1,1,1);
  const mesh = (parent,geo,m,x,y,z,sx=1,sy=sx,sz=sx) => {
    const o=new THREE.Mesh(geo,m);o.position.set(x,y,z);o.scale.set(sx,sy,sz);
    o.castShadow=true;o.receiveShadow=true;parent.add(o);return o;
  };
  const ball=(p,m,x,y,z,sx,sy=sx,sz=sx)=>mesh(p,sphere,m,x,y,z,sx,sy,sz);
  const block=(p,m,x,y,z,xs,ys,zs)=>mesh(p,box,m,x,y,z,xs,ys,zs);
  const limb=(p,m,a,b,r)=>{
    const va=new THREE.Vector3(...a), vb=new THREE.Vector3(...b), d=vb.clone().sub(va);
    const o=mesh(p,new THREE.CapsuleGeometry(r,Math.max(.001,d.length()-2*r),4,12),m,0,0,0);
    o.position.copy(va.add(vb).multiplyScalar(.5));o.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),d.normalize());return o;
  };
  const line=(p,m,points,r=.018)=>mesh(p,new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map(v=>new THREE.Vector3(...v))),24,r,6,false),m,0,0,0);
  const chair=new THREE.Group();chair.name='GoldAndVelvetWeddingChair';group.add(chair);
  for(const x of [-.91,.91]) for(const z of [-.32,.38]) {
    limb(chair,gold,[x,.07,z],[x*.94,.63,z],.065);ball(chair,gold,x,.065,z,.08);
  }
  block(chair,gold,0,.61,0,2.15,.16,1.02);
  ball(chair,velvet,0,.73,.02,1.04,.17,.5);
  ball(chair,gold,0,1.35,-.39,1.18,.79,.13);
  ball(chair,velvet,0,1.35,-.29,1.08,.69,.12);
  for(const x of [-.65,-.32,0,.32,.65]) ball(chair,gold,x,1.75,-.16,.027);
  for(const x of [-1.06,1.06]) {
    limb(chair,gold,[x,.66,.24],[x,1.10,.24],.055);
    ball(chair,gold,x,1.13,.04,.095,.10,.49);
    ball(chair,gold,x,1.13,.45,.12);
  }
  // Crown-shaped gold crest behind the two heads.
  line(chair,gold,[[-.9,1.8,-.4],[-.55,2.04,-.4],[0,2.19,-.4],[.55,2.04,-.4],[.9,1.8,-.4]],.045);
  ball(chair,gold,0,2.19,-.4,.09);

  const person=(x,isBride)=>{
    const p=new THREE.Group();p.name=isBride?'SeatedBride':'SeatedGroom';p.position.x=x;group.add(p);
    const cloth=isBride?red:ivory;
    // Seated thighs, bent knees, dangling shins and embroidered slippers.
    for(const side of [-1,1]) {
      limb(p,cloth,[side*.16,.80,.02],[side*.16,.76,.43],.14);
      limb(p,isBride?red:ivory,[side*.16,.76,.43],[side*.16,.17,.43],.115);
      ball(p,shoe,side*.16,.12,.52,.14,.10,.24);
      if(!isBride) line(p,gold,[[side*.16-.08,.17,.63],[side*.16,.19,.68],[side*.16+.08,.17,.63]],.014);
    }
    if(isBride) {
      const skirt=new THREE.CylinderGeometry(.24,.42,.64,32);
      mesh(p,skirt,red,0,.43,.28);
      mesh(p,new THREE.TorusGeometry(.413,.026,8,32),gold,0,.12,.28).rotation.x=Math.PI/2;
      for(let i=0;i<9;i++) {const a=i*Math.PI/8;ball(p,gold,Math.cos(a)*.39,.23,.28+Math.sin(a)*.39,.022);}
    }
    ball(p,cloth,0,1.12,0,.31,.43,.23);
    // Scarf / dupatta over one shoulder, and gold garment trim.
    limb(p,isBride?gold:red,[-.19,1.43,.14],[.04,.89,.26],.065);
    for(let y=.95;y<1.40;y+=.12) ball(p,gold,.07,y,.229,.024);
    ball(p,skin,0,1.53,0,.115,.16,.12);
    // Oversized rounded head and hair silhouette give the figurines a cute style.
    ball(p,hair,0,1.87,-.035,.375,.405,.31);
    ball(p,skin,0,1.84,.07,.35,.365,.30);
    for(const side of [-1,1]) {
      ball(p,skin,side*.345,1.83,.02,.075,.105,.075);
      ball(p,eye,side*.125,1.91,.348,.059,.077,.031);
      ball(p,pearl,side*.125-.014,1.937,.374,.017);
      ball(p,blush,side*.23,1.77,.312,.065,.028,.012);
      line(p,hair,[[side*.125-.065,2.025,.31],[side*.125,2.045,.331],[side*.125+.065,2.024,.31]],.016);
      limb(p,cloth,[side*.27,1.35,.01],[side*.36,1.08,.22],.105);
      limb(p,cloth,[side*.36,1.08,.22],[side*.19,.92,.42],.085);
      ball(p,skin,side*.19,.91,.43,.085,.065,.10);
      if(isBride) {
        for(const y of [1.00,1.04,1.08]) ball(p,gold,side*.29,y,.33,.095,.022,.09);
        ball(p,gold,side*.36,1.70,.09,.048,.09,.04);
      }
    }
    ball(p,skin,0,1.82,.375,.055,.065,.06);
    line(p,isBride?red:hair,[[-.075,1.695,.313],[0,1.68,.329],[.075,1.695,.313]],.013);
    // Pearl wedding garland follows both shoulders onto the chest.
    for(let i=0;i<15;i++) {const a=Math.PI*i/14;ball(p,i%3===0?red:pearl,Math.cos(a)*.22,1.37-Math.sin(a)*.31,.24,.038);}
    if(isBride) {
      // A real curved veil behind the head; open front keeps the face readable.
      const veil=new THREE.SphereGeometry(1,28,18,Math.PI,Math.PI,0,Math.PI*.75);
      mesh(p,veil,red,0,1.88,-.035,.40,.45,.35).material.side=THREE.DoubleSide;
      line(p,gold,[[-.37,1.64,.02],[-.34,2.10,.10],[0,2.29,.10],[.34,2.10,.10],[.37,1.64,.02]],.022);
      ball(p,red,0,2.025,.335,.025);
      line(p,gold,[[0,2.22,.18],[0,2.13,.29],[0,2.06,.34]],.015);
      ball(p,gold,0,2.06,.35,.035,.05,.02);
      mesh(p,new THREE.TorusGeometry(.067,.009,6,20),gold,.09,1.79,.37);
      ball(p,hair,0,1.84,-.33,.19);
    } else {
      // Saffron-maroon turban with layered folds, brooch and feather.
      ball(p,red,0,2.17,-.015,.39,.21,.33);
      for(let i=0;i<4;i++) {const fold=ball(p,i===2?gold:red,0,2.10+i*.048,.075,.39,.037,.28);fold.rotation.z=-.12;}
      ball(p,gold,0,2.18,.34,.07,.085,.026);ball(p,red,0,2.18,.368,.035,.05,.02);
      const feather=ball(p,ivory,.08,2.42,.015,.065,.23,.028);feather.rotation.z=-.3;
      for(const side of [-1,1]) {const m=ball(p,hair,side*.065,1.745,.346,.079,.026,.028);m.rotation.z=side*.24;}
    }
  };
  person(-.49,false);person(.49,true);
  group.scale.setScalar(.024);
  return {
    group,
    setOpacity(alpha){for(const m of materials){m.transparent=alpha<.999;m.opacity=alpha;}},
    dispose(){const geometries=new Set();group.traverse(o=>{if(o.isMesh)geometries.add(o.geometry);});for(const g of geometries)g.dispose();for(const m of materials)m.dispose();},
  };
}
