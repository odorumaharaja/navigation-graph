import { useState } from "react";
import { Crosshair, GitCommitHorizontal, Plus, RefreshCw, Trash2 } from "lucide-react";
import type {
  GraphEdge,
  GraphNode,
  LayerOptions,
  NearestQueryResult,
  RouteResult,
  Selection,
} from "../types/graph";

interface RightSidebarProps {
  nodes: GraphNode[];
  edges: GraphEdge[];
  selected: Selection;
  layers: LayerOptions;
  routeResult: RouteResult | null;
  nearestResult: NearestQueryResult | null;
  isNodeInCollision: (node: GraphNode) => boolean;
  onLayersChange: (next: LayerOptions) => void;
  onSelect: (sel: Selection, center?: boolean) => void;
  onUpdateNodePixel: (nodeId: number, row: number, col: number) => void;
  onUpdateNodeWorld: (nodeId: number, x: number, y: number) => void;
  onStartEdgeFrom: (nodeId: number) => void;
  onDeleteNode: (nodeId: number) => void;
  onUpdateEdgeWeight: (edgeIndex: number, weight: number) => void;
  onRecalcEdgeWeight: (edgeIndex: number) => void;
  onSplitEdge: (edgeIndex: number) => void;
  onDeleteEdge: (edgeIndex: number) => void;
  onClearRoute: () => void;
}

export function RightSidebar({
  nodes,
  edges,
  selected,
  layers,
  routeResult,
  nearestResult,
  isNodeInCollision,
  onLayersChange,
  onSelect,
  onUpdateNodePixel,
  onUpdateNodeWorld,
  onStartEdgeFrom,
  onDeleteNode,
  onUpdateEdgeWeight,
  onRecalcEdgeWeight,
  onSplitEdge,
  onDeleteEdge,
  onClearRoute,
}: RightSidebarProps) {
  const [jumpId, setJumpId] = useState("");

  const selectedNode =
    selected?.type === "node" ? nodes.find((n) => n.id === selected.id) ?? null : null;
  const selectedEdge =
    selected?.type === "edge" ? edges[selected.index] ?? null : null;

  const incidentEdges = selectedNode
    ? edges
        .map((e, idx) => ({ e, idx }))
        .filter(({ e }) => e.source === selectedNode.id || e.target === selectedNode.id)
    : [];

  const manualNodeCount = nodes.filter((n) => n.source === "manual").length;
  const manualEdgeCount = edges.filter((e) => e.kind === "manual").length;
  const avgDegree = nodes.length > 0 ? ((2 * edges.length) / nodes.length).toFixed(2) : "0.00";

  const handleJump = () => {
    const id = parseInt(jumpId, 10);
    if (!Number.isFinite(id)) return;
    const found = nodes.find((n) => n.id === id);
    if (found) {
      onSelect({ type: "node", id: found.id }, true);
    }
  };

  return (
    <aside className="sidebar sidebar-right">
      <div className="sidebar-scroll">
        {/* Display Layers */}
        <section className="panel-section">
          <div className="section-header">
            <h2>表示レイヤー</h2>
          </div>

          <div className="layer-list">
            <label className="check-row">
              <input
                type="checkbox"
                checked={layers.showMap}
                onChange={(e) => onLayersChange({ ...layers, showMap: e.target.checked })}
              />
              <span>マップ画像</span>
            </label>

            <div className="sub-slider-row">
              <span className="sub-label">不透明度</span>
              <input
                type="range"
                min={10}
                max={100}
                value={Math.round(layers.mapOpacity * 100)}
                onChange={(e) =>
                  onLayersChange({ ...layers, mapOpacity: parseInt(e.target.value, 10) / 100 })
                }
              />
              <span className="mono mini-val">{Math.round(layers.mapOpacity * 100)}%</span>
            </div>

            <label className="check-row">
              <input
                type="checkbox"
                checked={layers.showEdges}
                onChange={(e) => onLayersChange({ ...layers, showEdges: e.target.checked })}
              />
              <span>エッジ表示</span>
            </label>

            <label className="check-row">
              <input
                type="checkbox"
                checked={layers.showNodes}
                onChange={(e) => onLayersChange({ ...layers, showNodes: e.target.checked })}
              />
              <span>ノード表示</span>
            </label>

            <div className="sub-slider-row">
              <span className="sub-label">Node径</span>
              <input
                type="range"
                min={2}
                max={12}
                value={layers.nodeRadius}
                onChange={(e) =>
                  onLayersChange({ ...layers, nodeRadius: parseInt(e.target.value, 10) })
                }
              />
              <span className="mono mini-val">{layers.nodeRadius}px</span>
            </div>
          </div>

          <div className="legend">
            <div className="legend-item">
              <span className="swatch" style={{ background: "#38bdf8" }} />
              SWAGGER生成
            </div>
            <div className="legend-item">
              <span className="swatch" style={{ background: "#34d399" }} />
              手動編集
            </div>
            <div className="legend-item">
              <span className="swatch" style={{ background: "#f59e0b" }} />
              安全帯 / 警告
            </div>
          </div>
        </section>

        {/* Inspector */}
        <section className="panel-section">
          <div className="section-header">
            <h2>インスペクター</h2>
            <span className="badge">
              {selectedNode ? `Node #${selectedNode.id}` : selectedEdge ? "Edge" : "未選択"}
            </span>
          </div>

          {!selectedNode && !selectedEdge && (
            <div>
              <p className="muted-text">
                キャンバス上の Node または Edge をクリックすると詳細表示・編集ができます。
              </p>

              <div className="field-group" style={{ marginTop: 12 }}>
                <label htmlFor="input-jump-node">Node ID で検索・選択</label>
                <div className="inline-row">
                  <input
                    id="input-jump-node"
                    type="number"
                    min={0}
                    placeholder="Node ID"
                    value={jumpId}
                    onChange={(e) => setJumpId(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && handleJump()}
                  />
                  <button type="button" className="btn btn-secondary btn-sm" onClick={handleJump}>
                    選択
                  </button>
                </div>
              </div>

              {nodes.length > 0 && (
                <div className="breakdown-box">
                  <div className="breakdown-row">
                    <span>平均次数 (Avg Deg)</span>
                    <span>{avgDegree}</span>
                  </div>
                  <div className="breakdown-row">
                    <span>手動追加 Node</span>
                    <span>{manualNodeCount}</span>
                  </div>
                  <div className="breakdown-row">
                    <span>手動追加 Edge</span>
                    <span>{manualEdgeCount}</span>
                  </div>
                </div>
              )}
            </div>
          )}

          {selectedNode && (
            <div>
              <div className="inspector-title-row">
                <span className="mono strong">Node #{selectedNode.id}</span>
                {isNodeInCollision(selectedNode) ? (
                  <span className="badge badge-warn">安全帯 / 障害物内</span>
                ) : (
                  <span className="badge badge-ok">{selectedNode.source}</span>
                )}
              </div>

              <div className="grid-2">
                <div className="field-group">
                  <label htmlFor="insp-row">Pixel Row (Y)</label>
                  <input
                    id="insp-row"
                    type="number"
                    step={1}
                    value={selectedNode.row}
                    onChange={(e) => {
                      const r = parseInt(e.target.value, 10);
                      if (Number.isFinite(r)) onUpdateNodePixel(selectedNode.id, r, selectedNode.col);
                    }}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="insp-col">Pixel Col (X)</label>
                  <input
                    id="insp-col"
                    type="number"
                    step={1}
                    value={selectedNode.col}
                    onChange={(e) => {
                      const c = parseInt(e.target.value, 10);
                      if (Number.isFinite(c)) onUpdateNodePixel(selectedNode.id, selectedNode.row, c);
                    }}
                  />
                </div>
              </div>

              <div className="grid-2">
                <div className="field-group">
                  <label htmlFor="insp-wx">
                    World X <span className="unit">m</span>
                  </label>
                  <input
                    id="insp-wx"
                    type="number"
                    step="0.05"
                    value={Number(selectedNode.x.toFixed(3))}
                    onChange={(e) => {
                      const x = parseFloat(e.target.value);
                      if (Number.isFinite(x)) onUpdateNodeWorld(selectedNode.id, x, selectedNode.y);
                    }}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="insp-wy">
                    World Y <span className="unit">m</span>
                  </label>
                  <input
                    id="insp-wy"
                    type="number"
                    step="0.05"
                    value={Number(selectedNode.y.toFixed(3))}
                    onChange={(e) => {
                      const y = parseFloat(e.target.value);
                      if (Number.isFinite(y)) onUpdateNodeWorld(selectedNode.id, selectedNode.x, y);
                    }}
                  />
                </div>
              </div>

              <div className="field-group">
                <label>接続エッジ ({incidentEdges.length})</label>
                <div className="neighbor-list">
                  {incidentEdges.length === 0 ? (
                    <div className="muted-text">接続エッジなし</div>
                  ) : (
                    incidentEdges.map(({ e, idx }) => {
                      const other = e.source === selectedNode.id ? e.target : e.source;
                      return (
                        <div key={`${e.source}-${e.target}`} className="neighbor-chip">
                          <button
                            type="button"
                            className="neighbor-chip-main"
                            onClick={() => onSelect({ type: "node", id: other }, true)}
                          >
                            → #{other} <span className="muted">({e.weight.toFixed(2)}m)</span>
                          </button>
                          <button
                            type="button"
                            className="neighbor-chip-del"
                            title="このエッジを削除"
                            onClick={() => onDeleteEdge(idx)}
                          >
                            ✕
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="inspector-actions">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => onStartEdgeFrom(selectedNode.id)}
                >
                  <Plus size={13} />
                  Edge接続
                </button>
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={() => onDeleteNode(selectedNode.id)}
                >
                  <Trash2 size={13} />
                  Node削除
                </button>
              </div>
            </div>
          )}

          {selectedEdge && selected?.type === "edge" && (
            <div>
              <div className="inspector-title-row">
                <span className="mono strong">
                  Edge #{selectedEdge.source} ↔ #{selectedEdge.target}
                </span>
                <span className="badge badge-info">{selectedEdge.kind}</span>
              </div>

              <div className="inline-row" style={{ marginBottom: 10 }}>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => onSelect({ type: "node", id: selectedEdge.source }, true)}
                >
                  Node #{selectedEdge.source}
                </button>
                <span className="muted">↔</span>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => onSelect({ type: "node", id: selectedEdge.target }, true)}
                >
                  Node #{selectedEdge.target}
                </button>
              </div>

              <div className="field-group">
                <label htmlFor="insp-edge-weight">
                  weight <span className="unit">m</span>
                </label>
                <div className="inline-row">
                  <input
                    id="insp-edge-weight"
                    type="number"
                    step="0.01"
                    min="0.001"
                    value={Number(selectedEdge.weight.toFixed(4))}
                    onChange={(e) => {
                      const w = parseFloat(e.target.value);
                      if (Number.isFinite(w) && w > 0) onUpdateEdgeWeight(selected.index, w);
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => onRecalcEdgeWeight(selected.index)}
                    title="ユークリッド距離を再計算"
                  >
                    <RefreshCw size={13} />
                  </button>
                </div>
              </div>

              <div className="inspector-actions">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => onSplitEdge(selected.index)}
                >
                  <GitCommitHorizontal size={13} />
                  中点挿入
                </button>
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={() => onDeleteEdge(selected.index)}
                >
                  <Trash2 size={13} />
                  Edge削除
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Route & Nearest Node Panel */}
        <section className="panel-section">
          <div className="section-header">
            <h2>経路検索 / 最近傍Node</h2>
            {(routeResult || nearestResult) && (
              <button type="button" className="link-btn" onClick={onClearRoute}>
                クリア
              </button>
            )}
          </div>

          <p className="muted-text">
            <strong>経路検索 (R)</strong>: Start → Goal クリックで経路表示。
            <br />
            <strong>最近傍Node (P)</strong>: クリック地点の最近傍ノードを{" "}
            <code>POST /v1/graph/nearest_nodes</code> で検索。
          </p>

          {routeResult && (
            <div className="route-metrics mono">
              <div>
                検索方式:{" "}
                <strong>{routeResult.mode === "api" ? "SWAGGER API (/v1/graph/route)" : "編集グラフ ローカルA*"}</strong>
              </div>
              <div>
                Waypoints: <strong>{routeResult.points.length}</strong> 点
              </div>
              <div>
                総距離: <strong>{routeResult.distance.toFixed(2)} m</strong>
              </div>
            </div>
          )}

          {nearestResult && (
            <div className="route-metrics mono" style={{ marginTop: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <Crosshair size={13} />
                <span>
                  最近傍 Node:{" "}
                  <strong>
                    {nearestResult.nodeId !== null ? `#${nearestResult.nodeId}` : "なし (障害物/範囲外)"}
                  </strong>
                </span>
              </div>
              <div>
                Query: ({nearestResult.query.x.toFixed(2)}, {nearestResult.query.y.toFixed(2)}) m
              </div>
            </div>
          )}
        </section>
      </div>
    </aside>
  );
}
