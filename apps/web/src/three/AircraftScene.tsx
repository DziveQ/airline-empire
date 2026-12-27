/**
 * Interactive 3D aircraft: orbit and zoom, exterior and x-ray modes, hover
 * outlines with a tooltip, click to fly the camera to a part. Parts are
 * invisible boxes from the aircraft spec (three/specs), drawn over the GLB.
 * Loaded lazily so three.js stays out of the first bundle.
 */
import { Component, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Edges, Html, OrbitControls, TransformControls, useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import type { AircraftSpec, PartGroupId, PartVolume } from './specs';

export type ViewMode = 'exterior' | 'xray';

export interface PartInfo {
  label: string;
  condition: number | null;
  level: number;
  maxLevel: number;
}

interface SceneProps {
  spec: AircraftSpec;
  mode: ViewMode;
  parts: Record<PartGroupId, PartInfo>;
  selected: PartGroupId | null;
  onSelect: (g: PartGroupId | null) => void;
  /** Part volume editor (development tool). */
  edit: boolean;
  volumes: PartVolume[];
  onVolumes: (v: PartVolume[]) => void;
  onMissing: () => void;
}

const DEG = Math.PI / 180;

function conditionColor(c: number | null): string {
  if (c === null) return '#4a7dff';
  return c >= 0.6 ? '#22c58b' : c >= 0.3 ? '#f5b63f' : '#f0524f';
}

/** Model scale and offset so the aircraft is `lengthM` long, centred, wheels on y = 0. */
function useNormalized(scene: THREE.Object3D, lengthM: number) {
  return useMemo(() => {
    const box = new THREE.Box3().setFromObject(scene);
    const len = Math.max(1e-6, box.max.z - box.min.z);
    const s = lengthM / len;
    const cx = (box.max.x + box.min.x) / 2;
    const cz = (box.max.z + box.min.z) / 2;
    return { s, offset: new THREE.Vector3(-cx * s, -box.min.y * s, -cz * s) };
  }, [scene, lengthM]);
}

function Model({ spec, mode, children, onReady }: { spec: AircraftSpec; mode: ViewMode; children: (s: number, offset: THREE.Vector3) => ReactNode; onReady: (s: number, offset: THREE.Vector3) => void }) {
  const gltf = useGLTF(spec.file);
  const scene = useMemo(() => gltf.scene.clone(true), [gltf.scene]);
  const { s, offset } = useNormalized(scene, spec.lengthM);
  const originals = useRef(new Map<THREE.Mesh, THREE.Material | THREE.Material[]>());
  const xray = useMemo(() => new THREE.MeshStandardMaterial({ color: '#7fa6ff', transparent: true, opacity: 0.1, depthWrite: false, roughness: 1 }), []);
  useEffect(() => onReady(s, offset), [s, offset, onReady]);
  useEffect(() => {
    scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      if (!originals.current.has(m)) originals.current.set(m, m.material);
      m.material = mode === 'xray' ? xray : originals.current.get(m)!;
      m.raycast = () => {};
    });
  }, [scene, mode, xray]);
  return (
    <group position={offset} scale={s}>
      <primitive object={scene} />
      {children(s, offset)}
    </group>
  );
}

/** Simple, clearly labelled stand-in used when the GLB file is missing. */
function Placeholder({ spec, children, onReady }: { spec: AircraftSpec; children: (s: number, offset: THREE.Vector3) => ReactNode; onReady: (s: number, offset: THREE.Vector3) => void }) {
  // Proportions in the spec's model units (length about 95 units, nose towards +z).
  const s = spec.lengthM / 95;
  const offset = useMemo(() => new THREE.Vector3(0, 0, 0), []);
  useEffect(() => onReady(s, offset), [s, offset, onReady]);
  const mat = <meshStandardMaterial color="#3a4150" roughness={0.9} />;
  return (
    <group scale={s}>
      <mesh position={[0, 9.5, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[5.6, 5.6, 90, 24]} />
        {mat}
      </mesh>
      <mesh position={[0, 8.5, -3]}>
        <boxGeometry args={[88, 1.2, 9]} />
        {mat}
      </mesh>
      <mesh position={[0, 20, -42]}>
        <boxGeometry args={[1.2, 20, 8]} />
        {mat}
      </mesh>
      <Html position={[0, 24, 0]} center className="pointer-events-none">
        <div className="whitespace-nowrap border border-warn-line bg-warn-bg px-2 py-1 text-[11px] font-semibold text-warn">PLACEHOLDER: 3D model file missing</div>
      </Html>
      {children(s, offset)}
    </group>
  );
}

class ModelBoundary extends Component<{ fallback: ReactNode; onError: () => void; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch() {
    this.props.onError();
  }
  override render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function Volumes({
  volumes,
  parts,
  mode,
  selected,
  onSelect,
  edit,
  onVolumes,
}: {
  volumes: PartVolume[];
  parts: Record<PartGroupId, PartInfo>;
  mode: ViewMode;
  selected: PartGroupId | null;
  onSelect: (g: PartGroupId | null) => void;
  edit: boolean;
  onVolumes: (v: PartVolume[]) => void;
}) {
  const [hover, setHover] = useState<string | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [tmode, setTmode] = useState<'translate' | 'scale'>('translate');
  const refs = useRef(new Map<string, THREE.Mesh>());
  const hovered = volumes.find((v) => v.id === hover);
  useEffect(() => {
    if (!edit) setEditId(null);
  }, [edit]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (edit && (e.key === 's' || e.key === 'g')) setTmode(e.key === 's' ? 'scale' : 'translate');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [edit]);
  const editMesh = editId ? refs.current.get(editId) : undefined;
  return (
    <>
      {volumes.map((v) => {
        const info = parts[v.group];
        const isSel = selected === v.group;
        const isHover = hover === v.id || (hover !== null && volumes.find((x) => x.id === hover)?.group === v.group);
        const opacity = edit ? 0.3 : mode === 'xray' ? (isSel ? 0.55 : 0.32) : isSel ? 0.12 : 0;
        const color = edit ? (editId === v.id ? '#ffd166' : '#ffffff') : mode === 'xray' ? conditionColor(info?.condition ?? null) : '#ffffff';
        return (
          <mesh
            key={v.id}
            ref={(m) => {
              if (m) refs.current.set(v.id, m);
              else refs.current.delete(v.id);
            }}
            position={v.pos}
            rotation={[0, v.rotY * DEG, 0]}
            onPointerOver={(e) => {
              e.stopPropagation();
              setHover(v.id);
              document.body.style.cursor = 'pointer';
            }}
            onPointerOut={() => {
              setHover((h) => (h === v.id ? null : h));
              document.body.style.cursor = '';
            }}
            onClick={(e) => {
              e.stopPropagation();
              if (edit) setEditId(v.id);
              else onSelect(v.group);
            }}
          >
            <boxGeometry args={v.size} />
            <meshBasicMaterial color={color} transparent opacity={opacity} depthWrite={false} />
            {(isHover || isSel || edit) && <Edges color={isHover || edit ? '#ffffff' : '#9fbcff'} />}
          </mesh>
        );
      })}
      {hovered && !edit && (
        <Html position={[hovered.pos[0], hovered.pos[1] + hovered.size[1] / 2 + 1.5, hovered.pos[2]]} center className="pointer-events-none">
          <div className="glass whitespace-nowrap px-2.5 py-1.5 text-[11.5px] leading-tight">
            <div className="font-semibold text-ink">{hovered.label}</div>
            <div className="text-ink-3">
              {parts[hovered.group]?.condition === null || parts[hovered.group]?.condition === undefined ? 'No wear tracking' : `Condition ${Math.round((parts[hovered.group].condition ?? 0) * 100)}%`} · Level {parts[hovered.group]?.level ?? 1}/{parts[hovered.group]?.maxLevel ?? 1}
            </div>
          </div>
        </Html>
      )}
      {edit && editMesh && (
        <TransformControls
          object={editMesh}
          mode={tmode}
          onObjectChange={() => {
            const m = refs.current.get(editId!);
            if (!m) return;
            const r = (n: number) => Math.round(n * 10) / 10;
            onVolumes(
              volumes.map((v) =>
                v.id === editId
                  ? { ...v, pos: [r(m.position.x), r(m.position.y), r(m.position.z)], size: [r(v.size[0] * m.scale.x), r(v.size[1] * m.scale.y), r(v.size[2] * m.scale.z)] }
                  : v,
              ),
            );
            m.scale.set(1, 1, 1);
          }}
        />
      )}
    </>
  );
}

/** Moves the orbit target and camera smoothly to a goal, then stops. */
function CameraRig({ goal }: { goal: { target: THREE.Vector3; dist: number; key: number } | null }) {
  const { camera, controls } = useThree() as unknown as { camera: THREE.PerspectiveCamera; controls: OrbitControlsImpl | null };
  const active = useRef(false);
  const dest = useRef(new THREE.Vector3());
  useEffect(() => {
    if (!goal || !controls) return;
    const dir = camera.position.clone().sub(controls.target).normalize();
    if (dir.y < 0.25) dir.y = 0.25;
    dir.normalize();
    dest.current.copy(goal.target).addScaledVector(dir, goal.dist);
    active.current = true;
  }, [goal, camera, controls]);
  useFrame((_, dt) => {
    if (!active.current || !goal || !controls) return;
    const k = 1 - Math.exp(-dt * 5);
    controls.target.lerp(goal.target, k);
    camera.position.lerp(dest.current, k);
    controls.update();
    if (camera.position.distanceTo(dest.current) < 0.05 && controls.target.distanceTo(goal.target) < 0.05) active.current = false;
  });
  return null;
}

export default function AircraftScene({ spec, mode, parts, selected, onSelect, edit, volumes, onVolumes, onMissing }: SceneProps) {
  const [xf, setXf] = useState<{ s: number; offset: THREE.Vector3 } | null>(null);
  const [goal, setGoal] = useState<{ target: THREE.Vector3; dist: number; key: number } | null>(null);
  const onReady = useMemo(() => (s: number, offset: THREE.Vector3) => setXf((p) => (p && p.s === s && p.offset.equals(offset) ? p : { s, offset })), []);
  // Fly to the selected part group (centre of its volumes), or back to the whole aircraft.
  useEffect(() => {
    if (!xf) return;
    const vs = volumes.filter((v) => v.group === selected);
    if (!selected || !vs.length) {
      setGoal({ target: new THREE.Vector3(0, spec.lengthM * 0.1, 0), dist: spec.lengthM * 1.55, key: Date.now() });
      return;
    }
    const c = new THREE.Vector3();
    let r = 0;
    for (const v of vs) c.add(new THREE.Vector3(...v.pos));
    c.divideScalar(vs.length);
    for (const v of vs) r = Math.max(r, new THREE.Vector3(...v.pos).distanceTo(c) + Math.max(...v.size) / 2);
    const world = c.multiplyScalar(xf.s).add(xf.offset);
    setGoal({ target: world, dist: Math.max(12, r * xf.s * 3.2), key: Date.now() });
  }, [selected, xf, volumes, spec.lengthM]);
  const content = (s: number) => (
    <Volumes volumes={volumes} parts={parts} mode={mode} selected={selected} onSelect={onSelect} edit={edit} onVolumes={onVolumes} key={s} />
  );
  return (
    <Canvas camera={{ position: [40, 19, 48], fov: 38, near: 0.5, far: 600 }} dpr={[1, 1.75]} onPointerMissed={() => !edit && onSelect(null)}>
      <color attach="background" args={['#0a0c11']} />
      <fog attach="fog" args={['#0a0c11', 90, 220]} />
      <hemisphereLight intensity={0.85} color="#dfe6ff" groundColor="#15181f" />
      <directionalLight position={[25, 40, 20]} intensity={1.7} />
      <directionalLight position={[-30, 20, -25]} intensity={0.5} color="#9fb4ff" />
      <ModelBoundary
        onError={onMissing}
        fallback={
          <Placeholder spec={spec} onReady={onReady}>
            {content}
          </Placeholder>
        }
      >
        <Suspense fallback={null}>
          <Model spec={spec} mode={mode} onReady={onReady}>
            {content}
          </Model>
        </Suspense>
      </ModelBoundary>
      <gridHelper args={[160, 64, '#2b3140', '#161a22']} position={[0, 0.01, 0]} />
      <OrbitControls makeDefault enableDamping dampingFactor={0.12} minDistance={6} maxDistance={140} maxPolarAngle={Math.PI * 0.49} enabled />
      <CameraRig goal={goal} />
    </Canvas>
  );
}
