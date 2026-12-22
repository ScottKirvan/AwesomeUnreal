import { describe, expect, it } from 'vitest';
import { analyzeGalaxy, computeLouvainClusters, computePageRank } from '../src/lib/galaxyAnalytics.js';
import type { GalaxyEdge, GalaxyNode } from '../src/lib/galaxyGraph.js';

function makeNode(id: string, kind: GalaxyNode['kind'] = 'plugin', category = 'utilities', weight = 10): GalaxyNode {
  return { id, label: id, kind, href: `/${id}`, weight, category };
}

function makeEdge(source: string, target: string): GalaxyEdge {
  return { source, target, kind: 'contributes', weight: 1 };
}

describe('galaxyAnalytics', () => {
  it('computes normalized PageRank giving hub nodes higher rank than leaves', () => {
    const nodes = [makeNode('hub'), makeNode('a'), makeNode('b'), makeNode('c')];
    const edges: GalaxyEdge[] = [
      makeEdge('a', 'hub'),
      makeEdge('b', 'hub'),
      makeEdge('c', 'hub'),
    ];
    const pr = computePageRank(nodes, edges);
    expect(pr.get('hub')).toBeCloseTo(1, 5);
    expect(pr.get('a')!).toBeLessThan(pr.get('hub')!);
  });

  it('detects separate Louvain communities and identifies bridge nodes', () => {
    const nodes: GalaxyNode[] = [
      makeNode('a1', 'plugin', 'networking', 30),
      makeNode('a2', 'maintainer', undefined, 5),
      makeNode('a3', 'contributor', undefined, 2),
      makeNode('b1', 'plugin', 'rendering', 40),
      makeNode('b2', 'maintainer', undefined, 5),
      makeNode('b3', 'contributor', undefined, 2),
      makeNode('bridge', 'contributor', undefined, 1),
    ];
    const edges: GalaxyEdge[] = [
      makeEdge('a2', 'a1'),
      makeEdge('a3', 'a1'),
      makeEdge('a2', 'a3'),
      makeEdge('b2', 'b1'),
      makeEdge('b3', 'b1'),
      makeEdge('b2', 'b3'),
      makeEdge('bridge', 'a1'),
      makeEdge('bridge', 'b1'),
    ];

    const { nodeCluster, clusters, bridgeNodeIds } = computeLouvainClusters(nodes, edges);
    expect(clusters.length).toBeGreaterThanOrEqual(2);
    expect(nodeCluster.get('a1')).not.toBe(nodeCluster.get('b1'));
    expect(bridgeNodeIds.has('bridge')).toBe(true);
  });

  it('runs combined analyzeGalaxy cleanly on empty graphs', () => {
    const res = analyzeGalaxy([], []);
    expect(res.clusters).toEqual([]);
    expect(res.pageRank.size).toBe(0);
    expect(res.bridgeNodeIds.size).toBe(0);
  });
});
