import logging
import random

import networkx as nx
import numpy as np
from scipy.ndimage import distance_transform_edt
from skimage.draw import line as draw_line_indices
from skimage.measure import label as label_connected_components


class NavigationGraphEvaluator:
    """Evaluate waypoint graph quality against an occupancy grid map."""

    def __init__(
        self,
        graph: nx.Graph,
        occupancy_map: np.ndarray,
        resolution: float,
        safety_distance: float,
        occupancy_threshold: int,
    ) -> None:
        """
        Initialize the evaluator.

        Args:
            graph: NetworkX graph whose nodes carry a ``pixel`` attribute ``(y, x)``
                and whose edges carry a ``weight`` attribute.
            occupancy_map: 2-D grayscale occupancy grid where values greater than
                ``occupancy_threshold`` represent free space.
            resolution: Map resolution in meters per pixel.
            safety_distance: Minimum clearance from obstacles in meters.
            occupancy_threshold: Pixel value threshold separating obstacles from free space.
        """
        self._logger = logging.getLogger(self.__class__.__name__)
        if not self._validate_graph(graph, occupancy_map):
            raise ValueError("Graph is out of bounds of the occupancy map")

        self._graph = graph
        self._occupancy_map = occupancy_map
        self._resolution = resolution
        self._safety_distance = safety_distance
        self._occupancy_threshold = occupancy_threshold

        free_space = (self._occupancy_map > self._occupancy_threshold).astype(np.uint8)
        self._distance_map = distance_transform_edt(free_space).astype(np.float32)
        self._inflated_map = (self._distance_map < (self._safety_distance / self._resolution)).astype(np.uint8)

    def _validate_graph(self, graph: nx.Graph, occupancy_map: np.ndarray) -> bool:
        """Check that all graph nodes fall within occupancy map bounds."""
        height, width = occupancy_map.shape
        for _, pixel in graph.nodes(data="pixel"):
            y, x = pixel
            if y < 0 or y >= height or x < 0 or x >= width:
                self._logger.error(
                    "Node (%s, %s) is out of bounds of the occupancy map (shape: %s)",
                    y,
                    x,
                    occupancy_map.shape,
                )
                return False
        return True

    def evaluate_all(self, num_path_samples: int = 1000, print_metrics: bool = False) -> dict[str, dict]:
        """Calculate all evaluation metric categories."""
        metrics = {
            "coverage": self.calculate_coverage_metrics(),
            "graph_structure": self.calculate_graph_metrics(),
            "path_planning": self.calculate_path_metrics(num_path_samples),
            "validation": self.calculate_validation_metrics(),
        }
        if print_metrics:
            self._print_metrics(metrics)
        return metrics

    def calculate_coverage_metrics(self) -> dict[str, float]:
        """Calculate free-space coverage metrics for the graph nodes."""
        self._logger.info("Calculating coverage metrics...")

        free_space_mask = (self._occupancy_map > self._occupancy_threshold).astype(np.uint8)
        if np.sum(free_space_mask) == 0 or len(self._graph) == 0:
            self._logger.warning("No free space or no nodes in graph")
            return {
                "free_space_coverage": 0.0,
                "average_distance_to_node": float("nan"),
                "max_distance_to_node": float("nan"),
                "coverage_efficiency": 0.0,
            }

        # connectivity=2 corresponds to 8-connectivity in 2-D.
        labels, num_regions = label_connected_components(free_space_mask, connectivity=2, return_num=True)

        node_image = np.zeros_like(self._occupancy_map, dtype=np.uint8)
        height, width = node_image.shape
        for _, pixel in self._graph.nodes(data="pixel"):
            y, x = int(pixel[0]), int(pixel[1])
            if 0 <= y < height and 0 <= x < width:
                node_image[y, x] = 255

        dist_transform = distance_transform_edt(255 - node_image).astype(np.float32)

        total_free_pixels = 0
        covered_free_pixels = 0
        all_distances: list[np.ndarray] = []

        for region_label in range(1, num_regions + 1):
            region_mask = labels == region_label
            region_size = int(np.sum(region_mask))
            total_free_pixels += region_size

            if np.any(node_image[region_mask] > 0):
                covered_free_pixels += region_size
                all_distances.append(dist_transform[region_mask])

        overall_coverage = covered_free_pixels / total_free_pixels if total_free_pixels > 0 else 0.0
        if all_distances:
            distances_flat = np.concatenate(all_distances)
            avg_distance = float(np.mean(distances_flat))
            max_distance = float(np.max(distances_flat))
        else:
            avg_distance = float("nan")
            max_distance = float("nan")

        coverage_efficiency = overall_coverage / len(self._graph) if len(self._graph) > 0 else 0.0

        return {
            "free_space_coverage": float(overall_coverage),
            "average_distance_to_node": avg_distance,
            "max_distance_to_node": max_distance,
            "coverage_efficiency": float(coverage_efficiency),
        }

    def calculate_graph_metrics(self) -> dict[str, int | float]:
        """Calculate structural and connectivity metrics for the graph."""
        self._logger.info("Calculating graph structure metrics...")

        if len(self._graph) == 0:
            return {
                "num_nodes": 0,
                "num_edges": 0,
                "average_degree": 0.0,
                "average_edge_length": 0.0,
                "graph_diameter": 0,
                "average_clustering": 0.0,
            }

        degrees = [degree for _, degree in self._graph.degree()]
        edge_weights = [data["weight"] for _, _, data in self._graph.edges(data=True)]

        metrics: dict[str, int | float] = {
            "num_nodes": int(self._graph.number_of_nodes()),
            "num_edges": int(self._graph.number_of_edges()),
            "average_degree": float(np.mean(degrees)),
            "average_edge_length": float(np.mean(edge_weights)) if edge_weights else 0.0,
        }

        try:
            metrics["graph_diameter"] = nx.diameter(self._graph)
        except nx.NetworkXError:
            metrics["graph_diameter"] = float("inf")

        metrics["average_clustering"] = float(nx.average_clustering(self._graph))
        return metrics

    def calculate_path_metrics(self, num_samples: int = 1000) -> dict[str, float]:
        """Calculate path planning quality metrics over randomly sampled node pairs."""
        self._logger.info("Calculating path planning metrics...")

        nodes = list(self._graph.nodes())
        if len(nodes) < 2 or num_samples <= 0:
            return {
                "average_path_length": 0.0,
                "average_path_smoothness": 0.0,
                "path_success_rate": 0.0,
                "average_path_clearance": 0.0,
            }

        num_paths = 0
        path_lengths: list[float] = []
        path_smoothness: list[float] = []
        path_clearances: list[float] = []

        for _ in range(num_samples):
            start, end = random.sample(nodes, 2)
            try:
                path = nx.shortest_path(self._graph, start, end, weight="weight")
            except nx.NetworkXNoPath:
                continue

            num_paths += 1
            length = sum(self._graph[path[i]][path[i + 1]]["weight"] for i in range(len(path) - 1))
            path_lengths.append(float(length))

            pixel_path = [self._graph.nodes[node]["pixel"] for node in path]
            path_smoothness.append(self._calculate_path_smoothness(pixel_path))
            path_clearances.append(self._calculate_path_clearance(pixel_path))

        if num_paths == 0:
            return {
                "average_path_length": 0.0,
                "average_path_smoothness": 0.0,
                "path_success_rate": 0.0,
                "average_path_clearance": 0.0,
            }

        return {
            "average_path_length": float(np.mean(path_lengths)),
            "average_path_smoothness": float(np.mean(path_smoothness)),
            "path_success_rate": float(num_paths / num_samples),
            "average_path_clearance": float(np.mean(path_clearances)),
        }

    def calculate_validation_metrics(self) -> dict[str, bool | int]:
        """Validate graph correctness against the occupancy grid and safety distance."""
        self._logger.info("Calculating validation metrics...")

        if len(self._graph) == 0:
            return {
                "collision_free": True,
                "node_validity": True,
                "connectivity": True,
                "num_subgraphs": 0,
                "edge_length_validity": True,
            }

        node_validity = all(self._is_valid_position(pixel) for _, pixel in self._graph.nodes(data="pixel"))
        collision_free = self._check_all_edges_collision()

        height, width = self._occupancy_map.shape
        max_edge_length = float(np.hypot(height, width))
        edge_length_validity = all(
            0 < data["weight"] <= max_edge_length for _, _, data in self._graph.edges(data=True)
        )

        return {
            "collision_free": collision_free,
            "node_validity": node_validity,
            "connectivity": nx.is_connected(self._graph),
            "num_subgraphs": nx.number_connected_components(self._graph),
            "edge_length_validity": edge_length_validity,
        }

    def _check_all_edges_collision(self) -> bool:
        """Check whether all graph edges avoid the inflated obstacle map."""
        edge_image = np.zeros_like(self._inflated_map, dtype=np.uint8)
        height, width = edge_image.shape

        for n1, n2 in self._graph.edges():
            y1, x1 = self._graph.nodes[n1]["pixel"]
            y2, x2 = self._graph.nodes[n2]["pixel"]
            rr, cc = draw_line_indices(int(y1), int(x1), int(y2), int(x2))
            mask = (rr >= 0) & (rr < height) & (cc >= 0) & (cc < width)
            edge_image[rr[mask], cc[mask]] = 1

        return not bool(np.any((edge_image > 0) & (self._inflated_map > 0)))

    def _calculate_path_smoothness(self, path: list[tuple[int, int]]) -> float:
        """Compute smoothness in [0, 1] from turning angles between consecutive edges."""
        if len(path) < 3:
            return 1.0

        angles: list[float] = []
        for i in range(len(path) - 2):
            p1 = np.asarray(path[i], dtype=np.float64)
            p2 = np.asarray(path[i + 1], dtype=np.float64)
            p3 = np.asarray(path[i + 2], dtype=np.float64)

            v1 = p2 - p1
            v2 = p3 - p2
            denom = np.linalg.norm(v1) * np.linalg.norm(v2)
            if denom == 0.0:
                angles.append(0.0)
                continue

            cos_angle = float(np.clip(np.dot(v1, v2) / denom, -1.0, 1.0))
            angles.append(float(np.arccos(cos_angle)))

        return float(1.0 - np.mean(angles) / np.pi)

    def _calculate_path_clearance(self, path: list[tuple[int, int]]) -> float:
        """Compute average pixel clearance to obstacles along a pixel path."""
        if len(path) < 2:
            return 0.0

        height, width = self._distance_map.shape
        clearances: list[float] = []

        for i in range(len(path) - 1):
            y0, x0 = int(path[i][0]), int(path[i][1])
            y1, x1 = int(path[i + 1][0]), int(path[i + 1][1])
            for y, x in self._bresenham_line(y0, x0, y1, x1):
                if 0 <= y < height and 0 <= x < width:
                    clearances.append(float(self._distance_map[y, x]))

        return float(np.mean(clearances)) if clearances else 0.0

    @staticmethod
    def _bresenham_line(y0: int, x0: int, y1: int, x1: int) -> list[tuple[int, int]]:
        """Generate integer grid coordinates along the segment from (y0, x0) to (y1, x1)."""
        points: list[tuple[int, int]] = []
        dy = abs(y1 - y0)
        dx = abs(x1 - x0)
        sy = 1 if y0 < y1 else -1
        sx = 1 if x0 < x1 else -1
        err = dy - dx

        while True:
            points.append((y0, x0))
            if y0 == y1 and x0 == x1:
                break
            e2 = 2 * err
            if e2 > -dx:
                err -= dx
                y0 += sy
            if e2 < dy:
                err += dy
                x0 += sx

        return points

    def _is_valid_position(self, point: tuple[int, int]) -> bool:
        """Return True if a pixel lies inside the map and outside inflated obstacles."""
        y, x = int(point[0]), int(point[1])
        height, width = self._occupancy_map.shape
        return 0 <= y < height and 0 <= x < width and not bool(self._inflated_map[y, x])

    def _print_metrics(self, metrics: dict[str, dict]) -> None:
        """Print a human-readable summary of all evaluation metrics."""
        print(
            f"""
=== Waypoint Graph Evaluation Summary ===
Coverage Metrics:
  - Free Space Coverage: {metrics['coverage']['free_space_coverage']:.2%}
  - Average Distance to Node: {metrics['coverage']['average_distance_to_node']:.2f} pixels

Graph Structure:
  - Number of Nodes: {metrics['graph_structure']['num_nodes']}
  - Number of Edges: {metrics['graph_structure']['num_edges']}
  - Average Node Degree: {metrics['graph_structure']['average_degree']:.2f}

Path Planning:
  - Path Success Rate: {metrics['path_planning']['path_success_rate']:.2%}
  - Average Path Smoothness: {metrics['path_planning']['average_path_smoothness']:.2f}
  - Average Path Clearance: {metrics['path_planning']['average_path_clearance']:.2f}

Validation:
  - Collision Free: {metrics['validation']['collision_free']}
  - Graph Connected: {metrics['validation']['connectivity']}
  - Number of Subgraphs: {metrics['validation']['num_subgraphs']}
=====================================
"""
        )
