import * as THREE from "three";
import { describe, expect, it } from "vitest";
import type { MountSpring } from "@/lib/repo";
import { SpringBone } from "@/render/springBone";

// The goats' ear settings, as scripts/mounts-client.json has them.
const GOAT: MountSpring = {
  roots: ["Ear0"],
  updateRate: 30,
  updateMode: 3,
  damping: 0.5,
  elasticity: 0.3,
  stiffness: 0.6,
  inert: 0.7,
  friction: 1,
  radius: 0.1,
  endLength: 0,
  blendWeight: 1,
  endOffset: [0, 0, 0],
  gravity: [0, 0, 0],
  force: [0, 0, 0],
};
const LINK = 0.03;
const LINKS = 5;
// The stage's running goat: 22 game metres a second at a 3.5th of the game's size.
const SPEED = 22 / 3.5;

interface Internals {
  particles: { bone: THREE.Object3D; parent: number; position: THREE.Vector3; initialPosition: THREE.Vector3 }[];
}

/** An ear: a chain of bones hanging down from an owner, with FBXLoader's nested same-name copy under the first. */
function ear() {
  const owner = new THREE.Group();
  const bones: THREE.Bone[] = [];
  let parent: THREE.Object3D = owner;
  for (let i = 0; i <= LINKS; i++) {
    const bone = new THREE.Bone();
    bone.name = `Ear${i}`;
    if (i > 0) bone.position.set(0, -LINK, 0.2 * LINK);
    parent.add(bone);
    bones.push(bone);
    parent = bone;
  }
  const copy = new THREE.Bone();
  copy.name = "Ear0";
  bones[0].add(copy);
  owner.updateMatrixWorld(true);
  const spring = new SpringBone(owner, [bones[0]], GOAT);
  const travelled = new THREE.Vector3();
  const step = (dt: number, speed: number) => {
    spring.restore();
    owner.updateMatrixWorld(true);
    travelled.z += speed * dt;
    spring.update(dt, travelled);
  };
  const tip = () => bones[LINKS].getWorldPosition(new THREE.Vector3()).sub(bones[0].getWorldPosition(new THREE.Vector3()));
  return { bones, spring, travelled, step, tip };
}

describe("SpringBone", () => {
  it("leaves a chain that does not move in its rest pose", () => {
    const { bones, step } = ear();
    const rest = bones.map((b) => b.quaternion.clone());
    for (let i = 0; i < 120; i++) step(1 / 60, 0);
    bones.forEach((b, i) => expect(b.quaternion.angleTo(rest[i])).toBeLessThan(1e-6));
  });

  it.each([60, 120])("trails a running chain steadily at %i frames a second", (hz) => {
    const { step, tip } = ear();
    const atRest = tip();
    for (let i = 0; i < hz * 2; i++) step(1 / hz, SPEED);
    let previous = tip();
    let largest = 0;
    for (let i = 0; i < hz / 2; i++) {
      step(1 / hz, SPEED);
      largest = Math.max(largest, tip().distanceTo(previous));
      previous = tip();
    }
    expect(largest).toBeLessThan(0.01 * LINK * LINKS);
    expect(previous.z).toBeLessThan(atRest.z - LINK);
  });

  it("turns each bone to point at its child's particle and puts the child on it", () => {
    const { spring, travelled, step } = ear();
    for (let i = 0; i < 30; i++) step(1 / 120, SPEED);
    const { particles } = spring as unknown as Internals;
    for (const p of particles) {
      if (p.parent < 0) continue;
      const parent = particles[p.parent];
      const pointing = p.initialPosition.clone().applyQuaternion(parent.bone.getWorldQuaternion(new THREE.Quaternion()));
      const wanted = p.position.clone().sub(parent.position);
      expect(pointing.angleTo(wanted)).toBeLessThan(1e-6);
      expect(p.bone.getWorldPosition(new THREE.Vector3()).add(travelled).distanceTo(p.position)).toBeLessThan(1e-9);
    }
  });
});
