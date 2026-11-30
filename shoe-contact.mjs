// Upper envelope of the rendered sole, upper and laces in foot-local metres.
// Rasterize only once; during gait the map follows the ankle's full transform.
const maps=new WeakMap();
const cell=.004, margin=.0045, skirt=.55;
function shoeMap(T,foot){
  if(maps.has(foot))return maps.get(foot);
  foot.updateWorldMatrix(true,true);
  const inverse=foot.matrixWorld.clone().invert();
  const triangles=[],bounds=new T.Box3();
  foot.traverse(mesh=>{
    if(!mesh.isMesh)return;
    const transform=new T.Matrix4().multiplyMatrices(inverse,mesh.matrixWorld);
    const attr=mesh.geometry.attributes.position,index=mesh.geometry.index;
    const points=Array.from({length:attr.count},(_,v)=>{
      const p=new T.Vector3().fromBufferAttribute(attr,v).applyMatrix4(transform);
      bounds.expandByPoint(p);return p;
    });
    for(let i=0;i<(index?.count??attr.count);i+=3)
      triangles.push([0,1,2].map(k=>points[index?index.getX(i+k):i+k]));
  });
  // A short ramp around the outline lets adjacent panels drape over the
  // toe instead of forming a vertical notch at the last occupied cell.
  const padding=10;
  const x0=bounds.min.x-padding*cell,z0=bounds.min.z-padding*cell;
  const width=Math.ceil((bounds.max.x-x0)/cell)+padding+1,height=Math.ceil((bounds.max.z-z0)/cell)+padding+1;
  const floor=bounds.min.y-margin;
  const heights=new Float32Array(width*height).fill(floor);
  // Each cell reads the height of the nearest point on each facet's own
  // (x,z) footprint, so the envelope is the surface itself rather than the
  // bounding box of every triangle. Filling a whole box to the facet's highest
  // corner raises the cloth in blocks, and a hanging cuff picks those blocks up
  // as a staircase: the hem turns into a saw edge exactly where it rests on the
  // shoe. Evaluating the facet at the cell centre costs one interpolate per
  // cell and keeps the support the cloth follows smooth.
  const closest=(ax,az,ay,bx,bz,by,px,pz)=>{ // distance² and height on segment ab
    const dx=bx-ax,dz=bz-az,dd=dx*dx+dz*dz||1e-9;
    const t=Math.max(0,Math.min(1,((px-ax)*dx+(pz-az)*dz)/dd));
    const qx=ax+dx*t,qz=az+dz*t;
    return [(px-qx)*(px-qx)+(pz-qz)*(pz-qz),ay+(by-ay)*t];
  };
  const inside=1.35*cell;   // facets reach just past their outline, closing seams
  for(const [a,b,c] of triangles){
    const minX=Math.max(0,Math.floor((Math.min(a.x,b.x,c.x)-x0)/cell)-1);
    const maxX=Math.min(width-1,Math.ceil((Math.max(a.x,b.x,c.x)-x0)/cell)+1);
    const minZ=Math.max(0,Math.floor((Math.min(a.z,b.z,c.z)-z0)/cell)-1);
    const maxZ=Math.min(height-1,Math.ceil((Math.max(a.z,b.z,c.z)-z0)/cell)+1);
    const v0x=b.x-a.x,v0z=b.z-a.z,v1x=c.x-a.x,v1z=c.z-a.z;
    const denom=v0x*v1z-v1x*v0z;
    const d00=v0x*v0x+v0z*v0z,d01=v0x*v1x+v0z*v1z,d11=v1x*v1x+v1z*v1z;
    for(let j=minZ;j<=maxZ;j++)for(let i=minX;i<=maxX;i++){
      const px=x0+(i+.5)*cell,pz=z0+(j+.5)*cell;
      let h=-Infinity;
      if(Math.abs(denom)>1e-9){
        const v2x=px-a.x,v2z=pz-a.z,d20=v2x*v0x+v2z*v0z,d21=v2x*v1x+v2z*v1z;
        const v=(d11*d20-d01*d21)/denom,w=(d00*d21-d01*d20)/denom;
        if(v>=0&&w>=0&&v+w<=1)h=a.y+v*(b.y-a.y)+w*(c.y-a.y);
      }
      if(h===-Infinity){
        let best=Infinity;
        for(const [p,q] of [[a,b],[b,c],[c,a]]){
          const [d2,y]=closest(p.x,p.z,p.y,q.x,q.z,q.y,px,pz);
          if(d2<best){best=d2;h=y;}
        }
        if(best>(inside*inside))continue;
      }
      const k=j*width+i;
      if(h+margin>heights[k])heights[k]=h+margin;
    }
  }
  for(const direction of [1,-1]){
    for(let j=direction===1?1:height-2;j>0&&j<height-1;j+=direction)
      for(let i=direction===1?1:width-2;i>0&&i<width-1;i+=direction){
        const k=j*width+i;
        heights[k]=Math.max(heights[k],heights[k-direction]-2*cell,heights[k-direction*width]-2*cell);
      }
  }
  const map={x0,z0,width,height,heights,floor};
  maps.set(foot,map);return map;
}
// Bilinear read of the envelope: the same sample serves both the particle
// projection and the finished mesh, so a resting cuff and the faces around it
// agree on where the shoe is.
function sample(map,point){
  const u=(point.x-map.x0)/cell,v=(point.z-map.z0)/cell;
  if(u<0||v<0||u>=map.width-1||v>=map.height-1)return -Infinity;
  const x=Math.floor(u),z=Math.floor(v),i=z*map.width+x,a=u-x,b=v-z,h=map.heights;
  return (h[i]*(1-a)+h[i+1]*a)*(1-b)+(h[i+map.width]*(1-a)+h[i+map.width+1]*a)*b;
}
export function shoeContacts(T,body,garment){
  const point=new T.Vector3();
  return (body.parts?.limbs??[]).map(({ankle})=>{
    const foot=ankle.children[0],map=shoeMap(T,foot);
    const local=new T.Matrix4(),world=new T.Matrix4();
    let maxY=0;
    return {
      update(){
        garment.updateWorldMatrix(true,false);
        foot.updateWorldMatrix(true,false);
        local.copy(foot.matrixWorld).invert().multiply(garment.matrixWorld);
        world.copy(local).invert();
        // Conservative broad phase, including ankle pitch and garment scale.
        const e=world.elements;
        maxY=e[13]+Math.abs(e[1])*.07+Math.abs(e[5])*.04+Math.abs(e[9])*.19;
      },
      projectParticle(array,q){
        if(array[q+1]>maxY)return false;
        point.fromArray(array,q).applyMatrix4(local);
        const top=sample(map,point);
        if(!Number.isFinite(top)||point.y>=top)return false;
        point.y=top;point.applyMatrix4(world).toArray(array,q);
        return true;
      },
      // The envelope's height at this garment-space point, in garment space, so
      // the cuff can ask where the shoe is before it decides where to hang.
      topAt(array,q){
        point.fromArray(array,q).applyMatrix4(local);
        const top=sample(map,point);
        if(!Number.isFinite(top)||top<=map.floor+.001)return -Infinity;
        point.y=top;point.applyMatrix4(world);
        return point.y;
      },
      // Faces are lifted by the envelope read at their own vertices. A triangle
      // lifted to the highest cell it covers overshoots by up to a cell and a
      // half, and neighbouring triangles disagree: on the cuff that reads as the
      // saw-tooth hem. Sampling per vertex keeps the lifted surface continuous.
      projectFaces(geometry){
        const positions=geometry.attributes.position,array=positions.array,indices=geometry.index.array;
        for(let i=0;i<array.length;i+=3){
          if(array[i+1]>maxY){continue;}
          point.fromArray(array,i).applyMatrix4(local);
          const top=sample(map,point);
          if(!Number.isFinite(top)||point.y>=top)continue;
          point.y=top;point.applyMatrix4(world).toArray(array,i);
        }
      }
    };
  });
}
