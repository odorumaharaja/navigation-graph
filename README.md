# navigation-graph

Navigation Graph Generator with a REST API and interactive WebUI.

## Setup

Install Python dependencies using [uv](https://docs.astral.sh/uv/):

```bash
uv sync
```

## Usage

### Generate a Graph (CLI)

```bash
# Generate a graph
.venv/bin/python scripts/generate_graph.py \
  --map-path maps/carter_warehouse_navigation.png \
  --output-dir graphs

# Evaluate an existing GML graph
.venv/bin/python scripts/evaluate_graph.py \
  --graph-path graphs/graph.gml \
  --map-path maps/carter_warehouse_navigation.png \
  --output-dir graphs \
  --resolution 0.05 \
  --safety-distance 0.3 \
  --occupancy-threshold 127
```

### REST API & WebUI

Start the FastAPI server (`src/endpoints.py` via `scripts/rest_api.py`):

```bash
.venv/bin/python scripts/rest_api.py
```

In another terminal, start the WebUI (see [web/README.md](./web/README.md) for details):

```bash
cd web
npm install
npm run dev
```

Open `http://localhost:5173/` in your browser. Sample maps are served directly from `maps/`.

## Tests

```bash
.venv/bin/python -m unittest discover -s src/tests
```

## License

See [LICENSE](./LICENSE) and [THIRD_PARTY_LICENSES.md](./THIRD_PARTY_LICENSES.md).
