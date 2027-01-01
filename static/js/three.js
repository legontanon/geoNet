// Single entry point for Three.js: every module imports THREE from here, never from a CDN or a global.
import * as THREE from '../vendor/three/three.module.js';
export * from '../vendor/three/three.module.js';

// All colours, themes and light intensities were authored under r128, which rendered without colour
// management. Keep that look: use hex colours as-is and write them to the screen unconverted.
THREE.ColorManagement.enabled = false;

// r155 switched to physical light units; ambient, hemisphere and directional intensities must be
// multiplied by PI to match their r128 brightness.
export const LEGACY_LIGHT_SCALE = Math.PI;

export function applyLegacyOutput(renderer) {
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  return renderer;
}
