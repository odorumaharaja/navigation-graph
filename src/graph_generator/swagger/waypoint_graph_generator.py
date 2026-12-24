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

import logging
from dataclasses import dataclass

import networkx as nx
import numpy as np
import skan
from rtree import index
from scipy.ndimage import distance_transform_edt, maximum_filter
from scipy.spatial import Delaunay, cKDTree
from skimage.measure import approximate_polygon, find_contours
from skimage.morphology import skeletonize

from src.base_graph_generator import (
    _BORDER_PAD,
    BaseNavigationGraphGenerator,
    BaseNavigationGraphGeneratorConfig,
)

# Douglas-Peucker tolerance, in pixels, for reducing a marching-squares obstacle
# outline to the dominant vertices that get sampled as nodes.
_CONTOUR_TOLERANCE = 0.6


@dataclass
class WaypointGraphGeneratorConfig(BaseNavigationGraphGeneratorConfig):
    """Configuration for the SWAGGER waypoint graph generation algorithm.

    All distance parameters are specified in meters and are converted
    to pixel units internally based on the resolution when needed.
    """

    # Graph generation parameters (in meters)
    skeleton_sample_distance: float = 1.5  # Distance between samples along skeleton image
    boundary_inflation_factor: float = 1.5  # Factor to inflate boundaries by safety distance (unitless)
    boundary_sample_distance: float = 2.5  # Distance between samples along contour
    free_space_sampling_threshold: float = 1.5  # Maximum distance from obstacles

    # Graph pruning parameters (in meters)
    merge_node_distance: float = 0.25  # Maximum distance to merge nodes
    min_subgraph_length: float = 0.25  # Minimum total edge length to keep

    # Function flags
    use_skeleton_graph: bool = True
    use_boundary_sampling: bool = True
    use_free_space_sampling: bool = True
    use_delaunay_shortcuts: bool = True
    prune_graph: bool = True

    def validate(self) -> None:
        """Validate configuration parameters after initialization."""
        super().validate()
        distance_params = [
            "skeleton_sample_distance",
            "boundary_sample_distance",
            "free_space_sampling_threshold",
            "merge_node_distance",
            "min_subgraph_length",
        ]
        for name in distance_params:
            value = getattr(self, name)
            if value <= 0:
                raise ValueError(f"Parameter '{name}' must be greater than 0, got {value}")

        if self.boundary_inflation_factor <= 1.0:
            raise ValueError("Parameter 'boundary_inflation_factor' must be greater than 1.0")


class WaypointGraphGenerator(BaseNavigationGraphGenerator):
    """SWAGGER waypoint graph generator built on ``BaseNavigationGraphGenerator``."""

    def __init__(
        self,
        config: WaypointGraphGeneratorConfig | None = None,
        logger_level: int = logging.INFO,
    ) -> None:
        super().__init__(
            config=config if config is not None else WaypointGraphGeneratorConfig(),
            logger_level=logger_level,
        )

    def _build_graph(self, free_map: np.ndarray) -> nx.Graph:
        """Build a pixel-coordinate waypoint graph using the SWAGGER pipeline."""
        if np.all(free_map):
            return self._create_grid_graph(
                free_map.shape,
                grid_sample_distance=self._to_pixels_int(self._config.free_space_sampling_threshold),
            )

        if self._config.use_skeleton_graph:
            graph = self._build_graph_from_skeleton(
                skeleton_sample_distance=self._to_pixels_int(self._config.skeleton_sample_distance)
            )
        else:
            graph = nx.Graph()

        if self._config.use_boundary_sampling:
            self._sample_obstacle_boundaries(
                graph, sample_distance=self._to_pixels_int(self._config.boundary_sample_distance)
            )

        if self._config.use_free_space_sampling:
            self._sample_free_space(
                graph, distance_threshold=self._to_pixels_int(self._config.free_space_sampling_threshold)
            )

        if self._config.use_delaunay_shortcuts:
            self._add_delaunay_shortcuts(graph)

        if self._config.prune_graph:
            self._prune_graph(graph)

        return graph

    def _create_grid_graph(self, shape: tuple[int, int], grid_sample_distance: int) -> nx.Graph:
        """Create a pixel-coordinate grid graph for completely free maps with a border margin."""
        self._logger.info("Creating grid for completely free map with margin...")
        height, width = shape
        margin = self._to_pixels_int(self._safety_distance)

        if height <= 2 * margin or width <= 2 * margin:
            raise ValueError(
                f"Map is too small to create a grid graph (height: {height}, width: {width}, safety_distance:"
                f" {self._safety_distance}, resolution: {self._resolution})"
            )

        step = max(1, min(grid_sample_distance, min(height - 2 * margin, width - 2 * margin) // 2))
        graph = nx.Graph()

        for y in range(margin, height - margin, step):
            for x in range(margin, width - margin, step):
                graph.add_node((y, x))
                if x + step < width - margin:
                    graph.add_edge((y, x), (y, x + step), weight=step, edge_type="grid")
                if y + step < height - margin:
                    graph.add_edge((y, x), (y + step, x), weight=step, edge_type="grid")
                if x + step < width - margin and y + step < height - margin:
                    graph.add_edge((y, x), (y + step, x + step), weight=step * np.sqrt(2), edge_type="grid")

        self._logger.info("Created grid graph with %d nodes and %d edges", len(graph.nodes), len(graph.edges))
        return graph

    def _build_graph_from_skeleton(self, skeleton_sample_distance: int) -> nx.Graph:
        """Generate a graph from the skeleton of the inflated map."""
        self._logger.info("Generating skeleton...")
        skeleton_image = skeletonize(1 - self._inflated_map)

        if skeleton_image.sum() == 0:
            self._logger.warning("No skeleton found in map")
            return nx.Graph()

        self._logger.info("Building graph from skeleton...")
        skeleton = skan.Skeleton(skeleton_image)
        graph = nx.Graph()

        for i in range(skeleton.n_paths):
            branch = skeleton.path_coordinates(i)
            num_segments = max(1, len(branch) // skeleton_sample_distance)
            segment_length = len(branch) // num_segments
            for j in range(num_segments):
                start = branch[j * segment_length]
                end = branch[min((j + 1) * segment_length, len(branch) - 1)]
                if self._check_line_collision(start, end):
                    continue
                dist = np.linalg.norm(end - start)
                graph.add_edge((start[0], start[1]), (end[0], end[1]), weight=dist, edge_type="skeleton")

        self._logger.info("Created skeleton graph with %d nodes and %d edges", len(graph.nodes), len(graph.edges))
        return graph

    def _sample_free_space(self, graph: nx.Graph, distance_threshold: float) -> None:
        """Iteratively add nodes at local maxima of large unexplored free-space regions."""
        distance_map = np.full(self._original_map.shape, np.inf, dtype=np.float64)
        distance_map[self._original_map <= self._occupancy_threshold] = 0

        for row, col in graph.nodes():
            distance_map[row, col] = 0

        idx = index.Index()

        while True:
            distance_map = distance_transform_edt((distance_map > 0).astype(np.uint8)).astype(np.float32)
            large_distance_areas = (distance_map > distance_threshold).astype(np.uint8)

            if not np.any(large_distance_areas):
                break

            dilated = maximum_filter(distance_map, size=3, mode="nearest")
            local_maxima_mask = (distance_map == dilated) & (large_distance_areas > 0)
            local_maxima_coords = np.column_stack(np.where(local_maxima_mask))

            for row, col in local_maxima_coords:
                half_threshold = distance_threshold / 2
                bbox = (col - half_threshold, row - half_threshold, col + half_threshold, row + half_threshold)
                if len(list(idx.intersection(bbox))) == 0:
                    graph.add_node((row, col))
                    idx.insert(len(graph.nodes) - 1, (col, row, col, row))
                    distance_map[row, col] = 0

    def _add_delaunay_shortcuts(self, graph: nx.Graph) -> None:
        """Create collision-free shortcut edges using Delaunay triangulation."""
        self._logger.info("Adding Delaunay shortcuts...")
        nodes = list(graph.nodes())
        if len(nodes) < 3:
            return

        node_coords = np.array(nodes)
        try:
            tri = Delaunay(node_coords)
        except Exception as e:
            self._logger.error("Skipping Delaunay triangulation: %s", e)
            return

        edge_candidates = set()
        for simplex in tri.simplices:
            for i in range(3):
                n1, n2 = tuple(sorted([nodes[simplex[i]], nodes[simplex[(i + 1) % 3]]]))
                if not graph.has_edge(n1, n2):
                    edge_candidates.add((n1, n2))

        for n1, n2 in edge_candidates:
            if not self._check_line_collision(n1, n2):
                dist = np.sqrt((n2[0] - n1[0]) ** 2 + (n2[1] - n1[1]) ** 2)
                graph.add_edge(n1, n2, weight=dist, edge_type="delaunay")

    def _sample_obstacle_boundaries(self, graph: nx.Graph, sample_distance: float = 50) -> None:
        """Sample nodes along inflated obstacle contours and connect consecutive vertices."""
        contours = self._find_obstacle_contours(
            self._config.boundary_inflation_factor * self._safety_distance / self._resolution
        )
        initial_num_nodes = len(graph.nodes())

        for contour in contours:
            contour_nodes = []
            for i in range(len(contour)):
                p1 = contour[i]
                p2 = contour[(i + 1) % len(contour)]

                row_1, col_1 = int(p1[0]), int(p1[1])
                contour_nodes.append((row_1, col_1))
                graph.add_node((row_1, col_1), node_type="boundary")

                segment_length = np.linalg.norm(p2 - p1)
                num_intermediate = int(segment_length / sample_distance)
                intermediate_points = np.linspace(p1, p2, num=num_intermediate, endpoint=False).astype(int).tolist()[1:]
                for row, col in intermediate_points:
                    contour_nodes.append((row, col))
                    graph.add_node((row, col), node_type="boundary")

            self._connect_contour_nodes(contour_nodes, graph)

        self._logger.info("Added %d nodes along obstacle boundaries", len(graph.nodes()) - initial_num_nodes)

    def _find_obstacle_contours(self, boundary_inflation: float) -> list[np.ndarray]:
        """Find contours of inflated obstacles as ``(row, col)`` vertices in map coordinates."""
        filtered_obstacles = (self._dist_transform >= boundary_inflation).astype(np.uint8)
        padded = np.pad(filtered_obstacles, 1, mode="constant", constant_values=0)

        offset = 1.0 + _BORDER_PAD
        max_row, max_col = self._original_map.shape

        contours = []
        for outline in find_contours(padded, 0.5):
            vertices = approximate_polygon(outline, tolerance=_CONTOUR_TOLERANCE) - offset
            if len(vertices) > 1 and np.array_equal(vertices[0], vertices[-1]):
                vertices = vertices[:-1]
            if len(vertices) < 2:
                continue
            np.clip(vertices, 0.0, [max_row - 1, max_col - 1], out=vertices)
            contours.append(vertices)
        return contours

    def _connect_contour_nodes(self, contour_nodes: list[tuple[int, int]], graph: nx.Graph) -> None:
        """Connect consecutive nodes along an obstacle contour."""
        for i in range(len(contour_nodes)):
            n1 = contour_nodes[i]
            n2 = contour_nodes[(i + 1) % len(contour_nodes)]
            if not self._check_line_collision(n1, n2):
                dist = np.sqrt((n1[0] - n2[0]) ** 2 + (n1[1] - n2[1]) ** 2)
                graph.add_edge(n1, n2, weight=dist, edge_type="contour")

    def _prune_graph(self, graph: nx.Graph) -> None:
        """Merge close nodes and remove isolated nodes and small connected components."""
        self._logger.info("Pruning graph...")
        if len(graph.nodes()) > 0:
            self._merge_close_nodes(graph, threshold=self._to_pixels_int(self._config.merge_node_distance))

        graph.remove_nodes_from(list(nx.isolates(graph)))

        for component in list(nx.connected_components(graph)):
            subgraph = graph.subgraph(component)
            total_length = sum(d["weight"] for _, _, d in subgraph.edges(data=True))
            if total_length < self._to_pixels_int(self._config.min_subgraph_length):
                graph.remove_nodes_from(component)

    def _merge_close_nodes(self, graph: nx.Graph, threshold: float) -> None:
        """Merge node pairs within ``threshold`` pixels when all resulting edges are collision-free."""
        while True:
            nodes = list(graph.nodes())
            node_coords = np.array(nodes)
            tree = cKDTree(node_coords)
            pairs = tree.query_pairs(r=threshold)
            if not pairs:
                break

            merged = False
            for n1_idx, n2_idx in pairs:
                n1 = nodes[n1_idx]
                n2 = nodes[n2_idx]
                if not graph.has_node(n2):
                    continue

                neighbors = [n for n in graph.neighbors(n2) if n != n1]
                if neighbors:
                    if any(self._check_line_collision(n1, dst) for dst in neighbors):
                        continue
                    for neighbor in neighbors:
                        dist = np.sqrt((neighbor[0] - n1[0]) ** 2 + (neighbor[1] - n1[1]) ** 2)
                        graph.add_edge(n1, neighbor, weight=dist, edge_type="merge")
                    graph.remove_node(n2)
                    merged = True
                else:
                    graph.remove_node(n2)
                    merged = True

            if not merged:
                break
