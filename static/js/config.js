// Unified graphical configuration object (ready for future settings dialog).
import * as THREE from './three.js';
export const GFX = {
  sphereRadius: 2.6,
  animDurationMs: 120,
  slerpDurationMs: 450,
  renderer: {
    antialias: false,
    powerPreference: 'default',
    maxDpr: 1.5
  },
  camera: {
    fov: 42,
    near: 0.1,
    far: 100,
    defaultZoom: 6.2,
    minZoom: 2.6,
    maxZoom: 10.5,
    zoomWheelSpeed: 0.0045,
    zoomLerp: 0.18,
    orbitSpeed: 0.0055,
    dragThresholdPx: 6
  },
  lights: {
    ambient: { color: 0xcbd5e1, intensity: 0.65 },
    key:     { color: 0xffffff, intensity: 0.85, pos: [4, 6, 8] },
    rim:     { color: 0x38bdf8, intensity: 0.35, pos: [-6, -4, -3] },
    fill:    { color: 0x94a3b8, intensity: 0.25, pos: [-5, 3, 4] }
  },
  geometry: {
    innerShellOffsetFactor: 0.08,
    tileInset: 0.03,
    pipeRadiusFactor: 0.09,
    pipeLiftFactor: 0.06,
    pipeRadialSegments: 8,
    hubScaleFactor: 1.15,
    hubSegW: 10,
    hubSegH: 8,
    elbowScaleFactor: 1.0,
    elbowSegW: 8,
    elbowSegH: 6,
    puckCollarHeight: 0.45,
    puckCoreHeight: 0.55,
    puckSegments: 8,
    puckCollarScale: 2.2,
    puckCoreScale: 1.3,
    puckCoreLiftFactor: 0.28,
    lockDotHeight: 0.35,
    lockDotSegments: 8,
    lockDotCornerFactor: 0.62,
    lockDotLiftFactor: 0.55,
    lockDotScaleFactor: 0.75,
    serverLiftFactor: 1.4,
    serverScaleXY: 2.3,
    serverScaleZ: 3.0,
    hexBtnRadiusFactor: 0.105,
    hexBtnLiftFactor: 0.085,
    hexBtnHeight: 0.45,
    hexBtnHoverScale: 1.25
  },
  materials: {
    tileRoughness: 0.8,
    tileMetalness: 0.14,
    pipeRoughness: 0.38,
    pipeMetalness: 0.2,
    puckCollarRoughness: 0.35,
    puckCollarMetalness: 0.25,
    serverRoughness: 0.2,
    serverMetalness: 0.4,
    serverEmissiveIntensity: 0.85,
    hexBtnRoughness: 0.32,
    hexBtnMetalness: 0.35
  },
  colors: {
    bg: 0x0c0e12,
    innerCore: 0x07090d,
    tileUnpowered: 0x1b2028,
    tilePowered: 0x232c38,
    tileLocked: 0x11141a,
    tileHoverTint: 0x123247,
    pipeUnpowered: 0x4a5568,
    pipePowered: 0x38bdf8,
    pipeLoop: 0xf43f5e,
    coreUnpowered: 0x111824,
    corePowered: 0xe6ffff,
    coreLoop: 0xff2a5f,
    lockDot: 0xf59e0b,
    serverCore: 0xfbbf24,
    serverEmissive: 0xd97706,
    hexBtnIdle: 0x64748b,
    hexBtnHover: 0x38bdf8
  }
};

export function createColorPalette() {
  const C = GFX.colors;
  return {
    bg: C.bg,
    tileUnpowered: new THREE.Color(C.tileUnpowered),
    tilePowered: new THREE.Color(C.tilePowered),
    tileLocked: new THREE.Color(C.tileLocked),
    tileHoverTint: new THREE.Color(C.tileHoverTint),
    pipeUnpowered: new THREE.Color(C.pipeUnpowered),
    pipePowered: new THREE.Color(C.pipePowered),
    pipeLoop: new THREE.Color(C.pipeLoop),
    coreUnpowered: new THREE.Color(C.coreUnpowered),
    corePowered: new THREE.Color(C.corePowered),
    coreLoop: new THREE.Color(C.coreLoop),
    lockDot: C.lockDot,
    serverCore: C.serverCore,
    serverEmissive: C.serverEmissive,
    hexBtnIdle: new THREE.Color(C.hexBtnIdle),
    hexBtnHover: new THREE.Color(C.hexBtnHover)
  };
}
