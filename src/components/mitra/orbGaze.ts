export interface GazePoint {
  readonly x: number;
  readonly y: number;
}

export interface GazeBox {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** Distance, in orb diameters, at which the gaze reaches its full offset. */
export const FULL_GAZE_DIAMETERS = 4;

/** Direction from the orb's centre to the pointer as a vector of length at most
 * 1 (the `--lx` / `--ly` the stylesheet scales into an eye and body offset).
 * `null` pointer, or one exactly on the centre, means "look straight ahead". */
export function gazeVector(point: GazePoint | null, box: GazeBox): GazePoint {
  if (point === null) return { x: 0, y: 0 };
  const reach = Math.max(box.width, 1) * FULL_GAZE_DIAMETERS;
  const dx = (point.x - (box.left + box.width / 2)) / reach;
  const dy = (point.y - (box.top + box.height / 2)) / reach;
  const length = Math.hypot(dx, dy);
  const scale = length > 1 ? 1 / length : 1;
  return { x: dx * scale || 0, y: dy * scale || 0 };
}
