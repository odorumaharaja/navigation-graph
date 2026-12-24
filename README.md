# navigation-graph

Navigation Graph Generator

## Setup

Using [uv](https://docs.astral.sh/uv/):

```bash
uv sync
```

## Usage

```bash
.venv/bin/python -m src.generate_graph \
  --algorithm swagger \
  --map-path maps/carter_warehouse_navigation.png \
  --output-dir graphs \
  --perf-eval.active
```

## Tests

```bash
.venv/bin/python -m unittest discover -s src/tests
```

## License

See [LICENSE](./LICENSE) and [THIRD_PARTY_LICENSES.md](./THIRD_PARTY_LICENSES.md).
