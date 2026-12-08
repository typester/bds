import * as THREE from "three";
import type { MountSpring } from "@/lib/repo";

// The goats' ear chains as the game's build moves them: DynamicBone 1.3 in its Default update mode, one step each frame
// scaled by the frame's time, then each bone turned from where it points towards its particle. The public repository's
// stand-in, SpringBone.cs, steps at a fixed rate and turns bones from their animated direction: its chains flicker.
// What the goats leave unset (gravity, force, end bones, colliders) is left out; scripts/mounts.ts refuses a chain
// that sets it.

interface Particle {
  bone: THREE.Object3D;
  parent: number;
  childCount: number;
  position: THREE.Vector3;
  previous: THREE.Vector3;
  animated: THREE.Vector3;
  initialPosition: THREE.Vector3;
  initialQuaternion: THREE.Quaternion;
  length: number;
}

const v1 = new THREE.Vector3();
const v2 = new THREE.Vector3();
const v3 = new THREE.Vector3();
const q1 = new THREE.Quaternion();
const q2 = new THREE.Quaternion();

export class SpringBone {
  private readonly particles: Particle[] = [];
  private readonly lastOffset = new THREE.Vector3();
  private readonly objectMove = new THREE.Vector3();

  /** `roots` are the outermost copies of the chain's first bones; `owner` is what the chains move with. */
  constructor(
    owner: THREE.Object3D,
    roots: THREE.Object3D[],
    private readonly s: MountSpring,
  ) {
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
      initialPosition: bone.position.clone(),
      initialQuaternion: bone.quaternion.clone(),
      length: 0,
    });
    if (parent >= 0) this.particles[parent].childCount++;
    for (const child of bone.children) {
      // FBXLoader nests a copy of a shared bone under it, with the same name and no offset: not a link of the chain.
      if ((child as THREE.Bone).isBone && child.name !== bone.name) this.addChain(child, index);
    }
  }

  /** Before the clips play: bones they leave alone go back to their rest, so the rotations set here never pile up. */
  restore() {
    for (const p of this.particles) {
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
    this.simulate(dt * this.s.updateRate);
    this.applyToBones(travelled);
  }

  private readAnimatedPose(offset: THREE.Vector3) {
    for (const p of this.particles) {
      p.bone.getWorldPosition(p.animated).add(offset);
      if (p.parent >= 0) p.length = this.particles[p.parent].animated.distanceTo(p.animated);
    }
  }

  private simulate(timeVar: number) {
    const inertMove = v1.copy(this.objectMove).multiplyScalar(this.s.inert);
    for (const p of this.particles) {
      if (p.parent < 0) {
        p.previous.copy(p.position);
        p.position.copy(p.animated);
        continue;
      }
      const velocity = v2.copy(p.position).sub(p.previous).multiplyScalar(1 - this.s.damping);
      p.previous.copy(p.position).add(inertMove);
      p.position.add(velocity).add(inertMove);
    }

    const stiffness = THREE.MathUtils.lerp(1, this.s.stiffness, this.s.blendWeight);
    for (const p of this.particles) {
      if (p.parent < 0) continue;
      const parent = this.particles[p.parent];
      const rest = v1.copy(p.animated).sub(parent.animated).add(parent.position);
      p.position.addScaledVector(v2.copy(rest).sub(p.position), this.s.elasticity * timeVar);
      if (stiffness > 0) {
        const away = v2.copy(rest).sub(p.position);
        const distance = away.length();
        const allowed = p.length * (1 - stiffness) * 2;
        if (distance > allowed) p.position.addScaledVector(away, (distance - allowed) / distance);
      }
      const toParent = v2.copy(parent.position).sub(p.position);
      const distance = toParent.length();
      if (distance > 0) p.position.addScaledVector(toParent, (distance - p.length) / distance);
    }
  }

  private applyToBones(offset: THREE.Vector3) {
    for (const p of this.particles) {
      if (p.parent < 0) continue;
      const parent = this.particles[p.parent];
      if (parent.childCount <= 1) {
        const now = p.bone.getWorldPosition(v1).sub(parent.bone.getWorldPosition(v2));
        const wanted = v3.copy(p.position).sub(parent.position);
        if (now.lengthSq() > 1e-12 && wanted.lengthSq() > 1e-12) {
          const turn = q1.setFromUnitVectors(now.normalize(), wanted.normalize());
          const world = parent.bone.getWorldQuaternion(q2).premultiply(turn);
          parent.bone.quaternion.copy(world.premultiply(parent.bone.parent!.getWorldQuaternion(q1).invert()));
          parent.bone.updateMatrixWorld(true);
        }
      }
      p.bone.position.copy(p.bone.parent!.worldToLocal(v1.copy(p.position).sub(offset)));
      p.bone.updateMatrixWorld(true);
    }
  }
}
