import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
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
      this.group.add(this.solid(h.print, 0xf2b705), this.bed(h, p.bed ?? [220, 220, 250]));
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
    const shaded = toCreasedNormals(g, 0.45); // smooth curves, crisp edges
    g.dispose();
    return new THREE.Mesh(shaded, new THREE.MeshStandardMaterial({ color, roughness: 0.65 }));
  }

  /** The printer's bed at its real size, with a line every 10 mm. */
  private bed(h: Holder, [w, d]: [number, number, number]): THREE.LineSegments {
    const c = new THREE.Box3().setFromArray(h.print.positions).getCenter(new THREE.Vector3());
    const x0 = c.x - w / 2, y0 = c.y - d / 2, pts: number[] = [], colors: number[] = [];
    const line = (v: number[], edge: boolean) => {
      pts.push(...v);
      const k = new THREE.Color(edge ? 0x4d5f55 : 0xb4beb7);
      colors.push(...k.toArray(), ...k.toArray());
    };
    for (let x = 0; x < w; x += 10) line([x0 + x, y0, -0.05, x0 + x, y0 + d, -0.05], x === 0);
    for (let y = 0; y < d; y += 10) line([x0, y0 + y, -0.05, x0 + w, y0 + y, -0.05], y === 0);
    line([x0 + w, y0, -0.05, x0 + w, y0 + d, -0.05], true); line([x0, y0 + d, -0.05, x0 + w, y0 + d, -0.05], true);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    return new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true }));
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
