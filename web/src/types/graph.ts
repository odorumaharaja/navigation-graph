export interface Point {
  x: number;
  y: number;
  z: number;
}

export interface CsrGraph {
  offsets: number[];
  edges: number[];
  weights: number[];
  nodes: Point[];
}

export interface HealthResponse {
  status: "running" | "warning" | string;
  errors: Record<string, string>;
}

export interface SampleMapEntry {
  name: string;
  filename: string;
}

export interface MapTransform {
  resolution: number;
  x_offset: number;
  y_offset: number;
  rotation: number;
}

export type GraphAlgorithm = "swagger" | "grsm" | "g2vd";

export interface SwaggerGenerateParams extends MapTransform {
  map_id: string;
  algorithm: GraphAlgorithm;
  safety_distance: number;
  occupancy_threshold: number;

  // WaypointGraphGeneratorConfig numeric parameters
  skeleton_sample_distance: number;
  boundary_inflation_factor: number;
  boundary_sample_distance: number;
  free_space_sampling_threshold: number;
  merge_node_distance: number;
  min_subgraph_length: number;

  // WaypointGraphGeneratorConfig algorithm True/False flags
  use_skeleton_graph: boolean;
  use_boundary_sampling: boolean;
  use_free_space_sampling: boolean;
  use_delaunay_shortcuts: boolean;
  prune_graph: boolean;

  // GRSMGraphGeneratorConfig parameters
  grsm_da: number;
  grsm_db: number;
  grsm_feed_rate: number;
  grsm_kill_rate: number;
  grsm_delta_t: number;
  grsm_iterations: number;
  grsm_sim_resolution: number;
  grsm_spot_threshold: number;
  grsm_seed: number;

  // G2VDGraphGeneratorConfig parameters
  g2vd_sample_distance: number;
  g2vd_min_branch_length: number;
  g2vd_site_separation_px: number;
  g2vd_use_8_connectivity: boolean;
  g2vd_prune_graph: boolean;
}

export type NodeSourceType = "generated" | "manual";
export type EdgeSourceType = "generated" | "manual";

export interface GraphNode {
  id: number;
  x: number;
  y: number;
  z: number;
  row: number;
  col: number;
  source: NodeSourceType;
}

export interface GraphEdge {
  source: number;
  target: number;
  weight: number;
  kind: EdgeSourceType;
}

export interface GraphSnapshot {
  nodes: GraphNode[];
  edges: GraphEdge[];
  nextNodeId: number;
}

export interface BooleanFlags {
  showSafetyZone: boolean;
  thresholdPreview: boolean;
  collisionCheck: boolean;
  autoRecalcWeight: boolean;
  useApiRoute: boolean;
  showNodeLabels: boolean;
}

export interface LayerOptions {
  showMap: boolean;
  mapOpacity: number;
  showEdges: boolean;
  showNodes: boolean;
  nodeRadius: number;
}

export type ToolMode = "select" | "add-node" | "add-edge" | "delete" | "route" | "nearest" | "pan";

export type Selection =
  | { type: "node"; id: number }
  | { type: "edge"; index: number }
  | null;

export interface LoadedMap {
  file: File;
  uploadFile: File;
  name: string;
  format: string;
  width: number;
  height: number;
  gray: Uint8Array;
  canvas: HTMLCanvasElement;
}

export interface CursorInfo {
  row: number;
  col: number;
  x: number;
  y: number;
}

export interface RouteMarker {
  row: number;
  col: number;
  x: number;
  y: number;
}

export interface RouteResult {
  points: Point[];
  distance: number;
  mode: "api" | "local";
}

export interface NearestQueryResult {
  query: RouteMarker;
  nodeId: number | null;
}

export interface ToastItem {
  id: number;
  message: string;
  variant: "info" | "success" | "warn" | "error";
}
