import { X } from "lucide-react";

interface ServerVisModalProps {
  imageUrl: string | null;
  onClose: () => void;
}

export function ServerVisModal({ imageUrl, onClose }: ServerVisModalProps) {
  if (!imageUrl) return null;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-vis-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-card">
        <div className="modal-header">
          <h3 id="modal-vis-title">SWAGGER API レンダリング画像 (/v1/graph/visualize)</h3>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            <X size={15} />
          </button>
        </div>
        <div className="modal-body">
          <img src={imageUrl} alt="SWAGGER API Visualization" />
        </div>
      </div>
    </div>
  );
}
