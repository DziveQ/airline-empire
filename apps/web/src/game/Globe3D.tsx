/**
 * 3D globe (three.js). Land is painted onto an equirectangular canvas
 * texture with d3-geo; routes are lifted great-circle arcs; airports and
 * live flights are point clouds. Drag to rotate, scroll to zoom, click an
 * airport to select it.
 */
import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { geoEquirectangular, geoGraticule10, geoInterpolate, geoPath, type GeoPermissibleObjects } from 'd3-geo';
import { feature } from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import world from 'world-atlas/countries-110m.json';
import type { ViewData } from '../api';

type Airport = ViewData['airports'][number];
type MapData = ViewData['map'];

const R = 1;

export function latLonToVec3(lat: number, lon: number, r = R): THREE.Vector3 {
  const phi = ((90 - lat) * Math.PI) / 180;
  const theta = ((lon + 180) * Math.PI) / 180;
  return new THREE.Vector3(-r * Math.sin(phi) * Math.cos(theta), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(theta));
}

let landCanvas: HTMLCanvasElement | null = null;
function landTextureCanvas(): HTMLCanvasElement {
  if (landCanvas) return landCanvas;
  const W = 4096;
  const H = 2048;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  const proj = geoEquirectangular().scale(W / (2 * Math.PI)).translate([W / 2, H / 2]);
  const path = geoPath(proj, ctx);
  ctx.fillStyle = '#0d1828';
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(255,255,255,0.045)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  path(geoGraticule10());
  ctx.stroke();
  const topo = world as unknown as Topology<{ countries: GeometryCollection }>;
  const countries = feature(topo, topo.objects.countries);
  ctx.fillStyle = '#223551';
  ctx.strokeStyle = 'rgba(140,170,210,0.45)';
  ctx.lineWidth = 1.6;
  for (const f of countries.features) {
    ctx.beginPath();
    path(f as GeoPermissibleObjects);
    ctx.fill();
    ctx.stroke();
  }
  landCanvas = c;
  return c;
}

function arcPoints(a: Airport, b: Airport, segments = 48): THREE.Vector3[] {
  const interp = geoInterpolate([a.lon, a.lat], [b.lon, b.lat]);
  const va = latLonToVec3(a.lat, a.lon);
  const vb = latLonToVec3(b.lat, b.lon);
  const angle = va.angleTo(vb);
  const lift = 0.012 + angle * 0.09;
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const [lon, lat] = interp(t);
    pts.push(latLonToVec3(lat, lon, R + 0.003 + Math.sin(Math.PI * t) * lift));
  }
  return pts;
}

function arcPoint(a: Airport, b: Airport, t: number): THREE.Vector3 {
  const [lon, lat] = geoInterpolate([a.lon, a.lat], [b.lon, b.lat])(t);
  const angle = latLonToVec3(a.lat, a.lon).angleTo(latLonToVec3(b.lat, b.lon));
  return latLonToVec3(lat, lon, R + 0.003 + Math.sin(Math.PI * t) * (0.012 + angle * 0.09));
}

const dotTexture = (() => {
  let tex: THREE.Texture | null = null;
  return () => {
    if (tex) return tex;
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const ctx = c.getContext('2d')!;
    ctx.beginPath();
    ctx.arc(32, 32, 26, 0, Math.PI * 2);
    ctx.fillStyle = '#fff';
    ctx.fill();
    tex = new THREE.CanvasTexture(c);
    return tex;
  };
})();

function pointsObject(positions: THREE.Vector3[], colors: THREE.Color[], size: number): THREE.Points {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions.flatMap((p) => [p.x, p.y, p.z]), 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors.flatMap((c) => [c.r, c.g, c.b]), 3));
  const m = new THREE.PointsMaterial({ size, vertexColors: true, map: dotTexture(), alphaTest: 0.5, sizeAttenuation: true, depthWrite: false });
  return new THREE.Points(g, m);
}

function disposeGroup(g: THREE.Group): void {
  for (const o of [...g.children]) {
    g.remove(o);
    const obj = o as THREE.Mesh;
    obj.geometry?.dispose();
    const mat = obj.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
    else mat?.dispose();
  }
}

export interface Globe3DProps {
  airports?: Airport[];
  map?: MapData;
  showCompetitors?: boolean;
  showAllAirports?: boolean;
  selected?: string | null;
  onSelect?: (code: string | null) => void;
  /** Airport to face on first render. */
  focus?: string;
  height?: string;
  /** Decorative mode: slow spin, no interaction. */
  ambient?: boolean;
  className?: string;
}

interface SceneRefs {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  data: THREE.Group;
  pickable: { points: THREE.Points; codes: string[] } | null;
}

export function Globe3D({ airports, map, showCompetitors = true, showAllAirports = false, selected, onSelect, focus, height = 'h-[560px]', ambient = false, className = '' }: Globe3DProps) {
  const host = useRef<HTMLDivElement>(null);
  const refs = useRef<SceneRefs | null>(null);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const focused = useRef(false);

  // Scene setup, once.
  useEffect(() => {
    const el = host.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    renderer.setSize(el.clientWidth, el.clientHeight);
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(35, el.clientWidth / Math.max(1, el.clientHeight), 0.05, 50);
    camera.position.set(0, 0.6, 3.6);

    const tex = new THREE.CanvasTexture(landTextureCanvas());
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    const globe = new THREE.Mesh(new THREE.SphereGeometry(R, 96, 64), new THREE.MeshBasicMaterial({ map: tex }));
    scene.add(globe);

    // Thin atmosphere rim.
    const rim = new THREE.Mesh(
      new THREE.SphereGeometry(R * 1.045, 64, 48),
      new THREE.ShaderMaterial({
        transparent: true,
        side: THREE.BackSide,
        depthWrite: false,
        uniforms: {},
        vertexShader: 'varying vec3 vN; void main(){ vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
        fragmentShader: 'varying vec3 vN; void main(){ float i = pow(max(0.0, 0.62 - dot(vN, vec3(0.0,0.0,1.0))), 3.0); gl_FragColor = vec4(0.36,0.58,1.0, i * 1.6); }',
      }),
    );
    scene.add(rim);

    const data = new THREE.Group();
    scene.add(data);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enablePan = false;
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.rotateSpeed = 0.45;
    controls.zoomSpeed = 0.7;
    controls.minDistance = 1.35;
    controls.maxDistance = 6;
    controls.autoRotate = true;
    controls.autoRotateSpeed = ambient ? 0.5 : 0.25;
    controls.enabled = !ambient;
    controls.addEventListener('start', () => (controls.autoRotate = false));

    refs.current = { renderer, scene, camera, controls, data, pickable: null };
    focused.current = false;

    const ro = new ResizeObserver(() => {
      const w = el.clientWidth;
      const h = Math.max(1, el.clientHeight);
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    });
    ro.observe(el);

    // Click to select an airport (ignore drags).
    let down: { x: number; y: number } | null = null;
    const ray = new THREE.Raycaster();
    const onDown = (e: PointerEvent) => (down = { x: e.clientX, y: e.clientY });
    const onUp = (e: PointerEvent) => {
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) return;
      const r = refs.current;
      if (!r?.pickable || !onSelectRef.current) return;
      const rect = renderer.domElement.getBoundingClientRect();
      const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      ray.params.Points = { threshold: 0.012 * camera.position.length() };
      const hits = ray.intersectObject(r.pickable.points).filter((h) => {
        // Only the visible hemisphere.
        const p = h.point.clone().normalize();
        return p.dot(camera.position.clone().normalize()) > 0.05;
      });
      onSelectRef.current(hits.length ? r.pickable.codes[hits[0].index!] : null);
    };
    renderer.domElement.addEventListener('pointerdown', onDown);
    renderer.domElement.addEventListener('pointerup', onUp);

    let raf = 0;
    const loop = () => {
      controls.update();
      renderer.render(scene, camera);
      raf = requestAnimationFrame(loop);
    };
    loop();
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onDown);
      renderer.domElement.removeEventListener('pointerup', onUp);
      controls.dispose();
      disposeGroup(data);
      globe.geometry.dispose();
      (globe.material as THREE.Material).dispose();
      tex.dispose();
      rim.geometry.dispose();
      (rim.material as THREE.Material).dispose();
      renderer.dispose();
      el.removeChild(renderer.domElement);
      refs.current = null;
    };
  }, [ambient]);

  // Face the focus airport once airports are known.
  useEffect(() => {
    const r = refs.current;
    if (!r || focused.current || !airports || !focus) return;
    const a = airports.find((x) => x.code === focus);
    if (!a) return;
    focused.current = true;
    r.camera.position.copy(latLonToVec3(a.lat - 8, a.lon, r.camera.position.length()));
    r.camera.lookAt(0, 0, 0);
  }, [airports, focus]);

  // Data layers.
  useEffect(() => {
    const r = refs.current;
    if (!r) return;
    disposeGroup(r.data);
    r.pickable = null;
    if (!airports) return;
    const byCode = new Map(airports.map((a) => [a.code, a]));

    // Routes
    const own: number[] = [];
    const ownCol: number[] = [];
    const other: number[] = [];
    const otherCol: number[] = [];
    const seen = new Set<string>();
    for (const rt of map?.routes ?? []) {
      if (!rt.own && !showCompetitors) continue;
      const key = `${rt.companyId}:${[rt.origin, rt.destination].sort().join('-')}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const a = byCode.get(rt.origin);
      const b = byCode.get(rt.destination);
      if (!a || !b) continue;
      const pts = arcPoints(a, b);
      const col = new THREE.Color(rt.own ? (rt.profit7 !== null && rt.profit7 < 0 ? '#ff6b5e' : '#5aa2ff') : rt.color);
      const pos = rt.own ? own : other;
      const cols = rt.own ? ownCol : otherCol;
      for (let i = 0; i < pts.length - 1; i++) {
        pos.push(pts[i].x, pts[i].y, pts[i].z, pts[i + 1].x, pts[i + 1].y, pts[i + 1].z);
        cols.push(col.r, col.g, col.b, col.r, col.g, col.b);
      }
    }
    const lines = (pos: number[], cols: number[], opacity: number) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
      return new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity, depthWrite: false }));
    };
    if (other.length) r.data.add(lines(other, otherCol, 0.32));
    if (own.length) r.data.add(lines(own, ownCol, 0.95));

    // Airports
    const ownBases = new Set(map?.bases.filter((b) => b.own).map((b) => b.airport) ?? []);
    const otherBases = new Map((map?.bases.filter((b) => !b.own) ?? []).map((b) => [b.airport, b.color]));
    const served = new Set<string>();
    for (const rt of map?.routes ?? []) if (rt.own) {
      served.add(rt.origin);
      served.add(rt.destination);
    }
    const pPos: THREE.Vector3[] = [];
    const pCol: THREE.Color[] = [];
    const codes: string[] = [];
    for (const a of airports) {
      let color: string | null = null;
      if (a.code === selected) color = '#ffffff';
      else if (ownBases.has(a.code)) color = '#4f93ff';
      else if (served.has(a.code)) color = '#a9c8ee';
      else if (showCompetitors && otherBases.has(a.code)) color = otherBases.get(a.code)!;
      else if (showAllAirports && a.open) color = '#5d7088';
      if (!color) continue;
      pPos.push(latLonToVec3(a.lat, a.lon, R + 0.002));
      pCol.push(new THREE.Color(color));
      codes.push(a.code);
    }
    if (pPos.length) {
      const pts = pointsObject(pPos, pCol, 0.026);
      r.data.add(pts);
      r.pickable = { points: pts, codes };
    }

    // Live flights
    const fPos: THREE.Vector3[] = [];
    const fCol: THREE.Color[] = [];
    for (const f of map?.flights ?? []) {
      if (!f.own && !showCompetitors) continue;
      const a = byCode.get(f.from);
      const b = byCode.get(f.to);
      if (!a || !b) continue;
      fPos.push(arcPoint(a, b, f.progress));
      fCol.push(new THREE.Color(f.own ? '#ffc04d' : f.color));
    }
    if (fPos.length) r.data.add(pointsObject(fPos, fCol, 0.022));
  }, [airports, map, showCompetitors, showAllAirports, selected]);

  return <div ref={host} className={`relative w-full ${height} overflow-hidden ${ambient ? '' : 'rounded-[8px] bg-[#0a111b] cursor-grab active:cursor-grabbing'} ${className}`} />;
}
