import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Crosshair,
  FolderUp,
  Hand,
  Maximize2,
  MousePointer2,
  Network,
  PlusCircle,
  Route,
  Spline,
  Trash2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type {
  BooleanFlags,
  CursorInfo,
  GraphEdge,
  GraphNode,
  LayerOptions,
  LoadedMap,
  MapTransform,
  NearestQueryResult,
  Point,
  RouteMarker,
  Selection,
  ToolMode,
} from "../types/graph";
import {
  checkLineCollision,
  countConnectedComponents,
  pixelToWorld,
  worldToPixel,
} from "../utils/coordinates";

export interface GraphCanvasHandle {
  fitToView: () => void;
  centerOnNode: (node: GraphNode) => void;
  exportPngDataUrl: () => string | null;
}

interface GraphCanvasProps {
  loadedMap: LoadedMap | null;
  thresholdCanvas: HTMLCanvasElement | null;
  safetyZoneCanvas: HTMLCanvasElement | null;
  inflatedMask: Uint8Array | null;
  transform: MapTransform;
  nodes: GraphNode[];
  edges: GraphEdge[];
  selected: Selection;
  tool: ToolMode;
  edgeSourceId: number | null;
  layers: LayerOptions;
  flags: BooleanFlags;
  routeStart: RouteMarker | null;
  routeGoal: RouteMarker | null;
  routePoints: Point[];
  nearestResult: NearestQueryResult | null;
  genTimeMs: number | null;
  hasSampleMaps: boolean;
  onToolChange: (tool: ToolMode) => void;
  onEdgeSourceChange: (id: number | null) => void;
  onSelect: (sel: Selection) => void;
  onAddNode: (row: number, col: number) => void;
  onAddEdge: (srcId: number, dstId: number) => void;
  onDeleteNode: (nodeId: number) => void;
  onDeleteEdge: (edgeIndex: number) => void;
  onDragNodeStart: () => void;
  onDragNode: (nodeId: number, row: number, col: number) => void;
  onDragNodeEnd: (moved: boolean) => void;
  onRouteClick: (row: number, col: number) => void;
  onNearestClick: (row: number, col: number) => void;
  onQuickUpload: () => void;
  onQuickSample: () => void;
}

const MODE_HINTS: Record<ToolMode, string> = {
  select: "選択/移動: Nodeドラッグで移動 • Deleteで削除 • ホイールで拡大縮小",
  "add-node": "Node追加: マップ上のクリック位置に新規 Waypoint Node を追加",
  "add-edge": "Edge接続: 始点Node → 終点Node をクリックで接続（Shift押下で連続接続 / 右クリックで解除）",
  delete: "削除モード: 削除したい Node または Edge をクリック",
  route: "経路検索: Start → Goal をクリックして最短経路を探索",
  nearest: "最近傍Node検索: クリック地点の最近傍ノードを SWAGGER API (/v1/graph/nearest_nodes) で検索",
  pan: "パン移動: ドラッグで視点移動（Space押下中でもパン可能）",
};

function pointToSegmentDistSq(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return (px - x1) ** 2 + (py - y1) ** 2;
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const projX = x1 + t * dx;
  const projY = y1 + t * dy;
  return (px - projX) ** 2 + (py - projY) ** 2;
}

export const GraphCanvas = forwardRef<GraphCanvasHandle, GraphCanvasProps>(function GraphCanvas(
  props,
  ref,
) {
  const {
    loadedMap,
    thresholdCanvas,
    safetyZoneCanvas,
    inflatedMask,
    transform,
    nodes,
    edges,
    selected,
    tool,
    edgeSourceId,
    layers,
    flags,
    routeStart,
    routeGoal,
    routePoints,
    nearestResult,
    genTimeMs,
    hasSampleMaps,
    onToolChange,
    onEdgeSourceChange,
    onSelect,
    onAddNode,
    onAddEdge,
    onDeleteNode,
    onDeleteEdge,
    onDragNodeStart,
    onDragNode,
    onDragNodeEnd,
    onRouteClick,
    onNearestClick,
    onQuickUpload,
    onQuickSample,
  } = props;

  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const viewRef = useRef({ scale: 1, offsetX: 0, offsetY: 0, cssW: 1, cssH: 1, dpr: 1 });
  const interactRef = useRef({
    spacePressed: false,
    isPanning: false,
    panStartX: 0,
    panStartY: 0,
    panOrigX: 0,
    panOrigY: 0,
    draggingNodeId: null as number | null,
    dragMoved: false,
    hovered: null as Selection,
    cursorImage: null as { row: number; col: number } | null,
  });

  const [zoomPct, setZoomPct] = useState(100);
  const [cursorInfo, setCursorInfo] = useState<CursorInfo | null>(null);
  const [cursorStyle, setCursorStyle] = useState("default");

  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const componentsCount = useMemo(() => countConnectedComponents(nodes, edges), [nodes, edges]);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const { scale, offsetX, offsetY, cssW, cssH, dpr } = viewRef.current;
    const { hovered, cursorImage } = interactRef.current;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    if (!loadedMap) {
      ctx.restore();
      return;
    }

    const mapW = loadedMap.width;
    const mapH = loadedMap.height;
    const mapScreenW = mapW * scale;
    const mapScreenH = mapH * scale;
    const toScreen = (col: number, row: number) => ({
      x: col * scale + offsetX,
      y: row * scale + offsetY,
    });

    // Map border
    ctx.strokeStyle = "rgba(148, 163, 184, 0.35)";
    ctx.lineWidth = 1;
    ctx.strokeRect(offsetX - 0.5, offsetY - 0.5, mapScreenW + 1, mapScreenH + 1);

    // 1. Occupancy map (or threshold preview)
    if (layers.showMap) {
      const src = flags.thresholdPreview && thresholdCanvas ? thresholdCanvas : loadedMap.canvas;
      ctx.save();
      ctx.globalAlpha = layers.mapOpacity;
      ctx.imageSmoothingEnabled = scale < 1.0;
      ctx.drawImage(src, offsetX, offsetY, mapScreenW, mapScreenH);
      ctx.restore();
    }

    // 2. Safety distance zone overlay (client-side 2D EDT)
    if (flags.showSafetyZone && safetyZoneCanvas) {
      ctx.save();
      ctx.imageSmoothingEnabled = scale < 1.0;
      ctx.drawImage(safetyZoneCanvas, offsetX, offsetY, mapScreenW, mapScreenH);
      ctx.restore();
    }

    // 3. Edges
    if (layers.showEdges && edges.length > 0) {
      const baseLineWidth = Math.max(1.2, Math.min(3.4, 1.4 + Math.log2(Math.max(1, scale)) * 0.35));
      for (let i = 0; i < edges.length; i++) {
        const e = edges[i];
        const a = nodeById.get(e.source);
        const b = nodeById.get(e.target);
        if (!a || !b) continue;

        const pa = toScreen(a.col + 0.5, a.row + 0.5);
        const pb = toScreen(b.col + 0.5, b.row + 0.5);

        const isSel = selected?.type === "edge" && selected.index === i;
        const isHov = hovered?.type === "edge" && hovered.index === i;

        let color = e.kind === "manual" ? "#34d399" : "#38bdf8";
        if (
          flags.collisionCheck &&
          inflatedMask &&
          e.kind === "manual" &&
          checkLineCollision(a, b, inflatedMask, mapW, mapH)
        ) {
          color = "#f59e0b";
        }

        let lineWidth = baseLineWidth;
        let alpha = 0.86;

        if (isHov && tool === "delete") {
          color = "#f43f5e";
          lineWidth = baseLineWidth + 2.4;
          alpha = 1;
        } else if (isSel) {
          color = "#facc15";
          lineWidth = baseLineWidth + 2.2;
          alpha = 1;
        } else if (isHov) {
          lineWidth = baseLineWidth + 1.4;
          alpha = 1;
        }

        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = color;
        ctx.lineWidth = lineWidth;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(pa.x, pa.y);
        ctx.lineTo(pb.x, pb.y);
        ctx.stroke();
        ctx.restore();
      }
    }

    // 4. Rubber-band edge preview
    if (tool === "add-edge" && edgeSourceId !== null && cursorImage) {
      const src = nodeById.get(edgeSourceId);
      if (src) {
        let targetRow = cursorImage.row;
        let targetCol = cursorImage.col;
        if (hovered?.type === "node" && hovered.id !== edgeSourceId) {
          const tgt = nodeById.get(hovered.id);
          if (tgt) {
            targetRow = tgt.row;
            targetCol = tgt.col;
          }
        }
        const blocked =
          flags.collisionCheck &&
          inflatedMask !== null &&
          checkLineCollision(src, { row: targetRow, col: targetCol }, inflatedMask, mapW, mapH);

        const p1 = toScreen(src.col + 0.5, src.row + 0.5);
        const p2 = toScreen(targetCol + 0.5, targetRow + 0.5);
        ctx.save();
        ctx.strokeStyle = blocked ? "#f59e0b" : "#34d399";
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.stroke();
        ctx.restore();
      }
    }

    // 5. Route polyline
    if (routePoints.length > 1) {
      ctx.save();
      ctx.strokeStyle = "#22c55e";
      ctx.lineWidth = 4;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.shadowColor = "rgba(34, 197, 94, 0.7)";
      ctx.shadowBlur = 8;
      ctx.beginPath();
      routePoints.forEach((pt, idx) => {
        const px = worldToPixel(pt.x, pt.y, transform, mapH);
        const s = toScreen(px.col + 0.5, px.row + 0.5);
        if (idx === 0) ctx.moveTo(s.x, s.y);
        else ctx.lineTo(s.x, s.y);
      });
      ctx.stroke();
      ctx.restore();
    }

    // 6. Nearest-node query line
    if (nearestResult) {
      const qp = toScreen(nearestResult.query.col + 0.5, nearestResult.query.row + 0.5);
      if (nearestResult.nodeId !== null) {
        const target = nodeById.get(nearestResult.nodeId);
        if (target) {
          const tp = toScreen(target.col + 0.5, target.row + 0.5);
          ctx.save();
          ctx.strokeStyle = "#34d399";
          ctx.lineWidth = 2.5;
          ctx.setLineDash([5, 4]);
          ctx.beginPath();
          ctx.moveTo(qp.x, qp.y);
          ctx.lineTo(tp.x, tp.y);
          ctx.stroke();
          ctx.restore();
        }
      }
      ctx.save();
      ctx.beginPath();
      ctx.arc(qp.x, qp.y, 7, 0, Math.PI * 2);
      ctx.fillStyle = "#a855f7";
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#fff";
      ctx.stroke();
      ctx.restore();
    }

    // 7. Nodes
    if (layers.showNodes && nodes.length > 0) {
      const r = layers.nodeRadius;
      for (const n of nodes) {
        const pt = toScreen(n.col + 0.5, n.row + 0.5);
        if (pt.x < -20 || pt.y < -20 || pt.x > cssW + 20 || pt.y > cssH + 20) continue;

        const isSel = selected?.type === "node" && selected.id === n.id;
        const isHov = hovered?.type === "node" && hovered.id === n.id;
        const isEdgeSrc = edgeSourceId === n.id;
        const isNearest = nearestResult?.nodeId === n.id;

        const collided =
          flags.collisionCheck &&
          inflatedMask !== null &&
          n.row >= 0 &&
          n.row < mapH &&
          n.col >= 0 &&
          n.col < mapW &&
          inflatedMask[n.row * mapW + n.col] === 1;

        let fill = n.source === "manual" ? "#34d399" : "#60a5fa";
        if (collided) fill = "#f59e0b";

        let radius = r;
        let stroke = "#0f172a";
        let strokeW = 1.5;

        if (isHov && tool === "delete") {
          fill = "#f43f5e";
          radius = r + 2.5;
          stroke = "#ffffff";
          strokeW = 2;
        } else if (isEdgeSrc || isNearest) {
          fill = "#34d399";
          radius = r + 2.6;
          stroke = "#ffffff";
          strokeW = 2.2;
        } else if (isSel) {
          fill = "#facc15";
          radius = r + 2.2;
          stroke = "#ffffff";
          strokeW = 2.2;
        } else if (isHov) {
          radius = r + 1.5;
          stroke = "#ffffff";
          strokeW = 1.8;
        }

        ctx.beginPath();
        ctx.arc(pt.x, pt.y, radius, 0, Math.PI * 2);
        ctx.fillStyle = fill;
        ctx.fill();
        ctx.lineWidth = strokeW;
        ctx.strokeStyle = stroke;
        ctx.stroke();

        if (flags.showNodeLabels || isSel || isHov || isNearest) {
          ctx.save();
          ctx.font = "600 10px ui-monospace, SFMono-Regular, Menlo, monospace";
          const label = String(n.id);
          const tw = ctx.measureText(label).width;
          const lx = pt.x + radius + 4;
          const ly = pt.y - radius - 2;
          ctx.fillStyle = "rgba(15, 23, 42, 0.85)";
          ctx.fillRect(lx - 2, ly - 9, tw + 4, 12);
          ctx.fillStyle = isSel ? "#fde047" : "#f8fafc";
          ctx.fillText(label, lx, ly);
          ctx.restore();
        }
      }
    }

    // 8. Route Start / Goal pins
    const drawPin = (marker: RouteMarker, color: string, label: string) => {
      const pt = toScreen(marker.col + 0.5, marker.row + 0.5);
      ctx.save();
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 9, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#ffffff";
      ctx.stroke();
      ctx.fillStyle = "#ffffff";
      ctx.font = "700 10px sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, pt.x, pt.y + 0.5);
      ctx.restore();
    };
    if (routeStart) drawPin(routeStart, "#22c55e", "S");
    if (routeGoal) drawPin(routeGoal, "#f43f5e", "G");

    ctx.restore();
  }, [
    loadedMap,
    thresholdCanvas,
    safetyZoneCanvas,
    inflatedMask,
    transform,
    nodes,
    edges,
    nodeById,
    selected,
    tool,
    edgeSourceId,
    layers,
    flags,
    routeStart,
    routeGoal,
    routePoints,
    nearestResult,
  ]);

  const fitToView = useCallback(() => {
    if (!loadedMap) {
      draw();
      return;
    }
    const v = viewRef.current;
    const pad = 52;
    const availW = Math.max(100, v.cssW - pad * 2);
    const availH = Math.max(100, v.cssH - pad * 2);
    const scale = Math.max(0.15, Math.min(20, Math.min(availW / loadedMap.width, availH / loadedMap.height)));
    v.scale = scale;
    v.offsetX = (v.cssW - loadedMap.width * scale) / 2;
    v.offsetY = (v.cssH - loadedMap.height * scale) / 2;
    setZoomPct(Math.round(scale * 100));
    draw();
  }, [loadedMap, draw]);

  const zoomBy = useCallback(
    (factor: number, anchorX?: number, anchorY?: number) => {
      const v = viewRef.current;
      const cx = anchorX ?? v.cssW / 2;
      const cy = anchorY ?? v.cssH / 2;
      const imgX = (cx - v.offsetX) / v.scale;
      const imgY = (cy - v.offsetY) / v.scale;
      v.scale = Math.max(0.15, Math.min(40, v.scale * factor));
      v.offsetX = cx - imgX * v.scale;
      v.offsetY = cy - imgY * v.scale;
      setZoomPct(Math.round(v.scale * 100));
      draw();
    },
    [draw],
  );

  const exportPngDataUrl = useCallback((): string | null => {
    if (!loadedMap) return null;
    const out = document.createElement("canvas");
    out.width = loadedMap.width;
    out.height = loadedMap.height;
    const ctx = out.getContext("2d")!;

    if (layers.showMap) {
      const src = flags.thresholdPreview && thresholdCanvas ? thresholdCanvas : loadedMap.canvas;
      ctx.drawImage(src, 0, 0);
    } else {
      ctx.fillStyle = "#0f172a";
      ctx.fillRect(0, 0, out.width, out.height);
    }

    if (flags.showSafetyZone && safetyZoneCanvas) {
      ctx.drawImage(safetyZoneCanvas, 0, 0);
    }

    if (layers.showEdges) {
      ctx.lineWidth = 1.5;
      for (const e of edges) {
        const a = nodeById.get(e.source);
        const b = nodeById.get(e.target);
        if (!a || !b) continue;
        ctx.strokeStyle = e.kind === "manual" ? "#34d399" : "#38bdf8";
        ctx.beginPath();
        ctx.moveTo(a.col + 0.5, a.row + 0.5);
        ctx.lineTo(b.col + 0.5, b.row + 0.5);
        ctx.stroke();
      }
    }

    if (layers.showNodes) {
      for (const n of nodes) {
        ctx.fillStyle = n.source === "manual" ? "#34d399" : "#3b82f6";
        ctx.beginPath();
        ctx.arc(n.col + 0.5, n.row + 0.5, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    return out.toDataURL("image/png");
  }, [loadedMap, layers, flags, thresholdCanvas, safetyZoneCanvas, edges, nodes, nodeById]);

  useImperativeHandle(
    ref,
    () => ({
      fitToView,
      centerOnNode(node: GraphNode) {
        const v = viewRef.current;
        v.offsetX = v.cssW / 2 - (node.col + 0.5) * v.scale;
        v.offsetY = v.cssH / 2 - (node.row + 0.5) * v.scale;
        draw();
      },
      exportPngDataUrl,
    }),
    [fitToView, draw, exportPngDataUrl],
  );

  // ResizeObserver
  useEffect(() => {
    const stage = stageRef.current;
    const canvas = canvasRef.current;
    if (!stage || !canvas) return;

    const handleResize = () => {
      const rect = stage.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const cssW = Math.max(1, Math.floor(rect.width));
      const cssH = Math.max(1, Math.floor(rect.height));
      viewRef.current.dpr = dpr;
      viewRef.current.cssW = cssW;
      viewRef.current.cssH = cssH;
      canvas.width = Math.floor(cssW * dpr);
      canvas.height = Math.floor(cssH * dpr);
      draw();
    };

    const ro = new ResizeObserver(handleResize);
    ro.observe(stage);
    handleResize();
    return () => ro.disconnect();
  }, [draw]);

  // Fit on new map load
  const lastMapRef = useRef<LoadedMap | null>(null);
  useEffect(() => {
    if (loadedMap && loadedMap !== lastMapRef.current) {
      lastMapRef.current = loadedMap;
      fitToView();
    } else {
      draw();
    }
  }, [loadedMap, fitToView, draw]);

  // Redraw when visual props update
  useEffect(() => {
    draw();
  }, [draw]);

  // Hit-testing in screen space
  const hitTest = useCallback(
    (sx: number, sy: number): Selection => {
      const { scale, offsetX, offsetY } = viewRef.current;
      const toScreen = (col: number, row: number) => ({
        x: col * scale + offsetX,
        y: row * scale + offsetY,
      });

      if (layers.showNodes) {
        const r = Math.max(8, layers.nodeRadius + 5);
        let bestDistSq = r * r;
        let bestNodeId: number | null = null;
        for (const n of nodes) {
          const pt = toScreen(n.col + 0.5, n.row + 0.5);
          const dSq = (sx - pt.x) ** 2 + (sy - pt.y) ** 2;
          if (dSq <= bestDistSq) {
            bestDistSq = dSq;
            bestNodeId = n.id;
          }
        }
        if (bestNodeId !== null) return { type: "node", id: bestNodeId };
      }

      if (layers.showEdges) {
        let bestDistSq = 7 * 7;
        let bestEdgeIdx = -1;
        for (let i = 0; i < edges.length; i++) {
          const e = edges[i];
          const a = nodeById.get(e.source);
          const b = nodeById.get(e.target);
          if (!a || !b) continue;
          const pa = toScreen(a.col + 0.5, a.row + 0.5);
          const pb = toScreen(b.col + 0.5, b.row + 0.5);
          const dSq = pointToSegmentDistSq(sx, sy, pa.x, pa.y, pb.x, pb.y);
          if (dSq <= bestDistSq) {
            bestDistSq = dSq;
            bestEdgeIdx = i;
          }
        }
        if (bestEdgeIdx >= 0) return { type: "edge", index: bestEdgeIdx };
      }

      return null;
    },
    [layers.showNodes, layers.showEdges, layers.nodeRadius, nodes, edges, nodeById],
  );

  const updateCursor = useCallback(() => {
    const inter = interactRef.current;
    if (inter.isPanning || inter.draggingNodeId !== null) {
      setCursorStyle("grabbing");
    } else if (inter.spacePressed || tool === "pan") {
      setCursorStyle("grab");
    } else if (tool === "add-node" || tool === "route" || tool === "nearest") {
      setCursorStyle("crosshair");
    } else if (tool === "add-edge") {
      setCursorStyle(inter.hovered?.type === "node" ? "pointer" : "crosshair");
    } else {
      setCursorStyle(inter.hovered ? "pointer" : "default");
    }
  }, [tool]);

  // Wheel zoom + Space pan key listeners
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      zoomBy(e.deltaY < 0 ? 1.15 : 1 / 1.15, sx, sy);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.code === "Space") {
        e.preventDefault();
        interactRef.current.spacePressed = true;
        updateCursor();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") {
        interactRef.current.spacePressed = false;
        updateCursor();
      }
    };

    canvas.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      canvas.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [zoomBy, updateCursor]);

  // Global mousemove & mouseup for smooth drag/pan
  useEffect(() => {
    const onMouseMove = (e: MouseEvent) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const inter = interactRef.current;
      const v = viewRef.current;

      if (inter.isPanning) {
        v.offsetX = inter.panOrigX + (sx - inter.panStartX);
        v.offsetY = inter.panOrigY + (sy - inter.panStartY);
        draw();
        return;
      }

      if (inter.draggingNodeId !== null && loadedMap) {
        const col = Math.max(0, Math.min(loadedMap.width - 1, Math.round((sx - v.offsetX) / v.scale - 0.5)));
        const row = Math.max(0, Math.min(loadedMap.height - 1, Math.round((sy - v.offsetY) / v.scale - 0.5)));
        const node = nodeById.get(inter.draggingNodeId);
        if (node && (node.row !== row || node.col !== col)) {
          inter.dragMoved = true;
          onDragNode(inter.draggingNodeId, row, col);
        }
        return;
      }

      const inside = sx >= 0 && sy >= 0 && sx <= rect.width && sy <= rect.height;
      if (!inside) {
        if (inter.hovered || inter.cursorImage) {
          inter.hovered = null;
          inter.cursorImage = null;
          setCursorInfo(null);
          draw();
        }
        return;
      }

      if (loadedMap) {
        const col = Math.floor((sx - v.offsetX) / v.scale);
        const row = Math.floor((sy - v.offsetY) / v.scale);
        if (row >= 0 && row < loadedMap.height && col >= 0 && col < loadedMap.width) {
          inter.cursorImage = { row, col };
          const w = pixelToWorld(row, col, transform, loadedMap.height);
          setCursorInfo({ row, col, x: w.x, y: w.y });
        } else {
          inter.cursorImage = null;
          setCursorInfo(null);
        }
      }

      const nextHover = hitTest(sx, sy);
      const changed =
        nextHover?.type !== inter.hovered?.type ||
        (nextHover?.type === "node" && inter.hovered?.type === "node" && nextHover.id !== inter.hovered.id) ||
        (nextHover?.type === "edge" &&
          inter.hovered?.type === "edge" &&
          nextHover.index !== inter.hovered.index);

      if (changed || edgeSourceId !== null) {
        inter.hovered = nextHover;
        updateCursor();
        draw();
      }
    };

    const onMouseUp = () => {
      const inter = interactRef.current;
      if (inter.isPanning) {
        inter.isPanning = false;
        updateCursor();
      }
      if (inter.draggingNodeId !== null) {
        const moved = inter.dragMoved;
        inter.draggingNodeId = null;
        inter.dragMoved = false;
        onDragNodeEnd(moved);
        updateCursor();
      }
    };

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, [loadedMap, transform, nodeById, hitTest, edgeSourceId, draw, updateCursor, onDragNode, onDragNodeEnd]);

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const inter = interactRef.current;
    const v = viewRef.current;

    if (e.button === 1 || (e.button === 0 && (inter.spacePressed || tool === "pan"))) {
      inter.isPanning = true;
      inter.panStartX = sx;
      inter.panStartY = sy;
      inter.panOrigX = v.offsetX;
      inter.panOrigY = v.offsetY;
      updateCursor();
      return;
    }

    if (e.button !== 0 || !loadedMap) return;

    const hit = hitTest(sx, sy);
    const col = Math.round((sx - v.offsetX) / v.scale - 0.5);
    const row = Math.round((sy - v.offsetY) / v.scale - 0.5);
    const inBounds = row >= 0 && row < loadedMap.height && col >= 0 && col < loadedMap.width;

    if (tool === "select") {
      if (hit?.type === "node") {
        onSelect(hit);
        inter.draggingNodeId = hit.id;
        inter.dragMoved = false;
        onDragNodeStart();
        updateCursor();
      } else {
        onSelect(hit);
      }
      return;
    }

    if (tool === "add-node") {
      if (inBounds) onAddNode(row, col);
      return;
    }

    if (tool === "add-edge") {
      if (hit?.type === "node") {
        if (edgeSourceId === null) {
          onEdgeSourceChange(hit.id);
          onSelect(hit);
        } else if (edgeSourceId === hit.id) {
          onEdgeSourceChange(null);
        } else {
          onAddEdge(edgeSourceId, hit.id);
          onEdgeSourceChange(e.shiftKey ? hit.id : null);
        }
      } else {
        onEdgeSourceChange(null);
      }
      return;
    }

    if (tool === "delete") {
      if (hit?.type === "node") onDeleteNode(hit.id);
      else if (hit?.type === "edge") onDeleteEdge(hit.index);
      return;
    }

    if (tool === "route" && inBounds) {
      onRouteClick(row, col);
      return;
    }

    if (tool === "nearest" && inBounds) {
      onNearestClick(row, col);
    }
  };

  return (
    <main className="viewport">
      {/* Floating Toolbar */}
      <div className="canvas-toolbar" role="toolbar" aria-label="グラフ編集ツール">
        <div className="tool-group">
          <button
            type="button"
            className={`tool-btn ${tool === "select" ? "active" : ""}`}
            data-tool="select"
            onClick={() => onToolChange("select")}
            title="選択・ノード移動 (V)"
          >
            <MousePointer2 size={14} />
            <span>選択/移動</span>
            <kbd>V</kbd>
          </button>
          <button
            type="button"
            className={`tool-btn ${tool === "add-node" ? "active" : ""}`}
            data-tool="add-node"
            onClick={() => onToolChange("add-node")}
            title="ノードを追加 (N)"
          >
            <PlusCircle size={14} />
            <span>Node追加</span>
            <kbd>N</kbd>
          </button>
          <button
            type="button"
            className={`tool-btn ${tool === "add-edge" ? "active" : ""}`}
            data-tool="add-edge"
            onClick={() => onToolChange("add-edge")}
            title="ノード間をエッジ接続 (E)"
          >
            <Spline size={14} />
            <span>Edge接続</span>
            <kbd>E</kbd>
          </button>
          <button
            type="button"
            className={`tool-btn ${tool === "delete" ? "active" : ""}`}
            data-tool="delete"
            onClick={() => onToolChange("delete")}
            title="ノード・エッジを削除 (D)"
          >
            <Trash2 size={14} />
            <span>削除</span>
            <kbd>D</kbd>
          </button>
          <button
            type="button"
            className={`tool-btn ${tool === "route" ? "active" : ""}`}
            data-tool="route"
            onClick={() => onToolChange("route")}
            title="2点間の最短ルート検索 (R)"
          >
            <Route size={14} />
            <span>経路検索</span>
            <kbd>R</kbd>
          </button>
          <button
            type="button"
            className={`tool-btn ${tool === "nearest" ? "active" : ""}`}
            data-tool="nearest"
            onClick={() => onToolChange("nearest")}
            title="最近傍ノード検索 (P)"
          >
            <Crosshair size={14} />
            <span>最近傍</span>
            <kbd>P</kbd>
          </button>
          <button
            type="button"
            className={`tool-btn ${tool === "pan" ? "active" : ""}`}
            data-tool="pan"
            onClick={() => onToolChange("pan")}
            title="パン移動 (H / Space)"
          >
            <Hand size={14} />
            <span>パン</span>
            <kbd>H</kbd>
          </button>
        </div>

        <div className="toolbar-divider" />

        <div className="tool-group">
          <button
            type="button"
            className="tool-btn icon-only"
            onClick={() => zoomBy(1 / 1.25)}
            title="縮小 (-)"
          >
            <ZoomOut size={15} />
          </button>
          <span className="zoom-readout mono">{zoomPct}%</span>
          <button
            type="button"
            className="tool-btn icon-only"
            onClick={() => zoomBy(1.25)}
            title="拡大 (+)"
          >
            <ZoomIn size={15} />
          </button>
          <button
            type="button"
            className="tool-btn icon-only"
            onClick={fitToView}
            title="画面に合わせる (F)"
          >
            <Maximize2 size={14} />
          </button>
        </div>
      </div>

      {/* Canvas Stage */}
      <div className="canvas-stage" ref={stageRef}>
        <canvas
          ref={canvasRef}
          className="graph-canvas"
          style={{ cursor: cursorStyle }}
          onMouseDown={handleMouseDown}
          onContextMenu={(e) => {
            e.preventDefault();
            if (edgeSourceId !== null) onEdgeSourceChange(null);
          }}
        />

        {!loadedMap && (
          <div className="empty-state">
            <div className="empty-card">
              <div className="empty-icon">
                <Network size={40} />
              </div>
              <h3>SWAGGER グラフ視覚化・エディタ</h3>
              <p>
                SWAGGER リポジトリ標準の REST API（<code>python scripts/rest_api.py</code>）と直接連携します。
                <strong>PNG / PGM</strong> マップ画像を入力してグラフを生成・編集してください。
              </p>
              <div className="empty-actions">
                <button type="button" className="btn btn-primary" onClick={onQuickUpload}>
                  <FolderUp size={15} />
                  マップ画像を選択
                </button>
                {hasSampleMaps && (
                  <button type="button" className="btn btn-secondary" onClick={onQuickSample}>
                    サンプルで試す
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Bottom Status Bar */}
      <footer className="statusbar">
        <div className="status-metrics mono">
          <span>
            Nodes: <strong>{nodes.length}</strong>
          </span>
          <span>
            Edges: <strong>{edges.length}</strong>
          </span>
          <span>
            Components: <strong>{componentsCount}</strong>
          </span>
          {genTimeMs !== null && <span className="muted">({genTimeMs} ms)</span>}
        </div>
        <div className="status-tip">{MODE_HINTS[tool]}</div>
        <div className="status-coords mono">
          {cursorInfo
            ? `Px: (${cursorInfo.row}, ${cursorInfo.col}) | World: (${cursorInfo.x.toFixed(2)}, ${cursorInfo.y.toFixed(2)}) m`
            : "Px: — | World: —"}
        </div>
      </footer>
    </main>
  );
});
