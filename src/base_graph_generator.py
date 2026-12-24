import logging
import os
from abc import ABC, abstractmethod
from collections import deque
from dataclasses import dataclass, field
from math import ceil
from typing import Optional

import networkx as nx
import numpy as np
from scipy.ndimage import distance_transform_edt

from .geometry import MapTransform
from .types import Color, Point
from .visualization import render_graph_image, save_graph_image

_OBSTACLE_LABEL = -2
_UNVISITED_LABEL = -1
_BORDER_PAD = 1
_CARDINAL_DIRS = ((-1, 0), (1, 0), (0, -1), (0, 1))


@dataclass
class BaseNavigationGraphGeneratorConfig:
    """Base configuration shared across waypoint graph generation algorithms.

    Subclasses should define algorithm-specific fields and override
    :meth:`validate` (calling ``super().validate()``) to check them.
    """

    edge_color: Color = field(default_factory=lambda: Color(r=255, g=0, b=0))
    node_color: Color = field(default_factory=lambda: Color(r=0, g=0, b=255))

    def __post_init__(self) -> None:
        self.validate()

    def validate(self) -> None:
        if not isinstance(self.edge_color, Color):
            raise TypeError(f"edge_color must be a Color, got {type(self.edge_color).__name__}")
        if not isinstance(self.node_color, Color):
            raise TypeError(f"node_color must be a Color, got {type(self.node_color).__name__}")


class BaseNavigationGraphGenerator(ABC):
    """Abstract base class for occupancy-grid waypoint graph generators.

    Handles map inflation, pixel/world coordinate conversion, line-of-sight
    collision checking, obstacle-aware nearest-node lookup, A* routing, and
    visualization. Subclasses only need to implement :meth:`_build_graph`.
    """

    def __init__(
        self,
        config: BaseNavigationGraphGeneratorConfig | None = None,
        logger_level: int = logging.INFO,
    ) -> None:
        self._config: BaseNavigationGraphGeneratorConfig = (
            config if config is not None else BaseNavigationGraphGeneratorConfig()
        )
        self._graph: nx.Graph | None = None
        self._original_map: np.ndarray | None = None
        self._inflated_map: np.ndarray | None = None
        self._dist_transform: np.ndarray | None = None
        self._node_map: np.ndarray | None = None
        self._transform: MapTransform | None = None
        self._resolution: float | None = None
        self._safety_distance: float | None = None
        self._occupancy_threshold: int = 127
        self._logger = logging.getLogger(self.__class__.__name__)
        self._logger.setLevel(logger_level)

    @property
    def graph(self) -> nx.Graph | None:
        return self._graph

    @property
    def config(self) -> BaseNavigationGraphGeneratorConfig:
        return self._config

    @abstractmethod
    def _build_graph(self, free_map: np.ndarray) -> nx.Graph:
        """Build a graph in pixel coordinates.

        Args:
            free_map: Binary ``uint8`` grid where ``1`` is free and ``0`` is
                occupied before safety-margin inflation. The inflated obstacle
                mask (``1`` = blocked, ``0`` = traversable) is stored at
                ``self._inflated_map``.

        Returns:
            ``networkx.Graph`` whose nodes are ``(row, col)`` pixel tuples and
            whose edges have a numeric ``weight`` attribute in pixels.
        """

    def build_graph_from_grid_map(
        self,
        image: np.ndarray,
        resolution: float,
        safety_distance: float,
        occupancy_threshold: int = 127,
        x_offset: float = 0.0,
        y_offset: float = 0.0,
        rotation: float = 0.0,
    ) -> nx.Graph:
        """Build a waypoint graph in world coordinates from an occupancy grid."""
        if resolution <= 0.0:
            raise ValueError(f"resolution must be positive, got {resolution}")
        if safety_distance < 0.0:
            raise ValueError(f"safety_distance must be non-negative, got {safety_distance}")

        self._logger.info("Building waypoint graph from grid map")
        self._original_map = np.array(image, copy=True)
        self._resolution = resolution
        self._safety_distance = safety_distance
        self._occupancy_threshold = occupancy_threshold
        self._transform = MapTransform.from_map(
            image_height=self._original_map.shape[0],
            resolution=resolution,
            x_offset=x_offset,
            y_offset=y_offset,
            rotation=rotation,
        )
        self._node_map = None

        free_map = (self._original_map > self._occupancy_threshold).astype(np.uint8)
        self._compute_inflated_map(free_map)

        pixel_graph = self._build_graph(free_map)
        world_graph = self._convert_to_world_graph(pixel_graph)

        self._graph = world_graph
        self._build_nearest_node_map(self._graph)
        self._logger.info(
            "Built graph with %d nodes and %d edges",
            self._graph.number_of_nodes(),
            self._graph.number_of_edges(),
        )
        return self._graph

    def _compute_inflated_map(self, free_map: np.ndarray) -> None:
        """Inflate obstacles and map borders by ``safety_distance``."""
        if np.all(free_map):
            self._dist_transform = None
            inflated = np.zeros_like(free_map, dtype=np.uint8)
            margin = self._to_pixels_int(self._safety_distance) if self._safety_distance > 0 else 0
            if margin > 0:
                inflated[:margin, :] = 1
                inflated[-margin:, :] = 1
                inflated[:, :margin] = 1
                inflated[:, -margin:] = 1
            self._inflated_map = inflated
            return

        padded = np.pad(free_map, _BORDER_PAD, mode="constant", constant_values=0)
        edt = distance_transform_edt(padded).astype(np.float32)
        self._dist_transform = edt
        threshold_px = self._safety_distance / self._resolution
        inflated_padded = (edt < threshold_px).astype(np.uint8)
        self._inflated_map = inflated_padded[_BORDER_PAD:-_BORDER_PAD, _BORDER_PAD:-_BORDER_PAD]

    def _convert_to_world_graph(self, pixel_graph: nx.Graph) -> nx.Graph:
        """Relabel nodes to integers and attach ``world`` and ``pixel`` attributes."""
        world_graph = nx.Graph()
        mapping: dict[tuple[int, int], int] = {}

        for node_id, (node_key, attrs) in enumerate(pixel_graph.nodes(data=True)):
            row, col = int(node_key[0]), int(node_key[1])
            wp = self.pixel_to_world(row, col)
            node_attrs = dict(attrs)
            node_attrs["world"] = (wp.x, wp.y, wp.z)
            node_attrs["pixel"] = (row, col)
            world_graph.add_node(node_id, **node_attrs)
            mapping[node_key] = node_id

        for src, dst, attrs in pixel_graph.edges(data=True):
            edge_attrs = dict(attrs)
            edge_attrs["weight"] = float(edge_attrs["weight"]) * self._resolution
            world_graph.add_edge(mapping[src], mapping[dst], **edge_attrs)

        return world_graph

    def _build_nearest_node_map(self, graph: nx.Graph) -> None:
        """Assign each traversable pixel to the nearest reachable node via BFS."""
        height, width = self._original_map.shape
        node_map = np.full((height, width), _UNVISITED_LABEL, dtype=np.int32)
        node_map[self._inflated_map.astype(bool)] = _OBSTACLE_LABEL

        if graph.number_of_nodes() == 0:
            self._node_map = node_map
            return

        queue: deque[tuple[int, int]] = deque()
        for node_id, pixel in graph.nodes(data="pixel"):
            row, col = int(pixel[0]), int(pixel[1])
            if self._is_valid_point(row, col) and node_map[row, col] == _UNVISITED_LABEL:
                node_map[row, col] = int(node_id)
                queue.append((row, col))

        while queue:
            row, col = queue.popleft()
            label = node_map[row, col]
            for dr, dc in _CARDINAL_DIRS:
                nr, nc = row + dr, col + dc
                if 0 <= nr < height and 0 <= nc < width and node_map[nr, nc] == _UNVISITED_LABEL:
                    node_map[nr, nc] = label
                    queue.append((nr, nc))

        self._node_map = node_map

    def get_node_ids(self, points: list[Point]) -> list[Optional[int]]:
        """Look up the nearest graph node ID for each world-space query point."""
        if self._graph is None:
            raise RuntimeError("No graph has been built yet.")
        if self._node_map is None:
            self._build_nearest_node_map(self._graph)

        results: list[Optional[int]] = []
        for point in points:
            row, col = self.world_to_pixel(point)
            if not self._is_within_bounds(row, col):
                results.append(None)
                continue
            label = int(self._node_map[row, col])
            results.append(None if label < 0 else label)
        return results

    def _euclidean_heuristic(self, n1: int, n2: int) -> float:
        p1 = self._graph.nodes[n1]["world"]
        p2 = self._graph.nodes[n2]["world"]
        return float(np.hypot(p1[0] - p2[0], p1[1] - p2[1]))

    def find_route(self, start: Point, goal: Point, shortcut_distance: float = 0.0) -> list[Point]:
        """Compute a route between two world-space points using A* search."""
        if self._graph is None:
            raise RuntimeError("No graph has been built yet.")

        start_px = self.world_to_pixel(start)
        goal_px = self.world_to_pixel(goal)
        if not self._is_valid_point(*start_px) or not self._is_valid_point(*goal_px):
            self._logger.error("Start or goal is out of bounds or in inflated obstacle space.")
            return []

        if np.hypot(start.x - goal.x, start.y - goal.y) < shortcut_distance:
            if not self._check_line_collision(start_px, goal_px):
                return [start, goal]

        start_node, goal_node = self.get_node_ids([start, goal])
        if start_node is None or goal_node is None:
            self._logger.error("Could not associate start or goal with a graph node.")
            return []

        start_node_px = self._graph.nodes[start_node]["pixel"]
        goal_node_px = self._graph.nodes[goal_node]["pixel"]
        if self._check_line_collision(start_px, start_node_px) or self._check_line_collision(goal_node_px, goal_px):
            self._logger.error("Start or goal cannot connect to the graph without collision.")
            return []

        try:
            node_path = nx.astar_path(self._graph, start_node, goal_node, heuristic=self._euclidean_heuristic)
        except nx.NetworkXNoPath:
            self._logger.error("No path found between start and goal.")
            return []

        waypoints = [
            Point(
                x=float(self._graph.nodes[n]["world"][0]),
                y=float(self._graph.nodes[n]["world"][1]),
                z=float(self._graph.nodes[n]["world"][2]),
            )
            for n in node_path
        ]
        return [start, *waypoints, goal]

    def _check_line_collision(self, p0: tuple[int, int], p1: tuple[int, int]) -> bool:
        """Return ``True`` if the Bresenham segment between two pixels hits an obstacle."""
        r0, c0 = int(round(p0[0])), int(round(p0[1]))
        r1, c1 = int(round(p1[0])), int(round(p1[1]))
        if not self._is_within_bounds(r0, c0) or not self._is_within_bounds(r1, c1):
            return True

        dc = abs(c1 - c0)
        dr = abs(r1 - r0)
        sc = 1 if c0 < c1 else -1
        sr = 1 if r0 < r1 else -1
        err = dc - dr

        while True:
            if not self._is_within_bounds(r0, c0) or self._inflated_map[r0, c0]:
                return True
            if r0 == r1 and c0 == c1:
                break
            e2 = 2 * err
            if e2 > -dr:
                err -= dr
                c0 += sc
            if e2 < dc:
                err += dc
                r0 += sr

        return False

    def _is_within_bounds(self, row: int, col: int) -> bool:
        return 0 <= row < self._inflated_map.shape[0] and 0 <= col < self._inflated_map.shape[1]

    def _is_valid_point(self, row: int, col: int) -> bool:
        return self._is_within_bounds(row, col) and not self._inflated_map[row, col]

    def pixel_to_world(self, row: float, col: float) -> Point:
        if self._transform is None:
            raise RuntimeError("Transform not initialized. Call build_graph_from_grid_map first.")
        return self._transform.pixel_to_world(row, col)

    def world_to_pixel(self, point: Point) -> tuple[int, int]:
        if self._transform is None:
            raise RuntimeError("Transform not initialized. Call build_graph_from_grid_map first.")
        return self._transform.world_to_pixel(point)

    def visualize_graph(
        self,
        output_dir: str = ".",
        output_filename: str = "waypoint_graph.png",
    ) -> None:
        """Render the current graph over the occupancy map and save it as an image."""
        if self._graph is None:
            raise RuntimeError("No graph has been built yet.")

        canvas = render_graph_image(
            occupancy_map=self._original_map,
            graph=self._graph,
            edge_color=self._config.edge_color,
            node_color=self._config.node_color,
        )
        output_path = os.path.join(output_dir, output_filename)
        save_graph_image(canvas, output_path)
        self._logger.info("Saved visualization to %s", output_path)

    def _to_pixels(self, meters: float) -> float:
        if self._resolution is None:
            raise ValueError("Resolution not set. Call build_graph_from_grid_map first.")
        return meters / self._resolution

    def _to_pixels_int(self, meters: float) -> int:
        return max(1, int(ceil(self._to_pixels(meters))))
