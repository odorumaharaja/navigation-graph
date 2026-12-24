import { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  Download,
  ExternalLink,
  FileCode2,
  FileJson,
  Image as ImageIcon,
  Network,
  Redo2,
  Server,
  Undo2,
} from "lucide-react";

export type ApiConnectionStatus = "checking" | "running" | "warning" | "error";
export type ExportKind = "csr-json" | "graph-json" | "gml" | "png" | "server-vis";

interface TopBarProps {
  apiStatus: ApiConnectionStatus;
  apiBaseUrl: string;
  docsUrl: string;
  canUndo: boolean;
  canRedo: boolean;
  hasGraph: boolean;
  hasServerGraph: boolean;
  onChangeApiBaseUrl: (url: string) => void;
  onUndo: () => void;
  onRedo: () => void;
  onExport: (kind: ExportKind) => void;
}

export function TopBar({
  apiStatus,
  apiBaseUrl,
  docsUrl,
  canUndo,
  canRedo,
  hasGraph,
  hasServerGraph,
  onChangeApiBaseUrl,
  onUndo,
  onRedo,
  onExport,
}: TopBarProps) {
  const [apiPopoverOpen, setApiPopoverOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [draftUrl, setDraftUrl] = useState(apiBaseUrl);

  const apiWrapRef = useRef<HTMLDivElement>(null);
  const exportWrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setDraftUrl(apiBaseUrl);
  }, [apiBaseUrl]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (apiWrapRef.current && !apiWrapRef.current.contains(target)) {
        setApiPopoverOpen(false);
      }
      if (exportWrapRef.current && !exportWrapRef.current.contains(target)) {
        setExportOpen(false);
      }
    };
    document.addEventListener("click", onDocClick);
    return () => document.removeEventListener("click", onDocClick);
  }, []);

  const statusClass =
    apiStatus === "running"
      ? "status-ok"
      : apiStatus === "warning"
        ? "status-warn"
        : apiStatus === "error"
          ? "status-err"
          : "status-checking";

  const statusText =
    apiStatus === "running"
      ? "SWAGGER API 接続済 (v1)"
      : apiStatus === "warning"
        ? "SWAGGER API: warning"
        : apiStatus === "error"
          ? "SWAGGER API 未接続"
          : "API 確認中...";

  return (
    <header className="topbar">
      <div className="topbar-left">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            <Network size={18} />
          </span>
          <span className="brand-title">SWAGGER</span>
          <span className="brand-subtitle">Waypoint Graph Studio (Vite + React + TS)</span>
        </div>

        <div className="api-status-wrap" ref={apiWrapRef}>
          <button
            type="button"
            className={`status-pill ${statusClass}`}
            onClick={() => setApiPopoverOpen((v) => !v)}
            title="SWAGGER REST API 接続状態（クリックで接続先確認・変更）"
          >
            <span className="status-dot" />
            <span>{statusText}</span>
          </button>

          {apiPopoverOpen && (
            <div className="popover">
              <label htmlFor="input-api-base">SWAGGER REST API Base URL</label>
              <div className="popover-row">
                <input
                  id="input-api-base"
                  type="text"
                  value={draftUrl}
                  onChange={(e) => setDraftUrl(e.target.value)}
                  placeholder="空欄 = Vite Proxy (/v1 → localhost:8000)"
                />
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => {
                    onChangeApiBaseUrl(draftUrl);
                    setApiPopoverOpen(false);
                  }}
                >
                  接続
                </button>
              </div>
              <p className="popover-hint">
                通常は空欄のまま使用します。Vite のプロキシ経由で SWAGGER 本体の{" "}
                <code>python scripts/rest_api.py</code> に直接接続します。
              </p>
            </div>
          )}
        </div>
      </div>

      <div className="topbar-actions">
        <div className="btn-group">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={!canUndo}
            onClick={onUndo}
            title="元に戻す (Ctrl+Z)"
          >
            <Undo2 size={14} />
            Undo
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={!canRedo}
            onClick={onRedo}
            title="やり直し (Ctrl+Y)"
          >
            <Redo2 size={14} />
            Redo
          </button>
        </div>

        <div className="dropdown-wrap" ref={exportWrapRef}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={!hasGraph}
            onClick={() => setExportOpen((v) => !v)}
          >
            <Download size={14} />
            エクスポート
            <ChevronDown size={13} />
          </button>
          {exportOpen && (
            <div className="dropdown-menu">
              <button
                type="button"
                onClick={() => {
                  setExportOpen(false);
                  onExport("csr-json");
                }}
              >
                <FileJson size={14} />
                CSR JSON (SWAGGER形式)
              </button>
              <button
                type="button"
                onClick={() => {
                  setExportOpen(false);
                  onExport("graph-json");
                }}
              >
                <FileJson size={14} />
                Graph JSON (編集詳細形式)
              </button>
              <button
                type="button"
                onClick={() => {
                  setExportOpen(false);
                  onExport("gml");
                }}
              >
                <FileCode2 size={14} />
                GML (NetworkX形式)
              </button>
              <button
                type="button"
                onClick={() => {
                  setExportOpen(false);
                  onExport("png");
                }}
              >
                <ImageIcon size={14} />
                PNG (編集後キャンバス画像)
              </button>
              {hasServerGraph && (
                <>
                  <hr />
                  <button
                    type="button"
                    onClick={() => {
                      setExportOpen(false);
                      onExport("server-vis");
                    }}
                  >
                    <Server size={14} />
                    API生成画像 (/v1/graph/visualize)
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        <a href={docsUrl} target="_blank" rel="noopener noreferrer" className="btn btn-ghost btn-sm">
          API Docs
          <ExternalLink size={13} />
        </a>
      </div>
    </header>
  );
}
