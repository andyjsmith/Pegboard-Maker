import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Holder, Params } from './holder';
import type { TriMesh } from './stl';
import { boardHoles } from './wall';

export class Preview {
  view: 'wall' | 'bed' = 'wall';
  showTool = true;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(35, 1, 1, 5000);
  private controls: OrbitControls;
  private group = new THREE.Group();
  private framed = '';

  constructor(private cv: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas: cv, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.controls = new OrbitControls(this.camera, cv);
    this.controls.addEventListener('change', () => this.draw());
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a9a90, 1.7), this.group);
    const sun = new THREE.DirectionalLight(0xffffff, 2);
    sun.position.set(-1, 1.6, 1.8);
    this.scene.add(sun);
    this.resize();
    new ResizeObserver(() => this.resize()).observe(cv.parentElement!);
  }

  /** Forget the camera position, e.g. after the tool was turned. */
  reframe(): void { this.framed = ''; }

  show(h: Holder, p: Params): void {
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) {
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
    });
    this.group.clear();
    this.group.rotation.x = this.view === 'bed' ? -Math.PI / 2 : 0;
    if (this.view === 'bed') {
      this.group.add(this.solid(h.print, 0xf2b705), this.grid(h));
    } else {
      this.group.add(this.solid(h.body, 0xf2b705));
      if (h.pegs.indices.length) this.group.add(this.solid(h.pegs, 0xe2571e));
      for (const x of this.showTool ? h.copies : []) {
        const ghost = this.solid(h.ghost, 0x5f7f95);
        Object.assign(ghost.material as THREE.Material, { transparent: true, opacity: 0.35, depthWrite: false });
        ghost.position.x = x;
        this.group.add(ghost);
      }
      this.group.add(this.board(h, p));
    }
    if (this.framed !== this.view) { this.framed = this.view; this.frame(); }
    this.draw();
  }

  private solid(m: TriMesh, color: number): THREE.Mesh {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(m.positions, 3));
    g.setIndex(new THREE.BufferAttribute(m.indices, 1));
    const flat = g.toNonIndexed(); // crisp edges
    g.dispose();
    flat.computeVertexNormals();
    return new THREE.Mesh(flat, new THREE.MeshStandardMaterial({ color, roughness: 0.65 }));
  }

  private grid(h: Holder): THREE.GridHelper {
    const s = Math.ceil((Math.max(...h.printSize) + 40) / 20) * 20;
    const grid = new THREE.GridHelper(s, s / 10, 0x7d8d84, 0xb4beb7);
    const c = new THREE.Box3().setFromArray(h.print.positions).getCenter(new THREE.Vector3());
    grid.rotation.x = Math.PI / 2;
    grid.position.set(c.x, c.y, -0.05);
    return grid;
  }

  private board(h: Holder, p: Params): THREE.Mesh {
    const b = p.board, v = new THREE.Box3().setFromArray(h.body.positions), m = b.pitch * 1.2;
    const x0 = v.min.x - m, x1 = v.max.x + m, y0 = v.min.y - m, y1 = v.max.y + m;
    const s = new THREE.Shape([[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => new THREE.Vector2(x, y)));
    const r = b.hole / 2, k = Math.max(0, b.slot / 2 - r);
    for (const [x, y] of boardHoles(b, h.view.pegs[0] ?? [0, 0], x0 + r + 1, y0 + r + k + 1, x1 - r - 1, y1 - r - k - 1)) {
      const q = new THREE.Path();
      q.absarc(x, y + k, r, 0, Math.PI, false);
      q.absarc(x, y - k, r, Math.PI, 2 * Math.PI, false);
      s.holes.push(q);
    }
    const g = new THREE.ExtrudeGeometry(s, { depth: b.thickness, bevelEnabled: false, curveSegments: 10 });
    g.translate(0, 0, -b.thickness);
    return new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0xa8835c, roughness: 0.9 }));
  }

  private frame(): void {
    this.group.updateMatrixWorld(true);
    const s = new THREE.Box3().setFromObject(this.group.children[0]!).getBoundingSphere(new THREE.Sphere());
    const d = (s.radius * 1.35) / Math.sin((17.5 * Math.PI) / 180) / Math.min(1, this.camera.aspect);
    const dir = this.view === 'bed' ? new THREE.Vector3(0.4, 0.9, 0.9) : new THREE.Vector3(-0.65, 0.5, 1);
    this.controls.target.copy(s.center);
    this.camera.position.copy(s.center).addScaledVector(dir.normalize(), d);
    this.controls.update();
  }

  private resize(): void {
    const { clientWidth: w, clientHeight: h } = this.cv.parentElement!;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.draw();
  }

  private draw(): void { this.renderer.render(this.scene, this.camera); }
}
