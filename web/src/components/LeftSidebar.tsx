import { useRef, useState, type DragEvent } from "react";
import { DownloadCloud, FolderUp, Play, RotateCcw } from "lucide-react";
import type {
  BooleanFlags,
  GraphAlgorithm,
  LoadedMap,
  SampleMapEntry,
  SwaggerGenerateParams,
} from "../types/graph";

interface LeftSidebarProps {
  loadedMap: LoadedMap | null;
  sampleMaps: SampleMapEntry[];
  params: SwaggerGenerateParams;
  flags: BooleanFlags;
  isGenerating: boolean;
  onFilesSelected: (files: FileList | File[]) => void;
  onLoadSample: (filename: string) => void;
  onParamsChange: (next: SwaggerGenerateParams) => void;
  onFlagsChange: (next: BooleanFlags) => void;
  onResetDefaults: () => void;
  onGenerate: () => void;
  onFetchExistingGraph: () => void;
}

const ALGO_FLAG_ITEMS: Array<{
  key:
    | "use_skeleton_graph"
    | "use_boundary_sampling"
    | "use_free_space_sampling"
    | "use_delaunay_shortcuts"
    | "prune_graph";
  label: string;
  desc: string;
}> = [
  {
    key: "use_skeleton_graph",
    label: "use_skeleton_graph",
    desc: "スケルトン軸グラフ生成",
  },
  {
    key: "use_boundary_sampling",
    label: "use_boundary_sampling",
    desc: "障害物境界サンプリング",
  },
  {
    key: "use_free_space_sampling",
    label: "use_free_space_sampling",
    desc: "自由空間サンプリング",
  },
  {
    key: "use_delaunay_shortcuts",
    label: "use_delaunay_shortcuts",
    desc: "Delaunay ショートカット接続",
  },
  {
    key: "prune_graph",
    label: "prune_graph",
    desc: "近接統合・孤立ノード剪定",
  },
];

const UI_FLAG_ITEMS: Array<{
  key: keyof BooleanFlags;
  label: string;
  desc: string;
}> = [
  {
    key: "showSafetyZone",
    label: "show_safety_zone",
    desc: "safety_distance 膨張領域を可視化",
  },
  {
    key: "thresholdPreview",
    label: "threshold_preview",
    desc: "occupancy_threshold 二値化プレビュー",
  },
  {
    key: "collisionCheck",
    label: "collision_check",
    desc: "編集時の障害物/安全帯衝突チェック",
  },
  {
    key: "autoRecalcWeight",
    label: "auto_recalc_weight",
    desc: "Node移動時にEdge距離を自動再計算",
  },
  {
    key: "useApiRoute",
    label: "use_api_route",
    desc: "True: SWAGGER API / False: 編集後ローカルA*",
  },
  {
    key: "showNodeLabels",
    label: "show_node_labels",
    desc: "キャンバス上に Node ID を表示",
  },
];

export function LeftSidebar({
  loadedMap,
  sampleMaps,
  params,
  flags,
  isGenerating,
  onFilesSelected,
  onLoadSample,
  onParamsChange,
  onFlagsChange,
  onResetDefaults,
  onGenerate,
  onFetchExistingGraph,
}: LeftSidebarProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const [selectedSample, setSelectedSample] = useState("");

  const effectiveSample = selectedSample || (sampleMaps[0]?.filename ?? "");

  const updateNum = (field: keyof SwaggerGenerateParams, raw: string) => {
    const val = parseFloat(raw);
    if (!Number.isFinite(val)) return;
    onParamsChange({ ...params, [field]: val });
  };

  const updateThreshold = (raw: string) => {
    const val = Math.max(0, Math.min(255, parseInt(raw, 10) || 0));
    onParamsChange({ ...params, occupancy_threshold: val });
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    if (e.dataTransfer.files.length > 0) {
      onFilesSelected(e.dataTransfer.files);
    }
  };

  return (
    <aside className="sidebar sidebar-left">
      <div className="sidebar-scroll">
        {/* 1. Map Image Input */}
        <section className="panel-section">
          <div className="section-header">
            <h2>1. マップ画像入力</h2>
            <span className="badge">PNG / PGM</span>
          </div>

          <div
            className={`dropzone ${dragOver ? "drag-over" : ""}`}
            role="button"
            tabIndex={0}
            aria-label="マップ画像をドロップまたは選択"
            onClick={() => fileInputRef.current?.click()}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            onDragEnter={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={(e) => {
              e.preventDefault();
              setDragOver(false);
            }}
            onDrop={onDrop}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".png,.pgm,.pbm,.ppm,.yaml,.yml,image/png"
              multiple
              hidden
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  onFilesSelected(e.target.files);
                }
                e.target.value = "";
              }}
            />
            <div className="dropzone-icon">
              <FolderUp size={22} />
            </div>
            <div className="dropzone-title">PNG / PGM をドロップ</div>
            <div className="dropzone-sub">
              またはクリックしてファイル選択
              <br />
              （ROS <code>.yaml</code> 同時読込対応）
            </div>
          </div>

          {loadedMap && (
            <div className="map-info-card">
              <div className="map-info-row">
                <span className="mono truncate" title={loadedMap.name}>
                  {loadedMap.name}
                </span>
                <span className="badge badge-info">{loadedMap.format}</span>
              </div>
              <div className="map-info-meta mono">
                {loadedMap.width} × {loadedMap.height} px (
                {(loadedMap.width * params.resolution).toFixed(1)} ×{" "}
                {(loadedMap.height * params.resolution).toFixed(1)} m)
              </div>
            </div>
          )}

          {sampleMaps.length > 0 && (
            <div className="field-group" style={{ marginTop: 10 }}>
              <label htmlFor="select-sample-map">SWAGGER サンプルマップ</label>
              <div className="inline-row">
                <select
                  id="select-sample-map"
                  value={effectiveSample}
                  onChange={(e) => setSelectedSample(e.target.value)}
                >
                  {sampleMaps.map((s) => (
                    <option key={s.filename} value={s.filename}>
                      {s.filename}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => effectiveSample && onLoadSample(effectiveSample)}
                >
                  読込
                </button>
              </div>
            </div>
          )}

          <div className="field-group" style={{ marginTop: 8 }}>
            <label htmlFor="input-map-id">
              map_id <span className="req">*</span>
            </label>
            <input
              id="input-map-id"
              type="text"
              value={params.map_id}
              onChange={(e) => onParamsChange({ ...params, map_id: e.target.value })}
              placeholder="例: warehouse_map"
            />
          </div>
        </section>

        {/* 2. REST API Parameters */}
        <section className="panel-section">
          <div className="section-header">
            <h2>2. パラメータ設定</h2>
            <button type="button" className="link-btn" onClick={onResetDefaults}>
              <RotateCcw size={11} style={{ verticalAlign: "-1px", marginRight: 3 }} />
              初期化
            </button>
          </div>

          <div className="field-group">
            <label htmlFor="param-algorithm">アルゴリズム</label>
            <select
              id="param-algorithm"
              value={params.algorithm}
              onChange={(e) =>
                onParamsChange({ ...params, algorithm: e.target.value as GraphAlgorithm })
              }
            >
              <option value="swagger">SWAGGER (Skeleton + Boundary + Delaunay)</option>
              <option value="grsm">GRSM (Gray-Scott Reaction-Diffusion + Delaunay)</option>
              <option value="g2vd">G2VD (Grid-based Generalized Voronoi Diagram)</option>
            </select>
          </div>

          <div className="grid-2">
            <div className="field-group">
              <label htmlFor="param-resolution" title="1ピクセルあたりのメートル数 (m/px)">
                resolution <span className="unit">m/px</span>
              </label>
              <input
                id="param-resolution"
                type="number"
                step="0.005"
                min="0.001"
                value={params.resolution}
                onChange={(e) => updateNum("resolution", e.target.value)}
              />
            </div>
            <div className="field-group">
              <label htmlFor="param-safety-distance" title="障害物からの最小安全距離 (m)">
                safety_distance <span className="unit">m</span>
              </label>
              <input
                id="param-safety-distance"
                type="number"
                step="0.05"
                min="0.01"
                value={params.safety_distance}
                onChange={(e) => updateNum("safety_distance", e.target.value)}
              />
            </div>
          </div>

          <div className="field-group">
            <div className="label-row">
              <label htmlFor="param-occ-thresh" title="自由空間とみなす輝度閾値 (0-255)">
                occupancy_threshold
              </label>
              <span className="mono value-pill">{params.occupancy_threshold}</span>
            </div>
            <div className="slider-row">
              <input
                id="param-occ-thresh"
                type="range"
                min={0}
                max={255}
                step={1}
                value={params.occupancy_threshold}
                onChange={(e) => updateThreshold(e.target.value)}
              />
              <input
                type="number"
                min={0}
                max={255}
                step={1}
                className="num-mini"
                value={params.occupancy_threshold}
                onChange={(e) => updateThreshold(e.target.value)}
              />
            </div>
          </div>

          <details className="sub-details">
            <summary>座標変換 (x_offset / y_offset / rotation)</summary>
            <div className="grid-3" style={{ marginTop: 8 }}>
              <div className="field-group">
                <label htmlFor="param-x-offset">
                  x_offset <span className="unit">m</span>
                </label>
                <input
                  id="param-x-offset"
                  type="number"
                  step="0.1"
                  value={params.x_offset}
                  onChange={(e) => updateNum("x_offset", e.target.value)}
                />
              </div>
              <div className="field-group">
                <label htmlFor="param-y-offset">
                  y_offset <span className="unit">m</span>
                </label>
                <input
                  id="param-y-offset"
                  type="number"
                  step="0.1"
                  value={params.y_offset}
                  onChange={(e) => updateNum("y_offset", e.target.value)}
                />
              </div>
              <div className="field-group">
                <label htmlFor="param-rotation">
                  rotation <span className="unit">rad</span>
                </label>
                <input
                  id="param-rotation"
                  type="number"
                  step="0.05"
                  value={params.rotation}
                  onChange={(e) => updateNum("rotation", e.target.value)}
                />
              </div>
            </div>
          </details>
        </section>

        {/* 3. Generator Parameters */}
        {params.algorithm === "swagger" ? (
          <section className="panel-section">
            <div className="section-header">
              <h2>3. 生成パラメータ (SWAGGER)</h2>
              <span className="badge">Config</span>
            </div>

            <div className="grid-2">
              <div className="field-group">
                <label htmlFor="param-skeleton-sample" title="スケルトン上のサンプル間隔 (m)">
                  skeleton_sample <span className="unit">m</span>
                </label>
                <input
                  id="param-skeleton-sample"
                  type="number"
                  step="0.1"
                  min="0.05"
                  value={params.skeleton_sample_distance}
                  onChange={(e) => updateNum("skeleton_sample_distance", e.target.value)}
                />
              </div>
              <div className="field-group">
                <label htmlFor="param-boundary-inflation" title="境界膨張係数 (> 1.0)">
                  boundary_inflation <span className="unit">×</span>
                </label>
                <input
                  id="param-boundary-inflation"
                  type="number"
                  step="0.1"
                  min="1.05"
                  value={params.boundary_inflation_factor}
                  onChange={(e) => updateNum("boundary_inflation_factor", e.target.value)}
                />
              </div>
              <div className="field-group">
                <label htmlFor="param-boundary-sample" title="障害物輪郭上のサンプル間隔 (m)">
                  boundary_sample <span className="unit">m</span>
                </label>
                <input
                  id="param-boundary-sample"
                  type="number"
                  step="0.1"
                  min="0.05"
                  value={params.boundary_sample_distance}
                  onChange={(e) => updateNum("boundary_sample_distance", e.target.value)}
                />
              </div>
              <div className="field-group">
                <label htmlFor="param-free-space" title="自由空間サンプリング閾値 (m)">
                  free_space_thresh <span className="unit">m</span>
                </label>
                <input
                  id="param-free-space"
                  type="number"
                  step="0.1"
                  min="0.05"
                  value={params.free_space_sampling_threshold}
                  onChange={(e) => updateNum("free_space_sampling_threshold", e.target.value)}
                />
              </div>
              <div className="field-group">
                <label htmlFor="param-merge-dist" title="近接ノード統合距離 (m)">
                  merge_node_dist <span className="unit">m</span>
                </label>
                <input
                  id="param-merge-dist"
                  type="number"
                  step="0.05"
                  min="0.01"
                  value={params.merge_node_distance}
                  onChange={(e) => updateNum("merge_node_distance", e.target.value)}
                />
              </div>
              <div className="field-group">
                <label htmlFor="param-min-subgraph" title="保持する最小サブグラフ長 (m)">
                  min_subgraph_len <span className="unit">m</span>
                </label>
                <input
                  id="param-min-subgraph"
                  type="number"
                  step="0.05"
                  min="0.01"
                  value={params.min_subgraph_length}
                  onChange={(e) => updateNum("min_subgraph_length", e.target.value)}
                />
              </div>
            </div>
          </section>
        ) : params.algorithm === "grsm" ? (
          <section className="panel-section">
            <div className="section-header">
              <h2>3. 生成パラメータ (GRSM)</h2>
              <span className="badge">Gray-Scott</span>
            </div>

            <div className="grid-2">
              <div className="field-group">
                <label htmlFor="param-grsm-da">da</label>
                <input
                  id="param-grsm-da"
                  type="number"
                  step="0.01"
                  min="0.001"
                  value={params.grsm_da}
                  onChange={(e) => updateNum("grsm_da", e.target.value)}
                />
              </div>
              <div className="field-group">
                <label htmlFor="param-grsm-db">db</label>
                <input
                  id="param-grsm-db"
                  type="number"
                  step="0.01"
                  min="0.001"
                  value={params.grsm_db}
                  onChange={(e) => updateNum("grsm_db", e.target.value)}
                />
              </div>
              <div className="field-group">
                <label htmlFor="param-grsm-feed">feed_rate (f)</label>
                <input
                  id="param-grsm-feed"
                  type="number"
                  step="0.001"
                  min="0.001"
                  value={params.grsm_feed_rate}
                  onChange={(e) => updateNum("grsm_feed_rate", e.target.value)}
                />
              </div>
              <div className="field-group">
                <label htmlFor="param-grsm-kill">kill_rate (k)</label>
                <input
                  id="param-grsm-kill"
                  type="number"
                  step="0.001"
                  min="0.001"
                  value={params.grsm_kill_rate}
                  onChange={(e) => updateNum("grsm_kill_rate", e.target.value)}
                />
              </div>
              <div className="field-group">
                <label htmlFor="param-grsm-iters">iterations</label>
                <input
                  id="param-grsm-iters"
                  type="number"
                  step="100"
                  min="1"
                  value={params.grsm_iterations}
                  onChange={(e) => updateNum("grsm_iterations", e.target.value)}
                />
              </div>
              <div className="field-group">
                <label htmlFor="param-grsm-sim-res">sim_resolution</label>
                <input
                  id="param-grsm-sim-res"
                  type="number"
                  step="16"
                  min="8"
                  value={params.grsm_sim_resolution}
                  onChange={(e) => updateNum("grsm_sim_resolution", e.target.value)}
                />
              </div>
              <div className="field-group">
                <label htmlFor="param-grsm-thresh">spot_threshold</label>
                <input
                  id="param-grsm-thresh"
                  type="number"
                  step="0.05"
                  min="0.05"
                  max="0.95"
                  value={params.grsm_spot_threshold}
                  onChange={(e) => updateNum("grsm_spot_threshold", e.target.value)}
                />
              </div>
              <div className="field-group">
                <label htmlFor="param-grsm-seed">seed</label>
                <input
                  id="param-grsm-seed"
                  type="number"
                  step="1"
                  value={params.grsm_seed}
                  onChange={(e) => updateNum("grsm_seed", e.target.value)}
                />
              </div>
            </div>
          </section>
        ) : (
          <section className="panel-section">
            <div className="section-header">
              <h2>3. 生成パラメータ (G2VD)</h2>
              <span className="badge">Voronoi</span>
            </div>

            <div className="grid-2">
              <div className="field-group">
                <label htmlFor="param-g2vd-sample" title="Voronoi 稜線上のサンプル間隔 (m)">
                  sample_distance <span className="unit">m</span>
                </label>
                <input
                  id="param-g2vd-sample"
                  type="number"
                  step="0.1"
                  min="0.05"
                  value={params.g2vd_sample_distance}
                  onChange={(e) => updateNum("g2vd_sample_distance", e.target.value)}
                />
              </div>
              <div className="field-group">
                <label htmlFor="param-g2vd-min-branch" title="保持する最小連結成分長 (m)">
                  min_branch_length <span className="unit">m</span>
                </label>
                <input
                  id="param-g2vd-min-branch"
                  type="number"
                  step="0.1"
                  min="0"
                  value={params.g2vd_min_branch_length}
                  onChange={(e) => updateNum("g2vd_min_branch_length", e.target.value)}
                />
              </div>
              <div className="field-group">
                <label htmlFor="param-g2vd-site-sep" title="最近傍障害物サイト間の最小距離 (px)">
                  site_separation_px <span className="unit">px</span>
                </label>
                <input
                  id="param-g2vd-site-sep"
                  type="number"
                  step="0.5"
                  min="0"
                  value={params.g2vd_site_separation_px}
                  onChange={(e) => updateNum("g2vd_site_separation_px", e.target.value)}
                />
              </div>
            </div>

            <div className="toggle-list" style={{ marginTop: 8 }}>
              <label className="toggle-item">
                <div className="toggle-text">
                  <span className="toggle-name mono">use_8_connectivity</span>
                  <span className="toggle-desc">8近傍で Voronoi 境界を検出</span>
                </div>
                <div className="toggle-control">
                  <input
                    type="checkbox"
                    checked={params.g2vd_use_8_connectivity}
                    onChange={(e) =>
                      onParamsChange({ ...params, g2vd_use_8_connectivity: e.target.checked })
                    }
                  />
                  <span className="toggle-pill">
                    {params.g2vd_use_8_connectivity ? "True" : "False"}
                  </span>
                </div>
              </label>
              <label className="toggle-item">
                <div className="toggle-text">
                  <span className="toggle-name mono">prune_graph</span>
                  <span className="toggle-desc">微小な孤立成分を除去</span>
                </div>
                <div className="toggle-control">
                  <input
                    type="checkbox"
                    checked={params.g2vd_prune_graph}
                    onChange={(e) =>
                      onParamsChange({ ...params, g2vd_prune_graph: e.target.checked })
                    }
                  />
                  <span className="toggle-pill">{params.g2vd_prune_graph ? "True" : "False"}</span>
                </div>
              </label>
            </div>
          </section>
        )}

        {/* 4. Algorithm True / False Flags */}
        <section className="panel-section">
          <div className="section-header">
            <h2>4. アルゴリズム設定</h2>
            <span className="badge">True / False</span>
          </div>

          {params.algorithm === "swagger" && (
            <div className="toggle-list">
              {ALGO_FLAG_ITEMS.map((item) => {
                const checked = params[item.key];
                return (
                  <label key={item.key} className="toggle-item">
                    <div className="toggle-text">
                      <span className="toggle-name mono">{item.label}</span>
                      <span className="toggle-desc">{item.desc}</span>
                    </div>
                    <div className="toggle-control">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          onParamsChange({ ...params, [item.key]: e.target.checked })
                        }
                      />
                      <span className="toggle-pill">{checked ? "True" : "False"}</span>
                    </div>
                  </label>
                );
              })}
            </div>
          )}

          <details className="sub-details">
            <summary>表示・編集フラグ (UI True / False)</summary>
            <div className="toggle-list" style={{ marginTop: 8 }}>
              {UI_FLAG_ITEMS.map((item) => {
                const checked = flags[item.key];
                return (
                  <label key={item.key} className="toggle-item">
                    <div className="toggle-text">
                      <span className="toggle-name mono">{item.label}</span>
                      <span className="toggle-desc">{item.desc}</span>
                    </div>
                    <div className="toggle-control">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          onFlagsChange({ ...flags, [item.key]: e.target.checked })
                        }
                      />
                      <span className="toggle-pill">{checked ? "True" : "False"}</span>
                    </div>
                  </label>
                );
              })}
            </div>
          </details>
        </section>
      </div>

      {/* Sticky Footer Actions */}
      <div className="sidebar-footer">
        <button
          type="button"
          className="btn btn-primary btn-block"
          disabled={!loadedMap || isGenerating}
          onClick={onGenerate}
        >
          {isGenerating ? (
            <>
              <span className="spinner" />
              生成中...
            </>
          ) : (
            <>
              <Play size={14} />
              グラフを生成 (/v1/graph/generate)
            </>
          )}
        </button>

        <button
          type="button"
          className="btn btn-secondary btn-sm"
          style={{ width: "100%" }}
          disabled={!loadedMap || !params.map_id.trim() || isGenerating}
          onClick={onFetchExistingGraph}
          title="すでに SWAGGER API に生成済みの map_id のグラフを取得 (GET /v1/graph)"
        >
          <DownloadCloud size={13} />
          APIから既存グラフを取得 (GET /v1/graph)
        </button>
      </div>
    </aside>
  );
}
