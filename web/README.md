# navigation-graph — Waypoint Graph Studio (Vite + React + TypeScript)

An interactive WebUI for generating, visualizing, and editing waypoint graphs using this repository's built-in FastAPI REST API (`scripts/rest_api.py` backed by `src/endpoints.py`). No external `swagger` package is required.

## Architecture

- **Frontend**: Vite + React + TypeScript + HTML5 Canvas
- **API Integration**: In Vite dev/preview mode, requests to `/v1` are proxied to `http://localhost:8000` (`scripts/rest_api.py`) with zero CORS issues.
  - `GET /v1/health`
  - `POST /v1/graph/generate` (PNG / PGM upload)
  - `GET /v1/graph`
  - `POST /v1/graph/route`
  - `POST /v1/graph/nearest_nodes`
  - `GET /v1/graph/visualize`
- **Sample Maps**: Served read-only from `../maps` at `/sample-maps`.

## Features

- **Map Input**: Drag-and-drop PNG / PGM (P2 ASCII / P5 Binary, 8-bit / 16-bit), automatic ROS `map.yaml` loading, and built-in sample maps from `maps/`.
- **Parameters & Algorithm Flags (`POST /v1/graph/generate`)**:
  - Map & robot settings: `map_id`, `resolution`, `safety_distance`, `occupancy_threshold`, `x_offset`, `y_offset`, `rotation`
  - Generation parameters: `skeleton_sample_distance`, `boundary_inflation_factor`, `boundary_sample_distance`, `free_space_sampling_threshold`, `merge_node_distance`, `min_subgraph_length`
  - Algorithm flags: `use_skeleton_graph`, `use_boundary_sampling`, `use_free_space_sampling`, `use_delaunay_shortcuts`, `prune_graph`
  - Display & editing flags: `show_safety_zone`, `threshold_preview`, `collision_check`, `auto_recalc_weight`, `use_api_route`, `show_node_labels`
- **Node / Edge Visualization & Editing**:
  - `V`: Select, drag, and numerically edit node coordinates
  - `N`: Add node
  - `E`: Connect edge (hold `Shift` for continuous connection; obstacle collision check)
  - `D` / `Delete`: Delete node / edge
  - Split edge (insert midpoint node), Undo / Redo (`Ctrl+Z` / `Ctrl+Y`)
  - `R`: Route planning (REST API `/v1/graph/route` or local A* on the edited graph)
  - `P`: Nearest node lookup (REST API `/v1/graph/nearest_nodes`)
- **Export**: CSR JSON / Graph JSON / GML (NetworkX) / PNG snapshot / API-rendered visualization image

## Getting Started

### 1. Start the REST API server (from repository root)

```bash
.venv/bin/python scripts/rest_api.py
```

### 2. Start the WebUI

```bash
cd web
npm install
npm run dev
```

Open `http://localhost:5173/` in your browser.  
To point to a different API URL: `VITE_SWAGGER_API_URL=http://<host>:<port> npm run dev`.

## Build & Test

```bash
npm run typecheck
npm test
npm run build
```
