import { analyzeGalaxy, type ClusterInfo } from './galaxyAnalytics.js';
import { sortUeVersionsDesc, ueVersionScore } from './sort.js';

export type GalaxyNodeKind = 'member' | 'maintainer' | 'contributor' | 'dev' | 'plugin';

export interface GalaxyNode {
  id: string;
  label: string;
  sublabel?: string;
  kind: GalaxyNodeKind;
  href: string;
  weight: number;
  meta?: string;
  category?: string;
  ue?: string[];
  license?: string;
  module?: string;
  archived?: boolean;
  flagged?: boolean;
  hasUplugin?: boolean;
  createdAt?: string | null;
  pushedAt?: string | null;
  searchText?: string;
}

export type SizeMetric = 'degree' | 'weight' | 'pagerank' | 'ue' | 'uniform';
export type ColorScheme = 'spectral' | 'cluster' | 'ue' | 'recency';
export type GlowMetric = 'focus' | 'pagerank' | 'weight' | 'degree' | 'ue';
export type GraphOverlay = 'none' | 'bridges' | 'orphans' | 'archived' | 'flagged';

export interface GalaxyVisualSettings {
  sizeBy: SizeMetric;
  colorBy: ColorScheme;
  glowBy: GlowMetric;
  overlay: GraphOverlay;
  showNebula: boolean;
  nebulaOpacity: number;
  showClusterLabels: boolean;
  clusterLayout: boolean;
  starScale: number;
  glowIntensity: number;
  glowSpread: number;
  spikeStrength: number;
  twinkleAmount: number;
  edgeOpacity: number;
  spinSpeed: number;
  repulsion: number;
  centerGravity: number;
  focusDepth: number;
  exploreMode: boolean;
  showTrail: boolean;
  timelineCutoffMs: number | null;
}

export const DEFAULT_GALAXY_SETTINGS: GalaxyVisualSettings = {
  sizeBy: 'degree',
  colorBy: 'spectral',
  glowBy: 'focus',
  overlay: 'none',
  showNebula: false,
  nebulaOpacity: 1.0,
  showClusterLabels: false,
  clusterLayout: false,
  starScale: 1.0,
  glowIntensity: 1.0,
  glowSpread: 1.0,
  spikeStrength: 1.0,
  twinkleAmount: 1.0,
  edgeOpacity: 1.0,
  spinSpeed: 1.0,
  repulsion: 1.0,
  centerGravity: 1.0,
  focusDepth: 2,
  exploreMode: false,
  showTrail: false,
  timelineCutoffMs: null,
};

export const GALAXY_PRESETS: Record<string, Partial<GalaxyVisualSettings>> = {
  telescope: { ...DEFAULT_GALAXY_SETTINGS },
  nebula: {
    sizeBy: 'pagerank',
    colorBy: 'cluster',
    glowBy: 'pagerank',
    showNebula: true,
    nebulaOpacity: 1.15,
    showClusterLabels: true,
    clusterLayout: true,
    starScale: 1.05,
    glowIntensity: 1.25,
    spikeStrength: 0.75,
    edgeOpacity: 0.85,
  },
  coolingHubs: {
    sizeBy: 'pagerank',
    colorBy: 'recency',
    glowBy: 'pagerank',
    showNebula: false,
    showClusterLabels: false,
    starScale: 1.25,
    glowIntensity: 1.2,
    spikeStrength: 1.1,
    edgeOpacity: 0.6,
  },
  pagerank: {
    sizeBy: 'pagerank',
    colorBy: 'spectral',
    glowBy: 'pagerank',
    showNebula: false,
    showClusterLabels: false,
    starScale: 1.2,
    glowIntensity: 1.35,
    spikeStrength: 1.3,
    edgeOpacity: 0.65,
  },
  minimal: {
    sizeBy: 'uniform',
    colorBy: 'spectral',
    glowBy: 'focus',
    showNebula: false,
    showClusterLabels: false,
    starScale: 0.8,
    glowIntensity: 0.7,
    spikeStrength: 0.25,
    twinkleAmount: 0.4,
    edgeOpacity: 0.4,
  },
  ueVersion: {
    sizeBy: 'ue',
    colorBy: 'ue',
    glowBy: 'ue',
    overlay: 'none',
    showNebula: true,
    nebulaOpacity: 1,
    showClusterLabels: false,
    clusterLayout: true,
    starScale: 0.5,
    glowIntensity: 1.05,
    glowSpread: 1,
    spikeStrength: 1.65,
    twinkleAmount: 1,
    edgeOpacity: 1.05,
    spinSpeed: 3,
    repulsion: 1,
    centerGravity: 1,
    focusDepth: 2,
    exploreMode: false,
    showTrail: false,
    timelineCutoffMs: null,
  },
};

export interface GalaxyEdge {
  source: string;
  target: string;
  kind: 'maintains' | 'contributes';
  weight: number;
}

export interface SimNode extends GalaxyNode {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  radius: number;
  intensity: number;
  phase: number;
  colorRgb: [number, number, number];
  degree: number;
  visible: boolean;
  matched: boolean;
  matchBlend: number;
  pinned?: boolean;
  focus: number;
  pageRank: number;
  clusterId: number;
  clusterColorRgb: [number, number, number];
  isBridge: boolean;
  createdMs: number | null;
  pushedMs: number | null;
  ueIndex: number | null;
}

export interface SimEdge extends GalaxyEdge {
  a: SimNode;
  b: SimNode;
  visible: boolean;
}

interface BgStar {
  x: number;
  y: number;
  z: number;
  r: number;
  phase: number;
  alpha: number;
}

export interface GalaxyOptions {
  canvas: HTMLCanvasElement;
  nodes: GalaxyNode[];
  edges: GalaxyEdge[];
  centerNodeId?: string;
  centerOffsetX?: number;
  centerOffsetY?: number;
  showLabelsByDefault?: boolean;
  mode?: '2d' | '3d';
  onHover?: (node: GalaxyNode | null, screenX: number, screenY: number) => void;
  onSelect?: (node: GalaxyNode) => void;
  onFocusChange?: (node: GalaxyNode | null) => void;
}

const MEMBER_PALETTE: Array<[number, number, number]> = [
  [56, 246, 255],  // O-type electric cyan
  [125, 211, 252], // B-type ice blue
  [96, 165, 250],  // sapphire blue
];

const MAINTAINER_PALETTE: Array<[number, number, number]> = [
  [255, 209, 102], // G-type solar gold
  [255, 183, 3],   // K-type warm amber
  [255, 228, 158], // F-type yellow-white
  [251, 146, 60],  // K/M-type orange giant
];

const CONTRIBUTOR_PALETTE: Array<[number, number, number]> = [
  [94, 234, 212],  // mint starlight
  [45, 212, 191],  // bright teal
  [165, 243, 252], // A-type pale aqua
  [224, 242, 254], // A-type white-blue
];

const PLUGIN_PALETTE: Array<[number, number, number]> = [
  [192, 132, 252], // orchid violet
  [232, 121, 249], // nebula magenta
  [129, 140, 248], // indigo star
  [244, 114, 182], // rose-pink nebula
  [167, 139, 250], // soft lavender
  [56, 189, 248],  // cerulean-indigo
];

/** Parse a UE version string (e.g. "5.9", "4.2", "UE5") into a comparable numeric rank matching sortUeVersionsDesc. */
export function parseUeVersionRank(v: string): number | null {
  const minorMatch = v.match(/^(\d+)\.(\d+)$/);
  if (minorMatch) return Number(minorMatch[1]) * 100 + Number(minorMatch[2]) + 0.5;
  const majorMatch = v.match(/^UE(\d+)$/i);
  if (majorMatch) return Number(majorMatch[1]) * 100;
  return null;
}

export const UE_NO_VERSION_RGB: [number, number, number] = ueHeatColor(0);

function linearToSrgbByte(c: number): number {
  const clamped = Math.max(0, Math.min(1, c));
  const srgb =
    clamped <= 0.0031308
      ? 12.92 * clamped
      : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  return Math.round(Math.max(0, Math.min(1, srgb)) * 255);
}

function computeBlackBodyLinear(t: number): [number, number, number] {
  const clamped = Math.max(0, Math.min(1, t));
  const tempK = 850 + clamped * (6000 - 850);
  const locusTemp = Math.max(1000, tempK);
  const t2 = locusTemp * locusTemp;

  const u =
    (0.860117757 + 1.54118254e-4 * locusTemp + 1.28641212e-7 * t2) /
    (1.0 + 8.42420235e-4 * locusTemp + 7.08145163e-7 * t2);
  const v =
    (0.317398726 + 4.22806245e-5 * locusTemp + 4.20481691e-8 * t2) /
    (1.0 - 2.89741816e-5 * locusTemp + 1.61456053e-7 * t2);

  const denom = 2.0 * u - 8.0 * v + 4.0;
  const x = (3.0 * u) / denom;
  const y = (2.0 * v) / denom;
  const X = x / y;
  const Y = 1.0;
  const Z = (1.0 - x - y) / y;

  const rawR = Math.max(0, 3.2404542 * X - 1.5371385 * Y - 0.4985314 * Z);
  const rawG = Math.max(0, -0.9692660 * X + 1.8760108 * Y + 0.0415560 * Z);
  const rawB = Math.max(0, 0.0556434 * X - 0.2040259 * Y + 1.0572252 * Z);
  const peak = Math.max(1e-6, rawR, rawG, rawB);

  const falloff = tempK < 1600 ? 0.14 + 0.86 * Math.pow((tempK - 850) / 750, 1.4) : 1.0;
  let linR = (rawR / peak) * falloff;
  let linG = (rawG / peak) * falloff;
  let linB = (rawB / peak) * falloff;

  // Boost saturated yellow/gold in the mid-band (~2500K-4500K) instead of pale peach
  const yellowBell = Math.sin(Math.PI * Math.pow(clamped, 0.9));
  linG = Math.min(linR, linG + 0.12 * yellowBell * falloff);
  linB = Math.max(0, linB * (1 - 0.65 * yellowBell));

  return [linR, linG, linB];
}

/**
 * Unreal Engine MaterialExpressionBlackBody(Temp) mapped across [850K .. 5600K],
 * using the CIE 1960 Planckian locus (1000K-15000K), XYZ->Linear RGB matrix,
 * sub-1600K luminance falloff, and linear->sRGB encoding.
 */
export function ueHeatColor(t: number): [number, number, number] {
  const [linR, linG, linB] = computeBlackBodyLinear(t);
  return [linearToSrgbByte(linR), linearToSrgbByte(linG), linearToSrgbByte(linB)];
}

/** Glow multiplier along the BlackBody temperature curve (850K -> 10000K). */
export function ueHeatGlow(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  const [linR, linG, linB] = computeBlackBodyLinear(clamped);
  const lum = 0.2126 * linR + 0.7152 * linG + 0.0722 * linB;
  return 0.22 + (0.25 * lum + 0.75 * clamped) * 2.05;
}

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function pickStarColor(n: GalaxyNode, degree: number): [number, number, number] {
  const h = hashString(n.category || n.id);
  if (n.kind === 'member') {
    return MEMBER_PALETTE[h % MEMBER_PALETTE.length];
  }
  if (n.kind === 'maintainer' || n.kind === 'dev') {
    // High-degree maintainers skew warmer/richer; vary within solar gold/amber family
    const idx = degree >= 3 ? (h % 2 === 0 ? 3 : 1) : h % MAINTAINER_PALETTE.length;
    return MAINTAINER_PALETTE[idx];
  }
  if (n.kind === 'contributor') {
    return CONTRIBUTOR_PALETTE[h % CONTRIBUTOR_PALETTE.length];
  }
  if (n.archived) {
    return [248, 113, 113]; // crimson coral for archived resources
  }
  if (n.hasUplugin === false) {
    return [147, 197, 253]; // sky blue for generic non-uplugin resources
  }
  // Plugin (.uplugin): color family varies by category (or id if no category)
  const catHash = hashString(n.category || n.id);
  return PLUGIN_PALETTE[catHash % PLUGIN_PALETTE.length];
}

export interface GalaxyCameraState {
  mode: '2d' | '3d';
  camX: number;
  camY: number;
  zoom: number;
  rotX: number;
  rotY: number;
  centerOffsetX: number;
  centerOffsetY: number;
}

export interface GalaxyController {
  setVisibleIds: (visibleIds: Set<string> | null) => void;
  setMatchedIds: (matchedIds: Set<string> | null) => void;
  setVisualSettings: (partial: Partial<GalaxyVisualSettings>) => void;
  getVisualSettings: () => GalaxyVisualSettings;
  getCameraState: () => GalaxyCameraState;
  setCameraState: (partial: Partial<GalaxyCameraState>) => void;
  getClusters: () => ClusterInfo[];
  getUeSpectrum: () => Array<{ label: string; color: string }>;
  setFocusRoot: (nodeId: string | null) => void;
  flyToNode: (nodeId: string) => void;
  clearTrail: () => void;
  exportPng: () => string;
  autoFit: () => void;
  setCenterOffset: (offsetX: number, offsetY?: number) => void;
  setMode: (mode: '2d' | '3d') => void;
  zoomBy: (factor: number) => void;
  resetView: () => void;
  destroy: () => void;
}

export function createSimulationState(
  nodes: GalaxyNode[],
  edges: GalaxyEdge[],
  centerNodeId?: string,
): {
  simNodes: SimNode[];
  simEdges: SimEdge[];
  adjacency: Map<string, Set<string>>;
  nodeById: Map<string, SimNode>;
  clusters: ClusterInfo[];
  ueSpectrum: Array<{ label: string; color: string }>;
  ueTByIndex: number[];
} {
  const analytics = analyzeGalaxy(nodes, edges);
  const clusterById = new Map(analytics.clusters.map((c) => [c.id, c]));
  const degreeMap = new Map<string, number>();
  for (const e of edges) {
    degreeMap.set(e.source, (degreeMap.get(e.source) ?? 0) + 1);
    degreeMap.set(e.target, (degreeMap.get(e.target) ?? 0) + 1);
  }

  const spread = centerNodeId ? 48 : 34;
  const ueLabelsSet = new Set<string>();
  for (const n of nodes) {
    for (const v of n.ue ?? []) {
      if (v) ueLabelsSet.add(v);
    }
  }
  const ueLabelsDesc = sortUeVersionsDesc(Array.from(ueLabelsSet));
  const ueCount = ueLabelsDesc.length;
  // Clamp 4.22 and everything below it to t = 0 (850K), and scale 4.23..5.9 linearly by equal index steps
  const foundFloorPos = ueLabelsDesc.findIndex((label) => ueVersionScore([label]) <= 422.5);
  const floorPos = foundFloorPos >= 0 ? foundFloorPos : Math.max(0, ueCount - 1);
  const ueIndexByLabel = new Map<string, number>();
  const ueTByIndex: number[] = new Array(ueCount).fill(0);
  ueLabelsDesc.forEach((label, pos) => {
    const idx = ueCount - 1 - pos;
    ueIndexByLabel.set(label, idx);
    ueTByIndex[idx] = pos >= floorPos ? 0 : (floorPos - pos) / Math.max(1, floorPos);
  });
  const ueSpectrum = ueLabelsDesc.map((label, pos) => {
    const idx = ueCount - 1 - pos;
    const t = ueTByIndex[idx] ?? 0;
    const [r, g, b] = ueHeatColor(t);
    return { label, color: `rgb(${r}, ${g}, ${b})` };
  });

  const simNodes: SimNode[] = nodes.map((n, idx) => {
    const degree = degreeMap.get(n.id) ?? 0;
    const isCenter = Boolean(centerNodeId && n.id === centerNodeId);
    const angle = idx * 2.39996;
    const dist = isCenter ? 0 : Math.sqrt(idx + 1) * spread;
    const zJitter = isCenter ? 0 : Math.sin(idx * 1.7) * 38;
    const sizeJitter = 0.82 + ((idx * 37) % 19) / 36;
    const baseR =
      n.kind === 'member'
        ? 4.6
        : n.kind === 'maintainer' || n.kind === 'dev' || n.kind === 'contributor'
          ? (2.0 + Math.min(3.5, Math.sqrt(degree) * 0.9)) * sizeJitter
          : (2.2 + Math.min(4.0, Math.log10(1 + n.weight) * 1.0)) * sizeJitter;
    const intensity =
      n.kind === 'plugin'
        ? Math.min(1.25, 0.72 + Math.log10(1 + n.weight) * 0.14 - (n.archived ? 0.2 : 0))
        : Math.min(1.25, 0.78 + Math.sqrt(degree) * 0.12);
    return {
      ...n,
      x: Math.cos(angle) * dist,
      y: Math.sin(angle) * dist,
      z: zJitter,
      vx: 0,
      vy: 0,
      vz: 0,
      radius: isCenter ? Math.max(baseR, 6.2) : baseR,
      intensity,
      phase: (idx % 47) * 0.14,
      colorRgb: pickStarColor(n, degree),
      degree,
      visible: true,
      matched: true,
      matchBlend: 1,
      pinned: isCenter,
      focus: 0,
      pageRank: analytics.pageRank.get(n.id) ?? 0,
      clusterId: analytics.nodeCluster.get(n.id) ?? 0,
      clusterColorRgb:
        clusterById.get(analytics.nodeCluster.get(n.id) ?? 0)?.colorRgb ?? [56, 189, 248],
      isBridge: analytics.bridgeNodeIds.has(n.id),
      createdMs: n.createdAt ? Date.parse(n.createdAt) || null : null,
      pushedMs: n.pushedAt ? Date.parse(n.pushedAt) || null : null,
      ueIndex: (() => {
        let best: number | null = null;
        for (const v of n.ue ?? []) {
          const idx = ueIndexByLabel.get(v);
          if (idx !== undefined && (best === null || idx > best)) best = idx;
        }
        return best;
      })(),
    };
  });

  const nodeById = new Map(simNodes.map((n) => [n.id, n]));
  const simEdges: SimEdge[] = [];
  const adjacency = new Map<string, Set<string>>();
  for (const e of edges) {
    const a = nodeById.get(e.source);
    const b = nodeById.get(e.target);
    if (!a || !b) continue;
    simEdges.push({ ...e, a, b, visible: true });
    if (!adjacency.has(a.id)) adjacency.set(a.id, new Set());
    if (!adjacency.has(b.id)) adjacency.set(b.id, new Set());
    adjacency.get(a.id)!.add(b.id);
    adjacency.get(b.id)!.add(a.id);
  }

  // Propagate highest supported UE version index to developers and unversioned resources via neighbors
  for (const n of simNodes) {
    if (n.ueIndex !== null) continue;
    let best: number | null = null;
    for (const nbId of adjacency.get(n.id) ?? []) {
      const nb = nodeById.get(nbId);
      if (nb && nb.ueIndex !== null && (best === null || nb.ueIndex > best)) {
        best = nb.ueIndex;
      }
    }
    n.ueIndex = best;
  }

  return { simNodes, simEdges, adjacency, nodeById, clusters: analytics.clusters, ueSpectrum, ueTByIndex };
}

export function stepGalaxyPhysics(
  simNodes: SimNode[],
  simEdges: SimEdge[],
  opts: {
    isNeighborhood?: boolean;
    is3D?: boolean;
    draggedNode?: SimNode | null;
    energy?: number;
    repulsionScale?: number;
    gravityScale?: number;
    clusterStrength?: number;
    clusterOrbitAngle?: number;
  } = {},
): number {
  const clusterOrbitAngle = opts.clusterOrbitAngle ?? 0;
  const activeNodes = simNodes.filter((n) => n.visible);
  const count = activeNodes.length;
  if (count === 0) return opts.energy ?? 0;

  const isLocal = Boolean(opts.isNeighborhood);
  const is3D = Boolean(opts.is3D);
  const draggedNode = opts.draggedNode ?? null;
  const energy = opts.energy ?? 1;

  const gravity =
    (isLocal ? 0.008 : 0.002 / (1 + count * 0.0015)) * (opts.gravityScale ?? 1);
  const diskFlattenGravity = gravity * 4.2;
  const clusterStrength = isLocal ? 0 : (opts.clusterStrength ?? 0);
  const clusterPull = 0.011 * clusterStrength;
  const repulsion = (isLocal ? 3200 : is3D ? 4400 : 4200) * (opts.repulsionScale ?? 1);
  // Circular/spherical cutoff <= cellSize ensures zero orthogonal bias
  const cellSize = 240;
  const maxRepelD = cellSize;
  const maxRepelD2 = maxRepelD * maxRepelD;
  const springLen = isLocal ? 85 : 44;
  const springK = 0.032;
  const minGap = isLocal ? 16 : 10;

  const grid = new Map<string, SimNode[]>();
  for (const n of activeNodes) {
    const cx = Math.floor(n.x / cellSize);
    const cy = Math.floor(n.y / cellSize);
    const cz = is3D ? Math.floor(n.z / cellSize) : 0;
    const key = `${cx},${cy},${cz}`;
    const bucket = grid.get(key);
    if (bucket) bucket.push(n);
    else grid.set(key, [n]);
  }

  const ozRange = is3D ? [-1, 0, 1] : [0];
  for (let ai = 0; ai < activeNodes.length; ai += 1) {
    const a = activeNodes[ai];
    if (!a.pinned && a !== draggedNode) {
      if (a.matched) {
        // Matched nodes pull toward the center (stronger when filtering is active)
        const matchedBoost = activeNodes.some((x) => !x.matched) ? 2.4 : 1;
        a.vx += -a.x * gravity * matchedBoost;
        a.vy += -a.y * gravity * matchedBoost;
        if (clusterPull > 0) {
          const cDist = a.clusterId === 0 ? 0 : 110 + Math.sqrt(a.clusterId) * 90;
          const orbDelta = clusterOrbitAngle / (1 + Math.pow(cDist / 180, 0.75));
          const cAngle = a.clusterId * 2.39996 + orbDelta;
          const nAngle = a.phase * 9.3 + ai * 2.39996 + orbDelta;
          const nSpread = 24;
          const targetX = Math.cos(cAngle) * cDist + Math.cos(nAngle) * nSpread;
          const targetY = Math.sin(cAngle) * cDist + Math.sin(nAngle) * nSpread;
          a.vx += (targetX - a.x) * clusterPull;
          a.vy += (targetY - a.y) * clusterPull;
          if (is3D) {
            const targetZ = Math.sin(a.clusterId * 1.9 + a.phase * 5.7) * 24;
            a.vz += (targetZ - a.z) * clusterPull * 0.6;
          }
        }
        if (is3D) a.vz += -a.z * diskFlattenGravity * matchedBoost;
      } else {
        // Filtered-out nodes yield the center and settle softly into an outer ring
        const r = Math.hypot(a.x, a.y) || 1;
        const targetOuterR = 380;
        if (r < targetOuterR) {
          const pushOut = (targetOuterR - r) * 0.0045;
          a.vx += (a.x / r) * pushOut;
          a.vy += (a.y / r) * pushOut;
        } else {
          a.vx += -a.x * gravity * 0.35;
          a.vy += -a.y * gravity * 0.35;
        }
        if (is3D) a.vz += -a.z * diskFlattenGravity;
      }
    }

    const cx = Math.floor(a.x / cellSize);
    const cy = Math.floor(a.y / cellSize);
    const cz = is3D ? Math.floor(a.z / cellSize) : 0;
    for (let ox = -1; ox <= 1; ox += 1) {
      for (let oy = -1; oy <= 1; oy += 1) {
        for (const oz of ozRange) {
          const bucket = grid.get(`${cx + ox},${cy + oy},${cz + oz}`);
          if (!bucket) continue;
          for (const b of bucket) {
            if (b === a) continue;
            let dx = a.x - b.x;
            let dy = a.y - b.y;
            let dz = is3D ? a.z - b.z : 0;
            let d2 = dx * dx + dy * dy + dz * dz;
            if (d2 >= maxRepelD2) continue;
            if (d2 < 0.25) {
              const jitterAngle = (ai * 2.39996) % (Math.PI * 2);
              dx = Math.cos(jitterAngle) * 0.5;
              dy = Math.sin(jitterAngle) * 0.5;
              dz = is3D ? Math.sin(ai * 1.1) * 0.25 : 0;
              d2 = 0.25;
            }
            const d = Math.sqrt(d2);
            const falloff = 1 - d / maxRepelD;
            const bothPlugins = a.kind === 'plugin' && b.kind === 'plugin';
            const pairRepulsion = bothPlugins ? repulsion * 2.1 : repulsion;
            const minDist = a.radius + b.radius + (bothPlugins ? minGap * 2.4 : minGap);
            let f = (pairRepulsion / d2) * falloff * falloff;
            if (d < minDist) {
              f += (minDist - d) * 0.45;
            }
            // Filtered-out nodes have lower priority so matched nodes pass/push cleanly to center
            if (a.matched && !b.matched) f *= 0.25;
            else if (!a.matched && b.matched) f *= 1.65;
            const fx = (dx / d) * f;
            const fy = (dy / d) * f;
            const fz = is3D ? (dz / d) * f : 0;
            if (!a.pinned && a !== draggedNode) {
              a.vx += fx;
              a.vy += fy;
              if (is3D) a.vz += fz;
            }
          }
        }
      }
    }
  }

  for (let ei = 0; ei < simEdges.length; ei += 1) {
    const e = simEdges[ei];
    if (!e.visible) continue;
    const dx = e.b.x - e.a.x;
    const dy = e.b.y - e.a.y;
    const dz = is3D ? e.b.z - e.a.z : 0;
    const d = Math.hypot(dx, dy, dz) || 1;
    const edgeLen = springLen * (0.78 + 0.44 * ((ei % 11) / 10));
    const force = (d - edgeLen) * springK;
    const fx = (dx / d) * force;
    const fy = (dy / d) * force;
    const fz = is3D ? (dz / d) * force : 0;
    if (!e.a.pinned && e.a !== draggedNode) {
      e.a.vx += fx;
      e.a.vy += fy;
      if (is3D) e.a.vz += fz;
    }
    if (!e.b.pinned && e.b !== draggedNode) {
      e.b.vx -= fx;
      e.b.vy -= fy;
      if (is3D) e.b.vz -= fz;
    }
  }

  const damping = 0.82;
  const maxSpeed = 14;
  const stepScale = Math.min(1, energy + 0.15);
  for (const n of activeNodes) {
    if (n.pinned || n === draggedNode) {
      n.vx = 0;
      n.vy = 0;
      n.vz = 0;
      continue;
    }
    n.vx *= damping;
    n.vy *= damping;
    n.vz = is3D ? n.vz * damping : 0;
    const speed = Math.hypot(n.vx, n.vy, n.vz);
    if (speed > maxSpeed) {
      n.vx = (n.vx / speed) * maxSpeed;
      n.vy = (n.vy / speed) * maxSpeed;
      n.vz = (n.vz / speed) * maxSpeed;
    }
    n.x += n.vx * stepScale;
    n.y += n.vy * stepScale;
    n.z = is3D ? n.z + n.vz * stepScale : 0;
  }

  return Math.max(0.12, energy * 0.992);
}

export function mountGalaxyGraph(options: GalaxyOptions): GalaxyController {
  const { canvas, centerNodeId, showLabelsByDefault = false, onHover, onSelect, onFocusChange } = options;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return {
      setVisibleIds: () => {},
      setMatchedIds: () => {},
      setVisualSettings: () => {},
      getVisualSettings: () => ({ ...DEFAULT_GALAXY_SETTINGS }),
      getCameraState: () => ({
        mode: '2d',
        camX: 0,
        camY: 0,
        zoom: 0.52,
        rotX: 0.72,
        rotY: 0.12,
        centerOffsetX: 0,
        centerOffsetY: 0,
      }),
      setCameraState: () => {},
      getClusters: () => [],
      getUeSpectrum: () => [],
      setFocusRoot: () => {},
      flyToNode: () => {},
      clearTrail: () => {},
      exportPng: () => '',
      autoFit: () => {},
      setCenterOffset: () => {},
      setMode: () => {},
      zoomBy: () => {},
      resetView: () => {},
      destroy: () => {},
    };
  }

  let visualSettings: GalaxyVisualSettings = { ...DEFAULT_GALAXY_SETTINGS };
  let baseMatchedIds: Set<string> | null = null;
  let focusRootId: string | null = null;
  let focusNeighborhoodSet: Set<string> | null = null;
  let flyTargetNode: SimNode | null = null;
  let flyTargetPos: { x: number; y: number } | null = null;
  let flyTargetZoom: number | null = null;
  const visitedTrail: string[] = [];

  let width = canvas.clientWidth || 800;
  let height = canvas.clientHeight || 600;
  let dpr = Math.min(window.devicePixelRatio || 1, 2);

  function resize() {
    width = canvas.clientWidth || canvas.parentElement?.clientWidth || 800;
    height = canvas.clientHeight || canvas.parentElement?.clientHeight || 600;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
  }
  resize();

  const { simNodes, simEdges, adjacency, nodeById, clusters, ueSpectrum, ueTByIndex } =
    createSimulationState(
      options.nodes,
      options.edges,
      centerNodeId,
    );

  function ueIndexToT(idx: number): number {
    return ueTByIndex[idx] ?? 0;
  }

  function rebuildFocusSet() {
    if (!focusRootId || !nodeById.has(focusRootId)) {
      focusNeighborhoodSet = null;
      return;
    }
    const maxD = Math.max(0, Math.min(20, Math.round(visualSettings.focusDepth)));
    const visited = new Set<string>([focusRootId]);
    let frontier = [focusRootId];
    for (let d = 0; d < maxD && frontier.length > 0; d++) {
      const next: string[] = [];
      for (const cur of frontier) {
        for (const nb of adjacency.get(cur) ?? []) {
          if (!visited.has(nb)) {
            visited.add(nb);
            next.push(nb);
          }
        }
      }
      frontier = next;
    }
    focusNeighborhoodSet = visited;
  }

  function resolveOverlayMatch(n: SimNode): boolean {
    if (visualSettings.timelineCutoffMs !== null && n.createdMs !== null) {
      if (n.createdMs > visualSettings.timelineCutoffMs) return false;
    }
    if (focusNeighborhoodSet && !focusNeighborhoodSet.has(n.id)) {
      return false;
    }
    const baseOk = baseMatchedIds ? baseMatchedIds.has(n.id) : true;
    if (!baseOk) return false;
    const ov = visualSettings.overlay;
    if (ov === 'none') return true;
    if (ov === 'bridges') return n.isBridge;
    if (ov === 'orphans') return n.degree === 0;
    if (ov === 'archived') return Boolean(n.archived);
    if (ov === 'flagged') return Boolean(n.flagged);
    return true;
  }

  function applyMatchState() {
    for (const n of simNodes) {
      n.visible = true;
      n.matched = resolveOverlayMatch(n);
    }
  }

  function resolveNodeColor(n: SimNode): [number, number, number] {
    const cb = visualSettings.colorBy;
    if (cb === 'cluster') return n.clusterColorRgb;
    if (cb === 'recency') {
      if (!n.pushedMs) return [100, 116, 139];
      const ageDays = Math.max(0, (Date.now() - n.pushedMs) / 86_400_000);
      if (ageDays <= 30) return [56, 246, 255];   // blazing cyan (< 30d)
      if (ageDays <= 120) return [52, 211, 153];  // emerald (< 4m)
      if (ageDays <= 365) return [250, 204, 21];  // warm gold (< 1y)
      if (ageDays <= 730) return [251, 146, 60];  // cooling amber (< 2y)
      return [100, 116, 139];                     // cold slate (> 2y)
    }
    if (cb === 'ue') {
      if (n.kind === 'member') return [52, 211, 153]; // green
      if (n.kind === 'maintainer' || n.kind === 'dev') return [192, 132, 252]; // purple
      if (n.kind === 'contributor') return [96, 165, 250]; // blue
      if (n.archived) return [100, 116, 139]; // archived slate
      if (n.ueIndex === null) return UE_NO_VERSION_RGB;
      return ueHeatColor(ueIndexToT(n.ueIndex));
    }
    return n.colorRgb;
  }

  function resolveRadiusScale(n: SimNode): number {
    const sb = visualSettings.sizeBy;
    const s = visualSettings.starScale;
    if (sb === 'uniform') return (3.0 / Math.max(1, n.radius)) * s;
    if (sb === 'ue') {
      if (n.ueIndex === null) return (2.0 / Math.max(1, n.radius)) * s;
      const t = ueIndexToT(n.ueIndex);
      return ((2.5 + t * 4.5) / Math.max(1, n.radius)) * s;
    }
    if (sb === 'pagerank') return (0.65 + n.pageRank * 1.45) * s;
    if (sb === 'weight') {
      const wScale = 0.65 + Math.min(1.4, Math.log10(1 + n.weight) * 0.38);
      return wScale * s;
    }
    return s;
  }

  function resolveGlowBoost(n: SimNode): number {
    const gb = visualSettings.glowBy;
    const g = visualSettings.glowIntensity;
    if (gb === 'ue') {
      if (n.ueIndex === null) return ueHeatGlow(0) * g;
      return ueHeatGlow(ueIndexToT(n.ueIndex)) * g;
    }
    if (gb === 'pagerank') return (0.7 + n.pageRank * 1.15) * g;
    if (gb === 'weight') return (0.75 + Math.min(1.0, Math.log10(1 + n.weight) * 0.3)) * g;
    if (gb === 'degree') return (0.75 + Math.min(1.0, Math.sqrt(n.degree) * 0.32)) * g;
    return g;
  }

  const bgStars: BgStar[] = Array.from({ length: centerNodeId ? 110 : 260 }, (_, i) => {
    const h1 = Math.sin(i * 12.9898) * 43758.5453;
    const h2 = Math.sin(i * 78.233) * 24634.6345;
    const h3 = Math.sin(i * 45.164) * 19283.1234;
    const theta = (h1 - Math.floor(h1)) * Math.PI * 2;
    const cosPhi = (h2 - Math.floor(h2)) * 2 - 1;
    const sinPhi = Math.sqrt(Math.max(0, 1 - cosPhi * cosPhi));
    const skyR = 1200;
    return {
      x: Math.cos(theta) * sinPhi * skyR,
      y: cosPhi * skyR,
      z: Math.sin(theta) * sinPhi * skyR,
      r: 0.5 + (h3 - Math.floor(h3)) * 1.3,
      phase: (i % 60) * 0.1,
      alpha: 0.25 + (h3 - Math.floor(h3)) * 0.55,
    };
  });

  let mode: '2d' | '3d' = options.mode ?? '2d';
  let camX = 0;
  let camY = 0;
  let centerOffsetX = options.centerOffsetX ?? 0;
  let centerOffsetY = options.centerOffsetY ?? 0;
  let zoom = centerNodeId ? 1.0 : 0.52;
  let rotY = 0.12;
  let rotX = 0.72;
  let skyDriftY = 0;
  let orbitSpeed = 0.0018;
  let clusterOrbitAngle = 0;
  let lastInteractionAt = 0;
  let hoveredNode: SimNode | null = null;
  let draggedNode: SimNode | null = null;
  let isPanning = false;
  let pointerMoved = 0;
  let lastClientX = 0;
  let lastClientY = 0;
  let rafId = 0;
  let destroyed = false;
  let energy = 1.0;

  const FOV = 900;
  const projected = new Map<
    SimNode,
    { sx: number; sy: number; pz: number; scale: number; r: number; nearFade: number }
  >();

  function projectNode(
    n: SimNode
  ): { sx: number; sy: number; pz: number; scale: number; r: number; nearFade: number } | null {
    const cx = width / 2 + centerOffsetX;
    const cy = height / 2 + centerOffsetY;
    if (mode === '2d') {
      const sx = cx + (n.x - camX) * zoom;
      const sy = cy + (n.y - camY) * zoom;
      return { sx, sy, pz: 0, scale: zoom, r: n.radius * zoom, nearFade: 1 };
    }

    const wx = n.x - camX;
    const wy = n.y - camY;
    const wz = n.z;

    const cosY = Math.cos(rotY);
    const sinY = Math.sin(rotY);
    const x1 = wx * cosY - wz * sinY;
    const z1 = wx * sinY + wz * cosY;

    const cosX = Math.cos(rotX);
    const sinX = Math.sin(rotX);
    const y2 = wy * cosX - z1 * sinX;
    const z2 = wy * sinX + z1 * cosX;

    const NEAR_CLIP = 80;
    const camDist = FOV / Math.max(0.2, zoom);
    const depth = camDist + z2;
    if (depth <= NEAR_CLIP) return null;
    const persp = FOV / depth;
    const nearFade = Math.min(1, (depth - NEAR_CLIP) / 60);
    return {
      sx: cx + x1 * persp,
      sy: cy + y2 * persp,
      pz: z2,
      scale: persp,
      r: n.radius * persp,
      nearFade,
    };
  }

  function screenToWorld2D(sx: number, sy: number) {
    return {
      x: (sx - (width / 2 + centerOffsetX)) / zoom + camX,
      y: (sy - (height / 2 + centerOffsetY)) / zoom + camY,
    };
  }

  function findNodeAt(sx: number, sy: number): SimNode | null {
    let best: SimNode | null = null;
    let bestZ = Infinity;
    for (const n of simNodes) {
      if (!n.visible) continue;
      const p = projected.get(n);
      if (!p) continue;
      const d = Math.hypot(p.sx - sx, p.sy - sy);
      // Matched nodes always win hit priority over desaturated filtered-out nodes
      const effectiveZ = n.matched ? p.pz - 5000 : p.pz;
      if (d <= p.r + 7 && effectiveZ < bestZ) {
        best = n;
        bestZ = effectiveZ;
      }
    }
    return best;
  }

  function render(timeMs: number) {
    if (destroyed || !ctx) return;
    if (flyTargetNode || flyTargetPos) {
      const tx = flyTargetNode ? flyTargetNode.x : flyTargetPos!.x;
      const ty = flyTargetNode ? flyTargetNode.y : flyTargetPos!.y;
      camX += (tx - camX) * 0.12;
      camY += (ty - camY) * 0.12;
      if (flyTargetZoom !== null) {
        zoom += (flyTargetZoom - zoom) * 0.12;
      }
      if (
        Math.hypot(tx - camX, ty - camY) < 0.6 &&
        (flyTargetZoom === null || Math.abs(flyTargetZoom - zoom) < 0.01)
      ) {
        flyTargetNode = null;
        flyTargetPos = null;
        flyTargetZoom = null;
      }
    }

    const clusterModeActive = visualSettings.clusterLayout;
    energy = stepGalaxyPhysics(simNodes, simEdges, {
      isNeighborhood: Boolean(centerNodeId),
      is3D: mode === '3d',
      draggedNode,
      energy,
      repulsionScale: visualSettings.repulsion,
      gravityScale: visualSettings.centerGravity,
      clusterStrength: clusterModeActive ? 1 : 0,
      clusterOrbitAngle,
    });

    const isInteracting =
      Boolean(isPanning || draggedNode || hoveredNode) ||
      Date.now() - lastInteractionAt < 3500;
    if (mode === '3d') {
      if (isInteracting || Math.abs(visualSettings.spinSpeed) <= 0.01) {
        orbitSpeed *= 0.965;
        if (Math.abs(orbitSpeed) < 0.000005) orbitSpeed = 0;
      } else {
        orbitSpeed += (0.0018 * visualSettings.spinSpeed - orbitSpeed) * 0.008;
      }
      // Differential galactic rotation around the short (Z) axis: inner core spins faster than outer rim
      if (Math.abs(orbitSpeed) > 0.000001) {
        clusterOrbitAngle += orbitSpeed;
        if (clusterModeActive) {
          energy = Math.max(energy, 0.08);
        }
        for (const n of simNodes) {
          if (!n.visible || n.pinned || n === draggedNode) continue;
          const r = Math.hypot(n.x, n.y);
          const dTheta = orbitSpeed / (1 + Math.pow(r / 180, 0.75));
          const c = Math.cos(dTheta);
          const s = Math.sin(dTheta);
          const nx = n.x * c - n.y * s;
          const ny = n.x * s + n.y * c;
          n.x = nx;
          n.y = ny;
        }
      }
    }

    if (mode === '3d' && !isPanning && !draggedNode) {
      skyDriftY += 0.00018;
    }

    ctx.save();
    ctx.scale(dpr, dpr);

    // Deep-space cosmos backdrop
    ctx.fillStyle = '#04060c';
    ctx.fillRect(0, 0, width, height);

    const neb1 = ctx.createRadialGradient(
      width * 0.25,
      height * 0.3,
      10,
      width * 0.25,
      height * 0.3,
      width * 0.55,
    );
    neb1.addColorStop(0, 'rgba(20, 184, 166, 0.032)');
    neb1.addColorStop(1, 'transparent');
    ctx.fillStyle = neb1;
    ctx.fillRect(0, 0, width, height);

    const neb2 = ctx.createRadialGradient(
      width * 0.75,
      height * 0.65,
      10,
      width * 0.75,
      height * 0.65,
      width * 0.55,
    );
    neb2.addColorStop(0, 'rgba(99, 102, 241, 0.038)');
    neb2.addColorStop(1, 'transparent');
    ctx.fillStyle = neb2;
    ctx.fillRect(0, 0, width, height);

    // 3D celestial sky-dome background stars (orbit with camera + slow drift, unaffected by zoom)
    const t = timeMs * 0.0015;
    const skyYaw = rotY + skyDriftY;
    const cosSY = Math.cos(skyYaw);
    const sinSY = Math.sin(skyYaw);
    const cosSX = Math.cos(rotX);
    const sinSX = Math.sin(rotX);
    const skyFov = Math.max(width, height) * 0.85;
    const skyCx = width / 2 + centerOffsetX * 0.5;
    const skyCy = height / 2 + centerOffsetY * 0.5;
    for (const s of bgStars) {
      const x1 = s.x * cosSY - s.z * sinSY;
      const z1 = s.x * sinSY + s.z * cosSY;
      const y2 = s.y * cosSX - z1 * sinSX;
      const z2 = s.y * sinSX + z1 * cosSX;
      if (z2 <= -200) continue;
      const pScale = skyFov / (skyFov + z2 + 900);
      const bx = skyCx + x1 * pScale;
      const by = skyCy + y2 * pScale;
      if (bx < -10 || bx > width + 10 || by < -10 || by > height + 10) continue;
      const tw = s.alpha * 0.48 * (0.65 + 0.35 * Math.sin(t + s.phase));
      ctx.fillStyle = `rgba(226, 232, 240, ${tw.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(bx, by, s.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Multi-generation BFS hop distances from hoveredNode
    const hopMap = new Map<string, number>();
    if (hoveredNode) {
      hopMap.set(hoveredNode.id, 0);
      const queue: string[] = [hoveredNode.id];
      let head = 0;
      while (head < queue.length) {
        const cur = queue[head++];
        const d = hopMap.get(cur) ?? 0;
        if (d >= 3) continue;
        for (const nb of adjacency.get(cur) ?? []) {
          const nbNode = nodeById.get(nb);
          if (!nbNode || !nbNode.visible || hopMap.has(nb)) continue;
          hopMap.set(nb, d + 1);
          queue.push(nb);
        }
      }
    }

    const HOP_TARGETS = [1.0, 0.62, 0.32, 0.14];
    projected.clear();
    const visibleNodes: Array<{
      node: SimNode;
      p: { sx: number; sy: number; pz: number; scale: number; r: number; nearFade: number };
    }> = [];
    for (const n of simNodes) {
      if (!n.visible) {
        n.focus = 0;
        continue;
      }
      const matchTarget = n.matched ? 1 : 0;
      n.matchBlend += (matchTarget - n.matchBlend) * 0.1;
      if (n.matchBlend < 0.005 && matchTarget === 0) n.matchBlend = 0;
      if (n.matchBlend > 0.995 && matchTarget === 1) n.matchBlend = 1;

      const hop = hopMap.get(n.id);
      const target = hop !== undefined && n.matched ? HOP_TARGETS[hop] : 0;
      n.focus += (target - n.focus) * 0.18;
      if (n.focus < 0.005 && target === 0) n.focus = 0;
      const p = projectNode(n);
      if (!p) continue;
      projected.set(n, p);
      visibleNodes.push({ node: n, p });
    }

    // Sort back-to-front in 3D, with matched nodes drawn after desaturated unmatched ones
    visibleNodes.sort((a, b) => {
      if (a.node.matched !== b.node.matched) return a.node.matched ? 1 : -1;
      return mode === '3d' ? b.p.pz - a.p.pz : 0;
    });

    // Louvain Nebula Clouds (optional)
    if (visualSettings.showNebula && clusters.length > 0 && visualSettings.nebulaOpacity > 0.02) {
      ctx.globalCompositeOperation = 'lighter';
      const maxClusters = Math.min(12, clusters.length);
      for (let ci = 0; ci < maxClusters; ci++) {
        const cl = clusters[ci];
        let sxSum = 0;
        let sySum = 0;
        let count = 0;
        for (const id of cl.nodeIds) {
          const sn = nodeById.get(id);
          if (!sn || !sn.matched) continue;
          const sp = projected.get(sn);
          if (!sp) continue;
          sxSum += sp.sx;
          sySum += sp.sy;
          count += 1;
        }
        if (count < 3) continue;
        const cx = sxSum / count;
        const cy = sySum / count;
        let maxDist = 40;
        for (const id of cl.nodeIds) {
          const sn = nodeById.get(id);
          if (!sn || !sn.matched) continue;
          const sp = projected.get(sn);
          if (!sp) continue;
          const d = Math.hypot(sp.sx - cx, sp.sy - cy);
          if (d > maxDist) maxDist = d;
        }
        const nebR = Math.min(Math.max(width, height) * 0.45, maxDist * 1.15 + 35);
        const [nr, ng, nb] = cl.colorRgb;
        const nebA = Math.min(0.28, 0.095 * visualSettings.nebulaOpacity);
        const nebGrad = ctx.createRadialGradient(cx, cy, 0, cx, cy, nebR);
        nebGrad.addColorStop(0, `rgba(${nr}, ${ng}, ${nb}, ${nebA.toFixed(3)})`);
        nebGrad.addColorStop(0.55, `rgba(${nr}, ${ng}, ${nb}, ${(nebA * 0.38).toFixed(3)})`);
        nebGrad.addColorStop(1, `rgba(${nr}, ${ng}, ${nb}, 0)`);
        ctx.fillStyle = nebGrad;
        ctx.beginPath();
        ctx.arc(cx, cy, nebR, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalCompositeOperation = 'source-over';
    }

    // Edges (smoothly animate opacity with matchBlend)
    const edgeMult = visualSettings.edgeOpacity;
    for (const e of simEdges) {
      if (!e.visible || edgeMult <= 0.01) continue;
      const pa = projected.get(e.a);
      const pb = projected.get(e.b);
      if (!pa || !pb) continue;
      const edgeMatch = Math.min(e.a.matchBlend, e.b.matchBlend);
      const edgeFocus = edgeMatch * Math.min(e.a.focus, e.b.focus);
      const depthFactor =
        mode === '3d' ? Math.max(0.35, Math.min(1.15, (pa.scale + pb.scale) * 0.6)) : 1;
      if (edgeFocus > 0.02) {
        const alpha = (0.18 + edgeFocus * 0.72) * depthFactor * Math.min(1.5, Math.max(0.4, edgeMult));
        ctx.strokeStyle =
          e.kind === 'maintains'
            ? `rgba(255, 209, 102, ${Math.min(0.95, alpha).toFixed(3)})`
            : `rgba(56, 246, 255, ${Math.min(0.95, alpha).toFixed(3)})`;
        ctx.lineWidth = 0.85 + edgeFocus * 1.45;
      } else {
        const baseColor = e.kind === 'maintains' ? '255, 209, 102' : '192, 132, 252';
        const dimColor = '148, 163, 184';
        const baseA = (0.035 + edgeMatch * ((e.kind === 'maintains' ? 0.14 : 0.16) - 0.035)) * edgeMult;
        const alpha = baseA * depthFactor;
        ctx.strokeStyle = `rgba(${edgeMatch > 0.35 ? baseColor : dimColor}, ${Math.min(0.9, alpha).toFixed(3)})`;
        ctx.lineWidth = 0.6 + edgeMatch * 0.25;
      }
      ctx.beginPath();
      ctx.moveTo(pa.sx, pa.sy);
      ctx.lineTo(pb.sx, pb.sy);
      ctx.stroke();
    }

    // Desaturated / transitioning-out nodes first (normal blending)
    const shimmerT = timeMs * 0.0024;
    const twAmp = 0.16 * visualSettings.twinkleAmount;
    for (const { node: n, p } of visibleNodes) {
      if (n.matchBlend >= 0.99) continue;
      const mb = n.matchBlend;
      const [cr, cg, cb] = resolveNodeColor(n);
      const r = Math.round(148 + (cr - 148) * mb);
      const g = Math.round(163 + (cg - 163) * mb);
      const b = Math.round(184 + (cb - 184) * mb);
      const depthAlpha =
        mode === '3d' ? Math.max(0.35, Math.min(1, 0.45 + p.scale * 0.65)) : 1;
      const twinkle = Math.max(
        0.02,
        1 -
          twAmp * 0.5 +
          twAmp *
            0.5 *
            (0.65 * Math.sin(shimmerT + n.phase) + 0.35 * Math.sin(shimmerT * 2.3 + n.phase * 1.9)),
      );
      ctx.globalAlpha =
        Math.max(0, Math.min(1, 0.14 + mb * (n.intensity * twinkle - 0.14))) *
        depthAlpha *
        p.nearFade;
      const dimGlowR = Math.max(
        0.5,
        p.r * Math.max(0.05, resolveRadiusScale(n)) * (1.5 + mb * 0.6),
      );
      const dimGrad = ctx.createRadialGradient(p.sx, p.sy, 0, p.sx, p.sy, dimGlowR);
      dimGrad.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${(0.55 + mb * 0.35).toFixed(2)})`);
      dimGrad.addColorStop(0.25, `rgba(${r}, ${g}, ${b}, 0.65)`);
      dimGrad.addColorStop(0.55, `rgba(${r}, ${g}, ${b}, 0.18)`);
      dimGrad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
      ctx.fillStyle = dimGrad;
      ctx.beginPath();
      ctx.arc(p.sx, p.sy, dimGlowR, 0, Math.PI * 2);
      ctx.fill();
    }

    // Active / transitioning-in nodes with additive ('lighter') optical PSF starlight + twinkle
    ctx.globalCompositeOperation = 'lighter';
    for (const { node: n, p } of visibleNodes) {
      if (n.matchBlend < 0.02) continue;
      const mb = n.matchBlend;
      const f = n.focus * mb;
      const [cr, cg, cb] = resolveNodeColor(n);
      const r = Math.round(148 + (cr - 148) * mb);
      const g = Math.round(163 + (cg - 163) * mb);
      const b = Math.round(184 + (cb - 184) * mb);
      const twinkle = Math.max(
        0.02,
        1 -
          twAmp +
          twAmp *
            (0.65 * Math.sin(shimmerT + n.phase) +
              0.35 * Math.sin(shimmerT * 2.3 + n.phase * 1.9)),
      );
      const depthAlpha =
        mode === '3d' ? Math.max(0.6, Math.min(1, 0.65 + p.scale * 0.45)) : 1;
      const glowBoost = Math.max(0, resolveGlowBoost(n));
      const glowSpread = Math.max(0, visualSettings.glowSpread);
      const radScale = Math.max(0.05, resolveRadiusScale(n));

      const bodyAlpha = Math.max(depthAlpha * Math.max(0.85, n.intensity) * twinkle * mb, f) * p.nearFade;
      const drawRadius = Math.max(0.6, p.r * radScale * (0.5 + mb * 0.1) * (1 + f * 0.35));

      // 1. Star body: always visible at full node color & brightness even when glow is 0
      const bodyR = Math.max(0.9, drawRadius * 1.15);
      const bodyGrad = ctx.createRadialGradient(p.sx, p.sy, 0, p.sx, p.sy, bodyR);
      bodyGrad.addColorStop(0, `rgba(${r}, ${g}, ${b}, 1)`);
      bodyGrad.addColorStop(0.55, `rgba(${r}, ${g}, ${b}, 0.92)`);
      bodyGrad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
      ctx.globalAlpha = Math.max(0, Math.min(1, bodyAlpha));
      ctx.fillStyle = bodyGrad;
      ctx.beginPath();
      ctx.arc(p.sx, p.sy, bodyR, 0, Math.PI * 2);
      ctx.fill();

      // 2. Outer glow halo: controlled independently by glowBoost & glowSpread
      const glowR =
        glowBoost > 0.01 && glowSpread > 0.01
          ? Math.max(
              bodyR,
              drawRadius *
                (4.2 + f * 3.2) *
                (0.65 + glowBoost * 0.35) *
                glowSpread *
                (0.94 + twinkle * 0.08),
            )
          : bodyR;
      if (glowBoost > 0.01 && glowSpread > 0.01) {
        const haloAlpha = Math.max(0, Math.min(1, bodyAlpha * Math.min(1.25, glowBoost)));
        const haloGrad = ctx.createRadialGradient(p.sx, p.sy, 0, p.sx, p.sy, glowR);
        haloGrad.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${(0.85 * twinkle).toFixed(3)})`);
        haloGrad.addColorStop(0.28, `rgba(${r}, ${g}, ${b}, ${(0.55 + f * 0.2).toFixed(3)})`);
        haloGrad.addColorStop(0.6, `rgba(${r}, ${g}, ${b}, ${(0.18 + f * 0.14).toFixed(3)})`);
        haloGrad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
        ctx.globalAlpha = haloAlpha;
        ctx.fillStyle = haloGrad;
        ctx.beginPath();
        ctx.arc(p.sx, p.sy, glowR, 0, Math.PI * 2);
        ctx.fill();

        if (glowBoost > 1.05) {
          ctx.globalAlpha = Math.min(0.85, (glowBoost - 1.0) * 0.6) * p.nearFade;
          ctx.beginPath();
          ctx.arc(p.sx, p.sy, glowR * 0.45, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.globalAlpha = Math.max(0, Math.min(1, bodyAlpha));

      // Subtle 4-point telescope diffraction spikes on brightest / focused stars only
      if (
        visualSettings.spikeStrength > 0.02 &&
        (f > 0.25 || n.pinned || n.intensity > 0.94)
      ) {
        const spikeLen = Math.max(
          0.5,
          glowR *
            (1.25 + f * 0.75) *
            Math.max(0.05, 0.5 + 0.5 * visualSettings.spikeStrength) *
            (0.92 + twinkle * 0.1),
        );
        const spikeAlpha = Math.max(
          0,
          Math.min(
            0.95,
            (0.22 + f * 0.48 + (n.degree >= 3 ? 0.12 : 0)) *
              visualSettings.spikeStrength *
              twinkle *
              mb,
          ),
        );
        ctx.lineWidth = f > 0.35 ? 0.9 : 0.65;

        const hGrad = ctx.createLinearGradient(p.sx - spikeLen, p.sy, p.sx + spikeLen, p.sy);
        hGrad.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0)`);
        hGrad.addColorStop(0.38, `rgba(${r}, ${g}, ${b}, ${(spikeAlpha * 0.55).toFixed(3)})`);
        hGrad.addColorStop(0.5, `rgba(255, 255, 255, ${spikeAlpha.toFixed(3)})`);
        hGrad.addColorStop(0.62, `rgba(${r}, ${g}, ${b}, ${(spikeAlpha * 0.55).toFixed(3)})`);
        hGrad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
        ctx.strokeStyle = hGrad;
        ctx.beginPath();
        ctx.moveTo(p.sx - spikeLen, p.sy);
        ctx.lineTo(p.sx + spikeLen, p.sy);
        ctx.stroke();

        const vGrad = ctx.createLinearGradient(p.sx, p.sy - spikeLen, p.sx, p.sy + spikeLen);
        vGrad.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0)`);
        vGrad.addColorStop(0.38, `rgba(${r}, ${g}, ${b}, ${(spikeAlpha * 0.55).toFixed(3)})`);
        vGrad.addColorStop(0.5, `rgba(255, 255, 255, ${spikeAlpha.toFixed(3)})`);
        vGrad.addColorStop(0.62, `rgba(${r}, ${g}, ${b}, ${(spikeAlpha * 0.55).toFixed(3)})`);
        vGrad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
        ctx.strokeStyle = vGrad;
        ctx.beginPath();
        ctx.moveTo(p.sx, p.sy - spikeLen);
        ctx.lineTo(p.sx, p.sy + spikeLen);
        ctx.stroke();
      }
    }

    // Session Trail (path of visited stars)
    if (visualSettings.showTrail && visitedTrail.length >= 2) {
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([5, 5]);
      for (let ti = 1; ti < visitedTrail.length; ti++) {
        const na = nodeById.get(visitedTrail[ti - 1]);
        const nb = nodeById.get(visitedTrail[ti]);
        if (!na || !nb) continue;
        const pa = projected.get(na);
        const pb = projected.get(nb);
        if (!pa || !pb) continue;
        const progress = ti / (visitedTrail.length - 1);
        ctx.strokeStyle = `rgba(56, 246, 255, ${(0.25 + progress * 0.55).toFixed(2)})`;
        ctx.beginPath();
        ctx.moveTo(pa.sx, pa.sy);
        ctx.lineTo(pb.sx, pb.sy);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.globalCompositeOperation = 'source-over';
    }

    // Cluster Labels (optional Louvain community names)
    if (visualSettings.showClusterLabels && clusters.length > 0) {
      ctx.globalCompositeOperation = 'source-over';
      ctx.font = '600 12px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      const maxLabels = Math.min(10, clusters.length);
      for (let ci = 0; ci < maxLabels; ci++) {
        const cl = clusters[ci];
        let sxSum = 0;
        let sySum = 0;
        let count = 0;
        for (const id of cl.nodeIds) {
          const sn = nodeById.get(id);
          if (!sn || !sn.matched) continue;
          const sp = projected.get(sn);
          if (!sp) continue;
          sxSum += sp.sx;
          sySum += sp.sy;
          count += 1;
        }
        if (count < 3) continue;
        const [nr, ng, nb] = cl.colorRgb;
        ctx.globalAlpha = 0.78;
        ctx.fillStyle = `rgb(${nr}, ${ng}, ${nb})`;
        ctx.fillText(cl.label, sxSum / count, sySum / count - 10);
      }
    }

    // Restore normal compositing for crisp text labels
    ctx.globalCompositeOperation = 'source-over';
    for (const { node: n, p } of visibleNodes) {
      if (!n.matched) continue;
      const f = n.focus;
      const drawRadius = Math.max(0.85, p.r * 0.55 * (1 + f * 0.38));
      const showLabel = f > 0.45 || showLabelsByDefault;
      if (showLabel) {
        ctx.globalAlpha = 1;
        ctx.font = `${f > 0.7 ? 600 : 500} 11px system-ui, -apple-system, sans-serif`;
        ctx.fillStyle = f > 0.7 ? '#ffffff' : 'rgba(226, 232, 240, 0.9)';
        ctx.textAlign = 'center';
        ctx.fillText(n.label, p.sx, p.sy - drawRadius - 5);
      }
    }

    ctx.globalAlpha = 1;
    ctx.restore();
    rafId = requestAnimationFrame(render);
  }

  const activePointers = new Map<number, { x: number; y: number }>();
  let lastPinchDist: number | null = null;

  function getPinchDist(): number | null {
    if (activePointers.size !== 2) return null;
    const [p1, p2] = Array.from(activePointers.values());
    return Math.hypot(p1.x - p2.x, p1.y - p2.y);
  }

  function handlePointerDown(e: PointerEvent) {
    lastInteractionAt = Date.now();
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    lastClientX = e.clientX;
    lastClientY = e.clientY;
    pointerMoved = 0;

    if (activePointers.size === 2) {
      draggedNode = null;
      isPanning = false;
      lastPinchDist = getPinchDist();
      return;
    }

    const hit = findNodeAt(sx, sy);
    if (hit) {
      draggedNode = hit;
      canvas.setPointerCapture(e.pointerId);
      canvas.style.cursor = 'grabbing';
    } else {
      isPanning = true;
      canvas.setPointerCapture(e.pointerId);
      canvas.style.cursor = 'grabbing';
    }
  }

  function handlePointerMove(e: PointerEvent) {
    if (activePointers.has(e.pointerId)) {
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }
    if (activePointers.size === 2) {
      lastInteractionAt = Date.now();
      const dist = getPinchDist();
      if (dist && lastPinchDist && lastPinchDist > 5) {
        const factor = dist / lastPinchDist;
        zoom = Math.max(0.2, Math.min(4.5, zoom * factor));
      }
      lastPinchDist = dist;
      return;
    }

    if (isPanning || draggedNode) {
      lastInteractionAt = Date.now();
    }
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const dx = e.clientX - lastClientX;
    const dy = e.clientY - lastClientY;
    pointerMoved += Math.hypot(dx, dy);
    lastClientX = e.clientX;
    lastClientY = e.clientY;

    if (draggedNode) {
      if (mode === '2d') {
        const w = screenToWorld2D(sx, sy);
        draggedNode.x = w.x;
        draggedNode.y = w.y;
      } else {
        const p = projected.get(draggedNode);
        const s = p?.scale || zoom;
        const cosY = Math.cos(rotY);
        const sinY = Math.sin(rotY);
        const cosX = Math.cos(rotX);
        const sinX = Math.sin(rotX);
        const rx = dx / s;
        const ry = dy / s;
        draggedNode.x += rx * cosY + ry * sinX * sinY;
        draggedNode.y += ry * cosX;
        draggedNode.z += -rx * sinY + ry * sinX * cosY;
      }
      energy = Math.max(energy, 0.45);
      return;
    }

    if (isPanning) {
      if (mode === '3d' && !e.shiftKey) {
        rotY += dx * 0.006;
        rotX += dy * 0.006;
      } else {
        camX -= dx / zoom;
        camY -= dy / zoom;
      }
      return;
    }

    const hit = findNodeAt(sx, sy);
    if (hit !== hoveredNode) {
      hoveredNode = hit;
      canvas.style.cursor = hit ? 'pointer' : 'grab';
      onHover?.(hit, sx, sy);
    } else if (hit) {
      onHover?.(hit, sx, sy);
    }
  }

  function handlePointerUp(e: PointerEvent) {
    activePointers.delete(e.pointerId);
    lastPinchDist = null;
    if (activePointers.size === 1) {
      const [rem] = Array.from(activePointers.values());
      lastClientX = rem.x;
      lastClientY = rem.y;
    }
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    if (pointerMoved < 5) {
      const hit = draggedNode ?? findNodeAt(sx, sy);
      draggedNode = null;
      isPanning = false;
      if (hit) {
        canvas.style.cursor = 'pointer';
        onSelect?.(hit);
        return;
      }
      if (focusRootId) {
        focusRootId = null;
        rebuildFocusSet();
        applyMatchState();
        energy = Math.max(energy, 0.65);
        onFocusChange?.(null);
      }
    }

    draggedNode = null;
    isPanning = false;
    canvas.style.cursor = hoveredNode ? 'pointer' : 'grab';
  }

  function handleWheel(e: WheelEvent) {
    lastInteractionAt = Date.now();
    flyTargetNode = null;
    flyTargetZoom = null;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    zoom = Math.max(0.2, Math.min(4.5, zoom * factor));
  }

  function handleDblClick(e: MouseEvent) {
    const rect = canvas.getBoundingClientRect();
    const hit = findNodeAt(e.clientX - rect.left, e.clientY - rect.top);
    if (!hit) return;
    const nextId = focusRootId === hit.id ? null : hit.id;
    focusRootId = nextId;
    rebuildFocusSet();
    applyMatchState();
    energy = Math.max(energy, 0.7);
    onFocusChange?.(nextId ? hit : null);
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape' && focusRootId) {
      focusRootId = null;
      rebuildFocusSet();
      applyMatchState();
      energy = Math.max(energy, 0.65);
      onFocusChange?.(null);
    }
  }

  canvas.style.touchAction = 'none';
  canvas.style.cursor = 'grab';
  canvas.addEventListener('pointerdown', handlePointerDown);
  canvas.addEventListener('pointermove', handlePointerMove);
  canvas.addEventListener('pointerup', handlePointerUp);
  canvas.addEventListener('pointercancel', handlePointerUp);
  canvas.addEventListener('wheel', handleWheel, { passive: false });
  canvas.addEventListener('dblclick', handleDblClick);
  window.addEventListener('keydown', handleKeyDown);
  window.addEventListener('resize', resize);

  rafId = requestAnimationFrame(render);

  return {
    setVisibleIds(visibleIds: Set<string> | null) {
      if (!visibleIds) {
        for (const n of simNodes) n.visible = true;
        for (const e of simEdges) e.visible = true;
      } else {
        for (const n of simNodes) n.visible = visibleIds.has(n.id);
        for (const e of simEdges) {
          e.visible = e.a.visible && e.b.visible;
        }
      }
      energy = Math.max(energy, 0.55);
    },
    setMatchedIds(matchedIds: Set<string> | null) {
      baseMatchedIds = matchedIds;
      applyMatchState();
      for (const e of simEdges) {
        e.visible = true;
      }
      energy = Math.max(energy, 0.75);
    },
    setVisualSettings(partial: Partial<GalaxyVisualSettings>) {
      const physicsChanged =
        (partial.repulsion !== undefined && partial.repulsion !== visualSettings.repulsion) ||
        (partial.centerGravity !== undefined &&
          partial.centerGravity !== visualSettings.centerGravity) ||
        (partial.clusterLayout !== undefined &&
          partial.clusterLayout !== visualSettings.clusterLayout);
      const depthChanged =
        partial.focusDepth !== undefined && partial.focusDepth !== visualSettings.focusDepth;
      const overlayChanged =
        (partial.overlay !== undefined && partial.overlay !== visualSettings.overlay) ||
        (partial.timelineCutoffMs !== undefined &&
          partial.timelineCutoffMs !== visualSettings.timelineCutoffMs);
      visualSettings = { ...visualSettings, ...partial };
      if (depthChanged && focusRootId) rebuildFocusSet();
      if (overlayChanged || depthChanged) applyMatchState();
      if (physicsChanged || overlayChanged || depthChanged) energy = Math.max(energy, 0.75);
    },
    getVisualSettings() {
      return { ...visualSettings };
    },
    getClusters() {
      return clusters;
    },
    getUeSpectrum() {
      return ueSpectrum.map(({ label, color }) => ({ label, color }));
    },
    setFocusRoot(nodeId: string | null) {
      focusRootId = nodeId && nodeById.has(nodeId) ? nodeId : null;
      rebuildFocusSet();
      applyMatchState();
      energy = Math.max(energy, 0.7);
      onFocusChange?.(focusRootId ? nodeById.get(focusRootId) ?? null : null);
    },
    flyToNode(nodeId: string) {
      const target = nodeById.get(nodeId);
      if (!target) return;
      flyTargetNode = target;
      flyTargetZoom = Math.max(zoom, 1.35);
      hoveredNode = target;
      lastInteractionAt = Date.now();
      if (visitedTrail[visitedTrail.length - 1] !== nodeId) {
        visitedTrail.push(nodeId);
      }
      const p = projected.get(target);
      onHover?.(target, p?.sx ?? width / 2, p?.sy ?? height / 2);
    },
    clearTrail() {
      visitedTrail.length = 0;
    },
    exportPng() {
      return canvas.toDataURL('image/png');
    },
    autoFit() {
      const matched = simNodes.filter((n) => n.visible && n.matched);
      const pool = matched.length > 0 ? matched : simNodes.filter((n) => n.visible);
      if (pool.length === 0) return;

      let minSx = Infinity;
      let maxSx = -Infinity;
      let minSy = Infinity;
      let maxSy = -Infinity;
      let projCount = 0;

      for (const n of pool) {
        const p = projected.get(n) ?? projectNode(n);
        if (!p) continue;
        const pad = Math.max(4, p.r * 2);
        if (p.sx - pad < minSx) minSx = p.sx - pad;
        if (p.sx + pad > maxSx) maxSx = p.sx + pad;
        if (p.sy - pad < minSy) minSy = p.sy - pad;
        if (p.sy + pad > maxSy) maxSy = p.sy + pad;
        projCount += 1;
      }

      if (projCount === 0 || !Number.isFinite(minSx)) return;

      const boxW = Math.max(30, maxSx - minSx);
      const boxH = Math.max(30, maxSy - minSy);
      const availW = Math.max(160, width - Math.abs(centerOffsetX) * 1.4 - 64);
      const availH = Math.max(160, height - 120);
      const zoomFactor = Math.min(availW / boxW, availH / boxH);
      const fitZoom = Math.max(0.2, Math.min(4.5, zoom * zoomFactor));

      // Shift camera so the drawn screen-space bounding box center lands on the viewport center
      const boxCx = (minSx + maxSx) / 2;
      const boxCy = (minSy + maxSy) / 2;
      const targetCx = width / 2 + centerOffsetX;
      const targetCy = height / 2 + centerOffsetY;
      const vx = (boxCx - targetCx) / Math.max(0.15, zoom);
      const vy = (boxCy - targetCy) / Math.max(0.15, zoom);

      let dCamX = vx;
      let dCamY = vy;
      if (mode === '3d') {
        const cosY = Math.cos(rotY);
        const sinY = Math.sin(rotY);
        const cosX = Math.cos(rotX);
        const sinX = Math.sin(rotX);
        dCamX = Math.abs(cosY) > 0.2 ? vx / cosY : vx * cosY;
        dCamY = Math.abs(cosX) > 0.2 ? (vy + dCamX * sinY * sinX) / cosX : vy * cosX;
      }

      flyTargetNode = null;
      flyTargetPos = { x: camX + dCamX, y: camY + dCamY };
      flyTargetZoom = fitZoom;
    },
    setCenterOffset(offsetX: number, offsetY = 0) {
      centerOffsetX = offsetX;
      centerOffsetY = offsetY;
    },
    setMode(nextMode: '2d' | '3d') {
      if (nextMode === '3d' && mode !== '3d') {
        simNodes.forEach((n, idx) => {
          if (!n.pinned && Math.abs(n.z) < 0.5) {
            n.z = Math.sin(idx * 1.7 + n.phase) * 42;
            n.vz = 0;
          }
        });
      }
      mode = nextMode;
      energy = Math.max(energy, 0.85);
    },
    zoomBy(factor: number) {
      zoom = Math.max(0.2, Math.min(4.5, zoom * factor));
    },
    resetView() {
      camX = 0;
      camY = 0;
      rotY = 0.12;
      rotX = 0.72;
      zoom = centerNodeId ? 1.0 : 0.52;
    },
    getCameraState(): GalaxyCameraState {
      return {
        mode,
        camX: Number(camX.toFixed(2)),
        camY: Number(camY.toFixed(2)),
        zoom: Number(zoom.toFixed(4)),
        rotX: Number(rotX.toFixed(4)),
        rotY: Number(rotY.toFixed(4)),
        centerOffsetX: Number(centerOffsetX.toFixed(2)),
        centerOffsetY: Number(centerOffsetY.toFixed(2)),
      };
    },
    setCameraState(partial: Partial<GalaxyCameraState>) {
      if (partial.mode) mode = partial.mode;
      if (typeof partial.camX === 'number' && Number.isFinite(partial.camX)) camX = partial.camX;
      if (typeof partial.camY === 'number' && Number.isFinite(partial.camY)) camY = partial.camY;
      if (typeof partial.zoom === 'number' && Number.isFinite(partial.zoom)) {
        zoom = Math.max(0.2, Math.min(4.5, partial.zoom));
      }
      if (typeof partial.rotX === 'number' && Number.isFinite(partial.rotX)) rotX = partial.rotX;
      if (typeof partial.rotY === 'number' && Number.isFinite(partial.rotY)) rotY = partial.rotY;
      if (typeof partial.centerOffsetX === 'number' && Number.isFinite(partial.centerOffsetX)) {
        centerOffsetX = partial.centerOffsetX;
      }
      if (typeof partial.centerOffsetY === 'number' && Number.isFinite(partial.centerOffsetY)) {
        centerOffsetY = partial.centerOffsetY;
      }
    },
    destroy() {
      destroyed = true;
      cancelAnimationFrame(rafId);
      canvas.removeEventListener('pointerdown', handlePointerDown);
      canvas.removeEventListener('pointermove', handlePointerMove);
      canvas.removeEventListener('pointerup', handlePointerUp);
      canvas.removeEventListener('pointercancel', handlePointerUp);
      canvas.removeEventListener('wheel', handleWheel);
      canvas.removeEventListener('dblclick', handleDblClick);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', resize);
    },
  };
}
