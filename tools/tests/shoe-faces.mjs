// Intersect the rendered shoe and trouser triangles, including edges between vertices.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import * as T from '../../vendor/three.module.js';
import {makeMeasuredPants} from '../../measured-pants.mjs';
import {denim} from '../../catalog-data.mjs';
const fetchAsset=globalThis.fetch;
globalThis.fetch=async url=>new Response(await readFile(url));
const {makeMannequin}=await import('../../mannequin.mjs');
globalThis.fetch=fetchAsset;

const cell=.025;
function buckets(points,visit){
  const box=new T.Box3().setFromPoints(points);
  for(let x=Math.floor(box.min.x/cell);x<=Math.floor(box.max.x/cell);x++)
    for(let z=Math.floor(box.min.z/cell);z<=Math.floor(box.max.z/cell);z++)visit(x+','+z);
}
function triangles(mesh, transform, visit){
  const g=mesh.geometry,pos=g.attributes.position,index=g.index;
  const vertices=Array.from({length:pos.count},(_,i)=>new T.Vector3().fromBufferAttribute(pos,i).applyMatrix4(transform));
  for(let i=0;i<(index?.count??pos.count);i+=3)visit([0,1,2].map(j=>vertices[index?index.getX(i+j):i+j]));
}
const hit=new T.Vector3(),ray=new T.Ray();
function crosses(edges,face){
  for(let i=0;i<3;i++){
    const a=edges[i],b=edges[(i+1)%3];
    ray.origin.copy(a);ray.direction.subVectors(b,a).normalize();
    if(ray.intersectTriangle(...face,false,hit)&&a.distanceToSquared(hit)<=a.distanceToSquared(b))return true;
  }
  return false;
}
for(const model of ['female','male']){
  const body=makeMannequin(new T.MeshStandardMaterial(),model);
  for(const label of ['XS','M','XL']){
    body.pose(0,false);
    const opts={model,pants:{...denim,measurements:denim.sizes.find(s=>s.label===label)},photoDenim:true,wind:4,direction:0,gravity:9.81};
    const group=new T.Group(),pants=makeMeasuredPants(T,group,body,new T.MeshStandardMaterial(),opts);
    for(let frame=0;frame<72;frame++){
      const phase=frame*.087,display=frame%12===0;
      body.pose(phase,frame>0);pants.pose(phase,opts,1/60,display);
      if(!display)continue;
      const grid=new Map();let maxY=-Infinity;
      for(const shoe of body.shoeMeshes)triangles(shoe,shoe.matrixWorld,face=>{
        maxY=Math.max(maxY,...face.map(p=>p.y));
        buckets(face,key=>{if(!grid.has(key))grid.set(key,[]);grid.get(key).push(face);});
      });
      for(const part of pants.parts)triangles(part.mesh,group.matrixWorld,face=>{
        if(face.every(p=>p.y>maxY))return;
        const near=new Set();
        buckets(face,key=>{for(const shoe of grid.get(key)||[])near.add(shoe);});
        for(const shoe of near){
          if(shoe.every(p=>p.y<Math.min(...face.map(v=>v.y))))continue;
          assert(!(crosses(face,shoe)||crosses(shoe,face)),model+' '+label+' frame '+frame+' '+part.layer);
        }
      });
    }
    pants.dispose();
  }
}
console.log('No shoe/cloth face intersections in sampled poses.');
