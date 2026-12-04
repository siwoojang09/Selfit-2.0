// Wide-fit denim, rebuilt as a tailored pattern instead of two tubes.
//
// Every row is one closed section that runs from the centre front seam, around
// the wearer's own hip contour, to the centre back seam, where it folds back on
// itself. Above the crotch the cloth follows the measured body sections with the
// tape's own ease (spent towards the seat, so the front stays close while the bag
// hangs at the back); below it the section becomes the leg's barrel, whose inner
// wall folds flat against the other leg. The crotch is the wedge the two folded
// walls leave between them, exactly like a Y seam.
//
// Waistband, belt loops, fly, front scoop and coin pockets, back yoke, patch
// pockets, rivets and the hem cuff are surfaces offset from that same grid, so
// they inherit the pose deformation, the solver's secondary motion and the wash
// UVs of the cloth underneath them.
import {shoeContacts} from './shoe-contact.mjs?v=2026-12-04slacks7';
import {pantsFit} from './pants-fit.mjs?v=2026-12-04slacks7';
import {createRowSolver} from './cloth-dynamics.mjs?v=2026-12-04slacks7';

import {denimProperties,makePanel,legContact} from './denim-physics.mjs?v=2026-12-04slacks7';

const tau=2*Math.PI, columns=64, rows=96;
const hipJoint=.93,kneeFromHip=.438;
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
const mix=(a,b,t)=>a+(b-a)*t;
function smooth(a,b,x){const t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t);}
const gauss=(x,c,s)=>{const t=(x-c)/s;return Math.exp(-t*t);};

// Perimeter of an ellipse from its semi-axes (Ramanujan) and the second
// semi-axis that wears a flat pattern measure as its circumference.
const perimeterOf=(a,b)=>Math.PI*(3*(a+b)-Math.sqrt((3*a+b)*(a+3*b)));
function secondAxis(per,first){
  let lo=first*.35,hi=first*4.5;
  for(let i=0;i<48;i++){const m=(lo+hi)*.5;if(perimeterOf(first,m)<per)lo=m;else hi=m;}
  return (lo+hi)*.5;
}
function stops(list){
  return x=>{
    if(x<=list[0][0])return list[0][1];
    for(let i=1;i<list.length;i++)if(x<=list[i][0]){
      const [a,p]=list[i-1],[b,q]=list[i];
      return mix(p,q,smooth(a,b,x));
    }
    return list[list.length-1][1];
  };
}
// Catmull-Rom through control points written as [drop, angle].
function curveThrough(points){
  const n=points.length-1;
  return t=>{
    const f=clamp(t,0,1)*n, i=Math.min(n-1,Math.floor(f)), u=f-i;
    const p0=points[Math.max(0,i-1)],p1=points[i],p2=points[i+1],p3=points[Math.min(n,i+2)];
    const cr=(a,b,c,d)=>0.5*((2*b)+(-a+c)*u+(2*a-5*b+4*c-d)*u*u+(-a+3*b-3*c+d)*u*u*u);
    return [cr(p0[0],p1[0],p2[0],p3[0]),cr(p0[1],p1[1],p2[1],p3[1])];
  };
}
const limbAngle=(upper,lower)=>{
  const ax=upper.b.x-upper.a.x,ay=upper.b.y-upper.a.y,az=upper.b.z-upper.a.z;
  const bx=lower.b.x-lower.a.x,by=lower.b.y-lower.a.y,bz=lower.b.z-lower.a.z;
  const dot=ax*bx+ay*by+az*bz,la=Math.hypot(ax,ay,az)||1,lb=Math.hypot(bx,by,bz)||1;
  return Math.acos(clamp(dot/(la*lb),-1,1));
};

export function makeMeasuredPants(T,group,body,mat,opts){
  const shoes=shoeContacts(T,body,group);
  const photo=Boolean(opts.photoDenim);
  const fabricName=opts.pants.material||'denim';
  // A suiting trouser is cut and simulated exactly like the wide jean: the same
  // panel solver, the same contact, the same cuff ring. Only the fabric and the
  // photograph on it change.
  const usePanel=fabricName==='denim'||fabricName==='slacks';
  // Tailored cloth: cut from the tape, but the section is spent in width rather
  // than in a balloon of depth, it falls straight from the hip, and the front
  // tucks are folds of the mesh itself.
  const slacks=fabricName==='slacks';
  const fit=pantsFit(opts.pants.measurements,opts.model,opts.person);
  const w=fit.w, S=w.base, sy=w.sy;
  const {waistY,cutLength,forkDrop,hipDrop}=fit;
  const stack=fit.stack/100;   // pantsFit reports the surplus in centimetres
  const bandH=Math.min(.043,cutLength*.055);
  const hipLevel=clamp(S.hipY,.60,waistY-.05);
  const legX=.091, legZ=-.008;      // hip joint in the rest rig
  const web=photo?.0012:.0024;                  // half the fold left between the two legs
  const legLength=cutLength-forkDrop;
  const cuffWeight=d=>smooth(cutLength-.14,cutLength,d);
  // The photo provides the stitches. A small raised fold gives them a profile,
  // and the last centimetre turns in under itself the way a folded hem does: a
  // cut edge left standing on the silhouette reads as a torn one.
  const cuffLift=d=>.0016*smooth(cutLength-.026,cutLength-.015,d)-.0042*smooth(cutLength-.012,cutLength,d);

  // ---- tape ---------------------------------------------------------------
  // A waistband stands off the skin by its own bulk even where the tape equals
  // the body, and the hip keeps the tape's full circumference: on a wide fit
  // that is a lot of cloth, and it is what makes the seat hang.
  const waistCircle=Math.max(fit.waistCirc,w.base.bodyAt(waistY).perimeter+.026);
  const hipCircle=Math.max(fit.hipCirc,w.base.bodyAt(hipLevel).perimeter+.11);
  const easeWeight=a=>.36+.50*Math.max(0,Math.sin(a))+.72*Math.max(0,-Math.cos(a));
  const easeSamples=200, seatEase=new Float32Array(easeSamples+1);
  for(let s=0;s<=easeSamples;s++){
    const d=cutLength*s/easeSamples;
    if(d>forkDrop+.10){seatEase[s]=seatEase[Math.max(0,s-1)];continue;}
    const y=clamp(waistY-d/sy,hipLevel,waistY);
    const cz=S.bodyAt(y).cz;
    const target=mix(waistCircle,hipCircle,smooth(-.03,hipDrop*.94,d))*.5;
    let lo=0,hi=.18;
    for(let it=0;it<20;it++){
      const e=(lo+hi)*.5;
      let per=0,px=0,pz=0;
      for(let k=0;k<=40;k++){
        const a=Math.PI*k/40, r=w.radialAt(y,a)+e*easeWeight(a);
        const x=r*Math.sin(a), z=cz+r*Math.cos(a);
        if(k)per+=Math.hypot(x-px,z-pz);
        px=x;pz=z;
      }
      if(per<target)lo=e;else hi=e;
    }
    // A very oversized hip hangs in folds rather than inflating a balloon, so
    // the smooth section only takes part of the tape's ease.
    seatEase[s]=clamp((lo+hi)*.5,.0045,.046);
  }
  const easeAt=d=>{
    const f=clamp(d/cutLength,0,1)*easeSamples, i=Math.min(easeSamples-1,Math.floor(f));
    return mix(seatEase[i],seatEase[i+1],f-i);
  };

  // ---- waistband clearance ------------------------------------------------
  // The tape section is one ellipse fitted to the scan, and on the flanks of the
  // seat the scan's own surface stands a centimetre or more outside it. Cut to
  // the tape alone, the top rows of the band end up behind the skin, and the
  // wearer's waist shows through the cloth in little triangular tears either
  // side of the fly. Where the scanned body can be read, the band is opened out
  // to follow that surface with a couple of millimetres to spare; the fly, the
  // pockets and the hem keep the tape exactly as before.
  //
  // The scan is read as its own corners, binned by angle and height, so the
  // band's contour costs one pass over the body's vertices, not a ray per spoke.
  const bandClear=(()=>{
    const none=()=>0;
    const mesh=body?.anatomy?.mesh, array=mesh?.geometry?.attributes?.position;
    if(!array||!body.legs||body.legs.length<3)return none;
    // The pattern is cut and drawn on the rig's own standing frame, which is the
    // pose a build happens in, so the scan is read at the pattern's own heights
    // and about its own axis.
    const frameY=0, frameX=0, frameZ=0;
    const samples=64, heights=[.004,-.006,-.018,-.030,-.042];
    // Corners of the scan inside the band's height, as (angle, radius) about the
    // body's own axis, one bin per spoke.
    const bins=samples, table=new Float32Array(bins*heights.length).fill(-1);
    const yRef=waistY+frameY, yLo=yRef+heights[heights.length-1]-.012, yHi=yRef+heights[0]+.012;
    for(let i=0;i<array.count;i++){
      const y=array.getY(i);
      if(y<yLo||y>yHi)continue;
      const a=Math.atan2(array.getX(i)-frameX,array.getZ(i)-frameZ-S.bodyAt(y).cz);
      const r=Math.hypot(array.getX(i)-frameX,array.getZ(i)-frameZ-S.bodyAt(y).cz);
      const bin=((Math.round(a/tau*bins)%bins)+bins)%bins;
      for(let h=0;h<heights.length;h++){
        if(Math.abs(y-(yRef+heights[h]))>.014)continue;
        const k=h*bins+bin;
        if(r>table[k])table[k]=r;
      }
    }
    let measured=0;
    const need=new Float32Array(samples), seen=new Uint8Array(samples);
    for(let j=0;j<samples;j++){
      const a=tau*j/samples, bin=((Math.round(a/tau*bins)%bins)+bins)%bins;
      let worst=0, found=false;
      for(let h=0;h<heights.length;h++){
        const r=table[h*bins+bin];
        if(r<0)continue;
        const dy=heights[h], y=waistY+dy, d=Math.max(0,-dy), tape=w.radialAt(y,a);
        // The arms hang against the hips; they are not the band's business.
        if(r-tape>.06)continue;
        // The section is cut from a three-point vertical read of the tape, not
        // the bare radius, and the band must be compared with what is drawn.
        const bodyR=(w.radialAt(y-.009,a)+2*tape+w.radialAt(y+.009,a))*.25;
        const cloth=bodyR+easeAt(d)*easeWeight(a)+(photo?.0045*smooth(.06,0,d):0);
        worst=Math.max(worst,r-cloth);found=true;
      }
      if(found){need[j]=worst;seen[j]=1;measured++;}
    }
    if(!measured)return none;
    // A spoke with nothing on it takes its neighbours' number, and the row is
    // smoothed around the body so the band cannot step column by column.
    for(let j=0;j<samples;j++)if(!seen[j])for(let step=1;step<samples;step++){
      const left=(j-step+samples)%samples, right=(j+step)%samples;
      if(seen[left]){need[j]=need[left];break;}
      if(seen[right]){need[j]=need[right];break;}
    }
    const scratch=new Float32Array(samples);
    // The cloth is one smooth ring, so it has to clear the proudest corner near
    // a spoke, not only the one it happens to pass through.
    const widen=new Float32Array(samples);
    for(let j=0;j<samples;j++)widen[j]=Math.max(need[(j+samples-2)%samples],need[(j+samples-1)%samples],need[j],need[(j+1)%samples],need[(j+2)%samples]);
    need.set(widen);
    for(let j=0;j<samples;j++)scratch[j]=(need[(j+samples-1)%samples]+2*need[j]+need[(j+1)%samples])*.25;
    need.set(scratch);
    const open=need.map(v=>clamp(v+.0028,0,.030));
    return a=>{
      const f=(((a/tau)%1)+1)%1*samples, i=Math.floor(f)%samples, j=(i+1)%samples;
      return mix(open[i],open[j],f-Math.floor(f));
    };
  })();
  // The opening-out is spent over the band's own height and gone below it, so
  // the pockets and the seat keep the section they had.
  const bandFall=d=>1-smooth(.012,.088,d);

  // ---- slacks width profile -----------------------------------------------
  // Cut to the tape alone, the seat takes the whole hip's circumference at once
  // and the leg tapers again from the thigh to the hem: the widest point lands
  // under the band and the trouser reads as a balloon over the knee. The shop's
  // own front cut is one unbroken outer line instead. A hidden-band band sits on
  // the waist, the cloth widens steadily over the seat, reaches its full width
  // around the knee and turns in only slightly at the hem. So for the slacks the
  // lateral half-width of every row is read from that line, while the tape keeps
  // the length, the seat's depth and the way the cloth hangs. Everything here is
  // slacks-only: the jean and the chino keep the sections they were fitted on.
  const slacksMax=.232*(slacks?fit.thighCirc/.89:1);
  const drapeShape=stops([
    [0,.602],[.045,.646],[.09,.704],[.14,.768],[.19,.821],
    [.24,.858],[.30,.890],[.38,.923],[.48,.955],[.60,.984],
    [.70,1],[.80,.998],[.90,.980],[1,.948]
  ]);
  const bodyHalfAt=d=>{
    const y=clamp(waistY-d/sy,hipLevel,waistY);
    return (w.radialAt(y-.009,Math.PI/2)+2*w.radialAt(y,Math.PI/2)+w.radialAt(y+.009,Math.PI/2))*.25;
  };
  const drapeHalf=d=>{
    if(!slacks)return 0;
    const body=bodyHalfAt(d);
    // The band is the hidden elastic one: it takes the tape's surplus around the
    // waist itself instead of standing off the body, so its top edge rests on the
    // wearer rather than on a ledge beside them. Where the scan still stands
    // proud of that line, the cloth has to clear it too, or the waist shows
    // through the band in triangular tears.
    return Math.max(slacksMax*drapeShape(clamp(d/cutLength,0,1)),
      body+.0085,body+Math.min(bandClear(Math.PI/2),.014)*bandFall(d)+.004);
  };

  // ---- leg profile --------------------------------------------------------
  // The leg holds its full circumference past the knee before closing to the
  // hem: the barrel drape of the reference, not a straight cone.
  const legTaper=stops([[0,0],[.17,.03],[.36,.11],[.54,.22],[.70,.41],[.85,.70],[1,1]]);
  // How round the leg is where it is cut: a wide jean's opening collapses
  // towards a flatter oval over the shoe, so the same tape reads wider from the
  // front than a circular section of that circumference would. A heavy suiting
  // trouser goes further: the same tape is spent as a wide, shallow section, so
  // the leg keeps its width all the way to the hem instead of pinching above
  // the ankle the way a trouser cut on a circle would.
  const legShape=slacks
    ? stops([[0,1.0],[.45,1.02],[.72,1.04],[1,1.06]])
    : stops([[0,1],[.45,1.0],[.72,1.03],[1,1.06]]);
  const legPerimeter=t=>mix(fit.thighCirc,fit.hemCirc,legTaper(t));
  const legBow=slacks
    ? stops([[0,0],[.25,.006],[.5,.008],[.75,.007],[1,.006]])
    : stops([[0,0],[.25,.008],[.5,.011],[.75,.010],[1,.009]]);

  // Excess length has nowhere to go but sideways above the shoe.
  const buckle=.11+Math.min(.18,Math.max(0,stack)*4);
  const buckleFrac=clamp(buckle/cutLength,.10,.30);

  // ---- sections -----------------------------------------------------------
  // The back of a waistband sits higher than the front, and the front arches
  // down over the stomach instead of cutting a horizontal line. The arch stays
  // shallow: a deep dip at the centre front is read as a V-notch cut into the
  // band, because the eye follows the two halves of the top edge down to it.
  const edgeCurve=a=>.0035-.0035*Math.cos(a);
  function surfaceY(d,a){
    const h=d/cutLength;
    const gather=Math.max(0,stack)*smooth(1-buckleFrac,1,h);
    let y=waistY-(d-fit.sideTakeup*smooth(0,hipDrop,d)-gather)/sy;
    y+=edgeCurve(a)*(1-smooth(0,.11,d));
    const hemBlend=smooth(cutLength-.17,cutLength,d);
    const front=Math.max(0,Math.cos(a));
    y+=(.034*front**1.7-.008*Math.max(0,-Math.cos(a)))*hemBlend*(photo?.36:1);
    return y;
  }
  function legGeom(d){
    const t=clamp((d-forkDrop)/legLength,0,1);
    const per=legPerimeter(t);
    const rx=per/tau*legShape(t);
    let rz=secondAxis(per,rx);
    // A wide leg is wide and shallow, not round: the depth keeps about four
    // fifths of the width, and the cloth that is left over hangs in the folds
    // baked below. A suiting trouser is cut to one ratio the whole way down, so
    // its side view runs as straight as its front; the ellipse solution would
    // close the hem to a blade and draw a cone above the shoe.
    if(slacks)rz=rx*.78;
    return {t,per,rx,rz,cx:legX+legBow(t),cz:legZ};
  }
  // The seat of a suiting trouser is flat in front and hangs at the back. The
  // same cloth is spent wider and shallower than a circle of that tape, so the
  // hip cannot bulge towards the camera and away from it at once.
  const seatDepth=slacks?d=>mix(1,.84,smooth(-.02,hipDrop*.9,d)):()=>1;  
  // ---- front tucks ---------------------------------------------------------
  // Two pleats, one on each side of the fly, sewn into the band and opening as
  // they fall. The fold is a real ridge in the mesh: a soft surface that stands
  // off the panel towards the fly, a sharp crease where it turns back onto the
  // leg, and nothing below the hip. The photograph's own shading is no longer
  // baked into the cloth, so this is what makes the pleat read.
  const tuckAmp=d=>.0084*smooth(.002,.052,d)*(1-smooth(.150,.330,d));
  // The tuck opens as it falls but keeps to the front panel: it leans a few
  // degrees towards the outseam and then runs straight down into the drape,
  // instead of swinging around the hip and cutting a diagonal across the fly.
  const tuckHalf=d=>.196-.086*smooth(.045,.325,d);
  const tuckAxis=d=>.232+.240*smooth(.012,.330,d);
  // Where the pleat's own crease sits, in the same angle the shell is cut on.
  const tuckCrease=d=>tuckAxis(d)+.30*tuckHalf(d);
  // The plan of a row before the slacks' width correction: the seat section
  // above the fork blended into the leg's barrel below it.
  function planPoint(d,a){
    const f=smooth(forkDrop-.10,forkDrop+.035,d);
    const y=clamp(waistY-d/sy,hipLevel,waistY);
    // The measured table is sampled every 10 mm, and a linear read leaves a
    // kink at each step that bands the cloth; a small kernel smooths it.
    const seatCz=(S.bodyAt(y-.008).cz+2*S.bodyAt(y).cz+S.bodyAt(y+.008).cz)*.25;
    // The tape's surplus at a very wide hip hangs in soft vertical folds down
    // the sides of the seat; the front and the centre back stay smooth under
    // the fly and the patch pockets.
    const side=Math.pow(Math.abs(Math.sin(a)),.7);
    // A tailored seat is pressed smooth and hangs from the band; the soft side
    // pleats a washed jean carries there would read as dimples on it.
    const folds=side*(1-f)*(.0125*smooth(.02,hipDrop*.85,d))
      *(Math.sin(4.3*a+1.35)*.62+Math.sin(7.9*a+2.9)*.38)*(slacks?.30:1);
    const bodyR=(w.radialAt(y-.009,a)+2*w.radialAt(y,a)+w.radialAt(y+.009,a))*.25;
    // Below the hip the tape's surplus leaves the seat as hanging pleats, which
    // is what keeps the crotch from reading as one smooth apron.
    const skirt=(1-f)*smooth(.12,.30,d)*(.0085+ .006*smooth(.30,.40,d))
      *(Math.sin(6.1*a+2.2)*.60+Math.sin(9.4*a-1.3)*.40)*(slacks?.55:1);
    // A photographed waistband has no modelled band to hide behind: the cloth
    // itself has to clear the wearer's stomach, or the body shows through the
    // top edge in patches. A few extra millimetres at the waist, tapering out
    // below it, keeps the fabric in front of the skin.
    const seatR=bodyR+easeAt(d)*easeWeight(a)+folds+skirt+(photo?.0045*smooth(.06,0,d):0)
      +bandClear(a)*bandFall(d);
    const sx=seatR*Math.sin(a), sz=seatCz+seatR*Math.cos(a)*seatDepth(d);
    const g=legGeom(d);
    const lx=g.cx+g.rx*Math.sin(a), lz=g.cz+g.rz*Math.cos(a);
    return {f,y,seatCz,g,x:mix(sx,lx,f),z:mix(sz,lz,f),
      acx:mix(0,g.cx,f),acz:mix(seatCz,g.cz,f)};
  }
  // One lateral scale per row: every column of a row shares one silhouette, so
  // the whole row is measured once and then corrected to the profile. The scale
  // is a clamp rather than a blend so a size's own seat can never be pulled
  // inside the body wearing it.
  const widthCache=new Map();
  function widthScale(d){
    if(!slacks)return 1;
    const key=Math.round(d*20000);
    let k=widthCache.get(key);
    if(k===undefined){
      k=clamp(drapeHalf(d)/Math.max(planPoint(d,Math.PI/2).x,.05),.45,2.6);
      widthCache.set(key,k);
    }
    return k;
  }
  function section(d,a){
    const p=planPoint(d,a);
    // The slacks take their width from the drape profile: the seat's own depth
    // is left alone, so the surplus cloth hangs front and back of the leg the
    // way a heavy suiting trouser does instead of puffing out sideways.
    let x=p.x*widthScale(d), z=p.z;
    const g=p.g;
    // The inner wall folds flat against the other leg; the fold softens as the
    // legs part, so they separate below the knee without a crease.
    // The folded inner wall belongs to the leg. Above the fork it would stand
    // as a flat sheet down the middle of the seat, and its own top edge rises
    // to the back of the waist, which reads from the front as a spike sticking
    // up out of the band. The fold is therefore absent at the waist and only
    // gathers in by the crotch, where the leg actually needs it.
    const inner=smooth(.02,.34,-Math.sin(a))*smooth(.02,forkDrop*.82,d);
    if(inner>0){
      const dx=x-web;
      x=mix(x,web+.5*(dx+Math.sqrt(dx*dx+4e-6)),inner);
    }
    const acx=p.acx, acz=p.acz;
    let nx=x-acx, nz=z-acz;
    const rad=Math.hypot(nx,nz)||1; nx/=rad; nz/=rad;
    // Baked cloth: soft vertical pleats down the leg, a break at the knee, and
    // the rolls that pile up where the hem meets the shoe.
    const t=g.t;
    // Kept off the centre seams and the waistband, where the hardware sits on a
    // flat panel: a buried stitch line reads as a dashed one.
    const calm=Math.pow(Math.abs(Math.sin(a)),.55)*smooth(.045,.13,d);
    const pleat=.0032*Math.sin(5.4*a+.55*Math.sin(d*23)+1.1+sideSign*.9)
      +.0019*Math.sin(9.2*a-d*7.4)
      +.0011*Math.sin(13.7*a+3.3*d);
    const pleatMask=.35+.65*smooth(.05,.42,t);
    const kneeFold=.0042*gauss(d,forkDrop+.44,.075)*Math.sin(a*1.9+2.2+sideSign*.8);
    const roll=smooth(cutLength-.26,cutLength-.075,d)*(1-smooth(cutLength-.055,cutLength,d));
    const stacking=.0082*(photo?.34:1)*roll*Math.sin((cutLength-d)*86+a*1.35+2.6+sideSign*1.7);
    const frontDrape=.0026*smooth(.05,.30,t)*(1-smooth(.55,.95,t))
      *Math.sin(2.6*a-1.1+d*3.1)*Math.max(0,Math.cos(a))**.8;
    const wobble=((pleat*pleatMask+kneeFold+stacking)*calm*(.55+.45*Math.max(0,Math.cos(a)))
      +frontDrape)*(photo?.5:1);
    return {x:x+nx*wobble,z:z+nz*wobble,y:surfaceY(d,a)+stacking*.5,nx,nz,rad,cz:acz};
  }
  // ---- materials ----------------------------------------------------------
  const tint=new T.Color(opts.pants.color||'#596e74');
  const cloth=(color,roughness=.9,metalness=0)=>{
    const m=new T.MeshPhysicalMaterial({color,roughness,metalness,side:T.DoubleSide});
    if(!metalness){m.sheen=.30;m.sheenRoughness=.64;m.sheenColor=new T.Color('#dfe6ee');}
    return m;
  };
  const materials={
    shell:mat, band:mat, patch:mat,
    lining:cloth(tint.clone().multiplyScalar(.55),.95),
    shadow:cloth(tint.clone().multiplyScalar(.26),1),
    // Core-spun topstitch thread keeps its caramel colour through every wash.
    thread:cloth(new T.Color('#c98a3e').lerp(tint,.10),.78),
    metal:cloth('#b8b2a5',.42,.66)
  };

  // ---- geometry helpers ---------------------------------------------------
  // Winding follows the reference direction each piece should face, so no
  // surface can come out inside-out.
  function geometryFor(pos,uv,idx,ref){
    const build=()=>{
      const g=new T.BufferGeometry();
      g.setAttribute('position',new T.Float32BufferAttribute(pos,3).setUsage(T.DynamicDrawUsage));
      g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
      g.setIndex(idx);g.computeVertexNormals();
      return g;
    };
    const g=build();
    const n=g.attributes.normal.array;
    let dot=0;
    for(let i=0;i<n.length/3;i++)dot+=n[i*3]*ref[i*3]+n[i*3+1]*ref[i*3+1]+n[i*3+2]*ref[i*3+2];
    if(dot<0){
      for(let i=0;i<idx.length;i+=3){const t=idx[i+1];idx[i+1]=idx[i+2];idx[i+2]=t;}
      g.setIndex(idx);g.computeVertexNormals();
    }
    return g;
  }
  // The ring is generated with a duplicated column where it closes, so the two
  // sides of the centre seam are shaded as one continuous surface.
  function weldRing(geometry,vertical,horizontal){
    const n=geometry.attributes.normal;
    for(let i=0;i<=vertical;i++){
      const a=i*(horizontal+1),b=a+horizontal;
      const x=n.getX(a)+n.getX(b),y=n.getY(a)+n.getY(b),z=n.getZ(a)+n.getZ(b);
      const l=Math.hypot(x,y,z)||1;
      n.setXYZ(a,x/l,y/l,z/l);n.setXYZ(b,x/l,y/l,z/l);
    }
    n.needsUpdate=true;
  }

  // ---- one side -----------------------------------------------------------
  // The two legs must not share the same wrinkles, so the baked fields are
  // phased per side.
  let sideSign=1;
  // Above the fork each side builds the same closed hip section, so the two
  // legs lay one surface inside the other. With a photograph on it, that seam
  // flickers into a torn edge; the mirrored half tucks itself a millimetre
  // inside the other and disappears. The sink follows the folded half, since
  // that is the half that duplicates the opposite side.
  const seatSink=(d,a)=>.0012*smooth(0,.10,-Math.sin(a))*(1-smooth(forkDrop-.06,forkDrop+.02,d));
  function buildSide(side){
    const flip=side<0;
    sideSign=side;
    const parts=[];
    const rigid=[];

    function emit(vertical,horizontal,get,refSign=1,fullRing=false){
      const pos=[],uv=[],idx=[],ref=[];
      for(let i=0;i<=vertical;i++)for(let j=0;j<=horizontal;j++){
        const item=get(i/vertical,j/horizontal);
        const d=item[0],a=item[1],lift=item[2]||0;
        const p=section(d,a);
        const lift2=lift-seatSink(d,a);
        pos.push(side*(p.x+p.nx*lift2),p.y,p.z+p.nz*lift2);
        ref.push(side*p.nx*refSign,0,p.nz*refSign);
        uv.push(a/tau,1-d/cutLength);
      }
      for(let i=0;i<vertical;i++)for(let j=0;j<horizontal;j++){
        const k=i*(horizontal+1)+j,n=k+horizontal+1;
        if(flip)idx.push(k,k+1,n,k+1,n+1,n);
        else idx.push(k,n,k+1,k+1,n,n+1);
      }
      return {pos,uv,idx,ref,vertical,horizontal,fullRing};
    }
    // A raised strip of thread or a fold, rounded across its width: `width` is
    // a half width in metres, so stitches keep a real gauge at any radius.
    function ribbon(path,total,{width=.0017,lift=.0034,bulge=.0009,layer='thread',refSign=1}={}){
      const across=4;
      const pos=[],uv=[],idx=[],ref=[];
      for(let i=0;i<=total;i++){
        const t=i/total;
        const [d,a]=path(t);
        const p=section(d,a);
        const [d0,a0]=path(Math.max(0,t-.004)),[d1,a1]=path(Math.min(1,t+.004));
        const q0=section(d0,a0),q1=section(d1,a1);
        let tx=q1.x-q0.x,ty=q1.y-q0.y,tz=q1.z-q0.z;
        const tl=Math.hypot(tx,ty,tz)||1;tx/=tl;ty/=tl;tz/=tl;
        let bx=ty*p.nz,by=tz*p.nx-tx*p.nz,bz=-ty*p.nx;
        const bl=Math.hypot(bx,by,bz)||1;bx/=bl;by/=bl;bz/=bl;
        for(let k=0;k<=across;k++){
          const u=k/across*2-1;
          const off=u*width*1.22, up=lift+bulge*(1-u*u);
          pos.push(side*(p.x+p.nx*up+bx*off),p.y+by*off,p.z+p.nz*up+bz*off);
          ref.push(side*p.nx*refSign,0,p.nz*refSign);
          uv.push(a/tau,1-d/cutLength);
        }
      }
      for(let i=0;i<total;i++)for(let k=0;k<across;k++){
        const k0=i*(across+1)+k,n=k0+across+1;
        if(flip)idx.push(k0,k0+1,n,k0+1,n+1,n);
        else idx.push(k0,n,k0+1,k0+1,n,n+1);
      }
      parts.push({pos,uv,idx,ref,layer});
    }
    function rivet(d,a,r,lift,layer='metal'){
      const p=section(d,a);
      const pos=[],uv=[],idx=[],ref=[];
      const steps=12;
      for(let ring=0;ring<=2;ring++){
        const t=ring/2;
        for(let k=0;k<=steps;k++){
          const ang=k/steps*tau;
          const rr=r*t, up=lift+r*.42*Math.sqrt(Math.max(0,1-t*t));
          const cx=Math.cos(ang)*rr, cz=Math.sin(ang)*rr;
          pos.push(side*(p.x+p.nx*up+p.nz*cx),p.y+cz,p.z+p.nz*up-p.nx*cx);
          ref.push(side*p.nx,0,p.nz);
          uv.push(a/tau,1-d/cutLength);
        }
      }
      for(let ring=0;ring<2;ring++)for(let k=0;k<steps;k++){
        const k0=ring*(steps+1)+k,n=k0+steps+1;
        if(flip)idx.push(k0,k0+1,n,k0+1,n+1,n);
        else idx.push(k0,n,k0+1,k0+1,n,n+1);
      }
      parts.push({pos,uv,idx,ref,layer});
    }

    // ---- shell: waistband top to hem, one closed section per row
    const shell=emit(rows,columns,(v,u)=>{
      const d=v*cutLength;
      return [d,tau*u,photo&&usePanel?cuffLift(d):0];
    },1,true);
    shell.layer='shell';
    parts.push(shell);

    // ---- waistband: a band sewn over the shell, rolled at its top edge
    const bandEdge=d=>{
      const v=d/bandH;
      return .0019+.0008*Math.sin(Math.PI*Math.min(1,v*1.1))+.0009*smooth(.88,1,v);
    };
    parts.push(Object.assign(emit(9,columns,(v,u)=>[v*bandH,tau*u,bandEdge(v*bandH)],1,true),{layer:'band'}));
    ribbon(t=>[bandH-.0017,t*tau],columns,{width:.0012,lift:.0017,bulge:.0003,layer:'shadow'});
    ribbon(t=>[bandH+.0023,t*tau],columns,{width:.0013,lift:.0034,bulge:.0005});
    ribbon(t=>[.0032,t*tau],columns,{width:.0013,lift:.0034,bulge:.0005});

    // ---- belt loops: six straps standing off the band
    for(const a0 of [.30,1.06,2.62,3.66,5.22,5.98]){
      const rad=section(bandH*.5,a0).rad||.12;
      const da=.0072/rad;
      const loop=emit(8,5,(v,u)=>{
        const across=u*2-1;
        const taper=1-Math.pow(Math.abs(across),6)*.30;
        const lift=.0034+.0011*gauss(across,0,.65)+.0004*Math.sin(Math.PI*v);
        return [mix(.0014,bandH-.0014,v)*taper,a0+across*da,lift];
      });
      loop.layer='band';
      parts.push(loop);
      for(const v of [.10,.90]){
        const at=v*(bandH-.0028)+.0014;
        ribbon(t=>[at,a0+(t-.5)*da*1.7],8,{width:.0016,lift:.0054,bulge:.0006});
      }
      for(const sign of [-1,1])
        ribbon(t=>[mix(.0016,bandH-.0016,t),a0+sign*da*1.12],8,
          {width:.0009,lift:.0022,bulge:.0002,layer:'shadow'});
    }

    // ---- fly (wearer's right)
    if(flip){
      parts.push(Object.assign(emit(12,6,(v,u)=>[mix(bandH*.96,.152,v),mix(.010,.318,.02+.96*u),
        .0010+.0016*smooth(.55,1,u)]),{layer:'patch'}));
      const flySeam=curveThrough([[bandH+.002,.300],[.050,.298],[.090,.290],[.116,.248],[.130,.174],[.134,.102],[.128,.030],[.114,.003]]);
      ribbon(flySeam,44,{width:.0018,lift:.0042,bulge:.0006});
      ribbon(t=>[mix(bandH,.150,t),mix(.318,.020,t)],10,{width:.0020,lift:.0022,bulge:.0004,layer:'shadow'});
      ribbon(t=>[bandH+.0028,.290],5,{width:.0032,lift:.0044,bulge:.0008});
      rivet(bandH+.012,.286,.0024,.0044);
    }

    // ---- front scoop pocket
    {
      const mouth=curveThrough([[bandH+.004,1.50],[bandH+.012,1.26],[.060,1.06],[.085,.88],[.112,.70],[.138,.545]]);
      ribbon(mouth,44,{width:.0040,lift:.0008,bulge:.0020,layer:'patch'});
      ribbon(t=>{const [d,a]=mouth(t);return [d-.0042,a-.004];},44,{width:.0026,lift:.0020,bulge:.0003,layer:'shadow'});
      ribbon(t=>{const [d,a]=mouth(t);return [d+.0062,a+.012];},44,{width:.0013,lift:.0042,bulge:.0006});
      ribbon(t=>{const [d,a]=mouth(t);return [d+.0150,a+.030];},44,{width:.0012,lift:.0038,bulge:.0005});
      for(const t of [.01,.975]){const [d,a]=mouth(t);rivet(d,a,.0026,.0038);}
    }

    // ---- coin pocket (wearer's right)
    if(flip){
      const coin=emit(9,7,(v,u)=>{
        const d=mix(bandH+.003,.083,v);
        const a=mix(.640,.905,u);
        const inset=Math.pow(Math.abs(u*2-1),4)*.010*v;
        return [d+inset,a,.0010+.0016*smooth(0,.3,v)];
      });
      coin.layer='patch';
      parts.push(coin);
      ribbon(t=>[.049,.646+t*.248],10,{width:.0022,lift:.0018,bulge:.0002,layer:'shadow'});
      const border=[[bandH+.005,.642],[bandH+.005,.900],[.073,.898],[.081,.874],[.078,.642],[bandH+.005,.642]];
      for(let s=0;s<border.length-1;s++){
        const p0=border[s],p1=border[s+1];
        ribbon(t=>[mix(p0[0],p1[0],t),mix(p0[1],p1[1],t)],10,{width:.0012,lift:.0033,bulge:.0005});
      }
      rivet(bandH+.014,.664,.0022,.0036);
      rivet(bandH+.014,.878,.0022,.0036);
    }

    // ---- top button
    if(flip&&!photo){
      const d=bandH*.52, p=section(d,0);
      const disk=new T.CylinderGeometry(.0080,.0082,.0034,22);
      disk.rotateX(Math.PI/2);disk.translate(0,p.y,p.z+.0044);
      const rim=new T.TorusGeometry(.0079,.0010,6,24);
      rim.translate(0,p.y,p.z+.0060);
      for(const g of [disk,rim]){
        const mesh=new T.Mesh(g,materials.metal);
        mesh.name='Denim waistband button';
        mesh.castShadow=mesh.receiveShadow=true;mesh.frustumCulled=false;
        mesh.userData.garmentPart='legLeft';
        group.add(mesh);
        rigid.push({mesh,rest:g.attributes.position.array.slice(),layer:'metal'});
      }
    }

    // ---- back yoke
    {
      const yoke=curveThrough([[.070,1.30],[.080,1.75],[.092,2.30],[.100,2.80],[.104,Math.PI-.002]]);
      ribbon(yoke,36,{width:.0022,lift:.0019,bulge:.0002,layer:'shadow'});
      ribbon(t=>{const [d,a]=yoke(t);return [d-.0052,a];},36,{width:.0013,lift:.0036,bulge:.0005});
      ribbon(t=>{const [d,a]=yoke(t);return [d+.0032,a];},36,{width:.0013,lift:.0038,bulge:.0005});
      parts.push(Object.assign(emit(7,30,(v,u)=>{
        const t=u,[d,a]=yoke(t);
        return [d+.0012-v*.015,a,.0010];
      }),{layer:'patch'}));
    }

    // ---- back patch pocket
    {
      const aC=Math.PI-.44, halfA=.330;
      const dTop=.112, tilt=.013, dCorner=.240, dPoint=.274;
      const dTopAt=u=>dTop+tilt*u;
      const dBotAt=u=>dCorner+(dPoint-dCorner)*(1-Math.pow(Math.abs(u*2-1),.92));
      const body=emit(12,12,(v,u)=>[mix(dTopAt(u),dBotAt(u),v),aC-halfA+halfA*2*u,
        .0011+.0013*smooth(0,.3,v)]);
      body.layer='patch';
      parts.push(body);
      for(const o of [.0032,.0102]){
        const top=t=>[dTopAt(t)+o*(1+.35*Math.abs(t*2-1)),aC-halfA+halfA*2*t];
        const bot=t=>[dBotAt(t)-o*.5,aC-halfA+halfA*2*t];
        const left=t=>[mix(dTopAt(t)+o,dBotAt(t)-o*.5,t),aC-halfA+o*.9*t];
        const right=t=>[mix(dTopAt(t)+o,dBotAt(t)-o*.5,t),aC+halfA-o*.9*t];
        if(o>.004)ribbon(t=>{const [d,a]=top(t);return [d-.0035,a];},16,{width:.0022,lift:.0018,bulge:.0002,layer:'shadow'});
        ribbon(top,16,{width:.0011,lift:.0030,bulge:.0004});
        ribbon(bot,16,{width:.0011,lift:.0030,bulge:.0004});
        ribbon(left,10,{width:.0011,lift:.0030,bulge:.0004});
        ribbon(right,10,{width:.0011,lift:.0030,bulge:.0004});
      }
    }

    // ---- seams: outseam down the side, inseam from the crotch, centre seams
    for(const a of [Math.PI/2]){
      ribbon(t=>[mix(bandH+.002,cutLength-.02,t),a],90,{width:.0018,lift:.0020,bulge:.0003,layer:'shadow'});
      ribbon(t=>[mix(bandH+.002,cutLength-.02,t),a-.004],90,{width:.0012,lift:.0034,bulge:.0005});
    }
    ribbon(t=>[mix(forkDrop+.03,cutLength-.02,t),3*Math.PI/2],70,{width:.0018,lift:.0030,bulge:.0003,layer:'shadow'});
    // The centre front and centre back seams run down to just above the
    // crotch; there the section folds onto the inner wall and the same fabric
    // line carries on as the crotch and inseam seams.
    if(flip){
      ribbon(t=>[mix(bandH+.004,.276,t),.016],44,{width:.0016,lift:.0030,bulge:.0004});
      ribbon(t=>[mix(bandH+.004,.272,t),.009],44,{width:.0022,lift:.0022,bulge:.0002,layer:'shadow'});
    }else{
      ribbon(t=>[mix(bandH+.004,.276,t),Math.PI-.016],44,{width:.0016,lift:.0030,bulge:.0004});
    }

    // ---- hem cuff
    {
      const cuff=.0165;
      parts.push(Object.assign(emit(6,columns,(v,u)=>[cutLength-cuff+v*cuff,tau*u,.0010+.0013*smooth(0,1,v)],1,true),{layer:'band'}));
      parts.push(Object.assign(emit(5,columns,(v,u)=>[cutLength-v*.015,tau*u,-.0006-.0017*v],-1,true),{layer:'lining'}));
      for(const up of [.0044,.0116]){
        ribbon(t=>[cutLength-up,t*tau],columns,{width:.0013,lift:.0030,bulge:.0005});
      }
      ribbon(t=>[cutLength-.0150,t*tau],columns,{width:.0015,lift:.0014,bulge:.0004,layer:'shadow'});
    }

    // ---- photo garment
    // The photograph already carries the waistband, fly, both pocket shapes,
    // the rivets, the topstitch and the hem, so the mesh keeps only the cloth
    // shell plus two narrow facings that close its top and bottom edges. Adding
    // modelled detail on top would draw a second, competing set of lines.
    if(photo){
      parts.length=0;
      parts.push(shell);
      parts.push(Object.assign(emit(4,columns,(v,u)=>[.006+v*.022,tau*u,-.0026-.0022*v],-1,true),{layer:'lining'}));
      parts.push(Object.assign(emit(3,columns,(v,u)=>usePanel
        ?[cutLength-v*.018,tau*u,mix(cuffLift(cutLength),-.0065,smooth(0,.5,v))]
        :[cutLength-.005-v*.013,tau*u,-.0022-.0018*v],-1,true),{layer:'lining'}));
      // The cloth carries no tucks and no pockets of its own now, so the two
      // things a pair of slacks is recognised by are built here. At the front
      // both legs lay exactly the same closed section, so one of them carries
      // the pleats; at the back each leg's half is the outer one on its own
      // side, so both carry a pocket and the pair comes out symmetric.
      if(slacks){
        // ---- front tuck: a fold of the mesh, not a painted shadow
        const stations=[0,.10,.20,.30,.42,.54,.62,.68,.73,.78,.83,.90,1];
        const rowsT=36, st=stations.length;
        const pos=[],uvT=[],idxT=[],ref=[];
        for(let i=0;i<=rowsT;i++){
          const d=.004+(i/rowsT)*.330;
          const a0=tuckAxis(d),hw=tuckHalf(d),amp=tuckAmp(d);
          for(let j=0;j<st;j++){
            const t=stations[j];
            const a=a0+(t-.5)*2*hw;
            // The pleat rolls: up off the panel on the fly side, over a soft
            // crest, and back down through the fold edge into the cloth. A flat
            // shelf would shade like a painted band -- only a surface that
            // curves has a light side and a dark side for the renderer to find.
            const rise=smooth(.04,.28,t);
            const fall=1-smooth(.76,.90,t);
            // Even at its edges the fold stands a millimetre clear of the panel:
            // a tuck laid half a millimetre above the cloth fights it in the
            // depth buffer and comes out as a dotted line.
            const lift=.0017+amp*rise*fall;
            const p=section(d,a);
            pos.push(side*(p.x+p.nx*lift),p.y,p.z+p.nz*lift);
            ref.push(side*p.nx,0,p.nz);
            uvT.push(a/tau,1-d/cutLength);
          }
        }
        for(let i=0;i<rowsT;i++)for(let j=0;j<st-1;j++){
          const k=i*st+j,n=k+st;
          if(flip)idxT.push(k,k+1,n,k+1,n+1,n);
          else idxT.push(k,n,k+1,k+1,n,n+1);
        }
        parts.push({pos,uv:uvT,idx:idxT,ref,layer:'shell'});
      }
      if(slacks){
        // ---- back welt pockets: two lips and a self-covered button
        const aOut=1.98,aIn=2.80;
        for(const [d0,lift] of [[.112,.0013],[.129,.0010]]){
          // A welt is a fold of the same cloth turned under, not a bar laid on
          // it: the lip is round, and it meets the panel with no step to read
          // as a silhouette edge.
          ribbon(t=>[d0+.013*t,mix(aOut,aIn,t)],44,
            {width:.0033,lift:.00035,bulge:lift,layer:'patch'});
        }
        rivet(.120,2.045,.0038,.0010,'patch');
      }
    }

    // ---- meshes
    const pieces=[];
    for(const part of parts){
      const g=geometryFor(part.pos,part.uv,part.idx,part.ref);
      if(part.fullRing)weldRing(g,part.vertical,part.horizontal);
      const mesh=new T.Mesh(g,materials[part.layer]||materials.patch);
      mesh.name='Measured denim '+(flip?'right ':'left ')+(part.layer||'piece');
      mesh.castShadow=mesh.receiveShadow=true;mesh.frustumCulled=false;
      mesh.userData.garmentPart=flip?'legLeft':'legRight';
      group.add(mesh);
      pieces.push({mesh,rest:g.attributes.position.array.slice(),layer:part.layer||'patch',
        ring:part.fullRing?[part.vertical,part.horizontal]:null});
    }
    for(const piece of rigid){
      piece.mesh.userData.garmentPart=flip?'legLeft':'legRight';
      piece.mesh.geometry.computeVertexNormals();
      pieces.push(Object.assign({row:null,rigid:true},piece));
    }
    return pieces;
  }

  // ---- assemble -----------------------------------------------------------
  const restAnchors=body.legs.map(leg=>({a:leg.a.clone(),b:leg.b.clone()}));
  const restHipX=(restAnchors[0].a.x+restAnchors[2].a.x)*.5;
  const restHipY=(restAnchors[0].a.y+restAnchors[2].a.y)*.5;
  const restHipZ=(restAnchors[0].a.z+restAnchors[2].a.z)*.5;
  const levels=96;
  const kneeAt=(waistY-(hipJoint-kneeFromHip))*sy;
  const hipAt=(waistY-hipJoint)*sy+.045;

  const legs=[-1,1].map((side,i)=>{
    const pieces=buildSide(side);
    const low=fit.hemY-.06,high=waistY+.06;
    const frames=Array.from({length:levels+1},(_,j)=>{
      const y=mix(low,high,j/levels),drop=(waistY-y)*sy;
      const travel=hipJoint-y,knee=travel>kneeFromHip;
      return {knee,t:clamp(knee?(travel-kneeFromHip)/.44:travel/kneeFromHip,0,1),
        fork:smooth(hipDrop,forkDrop+.038,drop),loose:smooth(forkDrop,cutLength,drop),
        drop,x:0,y:0,z:0};
    });
    const solver=createRowSolver({rows:frames.length,fabric:fabricName,
      weight:frames.map(f=>f.loose),cap:frames.map(f=>.005+.019*f.loose)});
    const target=new Float32Array(frames.length*3);
    const centreX=new Float32Array(frames.length),centreZ=new Float32Array(frames.length);
    const tally=new Int32Array(frames.length);
    const shell=pieces.find(p=>p.layer==='shell')||pieces[0];
    for(let v=0;v<shell.rest.length/3;v++){
      const y=shell.rest[v*3+1];
      const j=clamp(Math.round((y-low)/(high-low)*levels),0,levels);
      centreX[j]+=shell.rest[v*3];centreZ[j]+=shell.rest[v*3+2];tally[j]++;
    }
    for(let j=0;j<frames.length;j++){
      if(tally[j]){centreX[j]/=tally[j];centreZ[j]/=tally[j];}
      else{centreX[j]=centreX[Math.max(0,j-1)];centreZ[j]=centreZ[Math.max(0,j-1)];}
    }
    for(const p of pieces){
      const n=p.rest.length/3;
      p.row=new Uint8Array(n);p.ratio=new Float32Array(n);
      p.theta=new Float32Array(n);p.nx=new Float32Array(n);p.nz=new Float32Array(n);
      p.zoneKnee=new Float32Array(n);p.zoneThigh=new Float32Array(n);
      p.baseKnee=new Float32Array(n);p.baseThigh=new Float32Array(n);p.ripple=new Float32Array(n);
      p.drapeEnv=new Float32Array(n);
      p.drapeS1=new Float32Array(n);p.drapeC1=new Float32Array(n);
      p.drapeS2=new Float32Array(n);p.drapeC2=new Float32Array(n);
      for(let v=0;v<n;v++){
        const f=clamp((p.rest[v*3+1]-low)/(high-low)*levels,0,levels-.00001);
        const r=Math.floor(f);
        p.row[v]=r;p.ratio[v]=f-r;
        const x=p.rest[v*3]-centreX[r],z=p.rest[v*3+2]-centreZ[r],len=Math.hypot(x,z)||1;
        p.nx[v]=x/len;p.nz[v]=z/len;
        const theta=Math.atan2(p.rest[v*3],p.rest[v*3+2]);
        p.theta[v]=theta;
        const drop=(waistY-(low+(high-low)*(r+.5)/levels))*sy;
        const front=Math.cos(theta),back=-front;
        const a=(drop-kneeAt)/.105,b=(drop-hipAt)/.11;
        p.zoneKnee[v]=Math.exp(-a*a*1.5)*(.24+.76*Math.max(0,back));
        p.zoneThigh[v]=Math.exp(-b*b*1.5)*(.24+.76*Math.max(0,front))*.62;
        p.baseKnee[v]=a*7.4;p.baseThigh[v]=b*7.4;
        p.ripple[v]=theta*2.6+drop*6.8;
        // Vertical drape, baked per vertex so the frame only rotates the wave:
        // a wide leg hangs in two or three long folds from under the hip to
        // the hem, and they have to be cut into the tube rather than shaded on
        // it. The envelope leaves the seat, the band and the cuff alone, and
        // the angular weight keeps a ridge off the inner seam where the two
        // legs fold against each other.
        const under=smooth(hipAt-.015,hipAt+.10,drop)*(1-.30*smooth(cutLength-.06,cutLength,drop));
        const fr=Math.max(0,Math.cos(theta)),out=Math.max(0,side*Math.sin(theta)),ins=Math.max(0,-side*Math.sin(theta));
        const across=Math.max(.05,.28+.72*Math.pow(fr,.8)+.60*Math.pow(out,1.15)-1.0*Math.pow(ins,.75));
        p.drapeEnv[v]=under*across;
        const foldA=8.2*theta+2.1*drop+side*.75,foldB=4.6*theta+1.2*drop+1.25-side*1.6;
        p.drapeS1[v]=Math.sin(foldA);p.drapeC1[v]=Math.cos(foldA);
        p.drapeS2[v]=Math.sin(foldB);p.drapeC2[v]=Math.cos(foldB);
      }
    }
    // Bind UVs now, before a photograph can replace the display texture coordinates.
    const compact=globalThis.matchMedia?.('(max-width: 760px)').matches;
    const cageRows=compact?10:12,cageCols=compact?14:16,start=forkDrop/cutLength;
    const cageRest=new Float64Array(cageRows*cageCols*3);
    const cageFrame=new Uint8Array(cageRows*cageCols);
    const cageCuff=usePanel?new Float32Array(cageFrame.length):undefined;
    for(let row=0;row<cageRows;row++)for(let col=0;col<cageCols;col++){
      const v=row*cageCols+col;
      const d=mix(forkDrop,cutLength,row/(cageRows-1));
      const point=section(d,tau*col/cageCols);
      if(cageCuff)cageCuff[v]=cuffWeight(d);
      cageRest.set([side*point.x,point.y,point.z],3*v);
      cageFrame[v]=clamp(Math.round((point.y-low)/(high-low)*levels),0,levels);
    }
    for(const piece of pieces){
      if(piece.rigid)continue;
      const uv=piece.mesh.geometry.attributes.uv.array,n=piece.row.length;
      piece.bindIndex=new Uint16Array(n);piece.bindX=new Float32Array(n);piece.bindY=new Float32Array(n);
      piece.foldResponse=usePanel?new Float32Array(n):null;
      for(let k=0;k<n;k++){
        const u=((uv[2*k]%1+1)%1)*cageCols;
        const drop=1-uv[2*k+1];
        const v=clamp((drop-start)/(1-start),0,1)*(cageRows-1);
        const row=Math.min(Math.floor(v),cageRows-2);
        piece.bindIndex[k]=row*cageCols+Math.floor(u);
        piece.bindX[k]=u%1;piece.bindY[k]=v-row;
        if(usePanel)piece.foldResponse[k]=1-.68*cuffWeight(drop*cutLength);
      }
      // The cuff is a folded band of double cloth: it keeps one clean line
      // where the rest of the leg can ripple. The rendered ring is bound to its
      // own columns here, so the edge can be smoothed against itself after the
      // solver has placed it — the fold keeps its whole shape and loses only
      // the centimetre-scale scallops a coarse cage and a shoe's outline leave
      // on it.
      if(usePanel){
        const cuffs=[];
        const rows=new Map();
        for(let k=0;k<n;k++){
          const d=(1-uv[2*k+1])*cutLength;
          if(d<cutLength-.055)continue;
          const key=Math.round(d/.0045),col=Math.round(((uv[2*k]%1+1)%1)*columns)%columns;
          if(!rows.has(key))rows.set(key,new Int16Array(columns).fill(-1));
          rows.get(key)[col]=k;
        }
        for(const [key,index] of rows)
          cuffs.push({index,weight:.9*smooth(cutLength-.048,cutLength-.004,key*.0045)});
        piece.cuffs=cuffs;
      }
    }
    const cage={rest:cageRest,frames:cageFrame,goal:cageRest.slice(),offset:new Float64Array(cageRest.length),
      model:makePanel(cageRest,cageRows,cageCols,true,1,cageCuff),cols:cageCols,rows:cageRows,
      contact:legContact(body.legs,i,shoes),
      // Where the footwear's upper surface is at this point, in the garment's
      // own space, so the cuff can be set down on it after it is levelled.
      support:(array,q)=>{
        let top=-Infinity;
        for(const shoe of shoes){const y=shoe.topAt(array,q);if(y>top)top=y;}
        return top;
      }};
    const probeIndex=[];
    for(let v=0;v<shell.row.length;v++)if(shell.row[v]<=6&&v%6===0)probeIndex.push(v);
    return {side,i,pieces,frames,solver,target,cage,ripple:new Float32Array(frames.length),shell,probeIndex};
  });

  let time=0,hem=0,peak=0,creaseAmp=0,kneeBend=0,hemSpeed=0,kneeDisplacement=0;
  // A folded, stitched hem is a band of double cloth, and on a heavy denim it
  // keeps its shape: the opening stays round and the edge stays level while the
  // leg above it swings. Left to the solver alone, a stiff ring caught on the
  // toe of a shoe levers itself up and inwards like a hoop on a finger, so one
  // contact point lifts half the cuff and the hem leaves the trouser as a
  // slanted, scalloped curtain. The bottom two cages are therefore held to the
  // pattern's own ring (the fitted section, which is a circle) in plan, allowed
  // only a slight tilt in height, and then set back down on the shoe. Nothing
  // above the cuff is touched.
  function settleCuffRing(cage){
    const {cols,rows,goal}=cage,pos=cage.model.position;
    for(const [row,grip] of [[rows-1,.82],[rows-2,.34]]){
      let meanPos=0,meanGoal=0;
      for(let c=0;c<cols;c++){
        meanPos+=pos[(row*cols+c)*3+1];
        meanGoal+=goal[(row*cols+c)*3+1];
      }
      meanPos/=cols;meanGoal/=cols;
      const y=new Float64Array(cols);
      for(let c=0;c<cols;c++)y[c]=pos[(row*cols+c)*3+1];
      const smoothY=new Float64Array(cols);
      for(let pass=0;pass<2;pass++){
        for(let c=0;c<cols;c++)smoothY[c]=(y[(c+cols-1)%cols]+2*y[c]+y[(c+1)%cols])*.25;
        y.set(smoothY);
      }
      for(let c=0;c<cols;c++){
        const q=(row*cols+c)*3;
        pos[q]+=(goal[q]-pos[q])*grip;
        pos[q+2]+=(goal[q+2]-pos[q+2])*grip;
        const level=meanPos+(goal[q+1]-meanGoal)*.45;
        pos[q+1]+=(level-pos[q+1])*grip;
      }
    }
    // The shoe still owns the space under the cloth: whatever the levelling put
    // inside it is set back on the surface, column by column.
    for(const row of [rows-1,rows-2]){
      for(let c=0;c<cols;c++){
        const q=(row*cols+c)*3;
        const top=cage.support(pos,q);
        if(Number.isFinite(top)&&pos[q+1]<top)pos[q+1]=top;
      }
    }
    // The held band carries no momentum of its own. Without this the solver's
    // last step and the ring correction chase each other every frame and the
    // hem trembles instead of hanging.
    const velocity=cage.model.velocity;
    for(const row of [rows-1,rows-2])
      for(let c=0;c<cols;c++){
        const q=(row*cols+c)*3;
        velocity[q]=velocity[q+1]=velocity[q+2]=0;
      }
  }

  let lastProfile,profile;
  // One pass of a wide, circular kernel over the cuff's own row: a folded hem
  // keeps a straight, even edge, so the small wave the cage and the shoe leave
  // on it is taken out while the leg above stays exactly as it simulated.
  const cuffScratch=new Float32Array(columns*3);
  function smoothCuffBand(piece,arr){
    const kernel=[1,2,3,4,3,2,1];
    for(const {index,weight} of piece.cuffs){
      if(weight<=0)continue;
      for(let c=0;c<columns;c++){
        let sx=0,sy=0,sz=0,total=0;
        for(let j=-3;j<=3;j++){
          const k=index[(c+j+columns)%columns];
          if(k<0)continue;
          const w=kernel[j+3];
          sx+=arr[k*3]*w;sy+=arr[k*3+1]*w;sz+=arr[k*3+2]*w;total+=w;
        }
        if(!total)continue;
        cuffScratch[c*3]=sx/total;cuffScratch[c*3+1]=sy/total;cuffScratch[c*3+2]=sz/total;
      }
      for(let c=0;c<columns;c++){
        const k=index[c];
        if(k<0)continue;
        for(let axis=0;axis<3;axis++)
          arr[k*3+axis]+=(cuffScratch[c*3+axis]-arr[k*3+axis])*weight;
      }
    }
  }
  function pose(phase,opt,dt,display=true){
    for(const shoe of shoes)shoe.update();
    if(usePanel && (!profile||lastProfile!==opt.denimPreset)){
      lastProfile=opt.denimPreset;
      profile=denimProperties(fabricName==='slacks'?'slacks':lastProfile,opts.pants.fabricProperties);
      for(const leg of legs)leg.cage.model.reset();
    }
    const step=clamp(dt||0,0,.034);time+=step;
    const wind=clamp(Number(opt.wind)||0,0,30),direction=Number(opt.direction)||0;
    const gravity=clamp(Number(opt.gravity??9.81),0,30);
    const turbulence=clamp(Number(opt.turbulence??.2),0,1);
    const live=opt.clothPhysics!==false;
    const a=body.legs[0].a,b=body.legs[2].a;
    const axis=Math.atan2(b.z-a.z,b.x-a.x),cs=Math.cos(axis),sn=Math.sin(axis);
    // The pattern's rows are cut on the rig's own frame, so a row is placed where
    // it was cut plus however far the pelvis has travelled from its rest pose.
    // Adding the pelvis's absolute position again dropped every row above the
    // fork by the 5 cm between the rig's hip joint and the pattern's nominal
    // 0.93 m, which drew the waistband lower than the body section it was cut
    // from, so a size's waist cut no longer sat where its own tape fits.
    const hipX=(a.x+b.x)*.5-restHipX,hipZ=(a.z+b.z)*.5-restHipZ,hipY=(a.y+b.y)*.5-restHipY;
    hem=0;peak=0;creaseAmp=0;kneeBend=0;hemSpeed=0;kneeDisplacement=0;
    for(const leg of legs){
      const {i,pieces,frames,solver,target,ripple}=leg;
      const upper=body.legs[2*i],lower=body.legs[2*i+1];
      const knee=clamp((limbAngle(upper,lower)-.04)/1.02,0,1);
      const thighUp=upper.b.y-upper.a.y,thighRun=Math.hypot(upper.b.x-upper.a.x,upper.b.z-upper.a.z);
      const hip=clamp((Math.atan2(thighRun,Math.max(1e-4,-thighUp))-.03)/.42,0,1);
      kneeBend=Math.max(kneeBend,knee);
      for(let j=0;j<frames.length;j++){
        const f=frames[j];
        const index=2*i+Number(f.knee),limb=body.legs[index],rest=restAnchors[index];
        const boneX=mix(limb.a.x,limb.b.x,f.t),boneY=mix(limb.a.y,limb.b.y,f.t),boneZ=mix(limb.a.z,limb.b.z,f.t);
        const restX=mix(rest.a.x,rest.b.x,f.t),restY=mix(rest.a.y,rest.b.y,f.t),restZ=mix(rest.a.z,rest.b.z,f.t);
        f.x=mix(hipX,boneX-cs*restX+sn*restZ,f.fork);
        f.z=mix(hipZ,boneZ-sn*restX-cs*restZ,f.fork);
        f.y=mix(hipY,boneY-restY+.024,f.fork)+.003*(9.81-gravity)/9.81*f.loose;
        const q=j*3;
        target[q]=f.x;target[q+1]=f.y;target[q+2]=f.z;
      }
      if(usePanel){
        const cage=leg.cage;
        for(let v=0;v<cage.frames.length;v++){
          const q=3*v,f=frames[cage.frames[v]],x=cage.rest[q],z=cage.rest[q+2];
          cage.goal[q]=cs*x-sn*z+f.x;cage.goal[q+1]=cage.rest[q+1]+f.y;cage.goal[q+2]=sn*x+cs*z+f.z;
        }
        if(live){
          cage.model.step(step,cage.goal,profile,{wind,direction,gravity,turbulence,clock:time},cage.contact);
          settleCuffRing(cage);
          for(let q=0;q<cage.offset.length;q+=3){
            for(let axis=0;axis<3;axis++)cage.offset[q+axis]=cage.model.position[q+axis]-cage.goal[q+axis];
            const shift=Math.hypot(cage.offset[q],cage.offset[q+1],cage.offset[q+2]);
            peak=Math.max(peak,shift);
            if(Math.abs(cage.rest[q+1]-(hipJoint-kneeFromHip))<.06)kneeDisplacement=Math.max(kneeDisplacement,shift);
            if(q>=cage.offset.length-cage.cols*3){
              hem=Math.max(hem,shift);
              const velocity=cage.model.velocity;
              hemSpeed=Math.max(hemSpeed,Math.hypot(velocity[q],velocity[q+1],velocity[q+2]));
            }
          }
        }else{cage.model.reset();cage.offset.fill(0);}
      }else if(live)solver.step(step,target,{wind,direction,gravity,turbulence,clock:time});
      else solver.reset();
      peak=Math.max(peak,solver.peak);hem=Math.max(hem,solver.hem);
      if(!display)continue;
      const spec=solver.spec;
      for(let j=0;j<frames.length;j++){
        ripple[j]=Math.min(.0021,.0072*Math.hypot(solver.velocity[j*3],solver.velocity[j*3+2]));
      }
      // The drape lives and dies with the swing. Swinging back or folding at the
      // knee lets the cloth gather, so the folds deepen all the way to the hem;
      // reaching forward pulls the front taut and the crests slide round the leg.
      const fwd=clamp((upper.b.z-upper.a.z)/.18,-1,1);
      const taut=Math.max(0,fwd),trail=Math.max(0,-fwd),swingLeg=leg.side||1;
      const drapeAmp=.0205*(.72+.47*knee+.38*trail-.26*taut)*(.88+.12*Math.sin(phase*2+i*Math.PI));
      const shift=(.34*fwd+.13*Math.sin(phase+i*1.7))*swingLeg;
      const d1c=Math.cos(shift),d1s=Math.sin(shift),d2c=Math.cos(shift*1.4),d2s=Math.sin(shift*1.4);
      const foldW2=.38+.14*knee+.10*trail,foldW1=1-foldW2;
      for(const piece of pieces){
        const {mesh,rest,row,ratio,theta,nx,nz,zoneKnee,zoneThigh,baseKnee,baseThigh,
          drapeEnv,drapeS1,drapeC1,drapeS2,drapeC2,foldResponse}=piece;
        const attr=mesh.geometry.attributes.position,arr=attr.array;
        if(piece.rigid){
          const q=piece.rest;
          for(let k=0;k<row.length;k++){
            const r=row[k],t=ratio[k],fa=frames[r],fb=frames[r+1];
            const x=q[k*3],z=q[k*3+2];
            arr[k*3]=cs*x-sn*z+mix(fa.x,fb.x,t);
            arr[k*3+1]=q[k*3+1]+mix(fa.y,fb.y,t);
            arr[k*3+2]=sn*x+cs*z+mix(fa.z,fb.z,t);
          }
          attr.needsUpdate=true;
          continue;
        }
        for(let k=0;k<row.length;k++){
          const q2=k*3,r=row[k],t=ratio[k];
          const fa=frames[r],fb=frames[r+1];
          let de=0;
          if(live&&(knee>.001||hip>.001)){
            const th=theta[k],ph=phase*.16;
            const kneeRidge=Math.sin(baseKnee[k]*(1+1.5*knee)+th*1.15+ph)*.66
              +Math.sin(baseKnee[k]*.446-th*2.1-phase*.11)*.34;
            const hipRidge=Math.sin(baseThigh[k]*(1+1.5*hip)+th*1.15+ph+2.4)*.66
              +Math.sin(baseThigh[k]*.446-th*2.1-phase*.11+2.4)*.34;
            de=spec.crease*spec.creaseScale*(knee*zoneKnee[k]*kneeRidge+hip*zoneThigh[k]*hipRidge);
          }
          const amp=mix(ripple[r],ripple[r+1],t);
          if(amp>1e-5)de+=amp*Math.sin(piece.ripple[k]-time*3.2);
          if(Math.abs(de)>creaseAmp)creaseAmp=Math.abs(de);
          const env=drapeEnv[k];
          if(env>1e-4){
            // sin x + .3 sin 2x: a sharper crest and a broader valley, the way a
            // hanging fold sits, instead of a symmetrical wave.
            const s1=drapeS1[k]*d1c+drapeC1[k]*d1s,c1=drapeC1[k]*d1c-drapeS1[k]*d1s;
            const s2=drapeS2[k]*d2c+drapeC2[k]*d2s,c2=drapeC2[k]*d2c-drapeS2[k]*d2s;
            de+=drapeAmp*env*(foldW1*(s1+.45*(2*s1*c1)+.16*s1*(3-4*s1*s1))
              +foldW2*(s2+.26*(2*s2*c2)+.10*s2*(3-4*s2*s2)));
          }
          if(foldResponse)de*=foldResponse[k];
          const x=rest[q2]+nx[k]*de,z=rest[q2+2]+nz[k]*de;
          arr[q2]=cs*x-sn*z+mix(fa.x,fb.x,t)+solver.at(r,t,0);
          arr[q2+1]=rest[q2+1]+mix(fa.y,fb.y,t)+solver.at(r,t,1);
          arr[q2+2]=sn*x+cs*z+mix(fa.z,fb.z,t)+solver.at(r,t,2);
          if(usePanel && live){
            const {cols,offset}=leg.cage;
            const a=piece.bindIndex[k],b=a%cols===cols-1?a-cols+1:a+1;
            const u=piece.bindX[k],v=piece.bindY[k];
            for(let axis=0;axis<3;axis++){
              arr[q2+axis]+=mix(mix(offset[3*a+axis],offset[3*b+axis],u),
                mix(offset[3*(a+cols)+axis],offset[3*(b+cols)+axis],u),v);
            }
          }
        }
        if(piece.cuffs)smoothCuffBand(piece,arr);
        for(const shoe of shoes)shoe.projectFaces(mesh.geometry);
        attr.needsUpdate=true;mesh.geometry.computeVertexNormals();
        // The ring closes on a duplicated column; without this the seam line
        // would be shaded as a hard crease down the centre front.
        if(piece.ring)weldRing(mesh.geometry,piece.ring[0],piece.ring[1]);
      }
    }
  }

  const counts=legs.reduce((n,leg)=>n+leg.pieces.reduce((t,p)=>t+p.rest.length/3,0),0);
  return {pose,reset(){time=0;hem=0;peak=0;creaseAmp=0;for(const leg of legs){leg.solver.reset();leg.cage.model.reset();}},
    // The photo unwrap needs the same section geometry the cloth is built from:
    // where the front/back centre lines sit, how far the seam reaches, and how
    // much of the row is still the seat rather than a single leg. Packed so the
    // texture builder reads the pattern from one source of truth.
    rowGuide(samples=192){
      const out=[];
      for(let k=0;k<=samples;k++){
        const d=cutLength*k/samples;
        const f=smooth(forkDrop-.10,forkDrop+.035,d);
        const front=section(d,0),back=section(d,Math.PI),inner=section(d,3*Math.PI/2);
        let outer=0;
        for(let i=0;i<=24;i++)outer=Math.max(outer,section(d,Math.PI*i/48).x);
        out.push([d/cutLength,f,front.x,back.x,inner.x,outer]);
      }
      return out;
    },
    landmarks:{cutLength,waistY,forkDrop,bandH,legX,columns,rows,length:fit.cutLength},
    get secondary(){return {hem,hemSpeed,kneeDisplacement,peak,crease:creaseAmp,knee:kneeBend,profile:profile?.label};},
    get probe(){return legs.map(leg=>leg.probeIndex.map(v=>{
      const a=leg.shell.mesh.geometry.attributes.position.array;
      return [a[v*3],a[v*3+1],a[v*3+2]];
    }));},
    vertices:counts,
    // The cloth pieces in build order: the photo-mapped asset supplies one
    // geometry per piece, so the runtime can wear the baked texture mesh while
    // the solver keeps placing its vertices.
    get parts(){return legs.flatMap(leg=>leg.pieces.filter(p=>!p.rigid));},
    dispose(){
      for(const leg of legs)for(const p of leg.pieces){p.mesh.removeFromParent();p.mesh.geometry.dispose();}
      for(const material of new Set(Object.values(materials)))if(material!==mat)material.dispose();
    }};
}
