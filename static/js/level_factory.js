// Core LevelFactory pipeline:
//   Mesh + NamedSet (gameField) + StartPoint + TreeGenerator + Verifier + Runtime -> Playable Level

import {
  MESH_PRESETS,
  CUSTOM_MESHES,
  buildTopologyByPreset,
  buildPolygonTopology,
  registerCustomMesh
} from './topology.js';
import {
  TREE_GENERATORS,
  VERIFIERS,
  RUNTIMES,
  STARTPOINT_MARKERS,
  getDefaultParams
} from './factory_registries.js';

export function createDefaultFactorySpec(overrides = {}) {
  return {
    id: 'new_level_factory',
    kind: 'levelFactory',
    title: 'New Level Factory',
    meshId: 'geo_180',
    gameField: 'all',
    startPoint: {
      strategy: 'tree_center',
      faceId: 0,
      markerMeshId: 'octahedron',
      thingId: '',
      pathColor: '#38bdf8',
      tileIndicator: {
        enabled: true,
        style: 'ring',
        color: '#fbbf24'
      }
    },
    treeGenerator: {
      id: 'biased_growing_tree',
      params: getDefaultParams(TREE_GENERATORS.biased_growing_tree)
    },
    verifier: {
      id: 'dsu_uniqueness_1ply',
      params: getDefaultParams(VERIFIERS.dsu_uniqueness_1ply)
    },
    runtime: {
      id: 'net3_standard_runtime',
      params: getDefaultParams(RUNTIMES.net3_standard_runtime)
    },
    ...overrides
  };
}

/**
 * Ensure a mesh (preset or custom /api/meshes/{id}) is loaded into memory and return
 * { topo, meshSpec, namedSets }.
 */
export async function resolveMeshAndNamedSets(meshId) {
  let meshSpec = CUSTOM_MESHES[meshId] || null;
  if (!meshSpec && !MESH_PRESETS[meshId]) {
    const r = await fetch(`/api/meshes/${encodeURIComponent(meshId)}`);
    if (r.ok) {
      meshSpec = await r.json();
      registerCustomMesh(meshSpec);
    }
  } else if (meshSpec && !meshSpec.namedSets) {
    try {
      const r = await fetch(`/api/meshes/${encodeURIComponent(meshId)}`);
      if (r.ok) {
        meshSpec = await r.json();
        registerCustomMesh(meshSpec);
      }
    } catch (_) {}
  }

  const topo = buildTopologyByPreset(meshId);
  const allNodes = Array.from({ length: topo.vertices.length }, (_, i) => i);
  const namedSets = {
    all: allNodes,
    none: []
  };
  if (meshSpec && meshSpec.namedSets && typeof meshSpec.namedSets === 'object') {
    for (const [k, arr] of Object.entries(meshSpec.namedSets)) {
      if (k === 'all' || k === 'none') continue;
      if (Array.isArray(arr)) namedSets[k] = arr;
    }
  }
  return { topo, meshSpec, namedSets };
}

/**
 * Extract the playable gameField sub-topology from a base topology using a NamedSet
 * (a face is included in the gameField when all of its vertices belong to the NamedSet).
 */
export function extractGameFieldTopology(baseTopo, namedSets, gameFieldName = 'all') {
  const fieldName = gameFieldName || 'all';
  if (fieldName === 'all' || !namedSets || !Array.isArray(namedSets[fieldName])) {
    return {
      topo: baseTopo,
      activeFaceIds: Array.from({ length: baseTopo.N }, (_, i) => i),
      isSubset: false
    };
  }

  const nodeSet = new Set(namedSets[fieldName]);
  const activeFaceIds = [];
  const rawPolygons = [];
  for (let f = 0; f < baseTopo.N; f++) {
    const fv = baseTopo.faces[f];
    if (fv.length >= 3 && fv.every(vi => nodeSet.has(vi))) {
      activeFaceIds.push(f);
      rawPolygons.push(fv.map(vi => baseTopo.vertices[vi].clone()));
    }
  }

  if (rawPolygons.length === 0) {
    throw new Error(`NamedSet "${fieldName}" contains 0 complete polygons (select all vertices of at least 1 polygon).`);
  }

  const subTopo = buildPolygonTopology(rawPolygons, { forceConvexOutward: false, weldPrecision: 1e4 });
  subTopo.presetId = `${baseTopo.presetId || 'mesh'}__${fieldName}`;
  subTopo.presetLabel = `${baseTopo.presetLabel || baseTopo.presetId} [${fieldName}]`;
  return {
    topo: subTopo,
    activeFaceIds,
    isSubset: activeFaceIds.length < baseTopo.N
  };
}

/**
 * Execute a LevelFactory specification end-to-end:
 *   1. Resolve Mesh & NamedSet -> build gameField topology
 *   2. Run TreeGenerator on gameField topology
 *   3. Resolve StartPoint (placement + markerMeshId + pathColor + tileIndicator)
 *   4. Run Verifier on generated board
 *   5. Assemble Runtime-ready resolvedLevelSpec
 */
export async function buildLevelFromFactory(factorySpec, opts = {}) {
  const spec = createDefaultFactorySpec(factorySpec);
  const meshId = spec.meshId || 'geo_180';

  // 1. Mesh + gameField
  const { topo: baseTopo, meshSpec, namedSets } = await resolveMeshAndNamedSets(meshId);
  const { topo: fieldTopo, activeFaceIds, isSubset } = extractGameFieldTopology(
    baseTopo,
    namedSets,
    spec.gameField || 'all'
  );

  // Also preload custom StartPoint marker mesh if it's stored in /api/meshes
  const sp = spec.startPoint || {};
  if (sp.markerMeshId && !STARTPOINT_MARKERS[sp.markerMeshId] && !CUSTOM_MESHES[sp.markerMeshId] && !MESH_PRESETS[sp.markerMeshId]) {
    try {
      const mr = await fetch(`/api/meshes/${encodeURIComponent(sp.markerMeshId)}`);
      if (mr.ok) registerCustomMesh(await mr.json());
    } catch (_) {}
  }

  // 2. TreeGenerator
  const genEntry = TREE_GENERATORS[spec.treeGenerator?.id] || TREE_GENERATORS.biased_growing_tree;
  const genParams = {
    ...getDefaultParams(genEntry),
    ...(spec.treeGenerator?.params || {})
  };
  if (opts.forceRandomSeed) genParams.seed = '';

  const genResult = genEntry.run(fieldTopo, genParams);

  // 3. StartPoint face selection
  let rootFace = genResult.rootFace ?? 0;
  if (sp.strategy === 'fixed_face' && Number.isInteger(Number(sp.faceId))) {
    const idx = Number(sp.faceId);
    if (idx >= 0 && idx < fieldTopo.N) rootFace = idx;
  }

  // 4. Verifier
  const verEntry = VERIFIERS[spec.verifier?.id] || VERIFIERS.dsu_uniqueness_1ply;
  const verParams = {
    ...getDefaultParams(verEntry),
    ...(spec.verifier?.params || {})
  };
  const verification = verEntry.verify(fieldTopo, genResult.solvedMasks, rootFace, verParams);

  // 5. Runtime configuration
  const rtEntry = RUNTIMES[spec.runtime?.id] || RUNTIMES.net3_standard_runtime;
  const rtParams = {
    ...getDefaultParams(rtEntry),
    ...(spec.runtime?.params || {})
  };

  const levelSpec = {
    id: `${spec.id}_lvl`,
    kind: 'level',
    format: 'net3_level_v2',
    title: spec.title || spec.id,
    factoryId: spec.id,
    board: {
      id: `${spec.id}_board`,
      kind: 'board',
      meshId: isSubset ? fieldTopo.presetId : meshId,
      gameField: spec.gameField || 'all',
      source: {
        type: 'masks',
        solvedMasks: Array.from(genResult.solvedMasks),
        rootFace
      }
    },
    startPoint: {
      strategy: sp.strategy || 'tree_center',
      faceId: rootFace,
      markerMeshId: sp.markerMeshId || 'octahedron',
      thingId: sp.thingId || '',
      pathColor: sp.pathColor || '#38bdf8',
      tileIndicator: {
        enabled: sp.tileIndicator ? sp.tileIndicator.enabled !== false : true,
        style: sp.tileIndicator?.style || 'ring',
        color: sp.tileIndicator?.color || '#fbbf24'
      }
    },
    shakeup: rtParams.shakeup || 'standard_full',
    theme: rtParams.theme || 'cyber_slate',
    diveAnim: rtParams.diveAnim || 'dramatic_dive',
    endAnim: rtParams.endAnim || 'power_wave_spin',
    logger: rtParams.logger || 'campaign_full'
  };

  if (isSubset) {
    levelSpec.board.customMesh = {
      id: fieldTopo.presetId,
      kind: 'mesh',
      title: fieldTopo.presetLabel,
      format: 'polygons',
      vertices: fieldTopo.vertices.map(v => [+v.x.toFixed(5), +v.y.toFixed(5), +v.z.toFixed(5)]),
      faces: fieldTopo.faces.map(fv => fv.slice())
    };
  } else if (meshSpec) {
    levelSpec.board.customMesh = meshSpec;
  }

  return {
    factory: spec,
    meshId,
    gameField: spec.gameField || 'all',
    isSubset,
    activeFaceIds,
    topo: fieldTopo,
    solvedMasks: genResult.solvedMasks,
    currentMasks: genResult.currentMasks,
    rootFace,
    seed: genResult.seed || 'custom',
    mutations: genResult.mutations || 0,
    genMs: genResult.genMs || 0,
    verification,
    startPoint: levelSpec.startPoint,
    runtimeId: rtEntry.id,
    runtimeParams: rtParams,
    levelSpec
  };
}
