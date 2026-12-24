# References:
# - Code: https://github.com/ct2034/miriam/tree/main/roadmaps/gsorm (GPL-3.0)
# - Paper: https://arxiv.org/abs/2410.11024
#   "GSRM: Building Roadmaps for Query-Efficient and Near-Optimal Path Planning
#    Using a Reaction Diffusion System"
# See THIRD_PARTY_LICENSES.md for license details.

from dataclasses import dataclass

import networkx as nx
import numpy as np
from scipy.ndimage import laplace
from scipy.spatial import Delaunay
from skimage.measure import label as label_connected_components
from skimage.measure import regionprops
from skimage.transform import resize

from src.base_graph_generator import (
    BaseNavigationGraphGenerator,
    BaseNavigationGraphGeneratorConfig,
)


@dataclass
class GRSMGraphGeneratorConfig(BaseNavigationGraphGeneratorConfig):
    """Configuration for the Gray-Scott Reaction-Diffusion Roadmap (GSRM/GRSM) generator.

    Default reaction-diffusion parameters follow the reference GSORM
    implementation (https://github.com/ct2034/miriam/tree/main/roadmaps/gsorm)
    and paper (https://arxiv.org/abs/2410.11024).
    """

    da: float = 0.14  # Diffusion rate of chemical A
    db: float = 0.06  # Diffusion rate of chemical B
    feed_rate: float = 0.035  # Feed rate (f)
    kill_rate: float = 0.065  # Kill rate (k)
    delta_t: float = 1.0  # Time step per iteration
    iterations: int = 2000  # Number of Gray-Scott simulation iterations
    sim_resolution: int = 200  # Target length of the longest side of the simulation grid (px)
    spot_threshold: float = 0.5  # Fraction of max(B) used to binarize reaction-diffusion spots
    seed: int = 0  # RNG seed for reproducible initialization

    def validate(self) -> None:
        super().validate()
        if self.da <= 0 or self.db <= 0:
            raise ValueError(f"da and db must be positive, got da={self.da}, db={self.db}")
        if self.feed_rate <= 0 or self.kill_rate <= 0:
            raise ValueError(
                f"feed_rate and kill_rate must be positive, got feed_rate={self.feed_rate}, kill_rate={self.kill_rate}"
            )
        if self.delta_t <= 0:
            raise ValueError(f"delta_t must be positive, got {self.delta_t}")
        if self.iterations <= 0:
            raise ValueError(f"iterations must be positive, got {self.iterations}")
        if self.sim_resolution < 8:
            raise ValueError(f"sim_resolution must be >= 8, got {self.sim_resolution}")
        if not (0.0 < self.spot_threshold < 1.0):
            raise ValueError(f"spot_threshold must be in (0, 1), got {self.spot_threshold}")


class GRSMGraphGenerator(BaseNavigationGraphGenerator):
    """Roadmap generator using a Gray-Scott reaction-diffusion system and Delaunay triangulation."""

    def __init__(
        self,
        config: GRSMGraphGeneratorConfig | None = None,
        **kwargs,
    ) -> None:
        super().__init__(config=config if config is not None else GRSMGraphGeneratorConfig(), **kwargs)

    def _build_graph(self, free_map: np.ndarray) -> nx.Graph:
        cfg: GRSMGraphGeneratorConfig = self._config
        height, width = free_map.shape

        # Use the safety-inflated obstacle mask so reaction-diffusion spots stay in safe space.
        obstacle_mask = self._inflated_map.astype(bool)
        if not np.any(~obstacle_mask):
            self._logger.warning("No traversable free space left after inflation.")
            return nx.Graph()

        sim_mask, scale_r, scale_c = self._prepare_sim_mask(obstacle_mask, cfg.sim_resolution)
        self._logger.info(
            "Running Gray-Scott simulation on grid %s for %d iterations",
            sim_mask.shape,
            cfg.iterations,
        )

        b_field = self._simulate_gray_scott(sim_mask, cfg)
        nodes = self._extract_spot_nodes(b_field, scale_r, scale_c, height, width, cfg.spot_threshold)
        self._logger.info("Extracted %d valid nodes from Gray-Scott spots", len(nodes))

        graph = self._connect_with_delaunay(nodes)
        return graph

    @staticmethod
    def _prepare_sim_mask(
        obstacle_mask: np.ndarray,
        sim_resolution: int,
    ) -> tuple[np.ndarray, float, float]:
        height, width = obstacle_mask.shape
        longest = max(height, width)
        if longest <= sim_resolution:
            return obstacle_mask.copy(), 1.0, 1.0

        scale = sim_resolution / float(longest)
        sim_h = max(8, int(round(height * scale)))
        sim_w = max(8, int(round(width * scale)))
        resized = resize(
            obstacle_mask.astype(np.float32),
            (sim_h, sim_w),
            order=0,
            preserve_range=True,
            anti_aliasing=False,
        )
        sim_mask = resized >= 0.5
        return sim_mask, height / float(sim_h), width / float(sim_w)

    @staticmethod
    def _simulate_gray_scott(sim_mask: np.ndarray, cfg: GRSMGraphGeneratorConfig) -> np.ndarray:
        rng = np.random.default_rng(cfg.seed)
        a = rng.uniform(0.8, 1.0, size=sim_mask.shape).astype(np.float32)
        b = rng.uniform(0.0, 0.2, size=sim_mask.shape).astype(np.float32)

        da = np.float32(cfg.da)
        db = np.float32(cfg.db)
        f = np.float32(cfg.feed_rate)
        k_plus_f = np.float32(cfg.kill_rate + cfg.feed_rate)
        dt = np.float32(cfg.delta_t)
        one = np.float32(1.0)

        for _ in range(cfg.iterations):
            a[sim_mask] = 0.0
            b[sim_mask] = 0.0

            lap_a = laplace(a, mode="nearest")
            lap_b = laplace(b, mode="nearest")

            ab2 = a * b * b
            a = a + (da * lap_a - ab2 + f * (one - a)) * dt
            b = b + (db * lap_b + ab2 - k_plus_f * b) * dt

            np.clip(a, 0.0, 1.0, out=a)
            np.clip(b, 0.0, 1.0, out=b)

        b[sim_mask] = 0.0
        return b

    def _extract_spot_nodes(
        self,
        b_field: np.ndarray,
        scale_r: float,
        scale_c: float,
        height: int,
        width: int,
        spot_threshold: float,
    ) -> list[tuple[int, int]]:
        b_max = float(np.max(b_field))
        if b_max <= 0.0:
            return []

        spots = b_field > (spot_threshold * b_max)
        labels = label_connected_components(spots, connectivity=2)

        nodes: list[tuple[int, int]] = []
        seen: set[tuple[int, int]] = set()
        for prop in regionprops(labels):
            sr, sc = prop.centroid
            row = int(np.clip(round((sr + 0.5) * scale_r - 0.5), 0, height - 1))
            col = int(np.clip(round((sc + 0.5) * scale_c - 0.5), 0, width - 1))
            if self._is_valid_point(row, col) and (row, col) not in seen:
                seen.add((row, col))
                nodes.append((row, col))
        return nodes

    def _connect_with_delaunay(self, nodes: list[tuple[int, int]]) -> nx.Graph:
        graph = nx.Graph()
        for node in nodes:
            graph.add_node(node)

        if len(nodes) < 2:
            return graph

        if len(nodes) == 2:
            p0, p1 = nodes[0], nodes[1]
            if not self._check_line_collision(p0, p1):
                weight = float(np.hypot(p0[0] - p1[0], p0[1] - p1[1]))
                graph.add_edge(p0, p1, weight=weight)
            return graph

        coords = np.asarray(nodes, dtype=np.float64)
        try:
            tri = Delaunay(coords)
        except Exception as exc:
            self._logger.warning("Delaunay triangulation failed (%s); falling back to no edges.", exc)
            return graph

        candidate_edges: set[tuple[int, int]] = set()
        for simplex in tri.simplices:
            i, j, k = int(simplex[0]), int(simplex[1]), int(simplex[2])
            candidate_edges.add((min(i, j), max(i, j)))
            candidate_edges.add((min(j, k), max(j, k)))
            candidate_edges.add((min(i, k), max(i, k)))

        for i, j in candidate_edges:
            p0, p1 = nodes[i], nodes[j]
            if not self._check_line_collision(p0, p1):
                weight = float(np.hypot(p0[0] - p1[0], p0[1] - p1[1]))
                graph.add_edge(p0, p1, weight=weight)

        return graph
