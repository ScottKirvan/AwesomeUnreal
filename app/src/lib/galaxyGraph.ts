export type GalaxyNodeKind = 'member' | 'dev' | 'plugin';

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
  searchText?: string;
}

export interface GalaxyEdge {
  source: string;
  target: string;
  kind: 'maintains' | 'contributes';
  weight: number;
}

export interface SimNode extends GalaxyNode {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  degree: number;
  visible: boolean;
  pinned?: boolean;
  focus: number;
}

export interface SimEdge extends GalaxyEdge {
  a: SimNode;
  b: SimNode;
  visible: boolean;
}

interface BgStar {
  x: number;
  y: number;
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
  onHover?: (node: GalaxyNode | null, screenX: number, screenY: number) => void;
  onSelect?: (node: GalaxyNode) => void;
}

const KIND_COLORS: Record<GalaxyNodeKind, { core: string; glow: string; neon: string }> = {
  member: {
    core: '#38f6ff',
    glow: 'rgba(56, 246, 255, 0.48)',
    neon: 'rgba(56, 246, 255, 0.9)',
  },
  dev: {
    core: '#ffd166',
    glow: 'rgba(255, 209, 102, 0.46)',
    neon: 'rgba(255, 224, 130, 0.92)',
  },
  plugin: {
    core: '#c084fc',
    glow: 'rgba(192, 132, 252, 0.4)',
    neon: 'rgba(216, 180, 254, 0.88)',
  },
};

export interface GalaxyController {
  setVisibleIds: (visibleIds: Set<string> | null) => void;
  setCenterOffset: (offsetX: number, offsetY?: number) => void;
  zoomBy: (factor: number) => void;
  resetView: () => void;
  destroy: () => void;
}

export function createSimulationState(
  nodes: GalaxyNode[],
  edges: GalaxyEdge[],
  centerNodeId?: string,
): { simNodes: SimNode[]; simEdges: SimEdge[]; adjacency: Map<string, Set<string>> } {
  const degreeMap = new Map<string, number>();
  for (const e of edges) {
    degreeMap.set(e.source, (degreeMap.get(e.source) ?? 0) + 1);
    degreeMap.set(e.target, (degreeMap.get(e.target) ?? 0) + 1);
  }

  const spread = centerNodeId ? 48 : 34;
  const simNodes: SimNode[] = nodes.map((n, idx) => {
    const degree = degreeMap.get(n.id) ?? 0;
    const isCenter = Boolean(centerNodeId && n.id === centerNodeId);
    const angle = idx * 2.39996;
    const dist = isCenter ? 0 : Math.sqrt(idx + 1) * spread;
    const baseR =
      n.kind === 'member'
        ? 6.5
        : n.kind === 'dev'
          ? 3.8 + Math.min(6, Math.sqrt(degree) * 1.6)
          : 3.4 + Math.min(6.5, Math.log10(1 + n.weight) * 1.8);
    return {
      ...n,
      x: Math.cos(angle) * dist,
      y: Math.sin(angle) * dist,
      vx: 0,
      vy: 0,
      radius: isCenter ? Math.max(baseR, 8.5) : baseR,
      degree,
      visible: true,
      pinned: isCenter,
      focus: 0,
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

  return { simNodes, simEdges, adjacency };
}

export function stepGalaxyPhysics(
  simNodes: SimNode[],
  simEdges: SimEdge[],
  opts: { isNeighborhood?: boolean; draggedNode?: SimNode | null; energy?: number } = {},
): number {
  const activeNodes = simNodes.filter((n) => n.visible);
  const count = activeNodes.length;
  if (count === 0) return opts.energy ?? 0;

  const isLocal = Boolean(opts.isNeighborhood);
  const draggedNode = opts.draggedNode ?? null;
  const energy = opts.energy ?? 1;

  // Weak center gravity scales down for large graphs so outer stars aren't crushed inward
  const gravity = isLocal ? 0.008 : 0.0022 / (1 + count * 0.0015);
  const repulsion = isLocal ? 3200 : 4200;
  // Circular cutoff <= cellSize ensures the 3x3 spatial grid has zero square/orthogonal bias
  const cellSize = 240;
  const maxRepelD = cellSize;
  const maxRepelD2 = maxRepelD * maxRepelD;
  const springLen = isLocal ? 105 : 88;
  const springK = 0.024;
  const minGap = isLocal ? 20 : 14;

  // Spatial hash grid for O(N) neighbor repulsion (no skipped/asymmetric pairs)
  const grid = new Map<string, SimNode[]>();
  for (const n of activeNodes) {
    const cx = Math.floor(n.x / cellSize);
    const cy = Math.floor(n.y / cellSize);
    const key = `${cx},${cy}`;
    const bucket = grid.get(key);
    if (bucket) bucket.push(n);
    else grid.set(key, [n]);
  }

  for (let ai = 0; ai < activeNodes.length; ai += 1) {
    const a = activeNodes[ai];
    if (!a.pinned && a !== draggedNode) {
      a.vx += -a.x * gravity;
      a.vy += -a.y * gravity;
    }

    const cx = Math.floor(a.x / cellSize);
    const cy = Math.floor(a.y / cellSize);
    for (let ox = -1; ox <= 1; ox += 1) {
      for (let oy = -1; oy <= 1; oy += 1) {
        const bucket = grid.get(`${cx + ox},${cy + oy}`);
        if (!bucket) continue;
        for (const b of bucket) {
          if (b === a) continue;
          let dx = a.x - b.x;
          let dy = a.y - b.y;
          let d2 = dx * dx + dy * dy;
          if (d2 >= maxRepelD2) continue;
          if (d2 < 0.25) {
            const jitterAngle = (ai * 2.39996) % (Math.PI * 2);
            dx = Math.cos(jitterAngle) * 0.5;
            dy = Math.sin(jitterAngle) * 0.5;
            d2 = 0.25;
          }
          const d = Math.sqrt(d2);
          const falloff = 1 - d / maxRepelD;
          const minDist = a.radius + b.radius + minGap;
          let f = (repulsion / d2) * falloff * falloff;
          if (d < minDist) {
            f += (minDist - d) * 0.45;
          }
          const fx = (dx / d) * f;
          const fy = (dy / d) * f;
          if (!a.pinned && a !== draggedNode) {
            a.vx += fx;
            a.vy += fy;
          }
        }
      }
    }
  }

  for (const e of simEdges) {
    if (!e.visible) continue;
    const dx = e.b.x - e.a.x;
    const dy = e.b.y - e.a.y;
    const d = Math.hypot(dx, dy) || 1;
    const force = (d - springLen) * springK;
    const fx = (dx / d) * force;
    const fy = (dy / d) * force;
    if (!e.a.pinned && e.a !== draggedNode) {
      e.a.vx += fx;
      e.a.vy += fy;
    }
    if (!e.b.pinned && e.b !== draggedNode) {
      e.b.vx -= fx;
      e.b.vy -= fy;
    }
  }

  const damping = 0.82;
  const maxSpeed = 14;
  const stepScale = Math.min(1, energy + 0.15);
  for (const n of activeNodes) {
    if (n.pinned || n === draggedNode) {
      n.vx = 0;
      n.vy = 0;
      continue;
    }
    n.vx *= damping;
    n.vy *= damping;
    const speed = Math.hypot(n.vx, n.vy);
    if (speed > maxSpeed) {
      n.vx = (n.vx / speed) * maxSpeed;
      n.vy = (n.vy / speed) * maxSpeed;
    }
    n.x += n.vx * stepScale;
    n.y += n.vy * stepScale;
  }

  return Math.max(0.12, energy * 0.992);
}

export function mountGalaxyGraph(options: GalaxyOptions): GalaxyController {
  const { canvas, centerNodeId, showLabelsByDefault = false, onHover, onSelect } = options;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return {
      setVisibleIds: () => {},
      setCenterOffset: () => {},
      zoomBy: () => {},
      resetView: () => {},
      destroy: () => {},
    };
  }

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

  const { simNodes, simEdges, adjacency } = createSimulationState(
    options.nodes,
    options.edges,
    centerNodeId,
  );
  const nodeById = new Map(simNodes.map((n) => [n.id, n]));

  // Deterministic background starfield
  const bgStars: BgStar[] = Array.from({ length: centerNodeId ? 90 : 220 }, (_, i) => {
    const h1 = Math.sin(i * 12.9898) * 43758.5453;
    const h2 = Math.sin(i * 78.233) * 24634.6345;
    const h3 = Math.sin(i * 45.164) * 19283.1234;
    return {
      x: h1 - Math.floor(h1),
      y: h2 - Math.floor(h2),
      r: 0.5 + (h3 - Math.floor(h3)) * 1.35,
      phase: (i % 60) * 0.1,
      alpha: 0.25 + (h3 - Math.floor(h3)) * 0.55,
    };
  });

  let camX = 0;
  let camY = 0;
  let centerOffsetX = options.centerOffsetX ?? 0;
  let centerOffsetY = options.centerOffsetY ?? 0;
  let zoom = centerNodeId ? 1.0 : 0.52;
  let hoveredNode: SimNode | null = null;
  let draggedNode: SimNode | null = null;
  let isPanning = false;
  let pointerMoved = 0;
  let lastClientX = 0;
  let lastClientY = 0;
  let rafId = 0;
  let destroyed = false;
  let energy = 1.0;

  function screenToWorld(sx: number, sy: number) {
    return {
      x: (sx - (width / 2 + centerOffsetX)) / zoom + camX,
      y: (sy - (height / 2 + centerOffsetY)) / zoom + camY,
    };
  }

  function findNodeAt(sx: number, sy: number): SimNode | null {
    const w = screenToWorld(sx, sy);
    const hitPad = 6 / zoom;
    let best: SimNode | null = null;
    let bestDist = Infinity;
    for (const n of simNodes) {
      if (!n.visible) continue;
      const dx = n.x - w.x;
      const dy = n.y - w.y;
      const d = Math.hypot(dx, dy);
      if (d <= n.radius + hitPad && d < bestDist) {
        best = n;
        bestDist = d;
      }
    }
    return best;
  }

  function render(timeMs: number) {
    if (destroyed || !ctx) return;
    energy = stepGalaxyPhysics(simNodes, simEdges, {
      isNeighborhood: Boolean(centerNodeId),
      draggedNode,
      energy,
    });

    ctx.save();
    ctx.scale(dpr, dpr);

    // Deep-space cosmos backdrop
    ctx.fillStyle = '#04060c';
    ctx.fillRect(0, 0, width, height);

    // Dimmed astrophysics nebula washes so foreground nodes pop cleanly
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

    // Dimmed twinkling background starfield
    const t = timeMs * 0.0015;
    for (const s of bgStars) {
      const tw = s.alpha * 0.42 * (0.65 + 0.35 * Math.sin(t + s.phase));
      ctx.fillStyle = `rgba(226, 232, 240, ${tw.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(s.x * width, s.y * height, s.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // World transform (centered in open canvas space)
    ctx.translate(width / 2 + centerOffsetX, height / 2 + centerOffsetY);
    ctx.scale(zoom, zoom);
    ctx.translate(-camX, -camY);

    // Multi-generation BFS hop distances from hoveredNode (0 = hovered, 1 = neighbors, 2 = 2nd gen, 3 = 3rd gen)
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
    for (const n of simNodes) {
      if (!n.visible) {
        n.focus = 0;
        continue;
      }
      const hop = hopMap.get(n.id);
      const target = hop !== undefined ? HOP_TARGETS[hop] : 0;
      n.focus += (target - n.focus) * 0.18;
      if (n.focus < 0.005 && target === 0) n.focus = 0;
    }

    // Edges (smooth animated neon brightening across generations)
    for (const e of simEdges) {
      if (!e.visible) continue;
      const edgeFocus = Math.min(e.a.focus, e.b.focus);
      if (edgeFocus > 0.02) {
        const alpha = 0.18 + edgeFocus * 0.72;
        ctx.strokeStyle =
          e.kind === 'maintains'
            ? `rgba(255, 209, 102, ${alpha.toFixed(3)})`
            : `rgba(56, 246, 255, ${alpha.toFixed(3)})`;
        ctx.lineWidth = (0.85 + edgeFocus * 1.45) / zoom;
      } else {
        ctx.strokeStyle =
          e.kind === 'maintains' ? 'rgba(255, 209, 102, 0.14)' : 'rgba(192, 132, 252, 0.16)';
        ctx.lineWidth = 0.85 / zoom;
      }
      ctx.beginPath();
      ctx.moveTo(e.a.x, e.a.y);
      ctx.lineTo(e.b.x, e.b.y);
      ctx.stroke();
    }

    // Nodes (neon glow + animated multi-gen focus scaling, rest stay steady)
    for (const n of simNodes) {
      if (!n.visible) continue;
      const f = n.focus;
      const colors = KIND_COLORS[n.kind];

      // Ambient neon corona + animated focus bloom
      const glowR = n.radius * (2.3 + f * 2.2);
      const grad = ctx.createRadialGradient(n.x, n.y, n.radius * 0.15, n.x, n.y, glowR);
      if (f > 0.05) {
        grad.addColorStop(0, `rgba(255, 255, 255, ${(f * 0.72).toFixed(3)})`);
        grad.addColorStop(0.35, colors.neon);
      } else {
        grad.addColorStop(0, colors.glow);
      }
      grad.addColorStop(1, 'transparent');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(n.x, n.y, glowR, 0, Math.PI * 2);
      ctx.fill();

      const drawRadius = n.radius * (1 + f * 0.35);
      ctx.fillStyle = colors.core;
      ctx.beginPath();
      ctx.arc(n.x, n.y, drawRadius, 0, Math.PI * 2);
      ctx.fill();

      if (f > 0.08) {
        ctx.strokeStyle = `rgba(255, 255, 255, ${(f * 0.92).toFixed(3)})`;
        ctx.lineWidth = (1.1 + f * 0.5) / zoom;
        ctx.stroke();
      }

      if (f > 0.25 || n.degree >= 2 || n.pinned) {
        ctx.fillStyle = `rgba(255, 255, 255, ${Math.min(0.95, 0.55 + f * 0.4).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(n.x, n.y, Math.max(1.2, drawRadius * 0.4), 0, Math.PI * 2);
        ctx.fill();
      }

      const showLabel =
        f > 0.45 ||
        showLabelsByDefault ||
        (zoom >= 1.2 && n.degree >= 2) ||
        zoom >= 1.85;
      if (showLabel) {
        ctx.font = `${f > 0.7 ? 600 : 500} ${Math.max(9.5, 11 / Math.sqrt(zoom))}px system-ui, -apple-system, sans-serif`;
        ctx.fillStyle = f > 0.7 ? '#ffffff' : 'rgba(226, 232, 240, 0.9)';
        ctx.textAlign = 'center';
        ctx.fillText(n.label, n.x, n.y - drawRadius - 5 / zoom);
      }
    }

    ctx.globalAlpha = 1;
    ctx.restore();
    rafId = requestAnimationFrame(render);
  }

  function handlePointerDown(e: PointerEvent) {
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    lastClientX = e.clientX;
    lastClientY = e.clientY;
    pointerMoved = 0;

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
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const dx = e.clientX - lastClientX;
    const dy = e.clientY - lastClientY;
    pointerMoved += Math.hypot(dx, dy);
    lastClientX = e.clientX;
    lastClientY = e.clientY;

    if (draggedNode) {
      const w = screenToWorld(sx, sy);
      draggedNode.x = w.x;
      draggedNode.y = w.y;
      energy = Math.max(energy, 0.45);
      return;
    }

    if (isPanning) {
      camX -= dx / zoom;
      camY -= dy / zoom;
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
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    if (draggedNode && pointerMoved < 5) {
      const clicked = draggedNode;
      draggedNode = null;
      isPanning = false;
      canvas.style.cursor = 'pointer';
      onSelect?.(clicked);
      return;
    }

    if (!draggedNode && !isPanning && pointerMoved < 5) {
      const hit = findNodeAt(sx, sy);
      if (hit) onSelect?.(hit);
    }

    draggedNode = null;
    isPanning = false;
    canvas.style.cursor = hoveredNode ? 'pointer' : 'grab';
  }

  function handleWheel(e: WheelEvent) {
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const before = screenToWorld(sx, sy);
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    zoom = Math.max(0.2, Math.min(4.5, zoom * factor));
    const after = screenToWorld(sx, sy);
    camX += before.x - after.x;
    camY += before.y - after.y;
  }

  canvas.style.cursor = 'grab';
  canvas.addEventListener('pointerdown', handlePointerDown);
  canvas.addEventListener('pointermove', handlePointerMove);
  canvas.addEventListener('pointerup', handlePointerUp);
  canvas.addEventListener('wheel', handleWheel, { passive: false });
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
    setCenterOffset(offsetX: number, offsetY = 0) {
      centerOffsetX = offsetX;
      centerOffsetY = offsetY;
    },
    zoomBy(factor: number) {
      zoom = Math.max(0.2, Math.min(4.5, zoom * factor));
    },
    resetView() {
      camX = 0;
      camY = 0;
      zoom = centerNodeId ? 1.0 : 0.52;
    },
    destroy() {
      destroyed = true;
      cancelAnimationFrame(rafId);
      canvas.removeEventListener('pointerdown', handlePointerDown);
      canvas.removeEventListener('pointermove', handlePointerMove);
      canvas.removeEventListener('pointerup', handlePointerUp);
      canvas.removeEventListener('wheel', handleWheel);
      window.removeEventListener('resize', resize);
    },
  };
}
