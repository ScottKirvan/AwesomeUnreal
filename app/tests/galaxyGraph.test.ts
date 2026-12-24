import { describe, expect, it } from 'vitest';
import {
  createSimulationState,
  stepGalaxyPhysics,
  ueHeatColor,
  ueHeatGlow,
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
        href: `/members/dev${i}/`,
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

  it('produces a warm BlackBody ramp from dark red-brown to 5600K white and monotonic glow', () => {
    const cold = ueHeatColor(0);
    const mid = ueHeatColor(0.45);
    const hot = ueHeatColor(1);

    // Coldest (850K): dark ember red-brown, R > G > B, not cyan
    expect(cold[0]).toBeGreaterThan(70);
    expect(cold[0]).toBeLessThan(150);
    expect(cold[0]).toBeGreaterThan(cold[1]);
    expect(cold[1]).toBeGreaterThanOrEqual(cold[2]);
    expect(cold[2]).toBeLessThan(20);

    // Mid (~3400K): saturated warm yellow, R > G > B
    expect(mid[0]).toBeGreaterThan(240);
    expect(mid[1]).toBeGreaterThan(180);
    expect(mid[2]).toBeLessThan(110);

    // Hottest (6000K): bright warm-neutral daylight white
    expect(hot[0]).toBeGreaterThan(240);
    expect(hot[1]).toBeGreaterThan(230);
    expect(hot[2]).toBeGreaterThan(225);

    // Glow increases monotonically along the BlackBody luminance curve
    expect(ueHeatGlow(0)).toBeLessThan(ueHeatGlow(0.45));
    expect(ueHeatGlow(0.45)).toBeLessThan(ueHeatGlow(1));
  });

  it('spaces ueSpectrum colors equally by ordered list index regardless of version gaps', () => {
    const nodes: GalaxyNode[] = [
      { id: 'p1', label: 'p1', kind: 'plugin', href: '/p1', weight: 1, ue: ['4.2'] },
      { id: 'p2', label: 'p2', kind: 'plugin', href: '/p2', weight: 1, ue: ['4.27'] },
      { id: 'p3', label: 'p3', kind: 'plugin', href: '/p3', weight: 1, ue: ['5.0'] },
      { id: 'p4', label: 'p4', kind: 'plugin', href: '/p4', weight: 1, ue: ['5.9'] },
    ];
    const { ueSpectrum, simNodes } = createSimulationState(nodes, []);
    expect(ueSpectrum.map((e) => e.label)).toEqual(['5.9', '5.0', '4.27', '4.2']);
    // Indices 0..3 -> t = 0, 1/3, 2/3, 1
    expect(ueSpectrum[0].color).toBe(`rgb(${ueHeatColor(1).join(', ')})`);
    expect(ueSpectrum[1].color).toBe(`rgb(${ueHeatColor(2 / 3).join(', ')})`);
    expect(ueSpectrum[2].color).toBe(`rgb(${ueHeatColor(1 / 3).join(', ')})`);
    expect(ueSpectrum[3].color).toBe(`rgb(${ueHeatColor(0).join(', ')})`);
    expect(simNodes.map((n) => n.ueIndex)).toEqual([0, 1, 2, 3]);
  });

  it('pins 4.22 and below to 850K (t=0) and scales 4.23+ linearly by equal steps', () => {
    const nodes: GalaxyNode[] = [
      { id: 'p0', label: 'p0', kind: 'plugin', href: '/p0', weight: 1, ue: ['UE4'] },
      { id: 'p1', label: 'p1', kind: 'plugin', href: '/p1', weight: 1, ue: ['4.19'] },
      { id: 'p2', label: 'p2', kind: 'plugin', href: '/p2', weight: 1, ue: ['4.22'] },
      { id: 'p3', label: 'p3', kind: 'plugin', href: '/p3', weight: 1, ue: ['4.23'] },
      { id: 'p4', label: 'p4', kind: 'plugin', href: '/p4', weight: 1, ue: ['5.9'] },
    ];
    const { ueSpectrum } = createSimulationState(nodes, []);
    const coldRgb = `rgb(${ueHeatColor(0).join(', ')})`;
    expect(ueSpectrum.map((e) => e.label)).toEqual(['5.9', '4.23', '4.22', '4.19', 'UE4']);
    expect(ueSpectrum[0].color).toBe(`rgb(${ueHeatColor(1).join(', ')})`);
    expect(ueSpectrum[1].color).toBe(`rgb(${ueHeatColor(0.5).join(', ')})`);
    expect(ueSpectrum[2].color).toBe(coldRgb);
    expect(ueSpectrum[3].color).toBe(coldRgb);
    expect(ueSpectrum[4].color).toBe(coldRgb);
  });
});
