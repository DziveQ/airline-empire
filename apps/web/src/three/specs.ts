/**
 * 3D aircraft specs: which GLB to load per aircraft type and the invisible
 * clickable part volumes over it, in the model's own units (most free models
 * are one mesh, so parts are boxes defined here, not named nodes).
 * Positions are edited with the volume tool in the 3D view (?dev in the URL).
 */
import a320neo from './specs/a320neo.json';

export type PartGroupId = 'gear' | 'engine' | 'tank';

export interface PartVolume {
  id: string;
  group: PartGroupId;
  label: string;
  pos: [number, number, number];
  size: [number, number, number];
  /** Rotation about the vertical axis, degrees. */
  rotY: number;
}

export interface AircraftSpec {
  modelId: string;
  file: string;
  saveAs: string;
  /** Real length in metres; the model is scaled to it. */
  lengthM: number;
  credit: { title: string; author: string; licence: string; url: string; note: string };
  parts: PartVolume[];
}

const SPECS: Record<string, AircraftSpec> = {
  a320neo: a320neo as AircraftSpec,
};

/** Every spec, for the credits list. */
export const MODEL_SPECS: AircraftSpec[] = Object.values(SPECS);

export function specFor(modelId: string): AircraftSpec | null {
  return SPECS[modelId] ?? null;
}
