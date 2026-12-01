// A lower garment that arrives as its own finished mesh (an owner-supplied GLB).
//
// The photographed pairs in photo-denim.mjs are cut by this studio's pattern and only
// borrow a surface from the file. This pair is the other way round: the owner built
// the cloth itself, so the file IS the garment. Nothing here cuts or re-sections it —
// it is scaled onto the wearer from the size tape, draped over their own sections,
// and every frame it is carried by the leg it hangs on.
//
// What that costs: only the tape's waist and length are honoured. A size that differs
// in width changes the whole tube, not one panel, so the silhouette keeps the file's
// own proportions. There is no cloth solver and no secondary motion, because the shell
// has no rest pattern to fold from.
import { pantsFit } from './pants-fit.mjs?v=2026-12-01gender1';
import { loadGarmentAsset, peekGarment } from './photo-denim.mjs?v=2026-11-29wide';

// The ids whose garment is a finished mesh rather than a photograph on a pattern.
const OWN_MESH = new Set(['wide-trousers']);

export function hasOwnMeshPants(pants) {
  return Boolean(pants && OWN_MESH.has(String(pants.id)));
}
export const loadOwnMeshPants = id => loadGarmentAsset(id);
export const peekOwnMeshPants = id => peekGarment(id);

const clamp = (x, low, high) => Math.min(high, Math.max(low, x));
const smoothstep = (a, b, x) => {
  const k = clamp((x - a) / (b - a), 0, 1);
  return k * k * (3 - 2 * k);
};

// Perimeter of the closed ring these points trace around their own centre: a waist
// opening is a rounded rectangle, not an ellipse, and its tape is what the band has
// to match.
function ringPerimeter(points) {
  if (points.length < 8) return 0;
  let cx = 0, cz = 0;
  for (const p of points) { cx += p[0]; cz += p[1]; }
  cx /= points.length; cz /= points.length;
  const sorted = points.slice().sort((a, b) =>
    Math.atan2(a[1] - cz, a[0] - cx) - Math.atan2(b[1] - cz, b[0] - cx));
  let length = 0;
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i], b = sorted[(i + 1) % sorted.length];
    length += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return length;
}

// What the fit reads off the file itself: how tall it is, how big its waist opening is,
// where that opening sits in Z, and its surface sampled by height and angle.
function measureShell(geometry) {
  const position = geometry.attributes.position;
  const count = position.count;
  let minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < count; i++) {
    const y = position.getY(i);
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const span = maxY - minY || 1;
  const band = span * 0.03;
  const ring = [];
  for (let i = 0; i < count; i++) {
    if (position.getY(i) >= maxY - band) ring.push([position.getX(i), position.getZ(i)]);
  }
  let cz = 0;
  for (const p of ring) cz += p[1];
  cz = ring.length ? cz / ring.length : 0;
  const samples = [];
  for (let i = 0; i < count; i += 3) samples.push([position.getX(i), position.getZ(i), position.getY(i)]);
  return { minY, maxY, cz, span, samples, waistPerimeter: ringPerimeter(ring) };
}

// The widest radius the shell reaches at an angle within one height band.
function radiusByAngle(points, cz) {
  const buckets = new Map();
  for (const [x, z] of points) {
    const bucket = Math.round(Math.atan2(x, z - cz) / (Math.PI / 36));
    const r = Math.hypot(x, z - cz);
    if (r > (buckets.get(bucket) || 0)) buckets.set(bucket, r);
  }
  return buckets;
}

// How much the shell has to grow so the wearer's sections stay inside it at the band and
// the seat. A tube narrower than the hips cuts them open at the sides, which is the one
// thing a worn garment may not do.
function coverSection(fit, source, bandY, height, rimDrop) {
  const w = fit.w;
  const clearance = 0.012;
  let need = 0;
  // Only the band and the seat are compared radius to radius: lower down the shell
  // splits into two legs (and a crotch notch between them), where a radius from the
  // section centre stops meaning "cloth around the body".
  const bottom = bandY - 0.16;
  for (let step = 0; step <= 10; step++) {
    const y = bandY - (bandY - bottom) * step / 10;
    const sourceY = source.maxY - rimDrop - (bandY - y) / height;
    const bandPoints = source.samples.filter(([, , sy]) => Math.abs(sy - sourceY) < 0.012);
    if (!bandPoints.length) continue;
    const scale = w.widthAt ? w.widthAt(y) : 1;
    for (const [bucket, r] of radiusByAngle(bandPoints, source.cz)) {
      if (r < 0.04) continue;
      const bodyR = w.radialAt(y, bucket * (Math.PI / 36));
      need = Math.max(need, (bodyR * scale + clearance) / r);
    }
  }
  return need;
}

function shellMaterial(T, source) {
  // The export carries one flat colour and no maps. Keep that colour, give it the
  // studio's cloth response so it does not read as plastic, and leave it double sided
  // so an open hem is not a hole.
  const color = source && source.color ? source.color.clone() : new T.Color('#4c5e6e');
  const material = new T.MeshPhysicalMaterial({
    color, roughness: 0.94, metalness: 0, side: T.DoubleSide,
    sheen: 0.24, sheenRoughness: 0.86, sheenColor: new T.Color('#cfd7df')
  });
  material.name = 'wide-trouser-slate';
  return material;
}

export function makeAssetPants(T, group, body, asset, opts) {
  const piece = asset && asset.parts && asset.parts[0];
  if (!piece) return null;
  const fit = pantsFit(opts.pants.measurements, opts.model || body.model, opts.person);
  const source = measureShell(piece.geometry);
  const sourceHeight = source.maxY - source.minY;
  if (!(sourceHeight > 0.2) || !(source.waistPerimeter > 0.2)) return null;

  // Height: this file is cut with a deep rise, so its band is worn at the waist and held
  // there — the same line every avatar wears it from, so the same size hangs the same
  // outseam on both. The tape's length is what the shell is stretched to; only the floor
  // can take anything out of it.
  const bandY = fit.waistY;
  const sy = fit.sy || 1;
  // The band's folded top edge stands above the band itself, so it is placed at the
  // fitted waist and the length is stretched to keep the hem where the tape puts it.
  const rimDrop = Math.min(0.032, sourceHeight * 0.031);
  const hemTarget = Math.max(bandY - fit.cutLength / sy, 0.012 / sy);
  const targetHeight = Math.max(0.35, bandY - hemTarget);
  const height = targetHeight / Math.max(0.2, sourceHeight - rimDrop);
  // Width: the tape's circumference is the anchor; when the wearer asks for more, the
  // shell grows until they are inside it. Depth follows the width so the file keeps its
  // own proportion.
  const tapeWidth = clamp(fit.waistCirc / source.waistPerimeter, 0.7, 1.3);
  const width = clamp(Math.max(tapeWidth, coverSection(fit, source, bandY, height, rimDrop)), 0.7, 1.5);

  const legs = body.legs || [];
  const hipA = legs[0] && legs[0].a, hipB = legs[2] && legs[2].a;
  const hipZ = fit.w.base.bodyAt(bandY).cz;
  const hipY = hipA && hipB ? (hipA.y + hipB.y) * 0.5 : bandY - 0.12;

  const geometry = piece.geometry.clone();
  const position = geometry.attributes.position;
  const count = position.count;
  for (let i = 0; i < count; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
    position.setXYZ(i, x * width, bandY - (source.maxY - y - rimDrop) * height, (z - source.cz) * width + hipZ);
  }
  // Drape the band and the seat over the wearer: a waistband that dips in across the
  // belly would otherwise let the body show through its top edge. Every vertex that
  // would sit inside the body is lifted onto it; below the seat the cloth keeps its own
  // shape and nothing is ever pulled inward.
  const w = fit.w;
  const clearance = 0.010;
  const drapeBottom = Math.max(bandY - 0.22, hemTarget + 0.15);
  for (let i = 0; i < count; i++) {
    const y = position.getY(i);
    if (y < drapeBottom) continue;
    const section = w.base.bodyAt(y);
    const dx = position.getX(i), dz = position.getZ(i) - section.cz;
    const r = Math.hypot(dx, dz);
    if (r < 1e-4) continue;
    const bodyR = w.radialAt(y, Math.atan2(dx, dz)) * (w.widthAt ? w.widthAt(y) : 1);
    // A surface folded deep inside the section radius is the crotch bridge or the
    // inside of a pleat, not the outside of the cloth: lifting those would push a
    // bulge out between the legs instead of holding the band off the body.
    if (r < bodyR * 0.62) continue;
    const need = bodyR + clearance;
    if (r < need) {
      const grow = need / r;
      position.setXYZ(i, dx * grow, y, section.cz + dz * grow);
    }
  }
  position.needsUpdate = true;
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();

  const rest = position.array.slice();
  const normal = geometry.attributes.normal;
  const restNormal = normal ? normal.array.slice() : null;

  // Bind every vertex to the pelvis, the thigh and the shin it hangs on. Above the hip
  // joint the cloth rides the pelvis; from there down it belongs to one leg, handed over
  // to the shin through the knee.
  const kneeY = legs[1] && legs[3] ? (legs[1].b.y + legs[3].b.y) * 0.5 : hipY - 0.44;
  const pelvisWeight = new Float32Array(count);
  const shinWeight = new Float32Array(count);
  const side = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    const y = rest[i * 3 + 1];
    pelvisWeight[i] = smoothstep(hipY - 0.11, hipY + 0.03, y);
    shinWeight[i] = 1 - smoothstep(kneeY - 0.30, kneeY + 0.02, y);
    side[i] = rest[i * 3] < 0 ? 0 : 1;
  }

  const restAnchors = legs.map(leg => ({ a: leg.a.clone(), b: leg.b.clone() }));
  const restAxis = hipA && hipB ? Math.atan2(hipB.z - hipA.z, hipB.x - hipA.x) : 0;
  // The rest pivot of the pelvis is the rest hip joint of the rig, not the cloth's own Z
  // offset: the live pivot comes from the bones, so both have to be the same frame or
  // the first frame drags the whole garment by the difference.
  const restHip = hipA && hipB
    ? { x: (hipA.x + hipB.x) * 0.5, y: (hipA.y + hipB.y) * 0.5, z: (hipA.z + hipB.z) * 0.5 }
    : { x: 0, y: hipY, z: hipZ };

  const mesh = new T.Mesh(geometry, shellMaterial(T, piece.material));
  mesh.name = 'Owner mesh trousers';
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.userData.garmentPart = 'lower';
  mesh.userData.fit = { width, height, rimDrop, bandY, waistPerim: source.waistPerimeter };
  group.add(mesh);

  const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  // A rotation carrying one bone direction onto its current direction.
  function align(restHead, restTail, head, tail) {
    const ux = restTail.x - restHead.x, uy = restTail.y - restHead.y, uz = restTail.z - restHead.z;
    const vx = tail.x - head.x, vy = tail.y - head.y, vz = tail.z - head.z;
    const ul = Math.hypot(ux, uy, uz) || 1, vl = Math.hypot(vx, vy, vz) || 1;
    const ax = ux / ul, ay = uy / ul, az = uz / ul;
    const bx = vx / vl, by = vy / vl, bz = vz / vl;
    const cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx;
    const dot = clamp(ax * bx + ay * by + az * bz, -1, 1);
    const s = Math.hypot(cx, cy, cz);
    if (s < 1e-6) {
      if (dot > 0) return identity;
      // Half turn: turn about any axis perpendicular to the bone.
      const px = Math.abs(ax) < 0.9 ? 1 : 0, py = px ? 0 : 1;
      let qx = -az * py, qy = az * px - ax * 0, qz = ax * py - ay * px;
      const ql = Math.hypot(qx, qy, qz) || 1;
      qx /= ql; qy /= ql; qz /= ql;
      return [2 * qx * qx - 1, 2 * qx * qy, 2 * qx * qz,
              2 * qy * qx, 2 * qy * qy - 1, 2 * qy * qz,
              2 * qz * qx, 2 * qz * qy, 2 * qz * qz - 1];
    }
    const angle = Math.atan2(s, dot);
    const kx = cx / s, ky = cy / s, kz = cz / s;
    const c = Math.cos(angle), sn = Math.sin(angle), t = 1 - c;
    return [
      c + kx * kx * t, kx * ky * t - kz * sn, kx * kz * t + ky * sn,
      ky * kx * t + kz * sn, c + ky * ky * t, ky * kz * t - kx * sn,
      kz * kx * t - ky * sn, kz * ky * t + kx * sn, c + kz * kz * t
    ];
  }

  const pelvisRest = { x: restHip.x, y: restHip.y, z: restHip.z };
  const pelvisNow = { x: restHip.x, y: restHip.y, z: restHip.z };
  const pelvisTurn = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const thighMatrix = [identity, identity];
  const shinMatrix = [identity, identity];
  const legRest = [0, 1].map(i => {
    const upper = restAnchors[2 * i], lower = restAnchors[2 * i + 1];
    return upper && lower ? { hip: upper.a, knee: lower.a } : null;
  });

  function readBones() {
    const a = legs[0] && legs[0].a, b = legs[2] && legs[2].a;
    if (a && b) {
      pelvisNow.x = (a.x + b.x) * 0.5;
      pelvisNow.y = (a.y + b.y) * 0.5;
      pelvisNow.z = (a.z + b.z) * 0.5;
      const turn = Math.atan2(b.z - a.z, b.x - a.x) - restAxis;
      const c = Math.cos(turn), sn = Math.sin(turn);
      pelvisTurn[0] = c; pelvisTurn[2] = -sn; pelvisTurn[6] = sn; pelvisTurn[8] = c;
    }
    for (let i = 0; i < 2; i++) {
      const upper = legs[2 * i], lower = legs[2 * i + 1];
      const restUpper = restAnchors[2 * i], restLower = restAnchors[2 * i + 1];
      if (!upper || !lower) continue;
      thighMatrix[i] = align(restUpper.a, restUpper.b, upper.a, upper.b);
      shinMatrix[i] = align(restLower.a, restLower.b, lower.a, lower.b);
    }
  }

  const live = new Float32Array(rest.length);
  const liveNormal = restNormal ? new Float32Array(restNormal.length) : null;
  let hemLow = 0, hemSpeed = 0, previousHem = 0;

  function pose(phase, opt, dt) {
    readBones();
    const Pm = pelvisTurn, Pr = pelvisRest, Pn = pelvisNow;
    for (let i = 0; i < count; i++) {
      const q = i * 3;
      const x = rest[q], y = rest[q + 1], z = rest[q + 2];
      const wp = pelvisWeight[i], ws = shinWeight[i], wt = Math.max(0, 1 - wp - ws);
      const s = side[i];
      const lr = legRest[s];
      const upper = legs[2 * s], lower = legs[2 * s + 1];

      let dx = x - Pr.x, dy = y - Pr.y, dz = z - Pr.z;
      let px = Pm[0] * dx + Pm[1] * dy + Pm[2] * dz + Pn.x;
      let py = Pm[3] * dx + Pm[4] * dy + Pm[5] * dz + Pn.y;
      let pz = Pm[6] * dx + Pm[7] * dy + Pm[8] * dz + Pn.z;

      let tx = px, ty = py, tz = pz;
      const Tm = thighMatrix[s];
      if (lr && upper) {
        dx = x - lr.hip.x; dy = y - lr.hip.y; dz = z - lr.hip.z;
        tx = Tm[0] * dx + Tm[1] * dy + Tm[2] * dz + upper.a.x;
        ty = Tm[3] * dx + Tm[4] * dy + Tm[5] * dz + upper.a.y;
        tz = Tm[6] * dx + Tm[7] * dy + Tm[8] * dz + upper.a.z;
      }
      let sx = tx, sy = ty, sz = tz;
      const Sm = shinMatrix[s];
      if (lr && lower) {
        dx = x - lr.knee.x; dy = y - lr.knee.y; dz = z - lr.knee.z;
        sx = Sm[0] * dx + Sm[1] * dy + Sm[2] * dz + lower.a.x;
        sy = Sm[3] * dx + Sm[4] * dy + Sm[5] * dz + lower.a.y;
        sz = Sm[6] * dx + Sm[7] * dy + Sm[8] * dz + lower.a.z;
      }
      live[q] = px * wp + tx * wt + sx * ws;
      let fy = py * wp + ty * wt + sy * ws;
      // The floor. A swinging hem can dip below the stage, so everything under the
      // lowest pant leg is compressed onto the boards instead of sinking through them.
      if (fy < 0.012) fy = 0.012 - (0.012 - fy) * 0.2;
      live[q + 1] = fy;
      live[q + 2] = pz * wp + tz * wt + sz * ws;

      if (liveNormal) {
        const n0 = restNormal[q], n1 = restNormal[q + 1], n2 = restNormal[q + 2];
        const A = Pm, B = lr && upper ? Tm : Pm, C = lr && lower ? Sm : B;
        let mx = wp * (A[0] * n0 + A[1] * n1 + A[2] * n2) + wt * (B[0] * n0 + B[1] * n1 + B[2] * n2) + ws * (C[0] * n0 + C[1] * n1 + C[2] * n2);
        let my = wp * (A[3] * n0 + A[4] * n1 + A[5] * n2) + wt * (B[3] * n0 + B[4] * n1 + B[5] * n2) + ws * (C[3] * n0 + C[4] * n1 + C[5] * n2);
        let mz = wp * (A[6] * n0 + A[7] * n1 + A[8] * n2) + wt * (B[6] * n0 + B[7] * n1 + B[8] * n2) + ws * (C[6] * n0 + C[7] * n1 + C[8] * n2);
        const l = Math.hypot(mx, my, mz) || 1;
        liveNormal[q] = mx / l; liveNormal[q + 1] = my / l; liveNormal[q + 2] = mz / l;
      }
    }
    position.array.set(live);
    position.needsUpdate = true;
    if (liveNormal && normal) { normal.array.set(liveNormal); normal.needsUpdate = true; }
    geometry.computeBoundingSphere();
    let low = Infinity;
    for (let i = 1; i < live.length; i += 3) if (live[i] < low) low = live[i];
    const hem = Number.isFinite(low) ? low : 0;
    if (dt > 0) hemSpeed = (hem - previousHem) / dt;
    previousHem = hem;
    hemLow = hem;
  }

  function dispose() {
    mesh.removeFromParent();
    geometry.dispose();
    mesh.material.dispose();
  }

  return {
    pose,
    reset() { previousHem = 0; hemSpeed = 0; },
    dispose,
    vertices: count,
    parts: [{ mesh, rest }],
    landmarks: { waistY: bandY, hemY: hemTarget, length: fit.cutLength, width, height },
    get secondary() { return { hem: hemLow, hemSpeed, kneeDisplacement: 0, peak: 0, crease: 0, knee: 0, profile: 'owner-mesh' }; },
    get probe() { return null; }
  };
}
