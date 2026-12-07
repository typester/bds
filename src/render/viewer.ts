import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { Character } from "./character";
import { light } from "./celMaterial";

// The key light keeps this direction relative to the camera, so the side in view is the lit one.
const LIGHT_IN_VIEW = new THREE.Vector3(-0.45, 0.55, 0.7).normalize();

export class Viewer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(30, 1, 0.01, 1000);
  readonly controls: OrbitControls;
  character: Character | null = null;
  private readonly timer = new THREE.Timer();
  private readonly resizeObserver: ResizeObserver;
  private frame = 0;

  constructor(private readonly host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setClearColor(0x15171a);
    host.appendChild(this.renderer.domElement);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.enablePan = false;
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
    // Room above the head for a crown, which floats there.
    box.max.y += (box.max.y - box.min.y) * 0.12;
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const height = Math.max(size.y, size.x);
    const distance = height / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2))) * 1.15;
    this.camera.near = distance / 100;
    this.camera.far = distance * 100;
    this.camera.position.set(center.x, center.y, center.z + distance);
    this.camera.updateProjectionMatrix();
    this.controls.target.copy(center);
    this.controls.minDistance = distance * 0.2;
    this.controls.maxDistance = distance * 3;
    this.controls.update();
  }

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
    cancelAnimationFrame(this.frame);
    this.resizeObserver.disconnect();
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
