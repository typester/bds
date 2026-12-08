import * as THREE from "three";

// The game puts a cart driver's hands on the handles with FinalIK, a paid package the public repository leaves out.
// This is a plain two-bone solve instead: the upper arm turns so the elbow lands where both bones' lengths reach the
// target, on the side the clip already bends it to, then the forearm turns the hand onto the target.

const shoulder = new THREE.Vector3();
const elbow = new THREE.Vector3();
const wrist = new THREE.Vector3();
const toTarget = new THREE.Vector3();
const side = new THREE.Vector3();
const goal = new THREE.Vector3();
const from = new THREE.Vector3();
const to = new THREE.Vector3();
const delta = new THREE.Quaternion();
const world = new THREE.Quaternion();
const parentWorld = new THREE.Quaternion();

/** Turns a bone, in the world's frame, by the rotation that takes direction `a` to `b`. */
function turn(bone: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3) {
  if (a.lengthSq() < 1e-12 || b.lengthSq() < 1e-12) return;
  delta.setFromUnitVectors(a.normalize(), b.normalize());
  bone.getWorldQuaternion(world);
  bone.parent!.getWorldQuaternion(parentWorld);
  bone.quaternion.copy(parentWorld.invert().multiply(delta.multiply(world)));
  bone.updateMatrixWorld(true);
}

export function reach(upper: THREE.Object3D, lower: THREE.Object3D, hand: THREE.Object3D, target: THREE.Vector3) {
  upper.getWorldPosition(shoulder);
  lower.getWorldPosition(elbow);
  hand.getWorldPosition(wrist);
  const l1 = shoulder.distanceTo(elbow);
  const l2 = elbow.distanceTo(wrist);
  toTarget.copy(target).sub(shoulder);
  const d = THREE.MathUtils.clamp(toTarget.length(), Math.abs(l1 - l2) + 1e-6, l1 + l2 - 1e-6);
  toTarget.normalize();
  side.copy(elbow).sub(shoulder);
  side.addScaledVector(toTarget, -side.dot(toTarget));
  if (side.lengthSq() < 1e-12) side.set(0, -1, 0).addScaledVector(toTarget, toTarget.y);
  side.normalize();
  const cos = (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d);
  const sin = Math.sqrt(Math.max(0, 1 - cos * cos));
  goal.copy(shoulder).addScaledVector(toTarget, cos * l1).addScaledVector(side, sin * l1);
  turn(upper, from.copy(elbow).sub(shoulder), to.copy(goal).sub(shoulder));
  lower.getWorldPosition(elbow);
  hand.getWorldPosition(wrist);
  turn(lower, from.copy(wrist).sub(elbow), to.copy(target).sub(elbow));
}
