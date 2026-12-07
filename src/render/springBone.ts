import * as THREE from "three";
import type { MountSpring } from "@/lib/repo";

// A port of the game's SpringBone (GameSystems/Animations/SpringBone/SpringBone.cs), which stands in for the
// DynamicBone the build uses on the goats' ears: each bone below a root is a Verlet particle pulled back towards its
// animated pose, kept at its bone's length, and the bones are then aimed at the particles. Colliders are left out:
// no mount has any.

interface Particle {
  bone: THREE.Object3D | null;
  parent: number;
  childCount: number;
  position: THREE.Vector3;
  previous: THREE.Vector3;
  animated: THREE.Vector3;
  endLocalOffset: THREE.Vector3;
  initialPosition: THREE.Vector3;
  initialQuaternion: THREE.Quaternion;
  length: number;
}

const MAX_STEPS_PER_FRAME = 3;
const v1 = new THREE.Vector3();
const v2 = new THREE.Vector3();
const v3 = new THREE.Vector3();
const q1 = new THREE.Quaternion();
const q2 = new THREE.Quaternion();

export class SpringBone {
  private readonly particles: Particle[] = [];
  private readonly gravity: THREE.Vector3;
  private readonly force: THREE.Vector3;
  private readonly endOffset: THREE.Vector3;
  private readonly lastOffset = new THREE.Vector3();
  private readonly objectMove = new THREE.Vector3();
  private time = 0;

  /** `roots` are the outermost copies of the chain's first bones; `owner` is what the chains move with. */
  constructor(
    private readonly owner: THREE.Object3D,
    roots: THREE.Object3D[],
    private readonly s: MountSpring,
  ) {
    this.gravity = new THREE.Vector3().fromArray(s.gravity);
    this.force = new THREE.Vector3().fromArray(s.force);
    this.endOffset = new THREE.Vector3().fromArray(s.endOffset);
    for (const root of roots) this.addChain(root, -1);
    owner.updateMatrixWorld(true);
    this.readAnimatedPose(this.lastOffset);
    for (const p of this.particles) {
      p.position.copy(p.animated);
      p.previous.copy(p.animated);
    }
  }

  private addChain(bone: THREE.Object3D, parent: number) {
    const index = this.particles.length;
    this.particles.push({
      bone,
      parent,
      childCount: 0,
      position: new THREE.Vector3(),
      previous: new THREE.Vector3(),
      animated: new THREE.Vector3(),
      endLocalOffset: new THREE.Vector3(),
      initialPosition: bone.position.clone(),
      initialQuaternion: bone.quaternion.clone(),
      length: 0,
    });
    if (parent >= 0) this.particles[parent].childCount++;
    let hasChild = false;
    for (const child of bone.children) {
      // FBXLoader nests a copy of a shared bone under it, with the same name and no offset: not a link of the chain.
      if (!(child as THREE.Bone).isBone || child.name === bone.name) continue;
      hasChild = true;
      this.addChain(child, index);
    }
    if (!hasChild && (this.s.endLength > 0 || this.endOffset.lengthSq() > 0)) {
      const end: Particle = {
        bone: null,
        parent: index,
        childCount: 0,
        position: new THREE.Vector3(),
        previous: new THREE.Vector3(),
        animated: new THREE.Vector3(),
        endLocalOffset: new THREE.Vector3(),
        initialPosition: new THREE.Vector3(),
        initialQuaternion: new THREE.Quaternion(),
        length: 0,
      };
      if (this.s.endLength > 0 && parent >= 0) {
        const parentBone = this.particles[parent].bone!;
        const here = bone.getWorldPosition(v1);
        const beyond = v2.copy(here).multiplyScalar(2).sub(parentBone.getWorldPosition(v3));
        end.endLocalOffset.copy(bone.worldToLocal(beyond)).multiplyScalar(this.s.endLength);
      } else {
        end.endLocalOffset.copy(this.endOffset);
      }
      this.particles.push(end);
      this.particles[index].childCount++;
    }
  }

  /** Before the clips play: bones they leave alone go back to their rest, so the rotations set here never pile up. */
  restore() {
    for (const p of this.particles) {
      if (!p.bone) continue;
      p.bone.position.copy(p.initialPosition);
      p.bone.quaternion.copy(p.initialQuaternion);
    }
  }

  /**
   * After the clips, with the owner's world matrices current. `travelled` is how far the owner would have moved in the
   * world (the stage runs in place), so a running mount's ears trail as they do in the game.
   */
  update(dt: number, travelled: THREE.Vector3) {
    if (this.particles.length === 0 || this.s.blendWeight <= 0) return;
    this.readAnimatedPose(travelled);
    this.objectMove.copy(travelled).sub(this.lastOffset);
    this.lastOffset.copy(travelled);
    const step = 1 / this.s.updateRate;
    this.time += dt;
    let steps = 0;
    while (this.time >= step && steps < MAX_STEPS_PER_FRAME) {
      this.time -= step;
      this.simulate(step, steps === 0);
      steps++;
    }
    if (steps === MAX_STEPS_PER_FRAME) this.time = 0;
    this.applyToBones(travelled);
  }

  private readAnimatedPose(offset: THREE.Vector3) {
    for (const p of this.particles) {
      if (p.bone) p.bone.getWorldPosition(p.animated);
      else this.particles[p.parent].bone!.localToWorld(p.animated.copy(p.endLocalOffset));
      p.animated.add(offset);
      if (p.parent >= 0) p.length = this.particles[p.parent].animated.distanceTo(p.animated);
    }
  }

  private simulate(dt: number, firstStep: boolean) {
    const external = v1.copy(this.gravity).add(this.force).multiplyScalar(dt * dt);
    const inertMove = v2.set(0, 0, 0);
    if (firstStep) inertMove.copy(this.objectMove).multiplyScalar(this.s.inert);

    for (const p of this.particles) {
      if (p.parent < 0) {
        p.previous.copy(p.position);
        p.position.copy(p.animated);
        continue;
      }
      const velocity = v3.copy(p.position).sub(p.previous).multiplyScalar(1 - this.s.damping);
      p.previous.copy(p.position).add(inertMove);
      p.position.add(velocity).add(external).add(inertMove);
    }

    for (const p of this.particles) {
      if (p.parent < 0) continue;
      const parent = this.particles[p.parent];
      const target = new THREE.Vector3().copy(p.animated).sub(parent.animated).add(parent.position);
      p.position.lerp(target, this.s.elasticity);
      if (this.s.stiffness > 0) {
        const maxDrift = p.length * (1 - this.s.stiffness) * 2;
        const drift = new THREE.Vector3().copy(p.position).sub(target);
        if (drift.lengthSq() > maxDrift * maxDrift) p.position.copy(target).add(drift.setLength(maxDrift));
      }
      const fromParent = new THREE.Vector3().copy(p.position).sub(parent.position);
      if (fromParent.lengthSq() > 1e-12) p.position.copy(parent.position).add(fromParent.setLength(p.length));
    }
  }

  private applyToBones(offset: THREE.Vector3) {
    for (const p of this.particles) {
      if (p.parent < 0) continue;
      const parent = this.particles[p.parent];
      if (!parent.bone || parent.childCount !== 1) continue;
      const animatedDirection = new THREE.Vector3().copy(p.animated).sub(parent.animated);
      const parentNow = parent.bone.getWorldPosition(new THREE.Vector3()).add(offset);
      const simulatedDirection = new THREE.Vector3().copy(p.animated).lerp(p.position, this.s.blendWeight).sub(parentNow);
      if (animatedDirection.lengthSq() < 1e-12 || simulatedDirection.lengthSq() < 1e-12) continue;
      // The rotation that turns the animated direction into the simulated one, applied in world space.
      const turn = q1.setFromUnitVectors(animatedDirection.normalize(), simulatedDirection.normalize());
      const world = parent.bone.getWorldQuaternion(q2).premultiply(turn);
      const up = parent.bone.parent ? parent.bone.parent.getWorldQuaternion(new THREE.Quaternion()).invert() : new THREE.Quaternion();
      parent.bone.quaternion.copy(up.multiply(world));
      parent.bone.updateMatrixWorld(true);
    }
  }
}
