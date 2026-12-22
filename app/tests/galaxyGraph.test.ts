import { describe, expect, it } from 'vitest';
import {
  createSimulationState,
  stepGalaxyPhysics,
  type GalaxyEdge,
  type GalaxyNode,
} from '../src/lib/galaxyGraph.js';

describe('galaxyGraph physics simulation', () => {
  it('keeps 400+ nodes well-spaced without clumping into the center', () => {
    const nodes: GalaxyNode[] = [];
    const edges: GalaxyEdge[] = [];

    for (let i = 0; i < 180; i += 1) {
      nodes.push({
        id: `dev:${i}`,
        label: `dev${i}`,
        kind: 'dev',
        href: `/authors/dev${i}/`,
        weight: 1,
      });
    }
    for (let j = 0; j < 240; j += 1) {
      nodes.push({
        id: `plugin:${j}`,
        label: `plugin${j}`,
        kind: 'plugin',
        href: `/resources/plugin${j}/`,
        weight: (j % 50) * 10,
      });
      const ownerIdx = j % 180;
      edges.push({ source: `dev:${ownerIdx}`, target: `plugin:${j}`, kind: 'maintains', weight: 2 });
      if (j % 3 === 0) {
        edges.push({
          source: `dev:${(ownerIdx + 7) % 180}`,
          target: `plugin:${j}`,
          kind: 'contributes',
          weight: 1,
        });
      }
    }

    const { simNodes, simEdges } = createSimulationState(nodes, edges);
    let energy = 1;
    for (let step = 0; step < 120; step += 1) {
      energy = stepGalaxyPhysics(simNodes, simEdges, { energy });
    }

    let minNearest = Infinity;
    let totalNearest = 0;
    let maxRadius = 0;
    for (let i = 0; i < simNodes.length; i += 1) {
      const a = simNodes[i];
      expect(Number.isFinite(a.x)).toBe(true);
      expect(Number.isFinite(a.y)).toBe(true);
      maxRadius = Math.max(maxRadius, Math.hypot(a.x, a.y));

      let nearest = Infinity;
      for (let j = 0; j < simNodes.length; j += 1) {
        if (i === j) continue;
        const b = simNodes[j];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (d < nearest) nearest = d;
      }
      minNearest = Math.min(minNearest, nearest);
      totalNearest += nearest;
    }

    const avgNearest = totalNearest / simNodes.length;
    expect(maxRadius).toBeGreaterThan(200);
    expect(avgNearest).toBeGreaterThan(20);
    expect(minNearest).toBeGreaterThan(8);
  });

  it('spreads nodes cleanly in 3D disk mode without NaN or collapse', () => {
    const nodes: GalaxyNode[] = Array.from({ length: 120 }, (_, i) => ({
      id: `n:${i}`,
      label: `n${i}`,
      kind: i % 2 === 0 ? 'dev' : 'plugin',
      href: `/n/${i}`,
      weight: 10,
    }));
    const edges: GalaxyEdge[] = Array.from({ length: 60 }, (_, i) => ({
      source: `n:${i * 2}`,
      target: `n:${i * 2 + 1}`,
      kind: 'maintains',
      weight: 2,
    }));
    const { simNodes, simEdges } = createSimulationState(nodes, edges);
    let energy = 1;
    for (let step = 0; step < 80; step += 1) {
      energy = stepGalaxyPhysics(simNodes, simEdges, { is3D: true, energy });
    }
    let maxZ = 0;
    for (const n of simNodes) {
      expect(Number.isFinite(n.x) && Number.isFinite(n.y) && Number.isFinite(n.z)).toBe(true);
      maxZ = Math.max(maxZ, Math.abs(n.z));
    }
    expect(maxZ).toBeGreaterThan(5);
  });
});
