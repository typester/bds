import * as THREE from "three";
import { clone as cloneSkinned } from "three/addons/utils/SkeletonUtils.js";
import { fetchText, MOTION_PATHS, MOUNTED_PATHS, pathOfAddress, pathOfGuid, RIG_PATH, type ClipRef } from "@/lib/repo";
import { clipFileId } from "@/lib/unityId";
import { asList, asMap, asRef, parseUnityYaml, type Ref } from "@/lib/unityYaml";
import { setMaterialEmblem } from "./celMaterial";
import type { EmblemPaint } from "./emblem";
import { loadFbx } from "./fbx";
import { createMaterial, loadMaterialDef, type MaterialDef } from "./materials";

export type Slot =
  | "head"
  | "torso"
  | "arms"
  | "legs"
  | "feet"
  | "belt"
  | "cape"
  | "hair"
  | "facialHair"
  | "mask"
  | "faceAccessory"
  | "crown";

// The renderer each slot drives in the game's character prefab; facial hair and face accessories get a renderer
// of their own at runtime, and the crown floats as a plain mesh.
const RIG_NODES: Partial<Record<Slot, string>> = {
  head: "Body_Default_Head",
  torso: "Body_Default_Torso",
  arms: "Body_Default_Arms",
  legs: "Body_Default_Legs",
  feet: "Body_Default_Feet",
  mask: "Mask_01",
  hair: "hairstyle_01",
  belt: "Belt_BasicA",
  cape: "Cape_BasicA",
};

const BODY_SLOTS: Slot[] = ["head", "torso", "arms", "legs", "feet"];

const CROWN_WIDTH = 32;
const CROWN_HEIGHT = 238;

export type Motion = "idle" | "walk" | "run" | "fastRun" | "mountedIdle" | "mountedRun";

// Each motion's clip, by its name in the game's FBX; PlayerChar_Run_Fast and PlayerChar_Mounted_Run also hold an
// "A POSE".
const MOTION_CLIPS: Record<Motion, string> = {
  idle: "IDLE",
  walk: "WALK",
  run: "RUN_DEFAULT",
  fastRun: "RUN_FAST",
  mountedIdle: "MOUNTED IDLE",
  mountedRun: "MOUNTED RUN",
};
const MOTION_FILES: Record<Motion, string> = { ...MOTION_PATHS, mountedIdle: MOUNTED_PATHS.idle, mountedRun: MOUNTED_PATHS.run };
export const CROSSFADE_SECONDS = 0.25;

/** The clip of that name, else the first one that is not a reference pose. */
export function pickClip(clips: THREE.AnimationClip[], name: string): THREE.AnimationClip | null {
  return clips.find((c) => c.name === name) ?? clips.find((c) => !/pose/i.test(c.name)) ?? null;
}

function paintEmblem(part: THREE.Object3D, paint: EmblemPaint | null) {
  part.traverse((o) => {
    const m = (o as THREE.Mesh).material;
    if (m) for (const material of Array.isArray(m) ? m : [m]) setMaterialEmblem(material, paint);
  });
}

function meshesOf(root: THREE.Object3D): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) out.push(o as THREE.Mesh);
  });
  return out;
}

export interface PartDef {
  mesh: Ref | null;
  frontMesh: Ref | null;
  bottomMesh: Ref | null;
  fullMesh: Ref | null;
  variants: string[][];
  showsSkin: boolean;
  hidden: boolean;
}

const partDefs = new Map<string, Promise<PartDef | null>>();

/** A customization asset (BodyPart, AttachmentPart or HairPart) by its address, e.g. Customization/Torso/Torso_ClockworkEngineer. */
export function loadPartDef(address: string): Promise<PartDef | null> {
  let p = partDefs.get(address);
  if (!p) {
    p = (async () => {
      const path = pathOfAddress(address);
      if (!path) return null;
      const so = parseUnityYaml(await fetchText(path), "MonoBehaviour");
      return {
        mesh: asRef(so.mesh),
        frontMesh: asRef(so.frontMesh),
        bottomMesh: asRef(so.bottomMesh),
        fullMesh: asRef(so.fullMesh),
        variants: asList(so.materialVariants).map((v) =>
          asList(asMap(v).clothingMaterials).map((m) => asRef(m)?.guid ?? ""),
        ),
        showsSkin: so.showsSkin === "1",
        hidden: so.isHiddenPart === "1",
      };
    })();
    p.catch(() => partDefs.delete(address));
    partDefs.set(address, p);
  }
  return p;
}

/** The materials of a VariantList asset (body colours, mask patterns). */
export async function loadVariantList(address: string): Promise<string[]> {
  const path = pathOfAddress(address);
  if (!path) return [];
  const so = parseUnityYaml(await fetchText(path), "MonoBehaviour");
  return asList(so.variants).map((v) => asRef(v)?.guid ?? "");
}

export type HairMask = "None" | "HairFront" | "HairBottom" | "HairFull" | "Bald";

export interface PartRequest {
  address: string;
  variant: number;
  color?: THREE.Color;
  emission?: THREE.Color;
  /** For hair: the equipped hat's clothing mask. */
  hairMask?: HairMask;
  /** Replaces the part's own materials (a mask pattern). */
  materialOverride?: string;
}

export class Character {
  readonly root: THREE.Group;
  private readonly bones = new Map<string, THREE.Bone>();
  private readonly rigMeshes = new Map<string, THREE.SkinnedMesh>();
  private readonly current = new Map<Slot, THREE.Object3D>();
  private readonly requests = new Map<Slot, number>();
  private readonly mixer: THREE.AnimationMixer;
  private readonly actions = new Map<string, THREE.AnimationAction>();
  private playing: THREE.AnimationAction | null = null;
  private motionTicket = 0;
  private skin: MaterialDef | null = null;
  private skinColor = new THREE.Color(0.75, 0.75, 0.75);
  private emblem: EmblemPaint | null = null;

  private constructor(root: THREE.Group, idle: THREE.AnimationClip | null) {
    this.root = root;
    // The FBX files are in centimetres (the armature carries a scale of 100); the page works in metres.
    root.scale.setScalar(0.01);
    // FBXLoader gives every skinned mesh its own copy of a shared bone, nested under the first copy with an identity
    // transform. The animation drives the outermost copy, which a depth-first walk meets first.
    root.traverse((o) => {
      if ((o as THREE.Bone).isBone && !this.bones.has(o.name)) this.bones.set(o.name, o as THREE.Bone);
    });
    for (const m of meshesOf(root)) {
      const sm = m as THREE.SkinnedMesh;
      if (sm.isSkinnedMesh) this.rigMeshes.set(m.name, sm);
      m.visible = false;
      m.frustumCulled = false;
    }
    this.mixer = new THREE.AnimationMixer(root);
    if (idle) {
      this.playing = this.mixer.clipAction(idle).play();
      this.actions.set("idle", this.playing);
    }
  }

  static async load(): Promise<Character> {
    const [rig, idleFbx] = await Promise.all([loadFbx(RIG_PATH), loadFbx(MOTION_FILES.idle)]);
    const root = cloneSkinned(rig) as THREE.Group;
    return new Character(root, pickClip(idleFbx.animations, MOTION_CLIPS.idle));
  }

  update(dt: number) {
    this.mixer.update(dt);
  }

  /**
   * Blends into a motion, fetching its clip the first time; of calls made while a clip is on its way, the last wins.
   * With `lead` (the mount's clip), the motion keeps the lead's cycle, as the game plays a rider at its mount's
   * normalized time.
   */
  async setMotion(motion: Motion, lead?: THREE.AnimationAction) {
    const ticket = ++this.motionTicket;
    let action = this.actions.get(motion);
    if (!action) {
      const fbx = await loadFbx(MOTION_FILES[motion]);
      const clip = pickClip(fbx.animations, MOTION_CLIPS[motion]);
      if (!clip) throw new Error(`No ${MOTION_CLIPS[motion]} clip in ${MOTION_FILES[motion]}`);
      action = this.mixer.clipAction(clip);
      this.actions.set(motion, action);
    }
    if (ticket !== this.motionTicket) return;
    const duration = action.getClip().duration;
    const leadDuration = lead?.getClip().duration ?? duration;
    this.blendTo(action, duration / leadDuration);
    if (lead) action.time = (lead.time / leadDuration) * duration;
  }

  /**
   * Blends into a clip of an FBX named by its Unity file ID (a seat's, as the player's controller references it),
   * played at `speed`; of calls made while a clip is on its way, the last wins, as with setMotion.
   */
  async setClip(ref: ClipRef, speed = 1) {
    const ticket = ++this.motionTicket;
    const key = `${ref.file}#${ref.id}`;
    let action = this.actions.get(key);
    if (!action) {
      const fbx = await loadFbx(ref.file);
      // Unity's import can name a file's only take otherwise than the file does (PlayerChar_Stand_Steer2's "STAND
      // STEER" is "STAND STEERING" in the FBX), so the ID it gives matches no name; such a file has the one clip.
      const takes = fbx.animations.filter((c) => !/pose/i.test(c.name));
      const clip = fbx.animations.find((c) => clipFileId(c.name) === ref.id) ?? (takes.length === 1 ? takes[0] : undefined);
      if (!clip) throw new Error(`No clip ${ref.id} in ${ref.file}`);
      action = this.mixer.clipAction(clip);
      this.actions.set(key, action);
    }
    if (ticket !== this.motionTicket) return;
    this.blendTo(action, speed);
  }

  private blendTo(action: THREE.AnimationAction, timeScale: number) {
    action.timeScale = timeScale;
    if (action !== this.playing) {
      action.reset().play();
      this.playing?.crossFadeTo(action, CROSSFADE_SECONDS, false);
      this.playing = action;
    }
  }

  /** The bones of an arm, shoulder to hand ("L" or "R"), as the rig names them once sanitized. */
  arm(side: "L" | "R"): [THREE.Bone, THREE.Bone, THREE.Bone] | null {
    const upper = this.bones.get(`DEF-ARM${side}`);
    const lower = this.bones.get(`DEF-FOREARM${side}`);
    const hand = this.bones.get(`DEF-HAND${side}`);
    return upper && lower && hand ? [upper, lower, hand] : null;
  }

  /** Ends a blend at once, so the pose is the playing motion's: for framing right after getting on or off a mount. */
  finishBlend() {
    for (const action of this.actions.values()) if (action !== this.playing) action.stop();
    this.playing?.stopFading().setEffectiveWeight(1);
    this.mixer.update(0);
  }

  /** Seats the character where the mount's saddle is, turned as the saddle bone is. */
  follow(position: THREE.Vector3, quaternion: THREE.Quaternion) {
    this.root.position.copy(position);
    this.root.quaternion.copy(quaternion);
  }

  /** Back on its feet at the stage's centre. */
  stand() {
    this.root.position.set(0, 0, 0);
    this.root.quaternion.identity();
  }

  async setSkin(bodyColorAddress: string, variant: number, color: THREE.Color | null) {
    const variants = await loadVariantList(bodyColorAddress);
    this.skin = await loadMaterialDef(variants[variant] ?? variants[0]);
    if (color) this.skinColor = color;
  }

  get skinTint(): THREE.Color {
    return this.skinColor;
  }

  private skinMaterial(): THREE.Material {
    return createMaterial(this.skin, { color: this.skinColor });
  }

  private async meshFor(ref: Ref, slot: Slot): Promise<THREE.Mesh | null> {
    const path = ref.guid ? pathOfGuid(ref.guid) : null;
    if (!path) return null;
    if (path === RIG_PATH) {
      const node = RIG_NODES[slot];
      return (node && this.rigMeshes.get(node)) || null;
    }
    const fbx = await loadFbx(path);
    const meshes = meshesOf(fbx);
    return meshes.find((m) => (m as THREE.SkinnedMesh).isSkinnedMesh) ?? meshes[0] ?? null;
  }

  /** Paints an empire's emblem on the capes, the one on now and those put on later; null takes it off. */
  setEmblem(paint: EmblemPaint | null) {
    this.emblem = paint;
    for (const part of this.current.values()) paintEmblem(part, paint);
  }

  /** Puts a part on a slot; null empties it, which shows the bare body on body slots and nothing elsewhere. */
  async setPart(slot: Slot, request: PartRequest | null) {
    const ticket = (this.requests.get(slot) ?? 0) + 1;
    this.requests.set(slot, ticket);
    const built = await this.build(slot, request);
    if (this.requests.get(slot) !== ticket) return;
    const old = this.current.get(slot);
    if (old) old.removeFromParent();
    if (built) {
      paintEmblem(built, this.emblem);
      this.root.add(built);
      this.current.set(slot, built);
    } else {
      this.current.delete(slot);
    }
  }

  private async build(slot: Slot, request: PartRequest | null): Promise<THREE.Object3D | null> {
    const address = request?.address ?? (BODY_SLOTS.includes(slot) || slot === "mask" ? defaultAddress(slot) : null);
    if (!address) return null;
    const def = await loadPartDef(address);
    if (!def || def.hidden) return null;

    const meshRef = slot === "hair" ? hairMesh(def, request?.hairMask ?? "None") : def.mesh;
    if (!meshRef) return null;
    const source = await this.meshFor(meshRef, slot);
    if (!source) return null;

    const variant = request?.variant ?? 0;
    const guids = request?.materialOverride
      ? [request.materialOverride]
      : (def.variants[variant] ?? def.variants[0] ?? []);
    const defs = await Promise.all(guids.map((g) => (g ? loadMaterialDef(g) : Promise.resolve(null))));
    const clothing = defs.map((d) => createMaterial(d, { color: request?.color, emission: request?.emission }));

    const sourceMaterials = Array.isArray(source.material) ? source.material : [source.material];
    const count = Math.max(sourceMaterials.length, ...source.geometry.groups.map((g) => (g.materialIndex ?? 0) + 1), 1);
    let skinIndex = -1;
    // A part marked showsSkin whose mesh has no sub-mesh to spare for skin (some beards) keeps its own material.
    if (def.showsSkin && count > clothing.length) {
      skinIndex = sourceMaterials.findIndex((m) => /Body_Default/i.test(m.name));
      if (skinIndex < 0) skinIndex = count - 1;
    }
    const materials: THREE.Material[] = [];
    let next = 0;
    for (let i = 0; i < count; i++) {
      if (i === skinIndex) {
        materials.push(this.skinMaterial());
      } else {
        materials.push(clothing[next] ?? clothing[clothing.length - 1] ?? this.skinMaterial());
        next++;
      }
    }
    if (slot === "mask") {
      for (const m of materials) {
        const u = (m as THREE.ShaderMaterial).uniforms;
        if (u?.color) u.color.value.copy(this.skinColor);
      }
    }
    return this.attach(source, materials.length === 1 ? materials[0] : materials);
  }

  private attach(source: THREE.Mesh, material: THREE.Material | THREE.Material[]): THREE.Object3D {
    const skinned = source as THREE.SkinnedMesh;
    if (!skinned.isSkinnedMesh) {
      // A crown: the game floats it above the head on its own transform. Here it stands still at that height,
      // sized from its own bounds, in the root's centimetres.
      const mesh = new THREE.Mesh(source.geometry, material);
      source.geometry.computeBoundingBox();
      const box = source.geometry.boundingBox!;
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      const pivot = new THREE.Group();
      pivot.rotation.x = -Math.PI / 2;
      pivot.add(mesh);
      mesh.position.copy(center).multiplyScalar(-1);
      const holder = new THREE.Group();
      holder.add(pivot);
      holder.scale.setScalar(CROWN_WIDTH / Math.max(size.x, size.y, 1e-6));
      holder.position.set(0, CROWN_HEIGHT, 0);
      return holder;
    }
    const bones = skinned.skeleton.bones.map((b) => this.bones.get(b.name) ?? b);
    const skeleton = new THREE.Skeleton(bones, skinned.skeleton.boneInverses.map((m) => m.clone()));
    const mesh = new THREE.SkinnedMesh(source.geometry, material);
    mesh.name = source.name;
    mesh.frustumCulled = false;
    mesh.bind(skeleton, skinned.bindMatrix.clone());
    return mesh;
  }
}

/** The hair mesh a hat's clothing mask leaves, as HairPart does; none when the hat makes the character bald. */
export function hairMesh(def: Pick<PartDef, "mesh" | "frontMesh" | "bottomMesh" | "fullMesh">, mask: HairMask): Ref | null {
  switch (mask) {
    case "Bald":
      return null;
    case "HairFront":
      return def.frontMesh ?? def.mesh;
    case "HairBottom":
      return def.bottomMesh ?? def.mesh;
    case "HairFull":
      return def.fullMesh ?? def.mesh;
    default:
      return def.mesh;
  }
}

function defaultAddress(slot: Slot): string | null {
  switch (slot) {
    case "head":
      return "Customization/Head/Default";
    case "torso":
      return "Customization/Torso/Default";
    case "arms":
      return "Customization/Arms/Default";
    case "legs":
      return "Customization/Legs/Default";
    case "feet":
      return "Customization/Feet/Default";
    case "mask":
      return "Customization/Mask/Default";
    default:
      return null;
  }
}
