// Retail flat widths and length are centimetres. Cut sections are metres.
// waistY and hemY are in the unscaled pelvis frame used by the avatar rig.
import {wearer} from './hoodie-fit.mjs?v=2026-12-01gender1';

const clamp=(x,low,high)=>Math.min(high,Math.max(low,x));
// A stitched hem rests on the boards rather than sinking through them.
const FLOOR_CLEAR=.008;

export function pantsFit(m,model='female',person=null){
  const w=wearer(model,person),sy=w.sy;
  const waistEase=m.waist*2-w.waist,hipEase=m.hip*2-w.hip;
  // The band tops out on the wearer's own waist every time. A size is described
  // from that line — 밑위 and 총장 are both measured from the top of the band — so
  // the same tape has to hang from the same landmark on every avatar. A loose
  // band then reads as ease standing off the waist, not as the whole garment
  // sliding down the hips: sliding it would eat into the length on the smaller
  // body and two avatars would no longer be comparing the same pair.
  const waistY=w.base.waistY;
  const waistHeight=waistY*sy*100;
  const waistCirc=Math.max(m.waist*.02,w.base.bodyAt(waistY).perimeter*w.widthAt(waistY)+.003);
  const hipCirc=Math.max(m.hip*.02,w.hip/100+.006);
  const cutLength=m.length/100;
  // The front-rise tape runs from fly to crotch on the cloth surface.
  const rise=m.rise/100;
  const projection=Math.sqrt(Math.max((rise*.72)**2,rise**2-(hipCirc*.087)**2));
  const forkDrop=Math.min(cutLength*.88,projection);
  const hipDrop=Math.min(forkDrop*.74,clamp((waistY-w.base.hipY)*sy,.115,.23));
  const sideTravel=(hipCirc-waistCirc)*.19;
  const sideTakeup=Math.min(cutLength*.04,Math.hypot(hipDrop,sideTravel)-hipDrop);
  // The outseam is the tape's own length, to the millimetre, on every avatar.
  // It hangs straight from the band until it meets the floor: a pair longer than
  // the wearer's leg drapes down over the shoe and pools on the boards by the
  // few centimetres it is too long, instead of the trousers being shortened at
  // the ankle. A pair shorter than the leg stops above the boards with a gap.
  const straight=waistY-cutLength/sy;
  const floorClear=FLOOR_CLEAR/sy;
  const stack=Math.max(0,(floorClear-straight)*sy*100);
  const hemY=Math.max(straight,floorClear);
  const hemAbs=hemY*sy*100;
  const ankleOffset=.081*sy*100-hemAbs;
  return {w,sy,waistY,waistHeight,waistEase,hipEase,waistCirc,hipCirc,hipDrop,
    forkDrop,ankleOffset,stack,hemY,hemAbs,cutLength,sideTakeup,
    thighCirc:m.thigh*.02,hemCirc:m.hem*.02};
}
