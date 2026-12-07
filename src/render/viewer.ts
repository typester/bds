import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { Character } from "./character";
import { light } from "./celMaterial";

// The key light keeps this direction relative to the camera, so the side in view is the lit one.
const LIGHT_IN_VIEW = new THREE.Vector3(-0.45, 0.55, 0.7).normalize();
// Below this width (px) the centred character reaches the motion buttons.
const NARROW_STAGE = 600;

export class Viewer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(30, 1, 0.01, 1000);
  readonly controls: OrbitControls;
  character: Character | null = null;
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

  /** Frames the character from the front, after its parts are on. */
  frameCharacter() {
    if (!this.character) return;
    this.character.root.updateMatrixWorld(true);
    const box = new THREE.Box3();
    this.character.root.traverse((o) => {
      const mesh = o as THREE.SkinnedMesh;
      if (!mesh.isSkinnedMesh || !mesh.visible) return;
      mesh.computeBoundingBox();
      box.union(mesh.boundingBox!.clone().applyMatrix4(mesh.matrixWorld));
    });
    if (box.isEmpty()) return;
    // Room above the head for a crown, which floats there, and on a narrow stage room under the feet for the motion
    // buttons in its bottom-left corner.
    const bodyHeight = box.max.y - box.min.y;
    box.max.y += bodyHeight * 0.12;
    if (this.host.clientWidth < NARROW_STAGE) box.min.y -= bodyHeight * 0.18;
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const height = Math.max(size.y, size.x);
    const distance = height / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2))) * 1.15;
    this.camera.near = distance / 100;
    this.camera.far = distance * 100;
    this.camera.position.set(center.x, center.y, center.z + distance);
    this.camera.updateProjectionMatrix();
    this.controls.target.copy(center);
    this.controls.minDistance = distance * 0.12;
    this.controls.maxDistance = distance * 3;
    // Panning and zooming to the pointer move the target; keep it near the body so the character cannot be lost.
    this.controls.cursor.copy(center);
    this.controls.maxTargetRadius = size.y * 0.6;
    this.controls.update();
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
    const dt = this.timer.getDelta();
    this.controls.update();
    this.character?.update(dt);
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
