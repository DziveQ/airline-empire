/**
 * Small procedural 3D aircraft in the airline's livery. Shape is derived
 * from the model category and size, not from real geometry: enough to tell
 * a turboprop from a jumbo at a glance.
 */
import { useEffect, useRef } from 'react';
import * as THREE from 'three';

export interface AircraftShape {
  category: string;
  freighter: boolean;
  /** Seats for passenger models, payload tonnes for freighters. */
  size: number;
  name: string;
}

interface Spec {
  length: number;
  radius: number;
  span: number;
  sweep: number;
  engines: 0 | 2 | 4;
  props: boolean;
  highWing: boolean;
  tTail: boolean;
  rearEngines: boolean;
  hump: boolean;
}

function specFor(s: AircraftShape): Spec {
  const n = s.name.toLowerCase();
  const four = /747|a340|a380|a346|a343|744|748|bae|146/.test(n);
  const base: Spec = { length: 3.6, radius: 0.2, span: 3.4, sweep: 0.5, engines: 2, props: false, highWing: false, tTail: false, rearEngines: false, hump: false };
  switch (s.category) {
    case 'turboprop':
      return { ...base, length: 2.6, radius: 0.15, span: 3.0, sweep: 0.05, props: true, highWing: !/beech|1900|saab|340|b190/.test(n), tTail: /atr|q400|dash|dhc|q300/.test(n) };
    case 'regional':
      return { ...base, length: 3.0, radius: 0.16, span: 2.6, sweep: 0.42, rearEngines: /crj|e145|erj/.test(n), tTail: /crj|e145|erj/.test(n) };
    case 'widebody':
      return { ...base, length: 4.6, radius: 0.3, span: 4.4, sweep: 0.62, engines: four ? 4 : 2 };
    case 'jumbo':
      return { ...base, length: 5.0, radius: 0.34, span: 4.8, sweep: 0.66, engines: 4, hump: /747|744|748/.test(n) };
    case 'freighter': {
      const big = s.size >= 60;
      return { ...base, length: big ? 4.6 : s.size >= 20 ? 3.6 : 2.6, radius: big ? 0.3 : s.size >= 20 ? 0.2 : 0.15, span: big ? 4.4 : 3.4, sweep: s.size < 12 ? 0.05 : 0.55, props: s.size < 12, highWing: s.size < 12, tTail: s.size < 12, engines: four ? 4 : 2, hump: /747|748/.test(n) };
    }
    default:
      return base;
  }
}

function buildAircraft(spec: Spec, livery: string, freighter: boolean): THREE.Group {
  const g = new THREE.Group();
  const white = new THREE.MeshStandardMaterial({ color: '#f4f6f8', roughness: 0.45, metalness: 0.1, side: THREE.DoubleSide });
  const grey = new THREE.MeshStandardMaterial({ color: '#aab3bf', roughness: 0.5, metalness: 0.35 });
  const dark = new THREE.MeshStandardMaterial({ color: '#2a3442', roughness: 0.4 });
  const paint = new THREE.MeshStandardMaterial({ color: livery, roughness: 0.4, metalness: 0.05, side: THREE.DoubleSide });
  const { length: L, radius: R } = spec;

  // Fuselage: cylinder with nose and tail cones, along the X axis.
  const body = new THREE.Mesh(new THREE.CylinderGeometry(R, R, L * 0.7, 32), white);
  body.rotation.z = Math.PI / 2;
  g.add(body);
  const nose = new THREE.Mesh(new THREE.SphereGeometry(R, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), white);
  nose.scale.set(1, 1.7, 1);
  nose.rotation.z = -Math.PI / 2;
  nose.position.x = L * 0.35;
  g.add(nose);
  const tail = new THREE.Mesh(new THREE.ConeGeometry(R, L * 0.28, 32), white);
  tail.rotation.z = Math.PI / 2;
  tail.position.set(-L * 0.35 - L * 0.14, R * 0.35, 0);
  tail.scale.set(1, 1, 0.92);
  g.add(tail);
  if (spec.hump) {
    const hump = new THREE.Mesh(new THREE.CapsuleGeometry(R * 0.62, L * 0.18, 8, 24), white);
    hump.rotation.z = Math.PI / 2;
    hump.position.set(L * 0.24, R * 0.55, 0);
    g.add(hump);
  }
  // Cockpit windows.
  const cockpit = new THREE.Mesh(new THREE.BoxGeometry(R * 0.5, R * 0.22, R * 1.3), dark);
  cockpit.position.set(L * 0.35 + R * 0.75, R * 0.48, 0);
  cockpit.rotation.z = -0.5;
  g.add(cockpit);
  // Cheatline stripe in livery color, and window band for passenger models.
  const stripe = new THREE.Mesh(new THREE.CylinderGeometry(R * 1.005, R * 1.005, L * 0.66, 32, 1, true, Math.PI * 0.62, Math.PI * 0.12), paint);
  stripe.rotation.z = Math.PI / 2;
  g.add(stripe);
  const stripe2 = stripe.clone();
  stripe2.rotation.x = Math.PI;
  stripe2.rotation.z = Math.PI / 2;
  g.add(stripe2);
  if (!freighter) {
    const band = new THREE.MeshStandardMaterial({ color: '#2a3442', roughness: 0.3 });
    for (const side of [1, -1]) {
      const w = new THREE.Mesh(new THREE.CylinderGeometry(R * 1.004, R * 1.004, L * 0.58, 32, 1, true, Math.PI * 0.46, Math.PI * 0.04), band);
      w.rotation.z = Math.PI / 2;
      if (side < 0) w.rotation.x = Math.PI;
      g.add(w);
    }
  }
  // Belly in grey.
  const belly = new THREE.Mesh(new THREE.CylinderGeometry(R * 1.003, R * 1.003, L * 0.7, 32, 1, true, Math.PI * 1.25, Math.PI * 0.5), grey);
  belly.rotation.z = Math.PI / 2;
  belly.rotation.x = Math.PI / 2;
  g.add(belly);

  // Wings: a swept trapezoid extruded thin.
  const wingY = spec.highWing ? R * 0.85 : -R * 0.45;
  const wingX = spec.highWing ? L * 0.05 : L * 0.02;
  const half = spec.span / 2;
  const root = L * 0.17;
  const tip = root * 0.32;
  const sweepX = half * spec.sweep * 0.55;
  const wingShape = (s: number) => {
    const sh = new THREE.Shape();
    sh.moveTo(0, 0);
    sh.lineTo(-sweepX, s * half);
    sh.lineTo(-sweepX - tip, s * half);
    sh.lineTo(-root, 0);
    sh.closePath();
    return sh;
  };
  for (const s of [1, -1]) {
    const geo = new THREE.ExtrudeGeometry(wingShape(s), { depth: R * 0.09, bevelEnabled: false });
    const w = new THREE.Mesh(geo, white);
    w.rotation.x = Math.PI / 2;
    w.position.set(wingX + root / 2, wingY + R * 0.045, 0);
    w.rotation.x = Math.PI / 2 - s * (spec.highWing ? -0.02 : 0.06); // dihedral
    g.add(w);
    // Winglet in livery.
    if (!spec.props) {
      const wl = new THREE.Mesh(new THREE.BoxGeometry(tip * 0.8, R * 0.55, R * 0.05), paint);
      wl.position.set(wingX + root / 2 - sweepX - tip / 2, wingY + R * 0.3 + half * 0.06, s * half);
      wl.rotation.z = 0.25;
      g.add(wl);
    }
  }

  // Engines.
  const nacelle = (x: number, y: number, z: number, r: number, len: number) => {
    const e = new THREE.Group();
    const shell = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 0.82, len, 24, 1, true), paint);
    shell.rotation.z = Math.PI / 2;
    e.add(shell);
    const inner = new THREE.Mesh(new THREE.CircleGeometry(r * 0.95, 24), dark);
    inner.rotation.y = Math.PI / 2;
    inner.position.x = len / 2 - 0.001;
    e.add(inner);
    const core = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.45, r * 0.25, len * 0.5, 16), grey);
    core.rotation.z = Math.PI / 2;
    core.position.x = -len * 0.6;
    e.add(core);
    e.position.set(x, y, z);
    return e;
  };
  if (spec.props) {
    for (const s of [1, -1]) {
      const z = s * half * 0.32;
      const n = new THREE.Mesh(new THREE.CapsuleGeometry(R * 0.32, root * 0.9, 6, 16), white);
      n.rotation.z = Math.PI / 2;
      n.position.set(wingX + root * 0.1, wingY - R * 0.05, z);
      g.add(n);
      const disc = new THREE.Mesh(new THREE.CircleGeometry(R * 1.25, 32), new THREE.MeshBasicMaterial({ color: '#2a3442', transparent: true, opacity: 0.18, side: THREE.DoubleSide }));
      disc.rotation.y = Math.PI / 2;
      disc.position.set(wingX + root * 0.1 + root * 0.62, wingY - R * 0.05, z);
      g.add(disc);
      const hub = new THREE.Mesh(new THREE.ConeGeometry(R * 0.22, R * 0.4, 16), paint);
      hub.rotation.z = -Math.PI / 2;
      hub.position.set(wingX + root * 0.1 + root * 0.7, wingY - R * 0.05, z);
      g.add(hub);
    }
  } else if (spec.rearEngines) {
    for (const s of [1, -1]) g.add(nacelle(-L * 0.3, R * 0.45, s * R * 1.55, R * 0.42, L * 0.15));
  } else {
    const er = R * (spec.engines === 4 ? 0.42 : 0.55);
    const spots = spec.engines === 4 ? [0.36, 0.66] : [0.36];
    for (const s of [1, -1])
      for (const f of spots) {
        const z = s * half * f;
        g.add(nacelle(wingX + root * 0.3 - sweepX * f, wingY - er * 1.15, z, er, L * 0.14));
      }
  }

  // Tail: vertical fin in livery, horizontal stabilizers.
  const finH = R * (spec.tTail ? 2.6 : 2.9);
  const finShape = new THREE.Shape();
  finShape.moveTo(0, 0);
  finShape.lineTo(-finH * 0.75, finH);
  finShape.lineTo(-finH * 1.15, finH);
  finShape.lineTo(-L * 0.2, 0);
  finShape.closePath();
  const fin = new THREE.Mesh(new THREE.ExtrudeGeometry(finShape, { depth: R * 0.1, bevelEnabled: false }), paint);
  fin.position.set(-L * 0.3, R * 0.55, -R * 0.05);
  g.add(fin);
  const stabSpan = spec.span * 0.19;
  const stabY = spec.tTail ? R * 0.55 + finH * 0.97 : R * 0.35;
  const stabX = spec.tTail ? -L * 0.3 - finH * 0.95 : -L * 0.5;
  for (const s of [1, -1]) {
    const sh = new THREE.Shape();
    const rootC = L * 0.1;
    sh.moveTo(0, 0);
    sh.lineTo(-stabSpan * 0.5, s * stabSpan);
    sh.lineTo(-stabSpan * 0.5 - rootC * 0.4, s * stabSpan);
    sh.lineTo(-rootC, 0);
    sh.closePath();
    const st = new THREE.Mesh(new THREE.ExtrudeGeometry(sh, { depth: R * 0.06, bevelEnabled: false }), white);
    st.rotation.x = Math.PI / 2;
    st.position.set(stabX + rootC * 0.6, stabY, 0);
    g.add(st);
  }

  // Center the model.
  const box = new THREE.Box3().setFromObject(g);
  const c = box.getCenter(new THREE.Vector3());
  g.children.forEach((o) => o.position.sub(c));
  return g;
}

export function Aircraft3D({ shape, color, className = 'h-[180px]' }: { shape: AircraftShape; color: string; className?: string }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = host.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    renderer.setSize(el.clientWidth, el.clientHeight);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(28, el.clientWidth / Math.max(1, el.clientHeight), 0.1, 100);
    scene.add(new THREE.HemisphereLight('#ffffff', '#8a96a8', 2.2));
    const sun = new THREE.DirectionalLight('#ffffff', 2.4);
    sun.position.set(3, 6, 4);
    scene.add(sun);

    const spec = specFor(shape);
    const plane = buildAircraft(spec, color, shape.freighter);
    plane.rotation.x = 0.06;
    scene.add(plane);
    const dist = Math.max(spec.length, spec.span) * 1.5;
    camera.position.set(dist * 0.55, dist * 0.42, dist * 0.75);
    camera.lookAt(0, 0, 0);

    // Drag to turn; otherwise a slow turntable.
    let drag: { x: number; rot: number } | null = null;
    let idleAt = 0;
    const onDown = (e: PointerEvent) => {
      drag = { x: e.clientX, rot: plane.rotation.y };
      el.setPointerCapture(e.pointerId);
    };
    const onMove = (e: PointerEvent) => {
      if (drag) plane.rotation.y = drag.rot + (e.clientX - drag.x) * 0.012;
    };
    const onUp = () => {
      drag = null;
      idleAt = performance.now();
    };
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);

    const ro = new ResizeObserver(() => {
      renderer.setSize(el.clientWidth, Math.max(1, el.clientHeight));
      camera.aspect = el.clientWidth / Math.max(1, el.clientHeight);
      camera.updateProjectionMatrix();
    });
    ro.observe(el);

    let raf = 0;
    let last = performance.now();
    const loop = (t: number) => {
      const dt = Math.min(0.05, (t - last) / 1000);
      last = t;
      if (!drag && t - idleAt > 1500) plane.rotation.y += dt * 0.35;
      renderer.render(scene, camera);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      plane.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose();
        const mat = m.material as THREE.Material | undefined;
        mat?.dispose?.();
      });
      renderer.dispose();
      el.removeChild(renderer.domElement);
    };
  }, [shape.category, shape.freighter, shape.size, shape.name, color]);
  return <div ref={host} className={`relative w-full cursor-grab active:cursor-grabbing rounded-[6px] bg-head border border-line-2 ${className}`} title="Drag to turn" />;
}
