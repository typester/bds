import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { DeployableDef, MountDef } from "@/lib/repo";
import { reach } from "./armIk";
import { Character, type Motion } from "./character";
import { light } from "./celMaterial";
import { Deployable } from "./deployable";
import { Mount } from "./mount";

// The key light keeps this direction relative to the camera, so the side in view is the lit one.
const LIGHT_IN_VIEW = new THREE.Vector3(-0.45, 0.55, 0.7).normalize();
// Below this width (px) the centred character reaches the motion buttons.
const NARROW_STAGE = 600;
// A riding character is framed from this far round to its left, so a mount's, a boat's or a cart's length shows.
const MOUNTED_VIEW_ANGLE = THREE.MathUtils.degToRad(35);
// A cache stands this far (stage metres) to the right of the character and a stand as far to its left; beside what it
// rides, the cache stands level with the ride's back end and the stand with its front end, where the front-left view
// does not have them stand in front of the ride or hide behind it.
const SET_DOWN_GAP = 0.4;
// No frame counts as longer than Unity's default maximum delta time, as in the game: the goats' ears step by the frame's
// time, and a tab shown again after a while would fling them.
const MAX_FRAME_SECONDS = 1 / 3;

/** What the stage's buttons pick; on a mount, a boat or a cart, anything but idle is its run, sail or pull. */
export type StageMotion = Extract<Motion, "idle" | "walk" | "run" | "fastRun">;

/** What the character can ride: an animal (a mount), or a boat or a cart. */
export type RideDef = MountDef | DeployableDef;
type Ride = Mount | Deployable;

/** What is set down beside the character. */
export type SetDownKind = "cache" | "stand";

const isDeployable = (def: RideDef): def is DeployableDef => "kind" in def;

const seatPosition = new THREE.Vector3();
const seatQuaternion = new THREE.Quaternion();

export class Viewer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(30, 1, 0.01, 1000);
  readonly controls: OrbitControls;
  character: Character | null = null;
  ride: Ride | null = null;
  readonly setDown: Record<SetDownKind, Deployable | null> = { cache: null, stand: null };
  private motion: StageMotion = "idle";
  private rideTicket = 0;
  private readonly setDownTickets: Record<SetDownKind, number> = { cache: 0, stand: 0 };
  private readonly timer = new THREE.Timer();
  private readonly resizeObserver: ResizeObserver;
  private frame = 0;
  private home: { position: THREE.Vector3; target: THREE.Vector3 } | null = null;
  private touches = 0;
  private tapStart: { id: number; time: number; x: number; y: number } | null = null;
  private lastTap = { time: -Infinity, x: 0, y: 0 };

  constructor(private readonly host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setClearColor(0x15171a);
    host.appendChild(this.renderer.domElement);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    // A wheel or a pinch zooms toward the pointer or the fingers, which then become what the view turns around.
    this.controls.zoomToCursor = true;
    this.controls.enablePan = true;
    const canvas = this.renderer.domElement;
    canvas.addEventListener("dblclick", this.resetView);
    canvas.addEventListener("pointerdown", this.onPointerDown, { passive: true });
    canvas.addEventListener("pointerup", this.onPointerUp, { passive: true });
    canvas.addEventListener("pointercancel", this.onPointerCancel, { passive: true });
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(host);
    this.resize();
    this.loop();
  }

  async loadCharacter(): Promise<Character> {
    const character = await Character.load();
    this.character = character;
    this.scene.add(character.root);
    return character;
  }

  /**
   * Seats the character on a mount, a boat or a cart, or with null puts it back on its feet; of quick calls, the last
   * wins.
   */
  async setRide(def: RideDef | null) {
    const ticket = ++this.rideTicket;
    if (this.ride?.def === def) return;
    const ride = def ? await (isDeployable(def) ? Deployable.load(def) : Mount.load(def)) : null;
    if (ticket !== this.rideTicket) {
      ride?.dispose();
      return;
    }
    this.ride?.dispose();
    this.ride = ride;
    if (ride) this.scene.add(ride.root);
    else this.character?.stand();
    this.ride?.update(0);
    await this.setMotion(this.motion);
    if (ticket !== this.rideTicket) return;
    this.character?.finishBlend();
    this.frameCharacter();
  }

  /** Sets a cache or a stand down beside the character, or with null takes it away; of quick calls, the last wins. */
  async setBeside(kind: SetDownKind, def: DeployableDef | null) {
    const ticket = ++this.setDownTickets[kind];
    if (this.setDown[kind]?.def === def) return;
    const loaded = def ? await Deployable.load(def) : null;
    if (ticket !== this.setDownTickets[kind]) {
      loaded?.dispose();
      return;
    }
    this.setDown[kind]?.dispose();
    this.setDown[kind] = loaded;
    if (loaded) this.scene.add(loaded.root);
    this.frameCharacter();
  }

  /**
   * Plays a motion; on a mount the animal idles or runs and the character rides it, as the game's horse riding; on a
   * boat or a cart it rests or moves, the driver in the seat's clips.
   */
  async setMotion(motion: StageMotion) {
    this.motion = motion;
    if (!this.character) return;
    const moving = motion !== "idle";
    const ride = this.ride;
    if (ride instanceof Mount) {
      ride.setRunning(moving);
      await this.character.setMotion(moving ? "mountedRun" : "mountedIdle", ride.lead);
    } else if (ride?.def.seat) {
      ride.setMoving(moving);
      const seat = ride.def.seat;
      await this.character.setClip(moving ? seat.moving : seat.idle, moving ? seat.movingSpeed : 1);
    } else {
      await this.character.setMotion(motion);
    }
  }

  private followSeat() {
    if (!this.ride || !this.character) return;
    this.ride.seatPose(seatPosition, seatQuaternion);
    this.character.follow(seatPosition, seatQuaternion);
    const hands = this.ride instanceof Deployable ? this.ride.handTargets() : null;
    if (!hands) return;
    this.character.root.updateMatrixWorld(true);
    (["L", "R"] as const).forEach((side, i) => {
      const arm = this.character!.arm(side);
      if (arm) reach(...arm, hands[i]);
    });
  }

  /** The character's box (its skinned parts), with what it rides, in the stage's frame. */
  private bodyBox(): THREE.Box3 {
    const box = new THREE.Box3();
    this.scene.updateMatrixWorld(true);
    this.character?.root.traverse((o) => {
      const skinned = o as THREE.SkinnedMesh;
      if (!skinned.isSkinnedMesh || !skinned.visible) return;
      skinned.computeBoundingBox();
      box.union(skinned.boundingBox!.clone().applyMatrix4(skinned.matrixWorld));
    });
    for (const mesh of this.ride?.meshes() ?? []) box.union(meshBox(mesh));
    return box;
  }

  private placeSetDown() {
    const body = this.bodyBox();
    for (const kind of ["cache", "stand"] as const) {
      const d = this.setDown[kind];
      if (!d) continue;
      d.root.position.set(0, 0, 0);
      d.root.updateMatrixWorld(true);
      const own = new THREE.Box3();
      for (const mesh of d.meshes()) own.union(meshBox(mesh));
      if (own.isEmpty() || body.isEmpty()) continue;
      const centre = body.getCenter(new THREE.Vector3()).z - own.getCenter(new THREE.Vector3()).z;
      if (kind === "cache") d.root.position.set(body.max.x + SET_DOWN_GAP - own.min.x, 0, this.ride ? body.min.z - own.min.z : centre);
      else d.root.position.set(body.min.x - SET_DOWN_GAP - own.max.x, 0, this.ride ? body.max.z - own.max.z : centre);
      d.update(0);
    }
  }

  /**
   * Frames the character (with what it rides and what is set down beside it) from the front, or riding from the
   * front-left, after its parts are on.
   */
  frameCharacter() {
    if (!this.character) return;
    this.followSeat();
    // What was set down before the character's parts were on is placed again now that its size is known.
    this.placeSetDown();
    const box = this.bodyBox();
    for (const d of Object.values(this.setDown)) for (const mesh of d?.meshes() ?? []) box.union(meshBox(mesh));
    if (box.isEmpty()) return;
    // Room above the head for a crown, which floats there, and on a narrow stage room under the feet for the motion
    // buttons in its bottom-left corner.
    const bodyHeight = box.max.y - box.min.y;
    box.max.y += bodyHeight * 0.12;
    if (this.host.clientWidth < NARROW_STAGE) box.min.y -= bodyHeight * 0.18;
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const angle = this.ride ? MOUNTED_VIEW_ANGLE : 0;
    const across = Math.abs(Math.cos(angle)) * size.x + Math.abs(Math.sin(angle)) * size.z;
    const height = Math.max(size.y, across / Math.max(this.camera.aspect, 1e-6));
    const distance = height / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2))) * 1.15;
    this.camera.near = distance / 100;
    this.camera.far = distance * 100;
    this.camera.position.set(center.x + Math.sin(angle) * distance, center.y, center.z + Math.cos(angle) * distance);
    this.camera.updateProjectionMatrix();
    this.controls.target.copy(center);
    this.controls.minDistance = distance * 0.12;
    this.controls.maxDistance = distance * 3;
    // Panning and zooming to the pointer move the target; keep it near the body so the character cannot be lost.
    this.controls.cursor.copy(center);
    this.controls.maxTargetRadius = Math.max(size.y, size.z) * 0.6;
    this.controls.enableDamping = false;
    this.controls.update();
    this.controls.enableDamping = true;
    this.home = { position: this.camera.position.clone(), target: center.clone() };
  }

  /** Back to the whole-body view frameCharacter set. */
  resetView = () => {
    if (!this.home) return;
    this.camera.position.copy(this.home.position);
    this.controls.target.copy(this.home.target);
    // One update without damping drops the motion still under way.
    this.controls.enableDamping = false;
    this.controls.update();
    this.controls.enableDamping = true;
  };

  // A double tap: two short touches that barely move, close together in time and place. OrbitControls has no
  // gesture for it, and a browser's own double-tap zoom is off on the canvas.
  private onPointerDown = (e: PointerEvent) => {
    if (e.pointerType !== "touch") return;
    this.touches++;
    this.tapStart = this.touches === 1 ? { id: e.pointerId, time: e.timeStamp, x: e.clientX, y: e.clientY } : null;
  };

  private onPointerUp = (e: PointerEvent) => {
    if (e.pointerType !== "touch") return;
    this.touches = Math.max(0, this.touches - 1);
    const start = this.tapStart;
    this.tapStart = null;
    if (!start || start.id !== e.pointerId) return;
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10 || e.timeStamp - start.time > 250) return;
    const near = Math.hypot(e.clientX - this.lastTap.x, e.clientY - this.lastTap.y) < 40;
    if (e.timeStamp - this.lastTap.time < 300 && near) {
      this.lastTap.time = -Infinity;
      this.resetView();
    } else {
      this.lastTap = { time: e.timeStamp, x: e.clientX, y: e.clientY };
    }
  };

  private onPointerCancel = (e: PointerEvent) => {
    if (e.pointerType !== "touch") return;
    this.touches = Math.max(0, this.touches - 1);
    this.tapStart = null;
  };

  private resize() {
    const w = this.host.clientWidth || 1;
    const h = this.host.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = "100%";
    this.renderer.domElement.style.height = "100%";
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private loop = () => {
    this.frame = requestAnimationFrame(this.loop);
    this.timer.update();
    const dt = Math.min(this.timer.getDelta(), MAX_FRAME_SECONDS);
    this.controls.update();
    this.ride?.update(dt);
    for (const d of Object.values(this.setDown)) d?.update(dt);
    this.character?.update(dt);
    this.followSeat();
    light.direction.value.copy(LIGHT_IN_VIEW).applyQuaternion(this.camera.quaternion);
    this.renderer.render(this.scene, this.camera);
  };

  dispose() {
    const canvas = this.renderer.domElement;
    canvas.removeEventListener("dblclick", this.resetView);
    canvas.removeEventListener("pointerdown", this.onPointerDown);
    canvas.removeEventListener("pointerup", this.onPointerUp);
    canvas.removeEventListener("pointercancel", this.onPointerCancel);
    cancelAnimationFrame(this.frame);
    this.resizeObserver.disconnect();
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

/** A mesh's box in the stage's frame, posed if it is skinned. */
function meshBox(mesh: THREE.Mesh): THREE.Box3 {
  const skinned = mesh as THREE.SkinnedMesh;
  if (skinned.isSkinnedMesh) {
    skinned.computeBoundingBox();
    return skinned.boundingBox!.clone().applyMatrix4(skinned.matrixWorld);
  }
  if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
  return mesh.geometry.boundingBox!.clone().applyMatrix4(mesh.matrixWorld);
}
