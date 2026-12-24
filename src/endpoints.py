import io
import logging
import threading
from typing import Optional

import networkx as nx
import numpy as np
from fastapi import FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from PIL import Image
from pydantic import BaseModel

from src.base_graph_generator import BaseNavigationGraphGenerator
from src.graph_generator import (
    G2VDGraphGenerator,
    G2VDGraphGeneratorConfig,
    GRSMGraphGenerator,
    GRSMGraphGeneratorConfig,
    WaypointGraphGenerator,
    WaypointGraphGeneratorConfig,
)
from src.types import Point
from src.visualization import render_graph_image

logger = logging.getLogger(__name__)


class PointPayload(BaseModel):
    x: float
    y: float
    z: float = 0.0


class NearestNodesRequest(BaseModel):
    points: list[PointPayload]


class RouteRequest(BaseModel):
    start: PointPayload
    goal: PointPayload


class _GraphStore:
    """Thread-safe in-memory store for generated graphs keyed by ``map_id``."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._generators: dict[str, BaseNavigationGraphGenerator] = {}

    def set(self, map_id: str, generator: BaseNavigationGraphGenerator) -> None:
        with self._lock:
            self._generators[map_id] = generator

    def get(self, map_id: str) -> Optional[BaseNavigationGraphGenerator]:
        with self._lock:
            return self._generators.get(map_id)


def _graph_to_csr(graph: nx.Graph) -> dict:
    """Serialize a NetworkX waypoint graph to CSR format expected by the WebUI."""
    node_ids = sorted(graph.nodes())
    id_to_idx = {nid: idx for idx, nid in enumerate(node_ids)}

    nodes: list[dict[str, float]] = []
    offsets: list[int] = [0]
    edges: list[int] = []
    weights: list[float] = []

    for nid in node_ids:
        world = graph.nodes[nid]["world"]
        nodes.append({"x": float(world[0]), "y": float(world[1]), "z": float(world[2])})
        neighbors = sorted(
            ((id_to_idx[nb], float(data["weight"])) for nb, data in graph[nid].items()),
            key=lambda item: item[0],
        )
        for nb_idx, weight in neighbors:
            edges.append(nb_idx)
            weights.append(weight)
        offsets.append(len(edges))

    return {
        "offsets": offsets,
        "edges": edges,
        "weights": weights,
        "nodes": nodes,
    }


def _decode_grayscale_image(data: bytes) -> np.ndarray:
    """Decode uploaded PNG/PGM image bytes into a 2-D uint8 grayscale array."""
    try:
        with Image.open(io.BytesIO(data)) as image:
            image.load()
            if image.mode in ("I;16", "I;16B", "I;16L", "I"):
                arr = np.asarray(image, dtype=np.float32)
                max_val = float(arr.max()) if arr.size > 0 else 0.0
                if max_val > 255.0:
                    arr = np.clip(arr * (255.0 / max_val), 0, 255)
                return arr.astype(np.uint8)
            return np.asarray(image.convert("L"), dtype=np.uint8)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid image file: {exc}") from exc


def _create_v1_app(store: _GraphStore) -> FastAPI:
    v1_app = FastAPI(title="navigation-graph REST API", version="v1")

    @v1_app.get("/health")
    def health() -> dict:
        return {"status": "running", "errors": {}}

    @v1_app.post("/graph/generate")
    async def generate_graph(
        map_file: UploadFile = File(...),
        map_id: str = Form(...),
        algorithm: str = Form("swagger"),
        safety_distance: float = Form(0.3),
        resolution: float = Form(0.05),
        occupancy_threshold: int = Form(127),
        x_offset: float = Form(0.0),
        y_offset: float = Form(0.0),
        rotation: float = Form(0.0),
        # SWAGGER parameters
        skeleton_sample_distance: float = Form(1.5),
        boundary_inflation_factor: float = Form(1.5),
        boundary_sample_distance: float = Form(2.5),
        free_space_sampling_threshold: float = Form(1.5),
        merge_node_distance: float = Form(0.25),
        min_subgraph_length: float = Form(0.25),
        use_skeleton_graph: bool = Form(True),
        use_boundary_sampling: bool = Form(True),
        use_free_space_sampling: bool = Form(True),
        use_delaunay_shortcuts: bool = Form(True),
        prune_graph: bool = Form(True),
        # GRSM parameters
        grsm_da: float = Form(0.14),
        grsm_db: float = Form(0.06),
        grsm_feed_rate: float = Form(0.035),
        grsm_kill_rate: float = Form(0.065),
        grsm_delta_t: float = Form(1.0),
        grsm_iterations: int = Form(2000),
        grsm_sim_resolution: int = Form(200),
        grsm_spot_threshold: float = Form(0.5),
        grsm_seed: int = Form(0),
        # G2VD parameters
        g2vd_sample_distance: float = Form(1.5),
        g2vd_min_branch_length: float = Form(0.5),
        g2vd_site_separation_px: float = Form(2.0),
        g2vd_use_8_connectivity: bool = Form(True),
        g2vd_prune_graph: bool = Form(True),
    ) -> dict:
        content = await map_file.read()
        if not content:
            raise HTTPException(status_code=400, detail="Uploaded map file is empty.")

        occupancy_map = _decode_grayscale_image(content)
        algo = algorithm.strip().lower()

        try:
            if algo == "swagger":
                config = WaypointGraphGeneratorConfig(
                    skeleton_sample_distance=skeleton_sample_distance,
                    boundary_inflation_factor=boundary_inflation_factor,
                    boundary_sample_distance=boundary_sample_distance,
                    free_space_sampling_threshold=free_space_sampling_threshold,
                    merge_node_distance=merge_node_distance,
                    min_subgraph_length=min_subgraph_length,
                    use_skeleton_graph=use_skeleton_graph,
                    use_boundary_sampling=use_boundary_sampling,
                    use_free_space_sampling=use_free_space_sampling,
                    use_delaunay_shortcuts=use_delaunay_shortcuts,
                    prune_graph=prune_graph,
                )
                generator: BaseNavigationGraphGenerator = WaypointGraphGenerator(config=config)
            elif algo == "grsm":
                config = GRSMGraphGeneratorConfig(
                    da=grsm_da,
                    db=grsm_db,
                    feed_rate=grsm_feed_rate,
                    kill_rate=grsm_kill_rate,
                    delta_t=grsm_delta_t,
                    iterations=grsm_iterations,
                    sim_resolution=grsm_sim_resolution,
                    spot_threshold=grsm_spot_threshold,
                    seed=grsm_seed,
                )
                generator = GRSMGraphGenerator(config=config)
            elif algo == "g2vd":
                config = G2VDGraphGeneratorConfig(
                    sample_distance=g2vd_sample_distance,
                    min_branch_length=g2vd_min_branch_length,
                    site_separation_px=g2vd_site_separation_px,
                    use_8_connectivity=g2vd_use_8_connectivity,
                    prune_graph=g2vd_prune_graph,
                )
                generator = G2VDGraphGenerator(config=config)
            else:
                raise ValueError(f"Unknown algorithm '{algorithm}'. Available: g2vd, grsm, swagger")

            graph = generator.build_graph_from_grid_map(
                image=occupancy_map,
                resolution=resolution,
                safety_distance=safety_distance,
                occupancy_threshold=occupancy_threshold,
                x_offset=x_offset,
                y_offset=y_offset,
                rotation=rotation,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except Exception as exc:
            logger.exception("Failed to generate graph for map_id=%s", map_id)
            raise HTTPException(status_code=500, detail=str(exc)) from exc

        store.set(map_id, generator)
        return _graph_to_csr(graph)

    def _require_generator(map_id: str) -> BaseNavigationGraphGenerator:
        generator = store.get(map_id)
        if generator is None or generator.graph is None:
            raise HTTPException(status_code=404, detail=f"No graph found for map_id='{map_id}'")
        return generator

    @v1_app.get("/graph")
    def get_graph(map_id: str = Query(...)) -> dict:
        generator = _require_generator(map_id)
        return _graph_to_csr(generator.graph)

    @v1_app.post("/graph/nearest_nodes")
    def get_nearest_nodes(request: NearestNodesRequest, map_id: str = Query(...)) -> list[Optional[int]]:
        generator = _require_generator(map_id)
        points = [Point(x=p.x, y=p.y, z=p.z) for p in request.points]
        return generator.get_node_ids(points)

    @v1_app.post("/graph/route")
    def find_route(request: RouteRequest, map_id: str = Query(...)) -> list[dict[str, float]]:
        generator = _require_generator(map_id)
        start = Point(x=request.start.x, y=request.start.y, z=request.start.z)
        goal = Point(x=request.goal.x, y=request.goal.y, z=request.goal.z)
        route = generator.find_route(start=start, goal=goal)
        return [{"x": float(p.x), "y": float(p.y), "z": float(p.z)} for p in route]

    @v1_app.get("/graph/visualize")
    def visualize_graph(map_id: str = Query(...)) -> Response:
        generator = _require_generator(map_id)
        canvas = render_graph_image(
            occupancy_map=generator._original_map,
            graph=generator.graph,
            edge_color=generator.config.edge_color,
            node_color=generator.config.node_color,
        )
        buf = io.BytesIO()
        Image.fromarray(np.asarray(canvas, dtype=np.uint8), mode="RGB").save(buf, format="PNG")
        return Response(content=buf.getvalue(), media_type="image/png")

    return v1_app


def get_versioned_app() -> FastAPI:
    """Create the root FastAPI application with the ``/v1`` API mounted."""
    store = _GraphStore()
    app = FastAPI(title="navigation-graph")
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.mount("/v1", _create_v1_app(store))
    return app
