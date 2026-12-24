# SPDX-FileCopyrightText: Copyright (c) 2025 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
# SPDX-License-Identifier: Apache-2.0
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
# http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.

import json
import logging
import os
import sys
import time
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path

import networkx as nx
import numpy as np
import psutil
import tyro
from PIL import Image

_REPO_ROOT = str(Path(__file__).resolve().parent.parent)
if _REPO_ROOT not in sys.path:
    sys.path.insert(0, _REPO_ROOT)

from typing import Literal

from src.base_graph_generator import BaseNavigationGraphGenerator
from src.graph_evaluator import NavigationGraphEvaluator
from src.graph_generator import create_generator
from src.types import Point

CURRENT_FILE_PATH = Path(__file__).resolve()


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

    def evaluate_queries(self, generator: BaseNavigationGraphGenerator, num_queries: int) -> dict[str, float]:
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


def load_grayscale_map(map_path: str) -> np.ndarray:
    """Load an occupancy grid map image as a 2-D uint8 grayscale array."""
    if not os.path.exists(map_path):
        raise FileNotFoundError(f"Could not load map file: {map_path}")
    with Image.open(map_path) as image:
        image.load()
        return np.asarray(image.convert("L"), dtype=np.uint8)


@dataclass
class GraphEvalConfig:
    active: bool = False
    num_path_samples: int = 1000  # Number of random paths to sample for evaluation


@dataclass
class PerformanceEvalConfig:
    active: bool = False
    num_query_samples: int = 100  # Number of random queries for performance evaluation


@dataclass
class Args:
    # Graph generation algorithm
    algorithm: Literal["swagger", "grsm", "g2vd"] = "swagger"
    # Graph generation parameters
    map_path: str = os.path.join(
        CURRENT_FILE_PATH.parent, "../maps/carter_warehouse_navigation.png"
    )  # Path to occupancy grid map image
    resolution: float = 0.05  # Map resolution in meters per pixel
    safety_distance: float = 0.3  # Robot radius in meters
    occupancy_threshold: int = 127  # Occupancy threshold for free space
    x_offset: float = 0.0  # X translation offset in meters
    y_offset: float = 0.0  # Y translation offset in meters
    rotation: float = 0.0  # Rotation in radians
    output_dir: str = "graphs"  # Directory to save output files

    # Graph evaluation settings
    graph_eval: GraphEvalConfig = field(default_factory=GraphEvalConfig)

    # Performance evaluation settings
    perf_eval: PerformanceEvalConfig = field(default_factory=PerformanceEvalConfig)


def evaluate_graph(
    graph: nx.Graph,
    occupancy_map: np.ndarray,
    occupancy_threshold: int,
    resolution: float,
    safety_distance: float,
    num_path_samples: int,
    output_dir: str,
    logger: logging.Logger,
):
    logger.info("Evaluating generated waypoint graph...")
    evaluator = NavigationGraphEvaluator(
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


def evaluate_performance(
    generator: BaseNavigationGraphGenerator,
    perf_evaluator: _PerformanceTracker,
    num_query_samples: int,
    output_dir: str,
    logger: logging.Logger,
):
    """Evaluate and report performance metrics."""
    logger.info("Evaluating performance metrics...")

    query_metrics = perf_evaluator.evaluate_queries(generator=generator, num_queries=num_query_samples)
    performance_metrics = perf_evaluator.build_metrics(query_metrics)

    output_path = os.path.join(output_dir, "performance_metrics.json")
    with open(output_path, "w") as f:
        json.dump(performance_metrics, f, indent=2)

    logger.info("Performance metrics saved to %s", output_path)

    print(
        f"""
=== Performance Evaluation Summary ===
Total Execution Time: {performance_metrics['total_time']:.2f} seconds
Peak Memory Usage: {performance_metrics['peak_memory_mb']:.2f} MB

Component Breakdown:
{chr(10).join([f"  - {name}: {duration:.2f} seconds" for name, duration in performance_metrics['component_breakdown'].items()])}

Query Performance:
  - Average Query Time: {query_metrics['average_query_time']:.6f} seconds
  - Max Query Time: {query_metrics['max_query_time']:.6f} seconds
  - Min Query Time: {query_metrics['min_query_time']:.6f} seconds
  - Total Query Time: {query_metrics['total_query_time']:.6f} seconds
=====================================
"""
    )


@contextmanager
def track_performance(perf_evaluator: _PerformanceTracker | None, label: str):
    if perf_evaluator:
        perf_evaluator.start(label)
    try:
        yield
    finally:
        if perf_evaluator:
            perf_evaluator.stop(label)


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(levelname)s - %(name)s - %(message)s")
    args = tyro.cli(Args)
    logger = logging.getLogger("generate_graph")
    logger.info("Using algorithm: %s", args.algorithm)

    generator = create_generator(args.algorithm)

    perf_evaluator = _PerformanceTracker() if args.perf_eval.active else None

    with track_performance(perf_evaluator, "total"):
        logger.info("Loading map from %s", args.map_path)
        with track_performance(perf_evaluator, "load_map"):
            occupancy_grid = load_grayscale_map(args.map_path)
            logger.info("Loaded map with shape: %s", occupancy_grid.shape)

        resolution = args.resolution
        safety_distance = args.safety_distance
        output_dir = args.output_dir
        os.makedirs(output_dir, exist_ok=True)

        with track_performance(perf_evaluator, "build_graph"):
            graph = generator.build_graph_from_grid_map(
                image=occupancy_grid,
                resolution=resolution,
                safety_distance=safety_distance,
                occupancy_threshold=args.occupancy_threshold,
                x_offset=args.x_offset,
                y_offset=args.y_offset,
                rotation=args.rotation,
            )

        logger.info("Saving graph to %s/graph.gml", output_dir)
        with track_performance(perf_evaluator, "save_graph"):
            nx.write_gml(graph, os.path.join(output_dir, "graph.gml"))

        with track_performance(perf_evaluator, "visualize_graph"):
            generator.visualize_graph(output_dir=output_dir)

        if args.graph_eval.active:
            with track_performance(perf_evaluator, "evaluate_graph"):
                evaluate_graph(
                    graph=generator.graph,
                    occupancy_map=occupancy_grid,
                    occupancy_threshold=args.occupancy_threshold,
                    resolution=resolution,
                    safety_distance=safety_distance,
                    num_path_samples=args.graph_eval.num_path_samples,
                    output_dir=output_dir,
                    logger=logger,
                )

    if args.perf_eval.active and perf_evaluator is not None:
        evaluate_performance(
            generator=generator,
            perf_evaluator=perf_evaluator,
            num_query_samples=args.perf_eval.num_query_samples,
            output_dir=output_dir,
            logger=logger,
        )


if __name__ == "__main__":
    main()
