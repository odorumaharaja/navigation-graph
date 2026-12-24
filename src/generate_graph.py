import json
import logging
import os
import time
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path

import networkx as nx
import numpy as np
import psutil
import tyro
from PIL import Image

from src.base_graph_generator import (
    BaseWaypointGraphGenerator,
    BaseWaypointGraphGeneratorConfig,
)
from src.graph_generator.swagger import (
    WaypointGraphGenerator,
    WaypointGraphGeneratorConfig,
)
from src.types import Point

CURRENT_FILE_PATH = Path(__file__).resolve()

GENERATORS: dict[str, tuple[type[BaseWaypointGraphGenerator], type[BaseWaypointGraphGeneratorConfig]]] = {
    "swagger": (WaypointGraphGenerator, WaypointGraphGeneratorConfig),
}


@dataclass
class GraphEvalConfig:
    active: bool = False
    num_path_samples: int = 1000


@dataclass
class PerformanceEvalConfig:
    active: bool = False
    num_query_samples: int = 100


@dataclass
class Args:
    algorithm: str = "swagger"
    map_path: str = str(CURRENT_FILE_PATH.parent.parent / "maps" / "carter_warehouse_navigation.png")
    resolution: float = 0.05
    safety_distance: float = 0.3
    occupancy_threshold: int = 127
    x_offset: float = 0.0
    y_offset: float = 0.0
    rotation: float = 0.0
    output_dir: str = "graphs"
    graph_eval: GraphEvalConfig = field(default_factory=GraphEvalConfig)
    perf_eval: PerformanceEvalConfig = field(default_factory=PerformanceEvalConfig)


class _PerformanceTracker:
    """Minimal timing and RSS memory tracker."""

    def __init__(self) -> None:
        self._process = psutil.Process()
        self._initial_memory_mb = self._process.memory_info().rss / (1024 * 1024)
        self._peak_memory_mb = self._initial_memory_mb
        self._timings: dict[str, dict[str, float]] = {}

    def _update_peak_memory(self) -> None:
        current_mb = self._process.memory_info().rss / (1024 * 1024)
        if current_mb > self._peak_memory_mb:
            self._peak_memory_mb = current_mb

    def start(self, label: str) -> None:
        self._update_peak_memory()
        self._timings[label] = {"start": time.perf_counter()}

    def stop(self, label: str) -> float:
        if label not in self._timings:
            return 0.0
        self._update_peak_memory()
        duration = time.perf_counter() - self._timings[label]["start"]
        self._timings[label]["duration"] = duration
        return duration

    def evaluate_queries(self, generator: BaseWaypointGraphGenerator, num_queries: int) -> dict[str, float]:
        height, width = generator._original_map.shape
        rng = np.random.default_rng()
        points = [
            Point(
                x=float(rng.uniform(0.0, width * generator._resolution)),
                y=float(rng.uniform(0.0, height * generator._resolution)),
                z=0.0,
            )
            for _ in range(num_queries)
        ]

        query_times = []
        self.start("queries")
        for point in points:
            t0 = time.perf_counter()
            generator.get_node_ids([point])
            query_times.append(time.perf_counter() - t0)
        self.stop("queries")

        return {
            "average_query_time": float(np.mean(query_times)),
            "max_query_time": float(np.max(query_times)),
            "min_query_time": float(np.min(query_times)),
            "total_query_time": float(np.sum(query_times)),
        }

    def build_metrics(self, query_metrics: dict[str, float]) -> dict:
        self._update_peak_memory()
        breakdown = {
            name: timing["duration"]
            for name, timing in self._timings.items()
            if "duration" in timing and name != "total"
        }
        return {
            "total_time": self._timings.get("total", {}).get("duration", 0.0),
            "peak_memory_mb": self._peak_memory_mb - self._initial_memory_mb,
            "component_breakdown": breakdown,
            "query_performance": query_metrics,
        }


@contextmanager
def _track(tracker: _PerformanceTracker | None, label: str):
    if tracker is not None:
        tracker.start(label)
    try:
        yield
    finally:
        if tracker is not None:
            tracker.stop(label)


def load_grayscale_map(map_path: str) -> np.ndarray:
    """Load an occupancy grid map image as a 2-D uint8 grayscale array."""
    if not os.path.exists(map_path):
        raise FileNotFoundError(f"Could not load map file: {map_path}")
    with Image.open(map_path) as image:
        image.load()
        return np.asarray(image.convert("L"), dtype=np.uint8)


def create_generator(algorithm: str) -> BaseWaypointGraphGenerator:
    """Instantiate a registered graph generator by algorithm name."""
    if algorithm not in GENERATORS:
        available = ", ".join(sorted(GENERATORS))
        raise ValueError(f"Unknown algorithm '{algorithm}'. Available: {available}")
    generator_cls, config_cls = GENERATORS[algorithm]
    return generator_cls(config=config_cls())


def evaluate_graph(
    graph: nx.Graph,
    occupancy_map: np.ndarray,
    occupancy_threshold: int,
    resolution: float,
    safety_distance: float,
    num_path_samples: int,
    output_dir: str,
    logger: logging.Logger,
) -> dict:
    from src.graph_evaluator import WaypointGraphEvaluator

    logger.info("Evaluating generated waypoint graph...")
    evaluator = WaypointGraphEvaluator(
        graph=graph,
        occupancy_map=occupancy_map,
        occupancy_threshold=occupancy_threshold,
        resolution=resolution,
        safety_distance=safety_distance,
    )
    metrics = evaluator.evaluate_all(num_path_samples=num_path_samples, print_metrics=True)
    output_path = os.path.join(output_dir, "evaluation_metrics.json")
    with open(output_path, "w") as f:
        json.dump(metrics, f, indent=2)
    logger.info("Evaluation metrics saved to %s", output_path)
    return metrics


def run(args: Args) -> BaseWaypointGraphGenerator:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(levelname)s - %(name)s - %(message)s")
    logger = logging.getLogger("generate_graph")

    generator = create_generator(args.algorithm)
    tracker = _PerformanceTracker() if args.perf_eval.active else None

    os.makedirs(args.output_dir, exist_ok=True)

    with _track(tracker, "total"):
        with _track(tracker, "load_map"):
            logger.info("Loading map from %s", args.map_path)
            occupancy_grid = load_grayscale_map(args.map_path)
            logger.info("Loaded map with shape: %s", occupancy_grid.shape)

        with _track(tracker, "build_graph"):
            graph = generator.build_graph_from_grid_map(
                image=occupancy_grid,
                resolution=args.resolution,
                safety_distance=args.safety_distance,
                occupancy_threshold=args.occupancy_threshold,
                x_offset=args.x_offset,
                y_offset=args.y_offset,
                rotation=args.rotation,
            )

        gml_path = os.path.join(args.output_dir, "graph.gml")
        with _track(tracker, "save_graph"):
            logger.info("Saving graph to %s", gml_path)
            nx.write_gml(graph, gml_path)

        with _track(tracker, "visualize_graph"):
            generator.visualize_graph(output_dir=args.output_dir)

        if args.graph_eval.active:
            with _track(tracker, "evaluate_graph"):
                evaluate_graph(
                    graph=generator.graph,
                    occupancy_map=occupancy_grid,
                    occupancy_threshold=args.occupancy_threshold,
                    resolution=args.resolution,
                    safety_distance=args.safety_distance,
                    num_path_samples=args.graph_eval.num_path_samples,
                    output_dir=args.output_dir,
                    logger=logger,
                )

    if tracker is not None:
        query_metrics = tracker.evaluate_queries(generator=generator, num_queries=args.perf_eval.num_query_samples)
        perf_metrics = tracker.build_metrics(query_metrics)
        perf_path = os.path.join(args.output_dir, "performance_metrics.json")
        with open(perf_path, "w") as f:
            json.dump(perf_metrics, f, indent=2)
        logger.info("Performance metrics saved to %s", perf_path)

    return generator


def main() -> None:
    run(tyro.cli(Args))


if __name__ == "__main__":
    main()
