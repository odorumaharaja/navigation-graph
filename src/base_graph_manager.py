import logging
import os
import threading
from abc import ABC, abstractmethod
from typing import Optional

import networkx as nx
import numpy as np

from .base_graph_generator import (
    BaseNavigationGraphGenerator,
    BaseNavigationGraphGeneratorConfig,
)
from .types import Point


class BaseGraphManager(ABC):
    """Abstract thread-safe manager for waypoint graph generators keyed by map ID.

    Subclasses only need to implement :meth:`_create_generator`.
    """

    def __init__(self, visualization_dir: str = ".") -> None:
        self._generators: dict[str, BaseNavigationGraphGenerator] = {}
        self._lock = threading.Lock()
        self._logger = logging.getLogger(self.__class__.__name__)
        self._visualization_dir = visualization_dir
        os.makedirs(visualization_dir, exist_ok=True)
        self._clear_existing_visualizations()

    def _clear_existing_visualizations(self) -> None:
        for name in os.listdir(self._visualization_dir):
            lower = name.lower()
            if lower.startswith("waypoint_graph_") and lower.endswith(".png"):
                os.remove(os.path.join(self._visualization_dir, name))

    @abstractmethod
    def _create_generator(
        self,
        config: BaseNavigationGraphGeneratorConfig | None = None,
    ) -> BaseNavigationGraphGenerator:
        """Create a concrete generator instance for a map."""

    def create_graph(
        self,
        map_id: str,
        image: np.ndarray,
        resolution: float,
        safety_distance: float,
        occupancy_threshold: int = 127,
        x_offset: float = 0.0,
        y_offset: float = 0.0,
        rotation: float = 0.0,
        config: BaseNavigationGraphGeneratorConfig | None = None,
    ) -> nx.Graph:
        """Build and store a graph for ``map_id``, replacing any existing entry."""
        with self._lock:
            self._remove_visualization(map_id)
            generator = self._create_generator(config=config)
            self._generators[map_id] = generator
            try:
                return generator.build_graph_from_grid_map(
                    image=image,
                    resolution=resolution,
                    safety_distance=safety_distance,
                    occupancy_threshold=occupancy_threshold,
                    x_offset=x_offset,
                    y_offset=y_offset,
                    rotation=rotation,
                )
            except Exception:
                self._logger.exception("Failed to create graph for map_id=%s", map_id)
                raise

    def get_graph(self, map_id: str) -> nx.Graph | None:
        """Return the graph associated with ``map_id``, or ``None`` if absent."""
        with self._lock:
            generator = self._generators.get(map_id)
            return None if generator is None else generator.graph

    def get_nearest_nodes(self, map_id: str, points: list[Point]) -> list[Optional[int]]:
        """Return the nearest graph node IDs for ``points`` on ``map_id``."""
        with self._lock:
            generator = self._generators.get(map_id)
            if generator is None:
                raise KeyError(f"No graph found for map_id: {map_id}")
            return generator.get_node_ids(points)

    def find_route(self, map_id: str, start: Point, goal: Point) -> list[Point]:
        """Compute a route from ``start`` to ``goal`` on ``map_id``."""
        with self._lock:
            generator = self._generators.get(map_id)
            if generator is None:
                raise KeyError(f"No graph found for map_id: {map_id}")
            return generator.find_route(start, goal)

    def get_visualization_path(self, map_id: str) -> str:
        """Return the output path used for ``map_id``'s visualization PNG."""
        return os.path.join(self._visualization_dir, f"waypoint_graph_{map_id}.png")

    def _remove_visualization(self, map_id: str) -> None:
        vis_path = self.get_visualization_path(map_id)
        if os.path.exists(vis_path):
            os.remove(vis_path)

    def visualize_graph(self, map_id: str) -> bool:
        """Save a visualization PNG for ``map_id`` if it does not already exist."""
        with self._lock:
            generator = self._generators.get(map_id)
            if generator is None or generator.graph is None:
                return False

            vis_path = self.get_visualization_path(map_id)
            if os.path.exists(vis_path):
                return True

            generator.visualize_graph(
                output_dir=self._visualization_dir,
                output_filename=f"waypoint_graph_{map_id}.png",
            )
            return True

    def remove_graph(self, map_id: str) -> bool:
        """Delete the graph and cached visualization for ``map_id``."""
        with self._lock:
            if map_id not in self._generators:
                return False
            self._remove_visualization(map_id)
            del self._generators[map_id]
            return True

    def clear(self) -> None:
        """Delete all stored graphs and cached visualizations."""
        with self._lock:
            for map_id in self._generators:
                self._remove_visualization(map_id)
            self._generators.clear()

    def errors(self) -> dict[str, str]:
        """Return error messages for any registered generator without a built graph."""
        with self._lock:
            return {
                f"graph_{map_id}": f"No graph has been built for map_id: {map_id}"
                for map_id, generator in self._generators.items()
                if generator.graph is None
            }
