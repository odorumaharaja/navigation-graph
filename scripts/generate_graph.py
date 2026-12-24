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
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path

import networkx as nx
import numpy as np
import tyro

_REPO_ROOT = str(Path(__file__).resolve().parent.parent)
if _REPO_ROOT not in sys.path:
    sys.path.insert(0, _REPO_ROOT)

from src.generate_graph import _PerformanceTracker, load_grayscale_map
from src.graph_evaluator import WaypointGraphEvaluator
from src.graph_generator.swagger import (
    WaypointGraphGenerator,
    WaypointGraphGeneratorConfig,
)

CURRENT_FILE_PATH = Path(__file__).resolve()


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


def evaluate_performance(
    generator: WaypointGraphGenerator,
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

    config = WaypointGraphGeneratorConfig()
    generator = WaypointGraphGenerator(config=config)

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
