import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SwaggerRestApiClient } from "./api/swaggerApi";
import { GraphCanvas, type GraphCanvasHandle } from "./components/GraphCanvas";
import { LeftSidebar } from "./components/LeftSidebar";
import { RightSidebar } from "./components/RightSidebar";
import { ServerVisModal } from "./components/ServerVisModal";
import { TopBar, type ApiConnectionStatus, type ExportKind } from "./components/TopBar";
import type {
  BooleanFlags,
  GraphEdge,
  GraphNode,
  GraphSnapshot,
  LayerOptions,
  LoadedMap,
  NearestQueryResult,
  RouteMarker,
  RouteResult,
  SampleMapEntry,
  Selection,
  SwaggerGenerateParams,
  ToastItem,
  ToolMode,
} from "./types/graph";
import {
  checkLineCollision,
  computeEuclideanDistance,
  computeLocalAstarRoute,
  csrToGraph,
  graphToCsr,
  graphToGml,
  pixelToWorld,
  worldToPixel,
} from "./utils/coordinates";
import {
  buildSafetyZoneCanvas,
  buildThresholdCanvas,
  computeInflatedMask,
  loadMapImageFile,
  parseRosMapYaml,
} from "./utils/pgm";

const DEFAULT_PARAMS: SwaggerGenerateParams = {
  map_id: "warehouse_map",
  algorithm: "swagger",
  resolution: 0.05,
  safety_distance: 0.3,
  occupancy_threshold: 127,
  x_offset: 0.0,
  y_offset: 0.0,
  rotation: 0.0,
  skeleton_sample_distance: 1.5,
  boundary_inflation_factor: 1.5,
  boundary_sample_distance: 2.5,
  free_space_sampling_threshold: 1.5,
  merge_node_distance: 0.25,
  min_subgraph_length: 0.25,
  use_skeleton_graph: true,
  use_boundary_sampling: true,
  use_free_space_sampling: true,
  use_delaunay_shortcuts: true,
  prune_graph: true,
  grsm_da: 0.14,
  grsm_db: 0.06,
  grsm_feed_rate: 0.035,
  grsm_kill_rate: 0.065,
  grsm_delta_t: 1.0,
  grsm_iterations: 2000,
  grsm_sim_resolution: 200,
  grsm_spot_threshold: 0.5,
  grsm_seed: 0,
  g2vd_sample_distance: 1.5,
  g2vd_min_branch_length: 0.5,
  g2vd_site_separation_px: 2.0,
  g2vd_use_8_connectivity: true,
  g2vd_prune_graph: true,
};

const DEFAULT_FLAGS: BooleanFlags = {
  showSafetyZone: true,
  thresholdPreview: false,
  collisionCheck: true,
  autoRecalcWeight: true,
  useApiRoute: true,
  showNodeLabels: false,
};

const DEFAULT_LAYERS: LayerOptions = {
  showMap: true,
  mapOpacity: 0.9,
  showEdges: true,
  showNodes: true,
  nodeRadius: 5,
};

function downloadText(filename: string, content: string, mime = "application/json") {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function App() {
  const apiRef = useRef(new SwaggerRestApiClient(""));
  const canvasRef = useRef<GraphCanvasHandle>(null);
  const quickFileInputRef = useRef<HTMLInputElement>(null);

  const [apiBaseUrl, setApiBaseUrl] = useState("");
  const [apiStatus, setApiStatus] = useState<ApiConnectionStatus>("checking");
  const [sampleMaps, setSampleMaps] = useState<SampleMapEntry[]>([]);

  const [loadedMap, setLoadedMap] = useState<LoadedMap | null>(null);
  const [params, setParams] = useState<SwaggerGenerateParams>(DEFAULT_PARAMS);
  const [flags, setFlags] = useState<BooleanFlags>(DEFAULT_FLAGS);
  const [layers, setLayers] = useState<LayerOptions>(DEFAULT_LAYERS);

  const [nodes, setNodes] = useState<GraphNode[]>([]);
  const [edges, setEdges] = useState<GraphEdge[]>([]);
  const [nextNodeId, setNextNodeId] = useState(0);
  const [serverMapId, setServerMapId] = useState<string | null>(null);
  const [genTimeMs, setGenTimeMs] = useState<number | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);

  const [tool, setTool] = useState<ToolMode>("select");
  const [edgeSourceId, setEdgeSourceId] = useState<number | null>(null);
  const [selected, setSelected] = useState<Selection>(null);

  const [undoStack, setUndoStack] = useState<GraphSnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<GraphSnapshot[]>([]);
  const dragPreSnapshotRef = useRef<GraphSnapshot | null>(null);

  const [routeStart, setRouteStart] = useState<RouteMarker | null>(null);
  const [routeGoal, setRouteGoal] = useState<RouteMarker | null>(null);
  const [routeResult, setRouteResult] = useState<RouteResult | null>(null);
  const [nearestResult, setNearestResult] = useState<NearestQueryResult | null>(null);

  const [serverVisUrl, setServerVisUrl] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastIdRef = useRef(0);

  // Refs to latest graph state for stable callbacks
  const nodesRef = useRef(nodes);
  const edgesRef = useRef(edges);
  const nextNodeIdRef = useRef(nextNodeId);
  nodesRef.current = nodes;
  edgesRef.current = edges;
  nextNodeIdRef.current = nextNodeId;

  const pushToast = useCallback((message: string, variant: ToastItem["variant"] = "info") => {
    const id = ++toastIdRef.current;
    setToasts((prev) => [...prev, { id, message, variant }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3400);
  }, []);

  const transform = useMemo(
    () => ({
      resolution: params.resolution,
      x_offset: params.x_offset,
      y_offset: params.y_offset,
      rotation: params.rotation,
    }),
    [params.resolution, params.x_offset, params.y_offset, params.rotation],
  );

  // Client-side binary threshold preview canvas
  const thresholdCanvas = useMemo(() => {
    if (!loadedMap) return null;
    return buildThresholdCanvas(
      loadedMap.width,
      loadedMap.height,
      loadedMap.gray,
      params.occupancy_threshold,
    );
  }, [loadedMap, params.occupancy_threshold]);

  // Client-side exact 2D Euclidean Distance Transform for safety_distance zone & collision check
  const { inflatedMask, safetyZoneCanvas } = useMemo(() => {
    if (!loadedMap || !(params.resolution > 0) || !(params.safety_distance > 0)) {
      return { inflatedMask: null, safetyZoneCanvas: null };
    }
    const mask = computeInflatedMask(
      loadedMap.width,
      loadedMap.height,
      loadedMap.gray,
      params.occupancy_threshold,
      params.safety_distance,
      params.resolution,
    );
    const zoneCanvas = buildSafetyZoneCanvas(
      loadedMap.width,
      loadedMap.height,
      loadedMap.gray,
      mask,
      params.occupancy_threshold,
    );
    return { inflatedMask: mask, safetyZoneCanvas: zoneCanvas };
  }, [loadedMap, params.occupancy_threshold, params.safety_distance, params.resolution]);

  const checkHealth = useCallback(async () => {
    setApiStatus("checking");
    try {
      const res = await apiRef.current.checkHealth();
      setApiStatus(res.status === "running" ? "running" : "warning");
    } catch {
      setApiStatus("error");
    }
  }, []);

  useEffect(() => {
    void checkHealth();
    void apiRef.current.listSampleMaps().then(setSampleMaps);
  }, [checkHealth]);

  const handleChangeApiBaseUrl = useCallback(
    (url: string) => {
      apiRef.current.setBaseUrl(url);
      setApiBaseUrl(apiRef.current.getBaseUrl());
      void checkHealth();
    },
    [checkHealth],
  );

  // Snapshot / Undo / Redo helpers
  const makeSnapshot = (): GraphSnapshot => ({
    nodes: nodesRef.current.map((n) => ({ ...n })),
    edges: edgesRef.current.map((e) => ({ ...e })),
    nextNodeId: nextNodeIdRef.current,
  });

  const pushUndo = useCallback((snap?: GraphSnapshot) => {
    const s = snap ?? makeSnapshot();
    setUndoStack((prev) => [...prev.slice(-99), s]);
    setRedoStack([]);
  }, []);

  const handleUndo = useCallback(() => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setRedoStack((r) => [...r, makeSnapshot()]);
      setNodes(last.nodes);
      setEdges(last.edges);
      setNextNodeId(last.nextNodeId);
      setSelected(null);
      return prev.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setRedoStack((prev) => {
      if (prev.length === 0) return prev;
      const next = prev[prev.length - 1];
      setUndoStack((u) => [...u, makeSnapshot()]);
      setNodes(next.nodes);
      setEdges(next.edges);
      setNextNodeId(next.nextNodeId);
      setSelected(null);
      return prev.slice(0, -1);
    });
  }, []);

  // File loading (PNG / PGM + optional ROS .yaml)
  const handleFilesSelected = useCallback(
    async (fileList: FileList | File[]) => {
      const files = Array.from(fileList);
      if (files.length === 0) return;

      const yamlFile = files.find((f) => /\.(ya?ml)$/i.test(f.name));
      if (yamlFile) {
        try {
          const text = await yamlFile.text();
          const parsed = parseRosMapYaml(text);
          setParams((prev) => ({
            ...prev,
            resolution: parsed.resolution ?? prev.resolution,
            x_offset: parsed.x_offset ?? prev.x_offset,
            y_offset: parsed.y_offset ?? prev.y_offset,
            rotation: parsed.rotation ?? prev.rotation,
            occupancy_threshold: parsed.occupancy_threshold ?? prev.occupancy_threshold,
          }));
          pushToast(`ROS YAML (${yamlFile.name}) のパラメータを適用しました`, "success");
        } catch (err) {
          pushToast(`YAML解析エラー: ${(err as Error).message}`, "warn");
        }
      }

      const imgFile = files.find((f) => !/\.(ya?ml)$/i.test(f.name));
      if (!imgFile) return;

      try {
        const decoded = await loadMapImageFile(imgFile);
        const stem = imgFile.name.replace(/\.[^.]+$/, "").replace(/[^a-zA-Z0-9_-]/g, "_") || "map_1";
        setLoadedMap(decoded);
        setParams((prev) => ({ ...prev, map_id: stem }));
        setNodes([]);
        setEdges([]);
        setNextNodeId(0);
        setServerMapId(null);
        setSelected(null);
        setEdgeSourceId(null);
        setUndoStack([]);
        setRedoStack([]);
        setRouteStart(null);
        setRouteGoal(null);
        setRouteResult(null);
        setNearestResult(null);
        setGenTimeMs(null);
        pushToast(`${decoded.name} (${decoded.width}×${decoded.height}) を読み込みました`, "success");
      } catch (err) {
        pushToast(`マップ読込エラー: ${(err as Error).message}`, "error");
      }
    },
    [pushToast],
  );

  // Generate graph via unmodified SWAGGER POST /v1/graph/generate
  const handleGenerate = useCallback(
    async (overrideMap?: LoadedMap, overrideParams?: SwaggerGenerateParams) => {
      const targetMap = overrideMap ?? loadedMap;
      const targetParams = overrideParams ?? params;
      if (!targetMap) {
        pushToast("先にマップ画像 (PNG/PGM) を入力してください", "warn");
        return;
      }
      if (!targetParams.map_id.trim()) {
        pushToast("map_id を入力してください", "warn");
        return;
      }
      if (!(targetParams.boundary_inflation_factor > 1.0)) {
        pushToast("boundary_inflation_factor は 1.0 より大きい値を指定してください", "error");
        return;
      }

      setIsGenerating(true);
      const t0 = performance.now();
      try {
        const csr = await apiRef.current.generateGraph(targetMap.uploadFile, {
          ...targetParams,
          map_id: targetParams.map_id.trim(),
        });
        const elapsed = Math.round(performance.now() - t0);
        const tf = {
          resolution: targetParams.resolution,
          x_offset: targetParams.x_offset,
          y_offset: targetParams.y_offset,
          rotation: targetParams.rotation,
        };
        const built = csrToGraph(csr, tf, targetMap.height);

        setNodes(built.nodes);
        setEdges(built.edges);
        setNextNodeId(built.nodes.length);
        setServerMapId(targetParams.map_id.trim());
        setSelected(null);
        setEdgeSourceId(null);
        setUndoStack([]);
        setRedoStack([]);
        setRouteStart(null);
        setRouteGoal(null);
        setRouteResult(null);
        setNearestResult(null);
        setGenTimeMs(elapsed);
        setApiStatus("running");

        pushToast(
          `グラフ生成完了: ${built.nodes.length} Nodes / ${built.edges.length} Edges (${elapsed} ms)`,
          "success",
        );
      } catch (err) {
        pushToast(`グラフ生成エラー: ${(err as Error).message}`, "error");
      } finally {
        setIsGenerating(false);
      }
    },
    [loadedMap, params, pushToast],
  );

  const handleLoadSample = useCallback(
    async (filename: string, autoGenerate = false) => {
      try {
        const file = await apiRef.current.fetchSampleMapFile(filename);
        const decoded = await loadMapImageFile(file);
        const stem = filename.replace(/\.[^.]+$/, "").replace(/[^a-zA-Z0-9_-]/g, "_");
        const nextParams = { ...params, map_id: stem };
        setLoadedMap(decoded);
        setParams(nextParams);
        setNodes([]);
        setEdges([]);
        setNextNodeId(0);
        setServerMapId(null);
        setSelected(null);
        setUndoStack([]);
        setRedoStack([]);
        setRouteStart(null);
        setRouteGoal(null);
        setRouteResult(null);
        setNearestResult(null);
        pushToast(`サンプル ${filename} (${decoded.width}×${decoded.height}) を読み込みました`, "success");
        if (autoGenerate) {
          await handleGenerate(decoded, nextParams);
        }
      } catch (err) {
        pushToast(`サンプル読込エラー: ${(err as Error).message}`, "error");
      }
    },
    [params, handleGenerate, pushToast],
  );

  // Fetch already-generated graph from SWAGGER GET /v1/graph?map_id=...
  const handleFetchExistingGraph = useCallback(async () => {
    if (!loadedMap) return;
    const mapId = params.map_id.trim();
    if (!mapId) {
      pushToast("map_id を入力してください", "warn");
      return;
    }
    setIsGenerating(true);
    try {
      const csr = await apiRef.current.getGraph(mapId);
      const built = csrToGraph(csr, transform, loadedMap.height);
      setNodes(built.nodes);
      setEdges(built.edges);
      setNextNodeId(built.nodes.length);
      setServerMapId(mapId);
      setSelected(null);
      setUndoStack([]);
      setRedoStack([]);
      pushToast(`GET /v1/graph (${mapId}): ${built.nodes.length} Nodes / ${built.edges.length} Edges`, "success");
    } catch (err) {
      pushToast(`グラフ取得エラー: ${(err as Error).message}`, "error");
    } finally {
      setIsGenerating(false);
    }
  }, [loadedMap, params.map_id, transform, pushToast]);

  const isNodeInCollision = useCallback(
    (node: GraphNode): boolean => {
      if (!loadedMap || !inflatedMask) return false;
      if (node.row < 0 || node.row >= loadedMap.height || node.col < 0 || node.col >= loadedMap.width) {
        return true;
      }
      return inflatedMask[node.row * loadedMap.width + node.col] === 1;
    },
    [loadedMap, inflatedMask],
  );

  // Graph Edit Operations
  const handleAddNode = useCallback(
    (row: number, col: number) => {
      if (!loadedMap) return;
      pushUndo();
      const world = pixelToWorld(row, col, transform, loadedMap.height);
      const id = nextNodeIdRef.current;
      const newNode: GraphNode = {
        id,
        x: Number(world.x.toFixed(4)),
        y: Number(world.y.toFixed(4)),
        z: 0.0,
        row,
        col,
        source: "manual",
      };
      setNodes((prev) => [...prev, newNode]);
      setNextNodeId(id + 1);
      setSelected({ type: "node", id });

      if (flags.collisionCheck && isNodeInCollision(newNode)) {
        pushToast(`Node #${id} を追加しました（警告: 障害物または安全帯内）`, "warn");
      } else {
        pushToast(`Node #${id} を追加しました`, "success");
      }
    },
    [loadedMap, transform, flags.collisionCheck, isNodeInCollision, pushUndo, pushToast],
  );

  const handleAddEdge = useCallback(
    (srcId: number, dstId: number) => {
      if (srcId === dstId) return;
      const exists = edgesRef.current.some(
        (e) =>
          (e.source === srcId && e.target === dstId) ||
          (e.source === dstId && e.target === srcId),
      );
      if (exists) {
        pushToast(`Node #${srcId} と #${dstId} はすでに接続されています`, "warn");
        return;
      }
      const a = nodesRef.current.find((n) => n.id === srcId);
      const b = nodesRef.current.find((n) => n.id === dstId);
      if (!a || !b) return;

      pushUndo();
      const weight = Number(computeEuclideanDistance(a, b).toFixed(4));
      const nextEdge: GraphEdge = { source: srcId, target: dstId, weight, kind: "manual" };
      const nextIdx = edgesRef.current.length;
      setEdges((prev) => [...prev, nextEdge]);
      setSelected({ type: "edge", index: nextIdx });

      const collides =
        flags.collisionCheck &&
        loadedMap !== null &&
        inflatedMask !== null &&
        checkLineCollision(a, b, inflatedMask, loadedMap.width, loadedMap.height);

      if (collides) {
        pushToast(`Edge #${srcId} ↔ #${dstId} を追加（警告: 障害物/安全帯と交差）`, "warn");
      } else {
        pushToast(`Edge #${srcId} ↔ #${dstId} (${weight.toFixed(2)} m) を追加しました`, "success");
      }
    },
    [flags.collisionCheck, loadedMap, inflatedMask, pushUndo, pushToast],
  );

  const handleDeleteNode = useCallback(
    (nodeId: number) => {
      if (!nodesRef.current.some((n) => n.id === nodeId)) return;
      pushUndo();
      const removedEdges = edgesRef.current.filter(
        (e) => e.source === nodeId || e.target === nodeId,
      ).length;
      setNodes((prev) => prev.filter((n) => n.id !== nodeId));
      setEdges((prev) => prev.filter((e) => e.source !== nodeId && e.target !== nodeId));
      setSelected(null);
      if (edgeSourceId === nodeId) setEdgeSourceId(null);
      pushToast(`Node #${nodeId} と関連 Edge ${removedEdges}本を削除しました`, "info");
    },
    [edgeSourceId, pushUndo, pushToast],
  );

  const handleDeleteEdge = useCallback(
    (edgeIndex: number) => {
      const target = edgesRef.current[edgeIndex];
      if (!target) return;
      pushUndo();
      setEdges((prev) => prev.filter((_, idx) => idx !== edgeIndex));
      setSelected(null);
      pushToast(`Edge #${target.source} ↔ #${target.target} を削除しました`, "info");
    },
    [pushUndo, pushToast],
  );

  const moveNodeToPixel = useCallback(
    (nodeId: number, row: number, col: number, recordUndo: boolean) => {
      if (!loadedMap) return;
      const clampedRow = Math.max(0, Math.min(loadedMap.height - 1, row));
      const clampedCol = Math.max(0, Math.min(loadedMap.width - 1, col));
      if (recordUndo) pushUndo();

      const world = pixelToWorld(clampedRow, clampedCol, transform, loadedMap.height);
      const nx = Number(world.x.toFixed(4));
      const ny = Number(world.y.toFixed(4));

      const nextNodes = nodesRef.current.map((n) =>
        n.id === nodeId ? { ...n, row: clampedRow, col: clampedCol, x: nx, y: ny } : n,
      );
      setNodes(nextNodes);

      if (flags.autoRecalcWeight) {
        const nodeMap = new Map(nextNodes.map((n) => [n.id, n]));
        setEdges((prev) =>
          prev.map((e) => {
            if (e.source !== nodeId && e.target !== nodeId) return e;
            const a = nodeMap.get(e.source);
            const b = nodeMap.get(e.target);
            if (!a || !b) return e;
            return { ...e, weight: Number(computeEuclideanDistance(a, b).toFixed(4)) };
          }),
        );
      }
    },
    [loadedMap, transform, flags.autoRecalcWeight, pushUndo],
  );

  const handleDragNodeStart = useCallback(() => {
    dragPreSnapshotRef.current = makeSnapshot();
  }, []);

  const handleDragNode = useCallback(
    (nodeId: number, row: number, col: number) => {
      moveNodeToPixel(nodeId, row, col, false);
    },
    [moveNodeToPixel],
  );

  const handleDragNodeEnd = useCallback((moved: boolean) => {
    if (moved && dragPreSnapshotRef.current) {
      setUndoStack((prev) => [...prev.slice(-99), dragPreSnapshotRef.current!]);
      setRedoStack([]);
    }
    dragPreSnapshotRef.current = null;
  }, []);

  const handleUpdateNodeWorld = useCallback(
    (nodeId: number, x: number, y: number) => {
      if (!loadedMap) return;
      const px = worldToPixel(x, y, transform, loadedMap.height);
      moveNodeToPixel(nodeId, px.row, px.col, true);
    },
    [loadedMap, transform, moveNodeToPixel],
  );

  const handleUpdateEdgeWeight = useCallback(
    (edgeIndex: number, weight: number) => {
      pushUndo();
      setEdges((prev) =>
        prev.map((e, i) => (i === edgeIndex ? { ...e, weight: Number(weight.toFixed(4)) } : e)),
      );
    },
    [pushUndo],
  );

  const handleRecalcEdgeWeight = useCallback(
    (edgeIndex: number) => {
      const e = edgesRef.current[edgeIndex];
      if (!e) return;
      const a = nodesRef.current.find((n) => n.id === e.source);
      const b = nodesRef.current.find((n) => n.id === e.target);
      if (!a || !b) return;
      handleUpdateEdgeWeight(edgeIndex, computeEuclideanDistance(a, b));
    },
    [handleUpdateEdgeWeight],
  );

  const handleSplitEdge = useCallback(
    (edgeIndex: number) => {
      if (!loadedMap) return;
      const edge = edgesRef.current[edgeIndex];
      if (!edge) return;
      const a = nodesRef.current.find((n) => n.id === edge.source);
      const b = nodesRef.current.find((n) => n.id === edge.target);
      if (!a || !b) return;

      pushUndo();
      const midRow = Math.round((a.row + b.row) / 2);
      const midCol = Math.round((a.col + b.col) / 2);
      const midW = pixelToWorld(midRow, midCol, transform, loadedMap.height);
      const midId = nextNodeIdRef.current;
      const midNode: GraphNode = {
        id: midId,
        x: Number(midW.x.toFixed(4)),
        y: Number(midW.y.toFixed(4)),
        z: 0.0,
        row: midRow,
        col: midCol,
        source: "manual",
      };

      setNodes((prev) => [...prev, midNode]);
      setNextNodeId(midId + 1);
      setEdges((prev) => {
        const filtered = prev.filter((_, idx) => idx !== edgeIndex);
        return [
          ...filtered,
          {
            source: a.id,
            target: midId,
            weight: Number(computeEuclideanDistance(a, midNode).toFixed(4)),
            kind: "manual",
          },
          {
            source: midId,
            target: b.id,
            weight: Number(computeEuclideanDistance(midNode, b).toFixed(4)),
            kind: "manual",
          },
        ];
      });
      setSelected({ type: "node", id: midId });
      pushToast(`中点 Node #${midId} を挿入しました`, "success");
    },
    [loadedMap, transform, pushUndo, pushToast],
  );

  // Route Search (either SWAGGER API POST /v1/graph/route or local A* on edited graph)
  const handleRouteClick = useCallback(
    async (row: number, col: number) => {
      if (!loadedMap) return;
      if (nodesRef.current.length === 0) {
        pushToast("先にグラフを生成するかノードを追加してください", "warn");
        return;
      }
      const w = pixelToWorld(row, col, transform, loadedMap.height);
      const pt: RouteMarker = { row, col, x: w.x, y: w.y };

      if (!routeStart || routeGoal) {
        setRouteStart(pt);
        setRouteGoal(null);
        setRouteResult(null);
        pushToast(`Start設定: (${pt.x.toFixed(2)}, ${pt.y.toFixed(2)}) m — Goalをクリック`, "info");
        return;
      }

      setRouteGoal(pt);
      const startPt = { x: routeStart.x, y: routeStart.y, z: 0.0 };
      const goalPt = { x: pt.x, y: pt.y, z: 0.0 };

      try {
        let routePts = [] as typeof startPt[];
        let mode: "api" | "local" = "local";

        if (flags.useApiRoute && serverMapId) {
          mode = "api";
          routePts = await apiRef.current.findRoute(serverMapId, startPt, goalPt);
        } else {
          mode = "local";
          routePts = computeLocalAstarRoute(nodesRef.current, edgesRef.current, startPt, goalPt);
        }

        if (routePts.length === 0) {
          setRouteResult(null);
          pushToast("経路が見つかりませんでした（障害物内または非連結）", "warn");
        } else {
          let dist = 0;
          for (let i = 1; i < routePts.length; i++) {
            dist += computeEuclideanDistance(routePts[i - 1], routePts[i]);
          }
          setRouteResult({ points: routePts, distance: dist, mode });
          pushToast(`経路検出 (${mode === "api" ? "SWAGGER API" : "ローカルA*"}): ${dist.toFixed(2)} m`, "success");
        }
      } catch (err) {
        pushToast(`経路検索エラー: ${(err as Error).message}`, "error");
      }
    },
    [loadedMap, transform, routeStart, routeGoal, flags.useApiRoute, serverMapId, pushToast],
  );

  // Nearest Node Query via SWAGGER POST /v1/graph/nearest_nodes
  const handleNearestClick = useCallback(
    async (row: number, col: number) => {
      if (!loadedMap || !serverMapId) {
        pushToast("先に SWAGGER API でグラフを生成してください", "warn");
        return;
      }
      const w = pixelToWorld(row, col, transform, loadedMap.height);
      const query: RouteMarker = { row, col, x: w.x, y: w.y };
      try {
        const res = await apiRef.current.getNearestNodes(serverMapId, [{ x: w.x, y: w.y, z: 0.0 }]);
        const nodeId = res[0] ?? null;
        setNearestResult({ query, nodeId });
        if (nodeId !== null) {
          setSelected({ type: "node", id: nodeId });
          pushToast(`最近傍ノード: Node #${nodeId}`, "success");
        } else {
          pushToast("最近傍ノードが見つかりませんでした（障害物内）", "warn");
        }
      } catch (err) {
        pushToast(`最近傍ノード検索エラー: ${(err as Error).message}`, "error");
      }
    },
    [loadedMap, serverMapId, transform, pushToast],
  );

  // Export handlers (100% client-side + official /v1/graph/visualize)
  const handleExport = useCallback(
    async (kind: ExportKind) => {
      const name = params.map_id.trim() || "swagger_graph";
      if (kind === "csr-json") {
        const csr = graphToCsr(nodesRef.current, edgesRef.current);
        downloadText(`${name}_csr.json`, JSON.stringify(csr, null, 2));
        pushToast("CSR JSON をエクスポートしました", "success");
        return;
      }
      if (kind === "graph-json") {
        const payload = {
          metadata: {
            map_id: name,
            width: loadedMap?.width ?? 0,
            height: loadedMap?.height ?? 0,
            ...transform,
          },
          nodes: nodesRef.current,
          edges: edgesRef.current,
        };
        downloadText(`${name}_graph.json`, JSON.stringify(payload, null, 2));
        pushToast("Graph JSON をエクスポートしました", "success");
        return;
      }
      if (kind === "gml") {
        const gml = graphToGml(nodesRef.current, edgesRef.current);
        downloadText(`${name}.gml`, gml, "text/plain");
        pushToast("GML ファイルをエクスポートしました", "success");
        return;
      }
      if (kind === "png") {
        const dataUrl = canvasRef.current?.exportPngDataUrl();
        if (!dataUrl) return;
        const a = document.createElement("a");
        a.href = dataUrl;
        a.download = `${name}_edited.png`;
        a.click();
        pushToast("PNG 画像を保存しました", "success");
        return;
      }
      if (kind === "server-vis" && serverMapId) {
        try {
          const url = await apiRef.current.getVisualizationBlobUrl(serverMapId);
          setServerVisUrl((prev) => {
            if (prev) URL.revokeObjectURL(prev);
            return url;
          });
        } catch (err) {
          pushToast(`API画像取得エラー: ${(err as Error).message}`, "error");
        }
      }
    },
    [params.map_id, loadedMap, transform, serverMapId, pushToast],
  );

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = document.activeElement?.tagName;
      const isTyping = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
      if (isTyping) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        handleRedo();
        return;
      }

      const k = e.key.toLowerCase();
      if (k === "v") {
        setTool("select");
        setEdgeSourceId(null);
      } else if (k === "n") {
        setTool("add-node");
        setEdgeSourceId(null);
      } else if (k === "e") {
        setTool("add-edge");
      } else if (k === "d") {
        setTool("delete");
        setEdgeSourceId(null);
      } else if (k === "r") {
        setTool("route");
        setEdgeSourceId(null);
      } else if (k === "p") {
        setTool("nearest");
        setEdgeSourceId(null);
      } else if (k === "h") {
        setTool("pan");
        setEdgeSourceId(null);
      } else if (k === "f") {
        canvasRef.current?.fitToView();
      } else if (e.key === "Escape") {
        setEdgeSourceId(null);
        setSelected(null);
        setServerVisUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return null;
        });
      } else if (e.key === "Delete" || e.key === "Backspace") {
        if (selected?.type === "node") {
          e.preventDefault();
          handleDeleteNode(selected.id);
        } else if (selected?.type === "edge") {
          e.preventDefault();
          handleDeleteEdge(selected.index);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selected, handleUndo, handleRedo, handleDeleteNode, handleDeleteEdge]);

  return (
    <div className="app-shell">
      <input
        ref={quickFileInputRef}
        type="file"
        accept=".png,.pgm,.pbm,.ppm,.yaml,.yml,image/png"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            void handleFilesSelected(e.target.files);
          }
          e.target.value = "";
        }}
      />

      <TopBar
        apiStatus={apiStatus}
        apiBaseUrl={apiBaseUrl}
        docsUrl={apiRef.current.docsUrl}
        canUndo={undoStack.length > 0}
        canRedo={redoStack.length > 0}
        hasGraph={nodes.length > 0}
        hasServerGraph={serverMapId !== null}
        onChangeApiBaseUrl={handleChangeApiBaseUrl}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onExport={(kind) => void handleExport(kind)}
      />

      <div className="workspace">
        <LeftSidebar
          loadedMap={loadedMap}
          sampleMaps={sampleMaps}
          params={params}
          flags={flags}
          isGenerating={isGenerating}
          onFilesSelected={(f) => void handleFilesSelected(f)}
          onLoadSample={(name) => void handleLoadSample(name, false)}
          onParamsChange={setParams}
          onFlagsChange={setFlags}
          onResetDefaults={() => {
            setParams((prev) => ({ ...DEFAULT_PARAMS, map_id: prev.map_id }));
            setFlags(DEFAULT_FLAGS);
            pushToast("パラメータ・フラグをデフォルト値に戻しました", "info");
          }}
          onGenerate={() => void handleGenerate()}
          onFetchExistingGraph={() => void handleFetchExistingGraph()}
        />

        <GraphCanvas
          ref={canvasRef}
          loadedMap={loadedMap}
          thresholdCanvas={thresholdCanvas}
          safetyZoneCanvas={safetyZoneCanvas}
          inflatedMask={inflatedMask}
          transform={transform}
          nodes={nodes}
          edges={edges}
          selected={selected}
          tool={tool}
          edgeSourceId={edgeSourceId}
          layers={layers}
          flags={flags}
          routeStart={routeStart}
          routeGoal={routeGoal}
          routePoints={routeResult?.points ?? []}
          nearestResult={nearestResult}
          genTimeMs={genTimeMs}
          hasSampleMaps={sampleMaps.length > 0}
          onToolChange={(t) => {
            setTool(t);
            if (t !== "add-edge") setEdgeSourceId(null);
          }}
          onEdgeSourceChange={setEdgeSourceId}
          onSelect={setSelected}
          onAddNode={handleAddNode}
          onAddEdge={handleAddEdge}
          onDeleteNode={handleDeleteNode}
          onDeleteEdge={handleDeleteEdge}
          onDragNodeStart={handleDragNodeStart}
          onDragNode={handleDragNode}
          onDragNodeEnd={handleDragNodeEnd}
          onRouteClick={(r, c) => void handleRouteClick(r, c)}
          onNearestClick={(r, c) => void handleNearestClick(r, c)}
          onQuickUpload={() => quickFileInputRef.current?.click()}
          onQuickSample={() => {
            if (sampleMaps[0]) void handleLoadSample(sampleMaps[0].filename, true);
          }}
        />

        <RightSidebar
          nodes={nodes}
          edges={edges}
          selected={selected}
          layers={layers}
          routeResult={routeResult}
          nearestResult={nearestResult}
          isNodeInCollision={isNodeInCollision}
          onLayersChange={setLayers}
          onSelect={(sel, center) => {
            setSelected(sel);
            if (center && sel?.type === "node") {
              const target = nodes.find((n) => n.id === sel.id);
              if (target) canvasRef.current?.centerOnNode(target);
            }
          }}
          onUpdateNodePixel={(id, r, c) => moveNodeToPixel(id, r, c, true)}
          onUpdateNodeWorld={handleUpdateNodeWorld}
          onStartEdgeFrom={(nodeId) => {
            setTool("add-edge");
            setEdgeSourceId(nodeId);
          }}
          onDeleteNode={handleDeleteNode}
          onUpdateEdgeWeight={handleUpdateEdgeWeight}
          onRecalcEdgeWeight={handleRecalcEdgeWeight}
          onSplitEdge={handleSplitEdge}
          onDeleteEdge={handleDeleteEdge}
          onClearRoute={() => {
            setRouteStart(null);
            setRouteGoal(null);
            setRouteResult(null);
            setNearestResult(null);
          }}
        />
      </div>

      <ServerVisModal
        imageUrl={serverVisUrl}
        onClose={() => {
          setServerVisUrl((prev) => {
            if (prev) URL.revokeObjectURL(prev);
            return null;
          });
        }}
      />

      <div className="toast-container" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.variant}`}>
            {t.message}
          </div>
        ))}
      </div>
    </div>
  );
}
