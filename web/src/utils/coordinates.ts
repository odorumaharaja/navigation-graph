import type { CsrGraph, GraphEdge, GraphNode, MapTransform, Point } from "../types/graph";

/**
 * Exact match to SWAGGER's swagger/utils.py pixel_to_world
 * (ROS world frame: origin bottom-left, x right, y up; image frame: origin top-left, row down, col right).
 */
export function pixelToWorld(
  row: number,
  col: number,
  transform: MapTransform,
  imageHeight: number,
): Point {
  const { resolution, x_offset, y_offset, rotation } = transform;
  const yOffsetRos = y_offset + imageHeight * resolution;
  const cosRot = Math.cos(rotation);
  const sinRot = Math.sin(rotation);

  const wx = col * resolution;
  const wy = -row * resolution;

  const xRot = wx * cosRot - wy * sinRot;
  const yRot = wx * sinRot + wy * cosRot;

  return {
    x: xRot + x_offset,
    y: yRot + yOffsetRos,
    z: 0.0,
  };
}

/**
 * Exact match to SWAGGER's swagger/utils.py world_to_pixel.
 */
export function worldToPixel(
  x: number,
  y: number,
  transform: MapTransform,
  imageHeight: number,
): { row: number; col: number } {
  const { resolution, x_offset, y_offset, rotation } = transform;
  const yOffsetRos = y_offset + imageHeight * resolution;
  const cosRot = Math.cos(rotation);
  const sinRot = Math.sin(rotation);

  const dx = x - x_offset;
  const dy = y - yOffsetRos;

  const xUnrot = dx * cosRot + dy * sinRot;
  const yUnrot = -dx * sinRot + dy * cosRot;

  return {
    row: Math.round(-yUnrot / resolution),
    col: Math.round(xUnrot / resolution),
  };
}

/**
 * Convert an official SWAGGER CsrGraph response directly into editable GraphNode[] and GraphEdge[].
 */
export function csrToGraph(
  csr: CsrGraph,
  transform: MapTransform,
  imageHeight: number,
): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const nodes: GraphNode[] = csr.nodes.map((pt, idx) => {
    const px = worldToPixel(pt.x, pt.y, transform, imageHeight);
    return {
      id: idx,
      x: pt.x,
      y: pt.y,
      z: pt.z ?? 0.0,
      row: px.row,
      col: px.col,
      source: "generated",
    };
  });

  const seen = new Set<string>();
  const edges: GraphEdge[] = [];
  const n = csr.nodes.length;

  for (let u = 0; u < n; u++) {
    const start = csr.offsets[u] ?? 0;
    const end = csr.offsets[u + 1] ?? start;
    for (let k = start; k < end; k++) {
      const v = csr.edges[k];
      if (v === undefined || v === u || v < 0 || v >= n) continue;
      const a = Math.min(u, v);
      const b = Math.max(u, v);
      const key = `${a}:${b}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const w = csr.weights[k];
      edges.push({
        source: a,
        target: b,
        weight: Number.isFinite(w) ? w : computeEuclideanDistance(nodes[a], nodes[b]),
        kind: "generated",
      });
    }
  }

  return { nodes, edges };
}

/**
 * Convert edited GraphNode[] and GraphEdge[] back into SWAGGER's standard CsrGraph format.
 */
export function graphToCsr(nodes: GraphNode[], edges: GraphEdge[]): CsrGraph {
  const idToIdx = new Map<number, number>();
  const csrNodes: Point[] = nodes.map((n, idx) => {
    idToIdx.set(n.id, idx);
    return { x: n.x, y: n.y, z: n.z };
  });

  const adj: Array<Array<{ to: number; weight: number }>> = Array.from(
    { length: csrNodes.length },
    () => [],
  );

  for (const e of edges) {
    const u = idToIdx.get(e.source);
    const v = idToIdx.get(e.target);
    if (u === undefined || v === undefined || u === v) continue;
    adj[u].push({ to: v, weight: e.weight });
    adj[v].push({ to: u, weight: e.weight });
  }

  const offsets: number[] = [0];
  const csrEdges: number[] = [];
  const weights: number[] = [];

  for (let u = 0; u < csrNodes.length; u++) {
    adj[u].sort((a, b) => a.to - b.to);
    for (const item of adj[u]) {
      csrEdges.push(item.to);
      weights.push(item.weight);
    }
    offsets.push(csrEdges.length);
  }

  return { offsets, edges: csrEdges, weights, nodes: csrNodes };
}

/**
 * Export edited graph to NetworkX-compatible GML format (matching SWAGGER scripts/generate_graph.py).
 */
export function graphToGml(nodes: GraphNode[], edges: GraphEdge[]): string {
  const idToIdx = new Map<number, number>();
  const lines: string[] = ["graph ["];

  nodes.forEach((n, idx) => {
    idToIdx.set(n.id, idx);
    lines.push("  node [");
    lines.push(`    id ${idx}`);
    lines.push(`    label "${idx}"`);
    lines.push(`    world ${n.x}`);
    lines.push(`    world ${n.y}`);
    lines.push(`    world ${n.z}`);
    lines.push(`    pixel ${n.row}`);
    lines.push(`    pixel ${n.col}`);
    lines.push(`    node_type "${n.source}"`);
    lines.push("  ]");
  });

  edges.forEach((e) => {
    const u = idToIdx.get(e.source);
    const v = idToIdx.get(e.target);
    if (u === undefined || v === undefined || u === v) return;
    lines.push("  edge [");
    lines.push(`    source ${u}`);
    lines.push(`    target ${v}`);
    lines.push(`    weight ${e.weight}`);
    lines.push(`    edge_type "${e.kind}"`);
    lines.push("  ]");
  });

  lines.push("]");
  return lines.join("\n") + "\n";
}

export function computeEuclideanDistance(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function countConnectedComponents(nodes: GraphNode[], edges: GraphEdge[]): number {
  if (nodes.length === 0) return 0;
  const adj = new Map<number, number[]>();
  for (const n of nodes) adj.set(n.id, []);
  for (const e of edges) {
    adj.get(e.source)?.push(e.target);
    adj.get(e.target)?.push(e.source);
  }
  const visited = new Set<number>();
  let count = 0;
  for (const n of nodes) {
    if (visited.has(n.id)) continue;
    count++;
    const stack = [n.id];
    visited.add(n.id);
    while (stack.length > 0) {
      const cur = stack.pop()!;
      for (const nxt of adj.get(cur) ?? []) {
        if (!visited.has(nxt)) {
          visited.add(nxt);
          stack.push(nxt);
        }
      }
    }
  }
  return count;
}

/**
 * Bresenham line collision check against an inflated obstacle mask (1 = blocked, 0 = free).
 */
export function checkLineCollision(
  p0: { row: number; col: number },
  p1: { row: number; col: number },
  mask: Uint8Array,
  width: number,
  height: number,
): boolean {
  let y0 = Math.round(p0.row);
  let x0 = Math.round(p0.col);
  const y1 = Math.round(p1.row);
  const x1 = Math.round(p1.col);

  if (y0 < 0 || y0 >= height || x0 < 0 || x0 >= width) return true;
  if (y1 < 0 || y1 >= height || x1 < 0 || x1 >= width) return true;

  const dx = Math.abs(x1 - x0);
  const dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx - dy;

  while (true) {
    if (y0 < 0 || y0 >= height || x0 < 0 || x0 >= width) return true;
    if (mask[y0 * width + x0] !== 0) return true;
    if (y0 === y1 && x0 === x1) break;
    const e2 = 2 * err;
    if (e2 > -dy) {
      err -= dy;
      x0 += sx;
    }
    if (e2 < dx) {
      err += dx;
      y0 += sy;
    }
  }
  return false;
}

/**
 * Client-side A* shortest path on the current (possibly locally edited) graph.
 */
export function computeLocalAstarRoute(
  nodes: GraphNode[],
  edges: GraphEdge[],
  start: Point,
  goal: Point,
): Point[] {
  if (nodes.length === 0) return [];

  const nodeById = new Map<number, GraphNode>();
  const adj = new Map<number, Array<{ to: number; weight: number }>>();
  for (const n of nodes) {
    nodeById.set(n.id, n);
    adj.set(n.id, []);
  }
  for (const e of edges) {
    if (!nodeById.has(e.source) || !nodeById.has(e.target)) continue;
    adj.get(e.source)!.push({ to: e.target, weight: Math.max(1e-6, e.weight) });
    adj.get(e.target)!.push({ to: e.source, weight: Math.max(1e-6, e.weight) });
  }

  let startNode = nodes[0];
  let goalNode = nodes[0];
  let bestStartD = Infinity;
  let bestGoalD = Infinity;
  for (const n of nodes) {
    const ds = computeEuclideanDistance(n, start);
    if (ds < bestStartD) {
      bestStartD = ds;
      startNode = n;
    }
    const dg = computeEuclideanDistance(n, goal);
    if (dg < bestGoalD) {
      bestGoalD = dg;
      goalNode = n;
    }
  }

  const open = new Set<number>([startNode.id]);
  const cameFrom = new Map<number, number>();
  const gScore = new Map<number, number>([[startNode.id, 0]]);
  const fScore = new Map<number, number>([
    [startNode.id, computeEuclideanDistance(startNode, goalNode)],
  ]);

  while (open.size > 0) {
    let current = -1;
    let lowestF = Infinity;
    for (const id of open) {
      const f = fScore.get(id) ?? Infinity;
      if (f < lowestF) {
        lowestF = f;
        current = id;
      }
    }
    if (current === -1) break;
    if (current === goalNode.id) {
      const pathNodes: GraphNode[] = [];
      let cur: number | undefined = current;
      while (cur !== undefined) {
        const nd = nodeById.get(cur);
        if (nd) pathNodes.push(nd);
        cur = cameFrom.get(cur);
      }
      pathNodes.reverse();
      return [
        start,
        ...pathNodes.map((n) => ({ x: n.x, y: n.y, z: n.z })),
        goal,
      ];
    }

    open.delete(current);
    const curG = gScore.get(current) ?? Infinity;

    for (const neighbor of adj.get(current) ?? []) {
      const tentativeG = curG + neighbor.weight;
      if (tentativeG < (gScore.get(neighbor.to) ?? Infinity)) {
        cameFrom.set(neighbor.to, current);
        gScore.set(neighbor.to, tentativeG);
        const nbNode = nodeById.get(neighbor.to)!;
        fScore.set(neighbor.to, tentativeG + computeEuclideanDistance(nbNode, goalNode));
        open.add(neighbor.to);
      }
    }
  }

  return [];
}
