// collision.js — Collision Detection for Bullets & Walls

// Define game map AABBs (axis-aligned bounding boxes) for walls and obstacles
const MAP_AABBS = [
  // Boundary walls
  { minX: -50, maxX: 50, minY: 0, maxY: 20, minZ: -51, maxZ: -49 }, // North wall
  { minX: -50, maxX: 50, minY: 0, maxY: 20, minZ: 49, maxZ: 51 },   // South wall
  { minX: 49, maxX: 51, minY: 0, maxY: 20, minZ: -50, maxZ: 50 },   // East wall
  { minX: -51, maxX: -49, minY: 0, maxY: 20, minZ: -50, maxZ: 50 }, // West wall

  // Covers
  { minX: -7, maxX: 7, minY: 0, maxY: 4, minZ: -1.25, maxZ: 1.25 }, // Center cover
  { minX: 4.75, maxX: 7.25, minY: 0, maxY: 4, minZ: 0, maxZ: 8 },   // Cover 2
  { minX: -7.25, maxX: -4.75, minY: 0, maxY: 4, minZ: -8, maxZ: 0 }, // Cover 3

  // Crates
  { minX: 6.5, maxX: 9.5, minY: 0, maxY: 2, minZ: 16.5, maxZ: 19.5 },   // Crate 1 bottom
  { minX: 6.5, maxX: 9.5, minY: 2, maxY: 4, minZ: 16.5, maxZ: 19.5 },   // Crate 1 top
  { minX: -9.5, maxX: -6.5, minY: 0, maxY: 2, minZ: 20.5, maxZ: 23.5 }, // Crate 2
  { minX: -17, maxX: -13, minY: 0, maxY: 2, minZ: 13, maxZ: 15 },       // Crate 3
  { minX: 13, maxX: 17, minY: 0, maxY: 2, minZ: 13, maxZ: 15 },        // Crate 4
  { minX: -9.5, maxX: -6.5, minY: 0, maxY: 2, minZ: -19.5, maxZ: -16.5 }, // Crate 5 bottom
  { minX: -9.5, maxX: -6.5, minY: 2, maxY: 4, minZ: -19.5, maxZ: -16.5 }, // Crate 5 top
];

function subtractVectors(a, b) {
  return {
    x: a.x - b.x,
    y: a.y - b.y,
    z: a.z - b.z,
  };
}

function isPointInsideAABB(point, aabb, margin = 0) {
  return (
    point.x >= aabb.minX - margin && point.x <= aabb.maxX + margin &&
    point.y >= aabb.minY - margin && point.y <= aabb.maxY + margin &&
    point.z >= aabb.minZ - margin && point.z <= aabb.maxZ + margin
  );
}

function lineSegmentIntersectsAABB(start, end, aabb) {
  const dir = subtractVectors(end, start);
  let tmin = 0;
  let tmax = 1;

  for (let axis = 0; axis < 3; axis++) {
    const pos = axis === 0 ? start.x : axis === 1 ? start.y : start.z;
    const d = axis === 0 ? dir.x : axis === 1 ? dir.y : dir.z;
    const min = axis === 0 ? aabb.minX : axis === 1 ? aabb.minY : aabb.minZ;
    const max = axis === 0 ? aabb.maxX : axis === 1 ? aabb.maxY : aabb.maxZ;

    if (Math.abs(d) < 1e-8) {
      if (pos < min || pos > max) {
        return { hit: false };
      }
    } else {
      const t1 = (min - pos) / d;
      const t2 = (max - pos) / d;
      const tnear = Math.min(t1, t2);
      const tfar = Math.max(t1, t2);
      tmin = Math.max(tmin, tnear);
      tmax = Math.min(tmax, tfar);
      if (tmin > tmax) {
        return { hit: false };
      }
    }
  }

  if (tmin <= tmax) {
    return {
      hit: true,
      intersection: {
        x: start.x + dir.x * tmin,
        y: start.y + dir.y * tmin,
        z: start.z + dir.z * tmin,
      },
    };
  }

  return { hit: false };
}

class BulletCollisionSystem {
  constructor() {
    this.aabbs = MAP_AABBS;
  }

  checkBulletWallCollision(startPos, endPos) {
    for (const aabb of this.aabbs) {
      const result = lineSegmentIntersectsAABB(startPos, endPos, aabb);
      if (result.hit) return result;
    }
    return { hit: false };
  }

  isBulletBlocked(startPos, endPos) {
    return this.checkBulletWallCollision(startPos, endPos);
  }

  getAABBs() {
    return MAP_AABBS;
  }

  getWalls() {
    return this.getAABBs();
  }

  getSafeSpawnPosition(radius = 5) {
    const maxAttempts = 1000;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const x = Math.random() * 90 - 45;
      const z = Math.random() * 90 - 45;
      const y = 1.7;
      const point = { x, y, z };
      const blocked = this.aabbs.some(aabb => isPointInsideAABB(point, aabb, radius));
      if (!blocked) {
        return point;
      }
    }
    return { x: 0, y: 1.7, z: 0 };
  }

  isInBounds(x, z) {
    return x >= -50 && x <= 50 && z >= -50 && z <= 50;
  }
}

if (typeof module !== 'undefined' && typeof module.exports !== 'undefined') {
  module.exports = { BulletCollisionSystem };
}
