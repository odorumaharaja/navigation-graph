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
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

import networkx as nx
import numpy as np
import tyro
from PIL import Image

_REPO_ROOT = str(Path(__file__).resolve().parent.parent)
if _REPO_ROOT not in sys.path:
    sys.path.insert(0, _REPO_ROOT)

from src.graph_evaluator import NavigationGraphEvaluator


def load_grayscale_map(map_path: str) -> np.ndarray:
    """Load an occupancy grid map image as a 2-D uint8 grayscale array."""
    if not os.path.exists(map_path):
        raise FileNotFoundError(f"Could not load map file: {map_path}")
    with Image.open(map_path) as image:
        image.load()
        return np.asarray(image.convert("L"), dtype=np.uint8)


@dataclass
class Args:
    # Path to the input graph file in GML format
    graph_path: str
    # Path to the occupancy grid map image
    map_path: str
    # Directory to save evaluation results
    output_dir: str
    # Map resolution in meters per pixel
    resolution: float
    # Robot radius in meters for collision checking
    safety_distance: float
    # Threshold value to determine free vs occupied space in occupancy map
    occupancy_threshold: int
    # X translation offset in meters
    x_offset: float = 0.0
    # Y translation offset in meters
    y_offset: float = 0.0
    # Rotation in radians
    rotation: float = 0.0
    # Optional algorithm label recorded in evaluation_metrics.json (swagger, grsm, or g2vd)
    algorithm: Literal["swagger", "grsm", "g2vd"] | None = None


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(levelname)s - %(name)s - %(message)s")
    args = tyro.cli(Args)
    nx_graph = nx.read_gml(args.graph_path)

    occupancy_map = load_grayscale_map(args.map_path)
    evaluator = NavigationGraphEvaluator(
        graph=nx_graph,
        occupancy_map=occupancy_map,
        resolution=args.resolution,
        safety_distance=args.safety_distance,
        occupancy_threshold=args.occupancy_threshold,
    )
    results = evaluator.evaluate_all(print_metrics=True)
    if args.algorithm is not None:
        results["algorithm"] = args.algorithm
    os.makedirs(args.output_dir, exist_ok=True)
    with open(os.path.join(args.output_dir, "evaluation_metrics.json"), "w") as f:
        json.dump(results, f, indent=2)


if __name__ == "__main__":
    main()
