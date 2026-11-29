// Upper envelope of the rendered sole, upper and laces in foot-local metres.
// Rasterize only once; during gait the map follows the ankle's full transform.
const maps=new WeakMap();
const cell=.004, margin=.006;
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
  const heights=new Float32Array(width*height).fill(bounds.min.y-margin);
  for(const [a,b,c] of triangles){
    const minX=Math.floor((Math.min(a.x,b.x,c.x)-x0)/cell)-1,maxX=Math.ceil((Math.max(a.x,b.x,c.x)-x0)/cell)+1;
    const minZ=Math.floor((Math.min(a.z,b.z,c.z)-z0)/cell)-1,maxZ=Math.ceil((Math.max(a.z,b.z,c.z)-z0)/cell)+1;
    const top=Math.max(a.y,b.y,c.y)+margin;
    for(let j=minZ;j<=maxZ;j++)for(let i=minX;i<=maxX;i++){
      const k=j*width+i;
      heights[k]=Math.max(heights[k],top);
    }
  }
  for(const direction of [1,-1]){
    for(let j=direction===1?1:height-2;j>0&&j<height-1;j+=direction)
      for(let i=direction===1?1:width-2;i>0&&i<width-1;i+=direction){
        const k=j*width+i;
        heights[k]=Math.max(heights[k],heights[k-direction]-2*cell,heights[k-direction*width]-2*cell);
      }
  }
  const map={x0,z0,width,height,heights};
  maps.set(foot,map);return map;
}
export function shoeContacts(T,body,garment){
  const point=new T.Vector3();
  return (body.parts?.limbs??[]).map(({ankle})=>{
    const foot=ankle.children[0],map=shoeMap(T,foot);
    const local=new T.Matrix4(),world=new T.Matrix4();
    const scratch=new WeakMap();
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
        const u=(point.x-map.x0)/cell,v=(point.z-map.z0)/cell;
        if(u<0||v<0||u>=map.width-1||v>=map.height-1)return false;
        const x=Math.floor(u),z=Math.floor(v),i=z*map.width+x;
        const a=u-x,b=v-z,h=map.heights;
        const top=(h[i]*(1-a)+h[i+1]*a)*(1-b)+(h[i+map.width]*(1-a)+h[i+map.width+1]*a)*b;
        if(point.y>=top)return false;
        point.y=top;point.applyMatrix4(world).toArray(array,q);
        return true;
      },
      projectFaces(geometry){
        const positions=geometry.attributes.position,array=positions.array,indices=geometry.index.array;
        let cache=scratch.get(geometry);
        if(!cache){
          cache={xyz:new Float32Array(array.length),lift:new Float32Array(positions.count)};
          scratch.set(geometry,cache);
        }
        const {xyz,lift}=cache;
        lift.fill(0);
        for(let i=0;i<array.length;i+=3){
          // Only faces reaching the footwear need a local height query.
          if(array[i+1]>maxY+.20){xyz[i+1]=Infinity;continue;}
          point.fromArray(array,i).applyMatrix4(local).toArray(xyz,i);
        }
        for(let i=0;i<indices.length;i+=3){
          const a=3*indices[i],b=3*indices[i+1],c=3*indices[i+2];
          if(Math.min(array[a+1],array[b+1],array[c+1])>maxY)continue;
          if(!Number.isFinite(xyz[a+1]+xyz[b+1]+xyz[c+1])){
            for(const q of [a,b,c])point.fromArray(array,q).applyMatrix4(local).toArray(xyz,q);
          }
          const xMin=Math.max(0,Math.floor((Math.min(xyz[a],xyz[b],xyz[c])-map.x0)/cell));
          const xMax=Math.min(map.width-1,Math.ceil((Math.max(xyz[a],xyz[b],xyz[c])-map.x0)/cell));
          const zMin=Math.max(0,Math.floor((Math.min(xyz[a+2],xyz[b+2],xyz[c+2])-map.z0)/cell));
          const zMax=Math.min(map.height-1,Math.ceil((Math.max(xyz[a+2],xyz[b+2],xyz[c+2])-map.z0)/cell));
          if(xMax<xMin||zMax<zMin)continue;
          let top=-Infinity;
          for(let z=zMin;z<=zMax;z++)for(let x=xMin;x<=xMax;x++)top=Math.max(top,map.heights[z*map.width+x]);
          for(let j=0;j<3;j++){
            const v=indices[i+j];
            lift[v]=Math.max(lift[v],top-xyz[v*3+1]);
          }
        }
        // Accumulate before moving shared vertices so the result is independent
        // of triangle order. Raising along local Y preserves the face footprint.
        for(let v=0;v<lift.length;v++)if(lift[v]>0){
          point.fromArray(xyz,v*3);point.y+=lift[v];point.applyMatrix4(world).toArray(array,v*3);
        }
      }
    };
  });
}
