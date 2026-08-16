import { ZOOM_MAX, ZOOM_MIN } from '../constants.js';

/**
 * Compute the largest integer zoom that fits the whole map inside a container
 * without cropping: clamp(floor(min(containerW/mapW, containerH/mapH))).
 *
 * All dimensions are in device pixels (map dims = cols/rows * TILE_SIZE, then
 * multiplied by zoom), so the ratio is directly the device-px-per-sprite-px zoom.
 *
 * Kept in its own module (no `window`/DOM references) so it can be unit-tested
 * under the node tsconfig used for test files.
 *
 * @param containerW container width in device px (must be > 0)
 * @param containerH container height in device px (must be > 0)
 * @param mapW map width in device px (cols * TILE_SIZE)
 * @param mapH map height in device px (rows * TILE_SIZE)
 * @param fallback zoom to return when any dimension is invalid/zero (e.g. defaultZoom())
 * @param minZoom lower clamp bound
 * @param maxZoom upper clamp bound
 */
export function computeFitZoom(
  containerW: number,
  containerH: number,
  mapW: number,
  mapH: number,
  fallback: number,
  minZoom = ZOOM_MIN,
  maxZoom = ZOOM_MAX,
): number {
  if (
    !Number.isFinite(containerW) ||
    !Number.isFinite(containerH) ||
    !Number.isFinite(mapW) ||
    !Number.isFinite(mapH) ||
    containerW <= 0 ||
    containerH <= 0 ||
    mapW <= 0 ||
    mapH <= 0
  ) {
    return fallback;
  }
  const fit = Math.floor(Math.min(containerW / mapW, containerH / mapH));
  return Math.max(minZoom, Math.min(maxZoom, fit));
}
