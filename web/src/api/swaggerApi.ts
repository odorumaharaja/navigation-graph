import type {
  CsrGraph,
  HealthResponse,
  Point,
  SampleMapEntry,
  SwaggerGenerateParams,
} from "../types/graph";

/**
 * Strictly typed client for the UNMODIFIED upstream SWAGGER REST API (/v1).
 * In Vite dev/preview mode, requests to "/v1" are proxied to http://localhost:8000
 * (scripts/rest_api.py in the SWAGGER repository) with zero CORS issues.
 */
export class SwaggerRestApiClient {
  private baseUrl: string;

  constructor(baseUrl = "") {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
  }

  setBaseUrl(baseUrl: string): void {
    this.baseUrl = baseUrl.trim().replace(/\/+$/, "");
  }

  getBaseUrl(): string {
    return this.baseUrl;
  }

  get apiRoot(): string {
    return `${this.baseUrl}/v1`;
  }

  get docsUrl(): string {
    return `${this.baseUrl}/v1/docs`;
  }

  private async handleError(response: Response): Promise<never> {
    let detail = `${response.status} ${response.statusText}`;
    try {
      const body = (await response.json()) as { detail?: unknown };
      if (body && body.detail) {
        detail = typeof body.detail === "string" ? body.detail : JSON.stringify(body.detail);
      }
    } catch {
      // ignore non-JSON body
    }
    throw new Error(detail);
  }

  /** GET /v1/health */
  async checkHealth(): Promise<HealthResponse> {
    const res = await fetch(`${this.apiRoot}/health`);
    if (!res.ok) await this.handleError(res);
    return (await res.json()) as HealthResponse;
  }

  /** POST /v1/graph/generate (SWAGGER multipart FormData with full config & algorithm flags) */
  async generateGraph(mapFile: File, params: SwaggerGenerateParams): Promise<CsrGraph> {
    const form = new FormData();
    form.append("map_file", mapFile, mapFile.name);
    form.append("map_id", params.map_id);
    form.append("algorithm", params.algorithm);
    form.append("safety_distance", String(params.safety_distance));
    form.append("resolution", String(params.resolution));
    form.append("occupancy_threshold", String(params.occupancy_threshold));
    form.append("x_offset", String(params.x_offset));
    form.append("y_offset", String(params.y_offset));
    form.append("rotation", String(params.rotation));

    // Generator distance parameters (SWAGGER)
    form.append("skeleton_sample_distance", String(params.skeleton_sample_distance));
    form.append("boundary_inflation_factor", String(params.boundary_inflation_factor));
    form.append("boundary_sample_distance", String(params.boundary_sample_distance));
    form.append("free_space_sampling_threshold", String(params.free_space_sampling_threshold));
    form.append("merge_node_distance", String(params.merge_node_distance));
    form.append("min_subgraph_length", String(params.min_subgraph_length));

    // Algorithm True/False flags (SWAGGER)
    form.append("use_skeleton_graph", String(params.use_skeleton_graph));
    form.append("use_boundary_sampling", String(params.use_boundary_sampling));
    form.append("use_free_space_sampling", String(params.use_free_space_sampling));
    form.append("use_delaunay_shortcuts", String(params.use_delaunay_shortcuts));
    form.append("prune_graph", String(params.prune_graph));

    // GRSM parameters
    form.append("grsm_da", String(params.grsm_da));
    form.append("grsm_db", String(params.grsm_db));
    form.append("grsm_feed_rate", String(params.grsm_feed_rate));
    form.append("grsm_kill_rate", String(params.grsm_kill_rate));
    form.append("grsm_delta_t", String(params.grsm_delta_t));
    form.append("grsm_iterations", String(params.grsm_iterations));
    form.append("grsm_sim_resolution", String(params.grsm_sim_resolution));
    form.append("grsm_spot_threshold", String(params.grsm_spot_threshold));
    form.append("grsm_seed", String(params.grsm_seed));

    // G2VD parameters
    form.append("g2vd_sample_distance", String(params.g2vd_sample_distance));
    form.append("g2vd_min_branch_length", String(params.g2vd_min_branch_length));
    form.append("g2vd_site_separation_px", String(params.g2vd_site_separation_px));
    form.append("g2vd_use_8_connectivity", String(params.g2vd_use_8_connectivity));
    form.append("g2vd_prune_graph", String(params.g2vd_prune_graph));

    const res = await fetch(`${this.apiRoot}/graph/generate`, {
      method: "POST",
      body: form,
    });
    if (!res.ok) await this.handleError(res);
    return (await res.json()) as CsrGraph;
  }

  /** GET /v1/graph?map_id=... */
  async getGraph(mapId: string): Promise<CsrGraph> {
    const res = await fetch(`${this.apiRoot}/graph?map_id=${encodeURIComponent(mapId)}`);
    if (!res.ok) await this.handleError(res);
    return (await res.json()) as CsrGraph;
  }

  /** POST /v1/graph/nearest_nodes?map_id=... */
  async getNearestNodes(mapId: string, points: Point[]): Promise<Array<number | null>> {
    const res = await fetch(`${this.apiRoot}/graph/nearest_nodes?map_id=${encodeURIComponent(mapId)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ points }),
    });
    if (!res.ok) await this.handleError(res);
    return (await res.json()) as Array<number | null>;
  }

  /** POST /v1/graph/route?map_id=... */
  async findRoute(mapId: string, start: Point, goal: Point): Promise<Point[]> {
    const res = await fetch(`${this.apiRoot}/graph/route?map_id=${encodeURIComponent(mapId)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ start, goal }),
    });
    if (!res.ok) await this.handleError(res);
    return (await res.json()) as Point[];
  }

  /** GET /v1/graph/visualize?map_id=... */
  async getVisualizationBlobUrl(mapId: string): Promise<string> {
    const res = await fetch(
      `${this.apiRoot}/graph/visualize?map_id=${encodeURIComponent(mapId)}&_t=${Date.now()}`,
    );
    if (!res.ok) await this.handleError(res);
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  }

  /** Optional Vite dev/preview helper reading ../SWAGGER/maps without touching SWAGGER */
  async listSampleMaps(): Promise<SampleMapEntry[]> {
    try {
      const res = await fetch("/sample-maps");
      if (!res.ok) return [];
      return (await res.json()) as SampleMapEntry[];
    } catch {
      return [];
    }
  }

  async fetchSampleMapFile(filename: string): Promise<File> {
    const res = await fetch(`/sample-maps/${encodeURIComponent(filename)}`);
    if (!res.ok) await this.handleError(res);
    const blob = await res.blob();
    const isPgm = /\.pgm$/i.test(filename);
    return new File([blob], filename, {
      type: isPgm ? "image/x-portable-graymap" : blob.type || "image/png",
    });
  }
}
