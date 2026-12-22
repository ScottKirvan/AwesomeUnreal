import type { GalaxyEdge, GalaxyNode } from './galaxyGraph.js';

export interface ClusterInfo {
  id: number;
  label: string;
  colorRgb: [number, number, number];
  nodeIds: string[];
}

export interface GalaxyAnalyticsResult {
  pageRank: Map<string, number>;
  nodeCluster: Map<string, number>;
  clusters: ClusterInfo[];
  bridgeNodeIds: Set<string>;
}

const NEBULA_PALETTE: Array<[number, number, number]> = [
  [56, 189, 248],  // Cyan-blue
  [192, 132, 252], // Violet
  [251, 146, 60],  // Amber-orange
  [52, 211, 153],  // Emerald
  [244, 114, 182], // Rose-magenta
  [250, 204, 21],  // Solar gold
  [129, 140, 248], // Indigo
  [45, 212, 191],  // Teal
  [248, 113, 113], // Coral red
  [163, 230, 53],  // Lime
];

/**
 * Compute normalized [0, 1] PageRank scores over the undirected graph.
 */
export function computePageRank(
  nodes: Array<Pick<GalaxyNode, 'id'>>,
  edges: Array<Pick<GalaxyEdge, 'source' | 'target'>>,
  iterations = 20,
  damping = 0.85,
): Map<string, number> {
  const n = nodes.length;
  const ranks = new Map<string, number>();
  if (n === 0) return ranks;

  const adj = new Map<string, string[]>();
  for (const node of nodes) {
    adj.set(node.id, []);
    ranks.set(node.id, 1 / n);
  }
  for (const e of edges) {
    const a = adj.get(e.source);
    const b = adj.get(e.target);
    if (a && b) {
      a.push(e.target);
      b.push(e.source);
    }
  }

  const base = (1 - damping) / n;
  for (let iter = 0; iter < iterations; iter++) {
    let danglingSum = 0;
    for (const node of nodes) {
      if ((adj.get(node.id)?.length ?? 0) === 0) {
        danglingSum += ranks.get(node.id) ?? 0;
      }
    }
    const next = new Map<string, number>();
    const danglingShare = (damping * danglingSum) / n;
    for (const node of nodes) {
      next.set(node.id, base + danglingShare);
    }
    for (const node of nodes) {
      const neighbors = adj.get(node.id) ?? [];
      if (neighbors.length === 0) continue;
      const share = (damping * (ranks.get(node.id) ?? 0)) / neighbors.length;
      for (const nb of neighbors) {
        next.set(nb, (next.get(nb) ?? 0) + share);
      }
    }
    for (const [k, v] of next) ranks.set(k, v);
  }

  let maxR = 0;
  for (const v of ranks.values()) {
    if (v > maxR) maxR = v;
  }
  if (maxR > 0) {
    for (const [k, v] of ranks) {
      ranks.set(k, v / maxR);
    }
  }
  return ranks;
}

/**
 * Fast Louvain-style modularity clustering + TF-IDF-like community naming
 * and bridge-node detection.
 */
export function computeLouvainClusters(
  nodes: GalaxyNode[],
  edges: GalaxyEdge[],
): {
  nodeCluster: Map<string, number>;
  clusters: ClusterInfo[];
  bridgeNodeIds: Set<string>;
} {
  const n = nodes.length;
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const adj = new Map<string, Array<{ id: string; w: number }>>();
  const degree = new Map<string, number>();
  let totalWeight = 0;

  for (const node of nodes) {
    adj.set(node.id, []);
    degree.set(node.id, 0);
  }
  for (const e of edges) {
    const a = adj.get(e.source);
    const b = adj.get(e.target);
    if (!a || !b) continue;
    const w = e.weight ?? 1;
    a.push({ id: e.target, w });
    b.push({ id: e.source, w });
    degree.set(e.source, (degree.get(e.source) ?? 0) + w);
    degree.set(e.target, (degree.get(e.target) ?? 0) + w);
    totalWeight += w;
  }

  const comm = new Map<string, number>();
  const commWeight = new Map<number, number>();
  nodes.forEach((node, idx) => {
    comm.set(node.id, idx);
    commWeight.set(idx, degree.get(node.id) ?? 0);
  });

  const m2 = Math.max(1, totalWeight * 2);
  for (let pass = 0; pass < 8; pass++) {
    let moved = false;
    for (const node of nodes) {
      const neighbors = adj.get(node.id) ?? [];
      if (neighbors.length === 0) continue;
      const ki = degree.get(node.id) ?? 0;
      const curComm = comm.get(node.id)!;

      // Remove from current community temporarily
      commWeight.set(curComm, (commWeight.get(curComm) ?? 0) - ki);

      const neighborComms = new Map<number, number>();
      for (const nb of neighbors) {
        const nc = comm.get(nb.id)!;
        neighborComms.set(nc, (neighborComms.get(nc) ?? 0) + nb.w);
      }

      let bestComm = curComm;
      let bestGain = 0;
      for (const [targetComm, kIn] of neighborComms) {
        const sigmaTot = commWeight.get(targetComm) ?? 0;
        const gain = kIn - (sigmaTot * ki) / m2;
        if (gain > bestGain + 1e-9) {
          bestGain = gain;
          bestComm = targetComm;
        }
      }

      comm.set(node.id, bestComm);
      commWeight.set(bestComm, (commWeight.get(bestComm) ?? 0) + ki);
      if (bestComm !== curComm) moved = true;
    }
    if (!moved) break;
  }

  // Group nodes by final community id and keep top clusters compactly numbered
  const grouped = new Map<number, string[]>();
  for (const node of nodes) {
    const c = comm.get(node.id) ?? 0;
    const list = grouped.get(c) ?? [];
    list.push(node.id);
    grouped.set(c, list);
  }

  const sortedGroups = Array.from(grouped.values()).sort((a, b) => b.length - a.length);
  const nodeCluster = new Map<string, number>();
  const clusters: ClusterInfo[] = [];

  sortedGroups.forEach((memberIds, clusterIdx) => {
    for (const id of memberIds) {
      nodeCluster.set(id, clusterIdx);
    }
    // Name cluster by most frequent category among its plugins, falling back to top-weight node
    const catCounts = new Map<string, number>();
    let topNode: GalaxyNode | undefined;
    for (const id of memberIds) {
      const node = nodeById.get(id);
      if (!node) continue;
      if (!topNode || node.weight > topNode.weight) topNode = node;
      if (node.kind === 'plugin' && node.category) {
        catCounts.set(node.category, (catCounts.get(node.category) ?? 0) + 1);
      }
    }
    let bestCat = '';
    let bestCatCount = 0;
    for (const [cat, cnt] of catCounts) {
      if (cnt > bestCatCount) {
        bestCat = cat;
        bestCatCount = cnt;
      }
    }
    const label = bestCat || topNode?.label || `Cluster ${clusterIdx + 1}`;
    clusters.push({
      id: clusterIdx,
      label,
      colorRgb: NEBULA_PALETTE[clusterIdx % NEBULA_PALETTE.length],
      nodeIds: memberIds,
    });
  });

  // Bridge nodes: connected to >= 2 distinct clusters
  const bridgeNodeIds = new Set<string>();
  for (const node of nodes) {
    const myC = nodeCluster.get(node.id);
    const seen = new Set<number>();
    if (myC !== undefined) seen.add(myC);
    for (const nb of adj.get(node.id) ?? []) {
      const nc = nodeCluster.get(nb.id);
      if (nc !== undefined) seen.add(nc);
      if (seen.size >= 2) {
        bridgeNodeIds.add(node.id);
        break;
      }
    }
  }

  return { nodeCluster, clusters, bridgeNodeIds };
}

export function analyzeGalaxy(nodes: GalaxyNode[], edges: GalaxyEdge[]): GalaxyAnalyticsResult {
  const pageRank = computePageRank(nodes, edges);
  const { nodeCluster, clusters, bridgeNodeIds } = computeLouvainClusters(nodes, edges);
  return { pageRank, nodeCluster, clusters, bridgeNodeIds };
}
