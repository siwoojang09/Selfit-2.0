// Cross-sections measured on the unscaled medium-gray GLB. A flat width is
// half the perimeter of the garment at that station (one leg below the fork).
const original = {
  waist: { y: 1.101956, flat: 42.645 },
  hip: { y: .900, flat: 54.42 },
  fork: .749445,
  thigh: { y: .695, flat: 35.24 },
  hem: { y: .078261, flat: 33.86 }
};

function smooth(a, b, value) {
  const t = Math.max(0, Math.min(1, (value - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

export function gradeSlacks(measurements, fit, hemTarget) {
  const {waist, hip, fork, thigh, hem} = original;
  const waistScale = measurements.waist / waist.flat;
  const hipScale = measurements.hip / hip.flat;
  const thighScale = measurements.thigh / thigh.flat;
  const hemScale = measurements.hem / hem.flat;
  const centers = {waist: .021, hip: -.003, thigh: -.006, hem: .007};
  const bodyCenter = fit.w.base.bodyAt(fit.waistY).cz;
  const excess = Math.max(0, fit.cutLength - (fit.waistY - hemTarget) * fit.sy);
  const gatherLength = Math.max(.30, excess * 2.6);

  function section(x, y, z) {
    const seat = smooth(waist.y - .039, hip.y, y);
    const seatScale = waistScale + seat * (hipScale - waistScale);
    const seatCenter = centers.waist + seat * (centers.hip - centers.waist);
    const leg = smooth(fork, thigh.y, y);
    const taper = smooth(thigh.y, hem.y, y);
    const legScale = thighScale + taper * (hemScale - thighScale);
    const scale = seatScale + leg * (legScale - seatScale);
    // Hold the inside of the thigh near the inseam and the hem around the ankle.
    const anchor = Math.sign(x) * .112 * taper * leg;
    const legCenter = centers.thigh + taper * (centers.hem - centers.thigh);
    const center = seatCenter + leg * (legCenter - seatCenter);
    const aboveFork = (waist.y - y) / (waist.y - fork);
    const belowFork = (fork - y) / (fork - hem.y);
    const drop = y >= fork ? aboveFork * fit.forkDrop : fit.forkDrop + belowFork * (fit.cutLength - fit.forkDrop);
    const gather = excess * smooth(fit.cutLength - gatherLength, fit.cutLength, drop);
    return {
      x: anchor + (x - anchor) * scale,
      y: fit.waistY - (drop - gather) / fit.sy,
      z: bodyCenter + center - centers.waist + (z - center) * scale,
      scale
    };
  }

  return geometry => {
    const {position, normal, tangent} = geometry.attributes;
    const epsilon = .0001;
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
      const p = section(x, y, z), before = section(x, y - epsilon, z), after = section(x, y + epsilon, z);
      const dx = (after.x - before.x) / (2 * epsilon);
      const dy = (after.y - before.y) / (2 * epsilon);
      const dz = (after.z - before.z) / (2 * epsilon);
      position.setXYZ(i, p.x, p.y, p.z);

      // Preserve the authored shading and normal map across UV seams.
      if (normal) {
        const nx = normal.getX(i) / p.scale;
        const nz = normal.getZ(i) / p.scale;
        const ny = (normal.getY(i) - dx * nx - dz * nz) / dy;
        const length = Math.hypot(nx, ny, nz) || 1;
        normal.setXYZ(i, nx / length, ny / length, nz / length);
      }
      if (tangent) {
        const ty = tangent.getY(i);
        const tx = tangent.getX(i) * p.scale + ty * dx;
        const tz = tangent.getZ(i) * p.scale + ty * dz;
        const length = Math.hypot(tx, ty * dy, tz) || 1;
        tangent.setXYZW(i, tx / length, ty * dy / length, tz / length, tangent.getW(i));
      }
    }
  };
}
