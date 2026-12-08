import * as THREE from "three";
import { PropertyBinding } from "three";
import { clone as cloneSkinned } from "three/addons/utils/SkeletonUtils.js";
import { fetchText, type DeployableDef, type DeployableDraw, type DeployableNode } from "@/lib/repo";
import { parseClip, toAnimationClip } from "@/lib/unityClip";
import { clipFileId } from "@/lib/unityId";
import { parseUnityMesh } from "@/lib/unityMesh";
import { loadFbx } from "./fbx";
import { DeployableMaterials } from "./surfaceMaterial";

// The game shows deployables and characters at 3.5 times their models' size (as in mount.ts); the page shows the
// character at its model's size, so a deployable's prefab is drawn at 1/3.5.
const GAME_SCALE = 3.5;
// SailBillowVfx moves a boat's animator Speed toward its target by 2 a second; the sails' billow follows the same.
const SAIL_RATE = 2;

const sanitize = (name: string) => PropertyBinding.sanitizeNodeName(name);

function firstNamed(root: THREE.Object3D, name: string): THREE.Object3D | null {
  let found: THREE.Object3D | null = null;
  root.traverse((o) => {
    if (!found && o.name === name) found = o;
  });
  return found;
}

/**
 * For each of a geometry's material slots, the Unity sub-mesh it is: the one whose index count matches, the same
 * index among equals, and the same index when nothing matches.
 */
export function subMeshOrder(geometry: THREE.BufferGeometry, counts: number[]): number[] {
  const totals: number[] = [];
  if (geometry.groups.length) {
    for (const g of geometry.groups) totals[g.materialIndex ?? 0] = (totals[g.materialIndex ?? 0] ?? 0) + g.count;
  } else {
    totals[0] = geometry.index ? geometry.index.count : geometry.getAttribute("position").count;
  }
  const used = new Set<number>();
  return Array.from(totals, (total, slot) => {
    const candidates = counts.map((c, i) => i).filter((i) => counts[i] === total && !used.has(i));
    const pick = candidates.includes(slot) ? slot : (candidates[0] ?? slot);
    used.add(pick);
    return pick;
  });
}

/** A prefab node's place, from Unity's left-handed axes to three's: X mirrored. */
function place(o: THREE.Object3D, n: Pick<DeployableNode, "p" | "r" | "s">) {
  o.position.set(-n.p[0], n.p[1], n.p[2]);
  o.quaternion.set(n.r[0], -n.r[1], -n.r[2], n.r[3]);
  o.scale.set(n.s[0], n.s[1], n.s[2]);
}

const unityMeshes = new Map<string, Promise<THREE.BufferGeometry>>();

function loadUnityMesh(path: string): Promise<THREE.BufferGeometry> {
  let p = unityMeshes.get(path);
  if (!p) {
    p = fetchText(path).then(parseUnityMesh);
    p.catch(() => unityMeshes.delete(path));
    unityMeshes.set(path, p);
  }
  return p;
}

const clips = new Map<string, Promise<THREE.AnimationClip>>();

function loadRockingClip(path: string): Promise<THREE.AnimationClip> {
  let p = clips.get(path);
  if (!p) {
    p = fetchText(path).then((text) => toAnimationClip(parseClip(text), path));
    p.catch(() => clips.delete(path));
    clips.set(path, p);
  }
  return p;
}

interface Sail {
  bone: THREE.Object3D;
  origin: THREE.Vector3;
  amplitude: number;
  timeOffset: number;
}

/** CartAnimator on flat ground: the body pitched as when a driver holds the handles, the wheels rolling. */
interface CartRig {
  body: THREE.Object3D;
  bodyRest: { position: THREE.Vector3; quaternion: THREE.Quaternion };
  axleInBody: THREE.Vector3;
  axleRest: THREE.Vector3;
  wheels: THREE.Object3D[];
  slot: THREE.Object3D;
  slotY: number;
  handles: THREE.Vector3[];
  hands: THREE.Object3D[];
  radius: number;
  pitch: number;
  turned: number;
}

/** A boat, a cart or a cache, built as its prefab places its parts. */
export class Deployable {
  readonly root = new THREE.Group();
  readonly def: DeployableDef;
  private readonly materials = new DeployableMaterials();
  private readonly objects: THREE.Object3D[] = [];
  private readonly models = new Map<number, THREE.Object3D>();
  private readonly mixers: THREE.AnimationMixer[] = [];
  private rocking: { idle: THREE.AnimationAction; sail: THREE.AnimationAction } | null = null;
  private readonly sails: Sail[] = [];
  private cart: CartRig | null = null;
  private moving = false;
  private sailing = 0;
  private time = 0;

  private constructor(def: DeployableDef) {
    this.def = def;
    this.root.scale.setScalar(1 / GAME_SCALE);
    for (const node of def.prefab.nodes) {
      const o = new THREE.Group();
      o.name = node.name;
      place(o, node);
      (node.parent < 0 ? this.root : this.objects[node.parent]).add(o);
      this.objects.push(o);
    }
  }

  static async load(def: DeployableDef): Promise<Deployable> {
    const d = new Deployable(def);
    await d.build();
    return d;
  }

  private async build() {
    const { prefab } = this.def;
    await Promise.all(
      prefab.nodes.map(async (node, i) => {
        if (node.fbx) await this.instance(i, node.fbx, node.importScale ?? 1, node.draws ?? {});
        if (node.mesh) await this.ownMesh(i, node.mesh, node.draw ?? { materials: [], counts: [] });
      }),
    );
    if (prefab.rocking) {
      const [idle, sail] = await Promise.all([loadRockingClip(prefab.rocking.idle), loadRockingClip(prefab.rocking.sail)]);
      const mixer = new THREE.AnimationMixer(this.objects[prefab.rocking.node]);
      this.rocking = { idle: mixer.clipAction(idle).play(), sail: mixer.clipAction(sail).play() };
      this.rocking.sail.setEffectiveWeight(0);
      this.mixers.push(mixer);
    }
    for (const npc of prefab.npcs) {
      const model = this.models.get(npc.node);
      const fbx = await loadFbx(npc.clip.file);
      const clip = fbx.animations.find((c) => clipFileId(c.name) === npc.clip.id);
      if (!model || !clip) throw new Error(`No clip ${npc.clip.id} in ${npc.clip.file}`);
      const mixer = new THREE.AnimationMixer(model);
      mixer.clipAction(clip).play();
      this.mixers.push(mixer);
    }
    for (const s of prefab.sails?.bones ?? []) {
      const model = this.models.get(s.node);
      const bone = model ? firstNamed(model, sanitize(s.bone)) : null;
      if (!bone) throw new Error(`No sail bone ${s.bone} in ${this.def.prefabName}`);
      this.sails.push({ bone, origin: bone.position.clone(), amplitude: s.amplitude, timeOffset: s.timeOffset });
    }
    if (prefab.cart) this.cart = this.rigCart(prefab.cart);
    this.mixers.forEach((m) => m.update(0));
    this.update(0);
  }

  /**
   * An FBX's instance: the whole model under the node, in the game's metres (its units, times its import Scale
   * Factor), drawing only what the build draws.
   */
  private async instance(index: number, file: string, importScale: number, draws: Record<string, DeployableDraw>) {
    const fbx = await loadFbx(file);
    const model = cloneSkinned(fbx);
    // Unity makes a file's only top node the instance's root, whose place the build gives: the node's own goes.
    const only = model.name !== "" ? model : model.children.length === 1 ? model.children[0] : null;
    if (only) {
      only.position.set(0, 0, 0);
      only.quaternion.identity();
      only.scale.set(1, 1, 1);
    }
    const holder = new THREE.Group();
    holder.scale.setScalar((importScale * (fbx.userData.unitScale ?? 1)) / 100);
    if (fbx.userData.axisTurn) holder.quaternion.copy(fbx.userData.axisTurn);
    holder.add(model);
    this.objects[index].add(holder);
    this.models.set(index, model);
    const byName = new Map(Object.entries(draws).map(([name, draw]) => [sanitize(name), draw]));
    const meshes: THREE.Mesh[] = [];
    model.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
    });
    await Promise.all(
      meshes.map(async (mesh) => {
        mesh.frustumCulled = false;
        const draw = byName.get(mesh.name);
        if (!draw) {
          mesh.visible = false;
          return;
        }
        mesh.material = await this.materialsOf(draw, mesh.geometry);
      }),
    );
  }

  /**
   * A mesh of the prefab's own (a MeshFilter): from an FBX by name, in the game's metres and moved so its bounds' centre
   * is where Unity's import put it (at its node's pivot), or a Unity mesh asset.
   */
  private async ownMesh(index: number, ref: NonNullable<DeployableNode["mesh"]>, draw: DeployableDraw) {
    let geometry: THREE.BufferGeometry;
    let scale = 1;
    let turn: THREE.Quaternion | null = null;
    if (/\.fbx$/i.test(ref.file)) {
      const fbx = await loadFbx(ref.file);
      const source = firstNamed(fbx, sanitize(ref.name)) as THREE.Mesh | null;
      if (!source?.isMesh) throw new Error(`No mesh ${ref.name} in ${ref.file}`);
      geometry = source.geometry;
      scale = ((ref.importScale ?? 1) * (fbx.userData.unitScale ?? 1)) / 100;
      turn = fbx.userData.axisTurn ?? null;
    } else {
      geometry = await loadUnityMesh(ref.file);
    }
    const mesh = new THREE.Mesh(geometry, await this.materialsOf(draw, geometry));
    mesh.scale.setScalar(scale);
    if (turn) mesh.quaternion.copy(turn);
    if (ref.center && /\.fbx$/i.test(ref.file)) {
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      const own = geometry.boundingBox!.getCenter(new THREE.Vector3()).multiplyScalar(scale);
      if (turn) own.applyQuaternion(turn);
      mesh.position.set(-ref.center[0], ref.center[1], ref.center[2]).sub(own);
    }
    mesh.frustumCulled = false;
    this.objects[index].add(mesh);
  }

  /**
   * The materials in the order the geometry's groups use them. FBXLoader orders a model's materials otherwise than
   * Unity orders its sub-meshes, so each of the loader's material slots takes the sub-mesh of the same index count.
   */
  private async materialsOf(draw: DeployableDraw, geometry: THREE.BufferGeometry): Promise<THREE.Material | THREE.Material[]> {
    const colors = geometry.getAttribute("color") !== undefined;
    const materials = await Promise.all(draw.materials.map((g) => this.materials.get(g, colors)));
    const order = subMeshOrder(geometry, draw.counts);
    const ordered = order.map((i) => materials[i] ?? materials[materials.length - 1]);
    return ordered.length === 1 ? ordered[0] : ordered;
  }

  private rigCart(c: Record<string, number>): CartRig {
    const o = (key: string) => this.objects[c[key]];
    this.root.updateMatrixWorld(true);
    const local = (obj: THREE.Object3D) => this.root.worldToLocal(obj.getWorldPosition(new THREE.Vector3()));
    const body = o("CartBody");
    const axleWorld = o("LeftWheelCenter")
      .getWorldPosition(new THREE.Vector3())
      .add(o("RightWheelCenter").getWorldPosition(new THREE.Vector3()))
      .multiplyScalar(0.5);
    const axleLocal = this.root.worldToLocal(axleWorld.clone());
    const slot = o("DriverSlotTransform");
    return {
      body,
      bodyRest: { position: body.position.clone(), quaternion: body.quaternion.clone() },
      axleInBody: body.worldToLocal(axleWorld.clone()),
      axleRest: axleWorld,
      wheels: [o("LeftWheel"), o("RightWheel")],
      slot,
      // CartAnimator puts the driver's slot this far below the handles, the handles resting a wheel's radius up.
      slotY: axleLocal.y - local(slot).y - c.WheelRadius,
      handles: [o("LeftHandleIKTarget"), o("RightHandleIKTarget")].map((t) => body.worldToLocal(t.getWorldPosition(new THREE.Vector3()))),
      hands: [o("LeftHandleIKTarget"), o("RightHandleIKTarget")],
      radius: c.WheelRadius,
      pitch: c.OccupiedPitchOffset,
      turned: 0,
    };
  }

  setMoving(moving: boolean) {
    this.moving = moving;
  }

  update(dt: number) {
    this.time += dt;
    this.materials.shared.time.value = this.time;
    const target = this.moving ? 1 : 0;
    this.sailing += Math.sign(target - this.sailing) * Math.min(Math.abs(target - this.sailing), SAIL_RATE * dt);
    if (this.rocking) {
      this.rocking.idle.setEffectiveWeight(1 - this.sailing);
      this.rocking.sail.setEffectiveWeight(this.sailing);
    }
    for (const m of this.mixers) m.update(dt);
    if (this.cart) this.updateCart(dt);
    this.root.updateMatrixWorld(true);
    this.updateSails();
    this.updateVanes();
    this.root.updateMatrixWorld(true);
    const gameFromWorld = this.materials.shared.gameFromWorld.value;
    gameFromWorld.copy(this.root.matrixWorld).invert().premultiply(new THREE.Matrix4().makeScale(-1, 1, 1));
    this.materials.shared.worldFromGame.value.copy(gameFromWorld).invert();
  }

  /** SailBillowVfx with the wind straight behind under sail (alignment 1) and none at rest. */
  private updateSails() {
    const s = this.def.prefab.sails;
    if (!s) return;
    const alignment = this.sailing;
    const up = new THREE.Vector3();
    const scale = new THREE.Vector3();
    for (const sail of this.sails) {
      const base = THREE.MathUtils.lerp(s.frequency[0], s.frequency[1], alignment);
      let displacement = 0;
      for (let i = 0; i < s.cascades; i++) {
        const falloff = Math.pow(s.falloff, i);
        displacement += falloff * Math.sin((this.time + sail.timeOffset) * (base / falloff));
      }
      const t = (displacement + 1) / 2;
      const low = THREE.MathUtils.lerp(s.displacementMin[0], s.displacementMin[1], t);
      const high = THREE.MathUtils.lerp(s.displacementMax[0], s.displacementMax[1], t);
      const d = THREE.MathUtils.lerp(low, high, alignment) * sail.amplitude;
      // The bone moves along its own up axis by that many of the game's metres.
      sail.bone.parent!.getWorldScale(scale);
      up.set(0, 1, 0).applyQuaternion(sail.bone.quaternion);
      sail.bone.position.copy(sail.origin).addScaledVector(up, d / GAME_SCALE / scale.y);
    }
  }

  /** WindvaneVfx turns a vane to face the wind; here it blows from behind, toward the deployable's front. */
  private updateVanes() {
    const q = new THREE.Quaternion();
    for (const v of this.def.prefab.vanes) {
      const vane = this.objects[v];
      vane.parent!.getWorldQuaternion(q);
      vane.quaternion.copy(this.root.getWorldQuaternion(new THREE.Quaternion())).premultiply(q.invert());
    }
  }

  private updateCart(dt: number) {
    const c = this.cart!;
    c.body.position.copy(c.bodyRest.position);
    c.body.quaternion.copy(c.bodyRest.quaternion);
    // The body's local Z angle becomes the pitch for a held cart (Unity's Euler angles, X mirrored).
    const unity = new THREE.Quaternion(c.bodyRest.quaternion.x, -c.bodyRest.quaternion.y, -c.bodyRest.quaternion.z, c.bodyRest.quaternion.w);
    const euler = new THREE.Euler().setFromQuaternion(unity, "YXZ");
    euler.z = THREE.MathUtils.degToRad(c.pitch);
    const pitched = new THREE.Quaternion().setFromEuler(euler);
    c.body.quaternion.set(pitched.x, -pitched.y, -pitched.z, pitched.w);
    this.root.updateMatrixWorld(true);
    // The axle stays on the wheels.
    const axle = c.body.localToWorld(c.axleInBody.clone());
    const parentScale = c.body.parent!.getWorldScale(new THREE.Vector3());
    c.body.position.y += (c.axleRest.y - axle.y) / parentScale.y;
    c.slot.position.y = c.slotY;
    if (this.moving) c.turned += ((this.def.speed * dt) / (2 * Math.PI * c.radius)) * 2 * Math.PI;
    for (const wheel of c.wheels) wheel.quaternion.setFromAxisAngle(new THREE.Vector3(0, 0, 1), -c.turned);
    this.root.updateMatrixWorld(true);
    c.hands.forEach((hand, i) => hand.position.copy(hand.parent!.worldToLocal(c.body.localToWorld(c.handles[i].clone()))));
  }

  /** Where the driver sits and how it is turned: the stage's frame. */
  seatPose(position: THREE.Vector3, quaternion: THREE.Quaternion) {
    const seat = this.objects[this.def.prefab.seat ?? 0];
    seat.getWorldPosition(position);
    seat.getWorldQuaternion(quaternion);
  }

  /** Where a cart's driver holds the handles, left and right, in the stage's frame. */
  handTargets(): [THREE.Vector3, THREE.Vector3] | null {
    if (!this.cart) return null;
    const [l, r] = this.cart.hands;
    return [l.getWorldPosition(new THREE.Vector3()), r.getWorldPosition(new THREE.Vector3())];
  }

  /** The meshes it draws, for framing. */
  meshes(): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    this.root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || !mesh.visible) return;
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      if (materials.some((m) => m.visible)) out.push(mesh);
    });
    return out;
  }

  dispose() {
    for (const m of this.mixers) m.stopAllAction();
    this.root.removeFromParent();
  }
}
