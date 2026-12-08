import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { MountDef } from "@/lib/repo";
import { Character, type Motion } from "./character";
import { light } from "./celMaterial";
import { Mount } from "./mount";

// The key light keeps this direction relative to the camera, so the side in view is the lit one.
const LIGHT_IN_VIEW = new THREE.Vector3(-0.45, 0.55, 0.7).normalize();
// Below this width (px) the centred character reaches the motion buttons.
const NARROW_STAGE = 600;
// A mounted character is framed from this far round to its left, so the animal's length shows.
const MOUNTED_VIEW_ANGLE = THREE.MathUtils.degToRad(35);
// No frame counts as longer than Unity's default maximum delta time, as in the game: the goats' ears step by the frame's
// time, and a tab shown again after a while would fling them.
const MAX_FRAME_SECONDS = 1 / 3;

/** What the stage's buttons pick; on a mount, anything but idle is the mount's run. */
export type StageMotion = Extract<Motion, "idle" | "walk" | "run" | "fastRun">;

const seatPosition = new THREE.Vector3();
const seatQuaternion = new THREE.Quaternion();

export class Viewer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(30, 1, 0.01, 1000);
  readonly controls: OrbitControls;
  character: Character | null = null;
  mount: Mount | null = null;
  private motion: StageMotion = "idle";
  private mountTicket = 0;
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

  /** Seats the character on a mount, or with null puts it back on its feet; of quick calls, the last wins. */
  async setMount(def: MountDef | null) {
    const ticket = ++this.mountTicket;
    if (this.mount?.def === def) return;
    const mount = def ? await Mount.load(def) : null;
    if (ticket !== this.mountTicket) {
      mount?.dispose();
      return;
    }
    this.mount?.dispose();
    this.mount = mount;
    if (mount) this.scene.add(mount.root);
    else this.character?.stand();
    this.mount?.update(0);
    await this.setMotion(this.motion);
    if (ticket !== this.mountTicket) return;
    this.character?.finishBlend();
    this.frameCharacter();
  }

  /** Plays a motion; on a mount the animal idles or runs and the character rides it, as the game's horse riding. */
  async setMotion(motion: StageMotion) {
    this.motion = motion;
    if (!this.character) return;
    if (this.mount) {
      const running = motion !== "idle";
      this.mount.setRunning(running);
      await this.character.setMotion(running ? "mountedRun" : "mountedIdle", this.mount.lead);
    } else {
      await this.character.setMotion(motion);
    }
  }

  /** Frames the character (and its mount) from the front, or on a mount from the front-left, after its parts are on. */
  frameCharacter() {
    if (!this.character) return;
    if (this.mount) {
      this.mount.seatPose(seatPosition, seatQuaternion);
      this.character.follow(seatPosition, seatQuaternion);
    }
    this.scene.updateMatrixWorld(true);
    const box = new THREE.Box3();
    const add = (mesh: THREE.Mesh) => {
      const skinned = mesh as THREE.SkinnedMesh;
      if (!mesh.visible) return;
      if (skinned.isSkinnedMesh) {
        skinned.computeBoundingBox();
        box.union(skinned.boundingBox!.clone().applyMatrix4(skinned.matrixWorld));
      }
    };
    this.character.root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) add(o as THREE.Mesh);
    });
    for (const mesh of this.mount?.meshes() ?? []) add(mesh);
    if (box.isEmpty()) return;
    // Room above the head for a crown, which floats there, and on a narrow stage room under the feet for the motion
    // buttons in its bottom-left corner.
    const bodyHeight = box.max.y - box.min.y;
    box.max.y += bodyHeight * 0.12;
    if (this.host.clientWidth < NARROW_STAGE) box.min.y -= bodyHeight * 0.18;
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const angle = this.mount ? MOUNTED_VIEW_ANGLE : 0;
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
    this.mount?.update(dt);
    this.character?.update(dt);
    if (this.mount && this.character) {
      this.mount.seatPose(seatPosition, seatQuaternion);
      this.character.follow(seatPosition, seatQuaternion);
    }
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
