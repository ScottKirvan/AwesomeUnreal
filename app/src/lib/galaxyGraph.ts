export type GalaxyNodeKind = 'member' | 'dev' | 'plugin';

export interface GalaxyNode {
  id: string;
  label: string;
  sublabel?: string;
  kind: GalaxyNodeKind;
  href: string;
  weight: number;
  meta?: string;
  /** Optional filter metadata for plugins */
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

interface SimNode extends GalaxyNode {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  degree: number;
  visible: boolean;
  pinned?: boolean;
}

interface SimEdge extends GalaxyEdge {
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
  showLabelsByDefault?: boolean;
  onHover?: (node: GalaxyNode | null, screenX: number, screenY: number) => void;
  onSelect?: (node: GalaxyNode) => void;
}

const KIND_COLORS: Record<GalaxyNodeKind, { core: string; glow: string }> = {
  member: { core: '#60a5fa', glow: 'rgba(96, 165, 250, 0.42)' },
  dev: { core: '#2dd4bf', glow: 'rgba(45, 212, 191, 0.36)' },
  plugin: { core: '#fbbf24', glow: 'rgba(251, 191, 36, 0.32)' },
};

export interface GalaxyController {
  setVisibleIds: (visibleIds: Set<string> | null) => void;
  zoomBy: (factor: number) => void;
  resetView: () => void;
  destroy: () => void;
}

export function mountGalaxyGraph(options: GalaxyOptions): GalaxyController {
  const { canvas, centerNodeId, showLabelsByDefault = false, onHover, onSelect } = options;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return {
      setVisibleIds: () => {},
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

  const degreeMap = new Map<string, number>();
  for (const e of options.edges) {
    degreeMap.set(e.source, (degreeMap.get(e.source) ?? 0) + 1);
    degreeMap.set(e.target, (degreeMap.get(e.target) ?? 0) + 1);
  }

  const simNodes: SimNode[] = options.nodes.map((n, idx) => {
    const degree = degreeMap.get(n.id) ?? 0;
    const isCenter = centerNodeId && n.id === centerNodeId;
    const angle = idx * 2.39996;
    const dist = isCenter ? 0 : Math.sqrt(idx + 1) * (centerNodeId ? 38 : 24);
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
      pinned: Boolean(isCenter),
    };
  });

  const nodeById = new Map(simNodes.map((n) => [n.id, n]));
  const simEdges: SimEdge[] = [];
  const adjacency = new Map<string, Set<string>>();
  for (const e of options.edges) {
    const a = nodeById.get(e.source);
    const b = nodeById.get(e.target);
    if (!a || !b) continue;
    simEdges.push({ ...e, a, b, visible: true });
    if (!adjacency.has(a.id)) adjacency.set(a.id, new Set());
    if (!adjacency.has(b.id)) adjacency.set(b.id, new Set());
    adjacency.get(a.id)!.add(b.id);
    adjacency.get(b.id)!.add(a.id);
  }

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
  let zoom = centerNodeId ? 1.15 : 0.85;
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
      x: (sx - width / 2) / zoom + camX,
      y: (sy - height / 2) / zoom + camY,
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

  function stepPhysics() {
    const activeNodes = simNodes.filter((n) => n.visible);
    const count = activeNodes.length;
    if (count === 0) return;

    const repulsion = centerNodeId ? 1600 : 1200;
    const gravity = centerNodeId ? 0.018 : 0.012;
    const springLen = centerNodeId ? 85 : 58;
    const springK = 0.035;

    // Pairwise repulsion (stride sampling when > 280 visible nodes to stay 60fps)
    const stride = count > 280 ? 2 : 1;
    for (let i = 0; i < count; i += 1) {
      const a = activeNodes[i];
      if (a.pinned || a === draggedNode) continue;
      a.vx += -a.x * gravity;
      a.vy += -a.y * gravity;
      for (let j = i + 1; j < count; j += stride) {
        const b = activeNodes[j];
        let dx = a.x - b.x;
        let dy = a.y - b.y;
        let d2 = dx * dx + dy * dy;
        if (d2 < 9) d2 = 9;
        if (d2 > 90000) continue;
        const f = (repulsion * stride) / d2;
        const invD = 1 / Math.sqrt(d2);
        const fx = dx * invD * f;
        const fy = dy * invD * f;
        a.vx += fx;
        a.vy += fy;
        if (!b.pinned && b !== draggedNode) {
          b.vx -= fx;
          b.vy -= fy;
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

    const damping = 0.84;
    for (const n of activeNodes) {
      if (n.pinned || n === draggedNode) {
        n.vx = 0;
        n.vy = 0;
        continue;
      }
      n.vx *= damping;
      n.vy *= damping;
      n.x += n.vx * Math.min(1, energy + 0.12);
      n.y += n.vy * Math.min(1, energy + 0.12);
    }
    energy = Math.max(0.08, energy * 0.992);
  }

  function render(timeMs: number) {
    if (destroyed || !ctx) return;
    stepPhysics();

    ctx.save();
    ctx.scale(dpr, dpr);

    // Deep-space cosmos backdrop
    ctx.fillStyle = '#06080f';
    ctx.fillRect(0, 0, width, height);

    // Subtle astrophysics nebula washes
    const neb1 = ctx.createRadialGradient(width * 0.25, height * 0.3, 10, width * 0.25, height * 0.3, width * 0.55);
    neb1.addColorStop(0, 'rgba(20, 184, 166, 0.08)');
    neb1.addColorStop(1, 'transparent');
    ctx.fillStyle = neb1;
    ctx.fillRect(0, 0, width, height);

    const neb2 = ctx.createRadialGradient(width * 0.75, height * 0.65, 10, width * 0.75, height * 0.65, width * 0.55);
    neb2.addColorStop(0, 'rgba(59, 130, 246, 0.09)');
    neb2.addColorStop(1, 'transparent');
    ctx.fillStyle = neb2;
    ctx.fillRect(0, 0, width, height);

    // Twinkling background starfield
    const t = timeMs * 0.0015;
    for (const s of bgStars) {
      const tw = s.alpha * (0.65 + 0.35 * Math.sin(t + s.phase));
      ctx.fillStyle = `rgba(226, 232, 240, ${tw.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(s.x * width, s.y * height, s.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // World transform
    ctx.translate(width / 2, height / 2);
    ctx.scale(zoom, zoom);
    ctx.translate(-camX, -camY);

    const hoverNeighbors = hoveredNode ? (adjacency.get(hoveredNode.id) ?? new Set<string>()) : null;

    // Edges
    for (const e of simEdges) {
      if (!e.visible) continue;
      const isLit =
        hoveredNode && (e.a.id === hoveredNode.id || e.b.id === hoveredNode.id);
      if (hoveredNode && !isLit) {
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.045)';
        ctx.lineWidth = 0.6 / zoom;
      } else if (isLit) {
        ctx.strokeStyle =
          e.kind === 'maintains' ? 'rgba(251, 191, 36, 0.65)' : 'rgba(45, 212, 191, 0.7)';
        ctx.lineWidth = 1.6 / zoom;
      } else {
        ctx.strokeStyle =
          e.kind === 'maintains' ? 'rgba(148, 163, 184, 0.16)' : 'rgba(45, 212, 191, 0.18)';
        ctx.lineWidth = 0.85 / zoom;
      }
      ctx.beginPath();
      ctx.moveTo(e.a.x, e.a.y);
      ctx.lineTo(e.b.x, e.b.y);
      ctx.stroke();
    }

    // Nodes
    for (const n of simNodes) {
      if (!n.visible) continue;
      const isHovered = hoveredNode?.id === n.id;
      const isNeighbor = hoverNeighbors?.has(n.id) ?? false;
      const dimmed = Boolean(hoveredNode && !isHovered && !isNeighbor);
      const colors = KIND_COLORS[n.kind];

      ctx.globalAlpha = dimmed ? 0.2 : 1;

      // Halo glow for hubs or hovered nodes
      if (isHovered || isNeighbor || n.degree >= 2 || n.kind === 'member') {
        const glowR = n.radius * (isHovered ? 3.2 : 2.3);
        const grad = ctx.createRadialGradient(n.x, n.y, n.radius * 0.2, n.x, n.y, glowR);
        grad.addColorStop(0, colors.glow);
        grad.addColorStop(1, 'transparent');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(n.x, n.y, glowR, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.fillStyle = colors.core;
      ctx.beginPath();
      ctx.arc(n.x, n.y, isHovered ? n.radius * 1.25 : n.radius, 0, Math.PI * 2);
      ctx.fill();

      // White-hot star core on hubs / hovered
      if (isHovered || n.degree >= 3 || n.pinned) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.beginPath();
        ctx.arc(n.x, n.y, Math.max(1.2, n.radius * 0.36), 0, Math.PI * 2);
        ctx.fill();
      }

      // Labels when zoomed in, hovered, neighbor, or small neighborhood view
      const showLabel =
        isHovered ||
        isNeighbor ||
        (showLabelsByDefault && !dimmed) ||
        (zoom >= 1.2 && n.degree >= 2) ||
        zoom >= 1.85;
      if (showLabel) {
        ctx.font = `${isHovered ? 600 : 500} ${Math.max(9.5, 11 / Math.sqrt(zoom))}px system-ui, -apple-system, sans-serif`;
        ctx.fillStyle = isHovered ? '#ffffff' : 'rgba(226, 232, 240, 0.88)';
        ctx.textAlign = 'center';
        ctx.fillText(n.label, n.x, n.y - n.radius - 5 / zoom);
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
      energy = Math.max(energy, 0.35);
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
    zoomBy(factor: number) {
      zoom = Math.max(0.2, Math.min(4.5, zoom * factor));
    },
    resetView() {
      camX = 0;
      camY = 0;
      zoom = centerNodeId ? 1.15 : 0.85;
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
