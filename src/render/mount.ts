import * as THREE from "three";
import { PropertyBinding } from "three";
import { clone as cloneSkinned } from "three/addons/utils/SkeletonUtils.js";
import type { ClipRef, MountDef } from "@/lib/repo";
import { clipFileId } from "@/lib/unityId";
import { CROSSFADE_SECONDS } from "./character";
import { clipInFrames, loadFbx } from "./fbx";
import { createMaterial, loadMaterialDef } from "./materials";
import { SpringBone } from "./springBone";

// The game shows characters and mounts alike at 3.5 times their models' size; the page shows the character at its
// model's size, so a mount's place and size in its prefab are divided by this.
const GAME_SCALE = 3.5;

// How fast a running mount would cover ground, in the stage's metres per second, for its ears' trailing only (the stage
// runs in place): the goats', the only mounts with spring chains, are deployables of speed 22 in the game's metres.
const RUN_SPEED = 22 / GAME_SCALE;

function firstNamed(root: THREE.Object3D, name: string): THREE.Object3D | null {
  let found: THREE.Object3D | null = null;
  root.traverse((o) => {
    if (!found && o.name === name) found = o;
  });
  return found;
}

/** A mount's clip as the game's import makes it, cut to its frames (the Terrorbird's run holds keys past them). */
async function clipOf(ref: ClipRef): Promise<THREE.AnimationClip> {
  const fbx = await loadFbx(ref.file);
  const clip = fbx.animations.find((c) => clipFileId(c.name) === ref.id);
  if (!clip) throw new Error(`No clip ${ref.id} in ${ref.file}`);
  return clipInFrames(clip, ref.frames, fbx.userData.frameRate ?? null);
}

/** An animal the character rides, built as its prefab places it, facing the stage's front with its saddle level. */
export class Mount {
  readonly root = new THREE.Group();
  readonly def: MountDef;
  private readonly model: THREE.Object3D;
  private readonly mixer: THREE.AnimationMixer;
  readonly idle: THREE.AnimationAction;
  readonly run: THREE.AnimationAction;
  private playing: THREE.AnimationAction;
  private readonly seat: THREE.Object3D;
  private readonly springs: SpringBone[];
  private readonly travelled = new THREE.Vector3();
  private running = false;

  private constructor(def: MountDef, model: THREE.Object3D, unitScale: number, idle: THREE.AnimationClip, run: THREE.AnimationClip) {
    this.def = def;
    this.model = model;
    const placed = new THREE.Group();
    // Unity mirrors X on import; the prefab's values are Unity's.
    placed.position.set(-def.position[0], def.position[1], def.position[2]).divideScalar(GAME_SCALE);
    placed.scale.setScalar(((def.scale / GAME_SCALE) * unitScale) / 100);
    placed.add(model);
    this.root.add(placed);

    const seat = firstNamed(model, PropertyBinding.sanitizeNodeName(def.seat));
    if (!seat) throw new Error(`No ${def.seat} bone in ${def.fbx}`);
    this.seat = seat;

    model.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) mesh.frustumCulled = false;
    });

    this.mixer = new THREE.AnimationMixer(model);
    this.idle = this.mixer.clipAction(idle);
    this.run = this.mixer.clipAction(run);
    this.playing = this.idle.play();
    this.mixer.update(0);

    // The game seats the rider at the saddle bone's own rotation, and riders sit facing forward: turn the model by the
    // quarter turns that bring its saddle bone to face forward, which turns the models FBXLoader reads facing backwards.
    // Measured in the idle pose, as the clips set the armature as the game plays them (Mount_Horse_Mohawk's armature is
    // turned round in its file, not in the clips).
    this.root.updateMatrixWorld(true);
    const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(seat.getWorldQuaternion(new THREE.Quaternion()));
    const quarterTurns = Math.round(Math.atan2(forward.x, forward.z) / (Math.PI / 2));
    placed.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), (-quarterTurns * Math.PI) / 2);
    this.root.updateMatrixWorld(true);

    this.springs = def.springBones.map((s) => {
      const roots = s.roots.map((name) => firstNamed(model, PropertyBinding.sanitizeNodeName(name))).filter((b): b is THREE.Object3D => !!b);
      return new SpringBone(model, roots, s);
    });
  }

  static async load(def: MountDef): Promise<Mount> {
    const [fbx, idle, run] = await Promise.all([loadFbx(def.fbx), clipOf(def.idle), clipOf(def.run)]);
    const model = cloneSkinned(fbx);
    await Mount.dress(model, def);
    return new Mount(def, model, fbx.userData.unitScale ?? 1, idle, run);
  }

  /** Each renderer's materials as the game's build gives them; a renderer it does not list is not drawn. */
  private static async dress(model: THREE.Object3D, def: MountDef) {
    const meshes: THREE.Mesh[] = [];
    model.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
    });
    // FBXLoader names nodes as PropertyBinding sanitizes them (no dots).
    const byName = new Map(Object.entries(def.materials).map(([name, guids]) => [PropertyBinding.sanitizeNodeName(name), guids]));
    await Promise.all(
      meshes.map(async (mesh) => {
        const guids = byName.get(mesh.name);
        if (!guids) {
          mesh.visible = false;
          return;
        }
        const defs = await Promise.all(guids.map((g) => (g ? loadMaterialDef(g) : Promise.resolve(null))));
        const materials = defs.map((d) => createMaterial(d, {}));
        mesh.material = materials.length === 1 ? materials[0] : materials;
      }),
    );
  }

  get isRunning(): boolean {
    return this.running;
  }

  /** The action the rider's clip keeps pace with. */
  get lead(): THREE.AnimationAction {
    return this.playing;
  }

  /** Idle or run, blended as the game's Locomotion blend tree moves between its two clips. */
  setRunning(running: boolean) {
    this.running = running;
    const next = running ? this.run : this.idle;
    if (next === this.playing) return;
    next.reset().play();
    this.playing.crossFadeTo(next, CROSSFADE_SECONDS, false);
    this.playing = next;
  }

  update(dt: number) {
    for (const s of this.springs) s.restore();
    this.mixer.update(dt);
    if (this.running) this.travelled.z += RUN_SPEED * dt;
    this.root.updateMatrixWorld(true);
    for (const s of this.springs) s.update(dt, this.travelled);
  }

  /** Where the rider sits and how it is turned, the saddle bone's: the stage's frame, as the root is not moved. */
  seatPose(position: THREE.Vector3, quaternion: THREE.Quaternion) {
    this.seat.getWorldPosition(position);
    this.seat.getWorldQuaternion(quaternion);
  }

  /** The meshes it draws, for framing. */
  meshes(): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    this.model.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh && mesh.visible) out.push(mesh);
    });
    return out;
  }

  dispose() {
    this.mixer.stopAllAction();
    this.root.removeFromParent();
  }
}
