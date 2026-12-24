# References:
# - Paper: "G^2VD Planner: Efficient Motion Planning With Grid-based Generalized
#   Voronoi Diagrams" (https://arxiv.org/abs/2201.12981v4)
# - Repository: https://github.com/NKU-MobFly-Robotics/g2vd_planner (BSD-3-Clause)
#
# Note: The upstream repository does not yet release source code; this module
# implements a grid-based Generalized Voronoi Diagram (G^2VD) roadmap generator
# from the paper's concepts.

from collections import deque
from dataclasses import dataclass

import networkx as nx
import numpy as np
from scipy.ndimage import distance_transform_edt
from skimage.measure import label as label_connected_components
from skimage.morphology import skeletonize

from src.base_graph_generator import (
    BaseNavigationGraphGenerator,
    BaseNavigationGraphGeneratorConfig,
)

_NEIGHBORS_8 = (
    (-1, -1), (-1, 0), (-1, 1),
    (0, -1),           (0, 1),
    (1, -1),  (1, 0),  (1, 1),
)
_NEIGHBORS_4 = ((-1, 0), (1, 0), (0, -1), (0, 1))


@dataclass
class G2VDGraphGeneratorConfig(BaseNavigationGraphGeneratorConfig):
    """Configuration for the Grid-based Generalized Voronoi Diagram (G2VD) generator."""

    sample_distance: float = 1.5  # Waypoint spacing along Voronoi ridges (meters)
    min_branch_length: float = 0.5  # Minimum total edge length for a component to be kept (meters)
    site_separation_px: float = 2.0  # Min Euclidean distance between nearest obstacle pixels for a ridge (px)
    use_8_connectivity: bool = True  # Neighbor connectivity when detecting Voronoi boundaries
    prune_graph: bool = True  # Remove tiny isolated components below min_branch_length

    def validate(self) -> None:
        super().validate()
        if self.sample_distance <= 0:
            raise ValueError(f"sample_distance must be positive, got {self.sample_distance}")
        if self.min_branch_length < 0:
            raise ValueError(f"min_branch_length must be non-negative, got {self.min_branch_length}")
        if self.site_separation_px < 0:
            raise ValueError(f"site_separation_px must be non-negative, got {self.site_separation_px}")


class G2VDGraphGenerator(BaseNavigationGraphGenerator):
    """Navigation graph generator based on Grid-based Generalized Voronoi Diagrams (G2VD)."""

    def __init__(
        self,
        config: G2VDGraphGeneratorConfig | None = None,
        **kwargs,
    ) -> None:
        super().__init__(config=config if config is not None else G2VDGraphGeneratorConfig(), **kwargs)

    def _build_graph(self, free_map: np.ndarray) -> nx.Graph:
        cfg: G2VDGraphGeneratorConfig = self._config
        inflated = self._inflated_map.astype(bool)
        if not np.any(~inflated):
            self._logger.warning("No traversable free space left after inflation.")
            return nx.Graph()

        obstacle_mask = free_map == 0
        if not np.any(obstacle_mask):
            # Fallback for completely empty maps: skeletonize the inflated free space.
            gvd_mask = skeletonize(~inflated)
        else:
            gvd_mask = self._compute_gvd_mask(obstacle_mask, inflated, cfg)

        if not np.any(gvd_mask):
            self._logger.warning("G2VD ridge mask is empty; falling back to free-space skeleton.")
            gvd_mask = skeletonize(~inflated)

        if not np.any(gvd_mask):
            return nx.Graph()

        skel = skeletonize(gvd_mask)
        sample_px = max(2.0, self._to_pixels(cfg.sample_distance))
        graph = self._skeleton_to_graph(skel, sample_px)

        if cfg.prune_graph and graph.number_of_nodes() > 0:
            min_len_px = self._to_pixels(cfg.min_branch_length)
            self._prune_small_components(graph, min_len_px)

        self._logger.info(
            "G2VD generated %d nodes and %d edges",
            graph.number_of_nodes(),
            graph.number_of_edges(),
        )
        return graph

    @staticmethod
    def _compute_gvd_mask(
        obstacle_mask: np.ndarray,
        inflated_mask: np.ndarray,
        cfg: G2VDGraphGeneratorConfig,
    ) -> np.ndarray:
        """Compute the binary G2VD ridge mask using exact EDT nearest-obstacle labels."""
        height, width = obstacle_mask.shape
        obs_labels = label_connected_components(obstacle_mask, connectivity=2)
        _, indices = distance_transform_edt(~obstacle_mask, return_indices=True)
        nr, nc = indices[0], indices[1]
        site_map = obs_labels[nr, nc]

        # Include map borders as an implicit obstacle label (-1) if no obstacles touch them.
        ridge = np.zeros((height, width), dtype=bool)
        offsets = _NEIGHBORS_8 if cfg.use_8_connectivity else _NEIGHBORS_4
        sep_sq = float(cfg.site_separation_px) ** 2

        for dr, dc in offsets:
            r0_src = max(0, -dr)
            r1_src = height - max(0, dr)
            c0_src = max(0, -dc)
            c1_src = width - max(0, dc)

            r0_dst = max(0, dr)
            r1_dst = height - max(0, -dr)
            c0_dst = max(0, dc)
            c1_dst = width - max(0, -dc)

            diff_label = site_map[r0_src:r1_src, c0_src:c1_src] != site_map[r0_dst:r1_dst, c0_dst:c1_dst]
            if sep_sq > 0.0:
                dnr = nr[r0_src:r1_src, c0_src:c1_src].astype(np.float32) - nr[r0_dst:r1_dst, c0_dst:c1_dst].astype(np.float32)
                dnc = nc[r0_src:r1_src, c0_src:c1_src].astype(np.float32) - nc[r0_dst:r1_dst, c0_dst:c1_dst].astype(np.float32)
                far_apart = (dnr * dnr + dnc * dnc) >= sep_sq
                diff_label = diff_label & far_apart

            ridge[r0_src:r1_src, c0_src:c1_src] |= diff_label

        # Keep only traversable Voronoi ridges.
        ridge &= ~inflated_mask
        return ridge

    def _skeleton_to_graph(self, skel: np.ndarray, sample_px: float) -> nx.Graph:
        """Convert a 1-pixel skeleton into a sampled NetworkX graph."""
        height, width = skel.shape
        coords = np.argwhere(skel)
        if coords.size == 0:
            return nx.Graph()

        skel_set = {(int(r), int(c)) for r, c in coords}

        def get_neighbors(p: tuple[int, int]) -> list[tuple[int, int]]:
            r, c = p
            out = []
            for dr, dc in _NEIGHBORS_8:
                np_ = (r + dr, c + dc)
                if np_ in skel_set:
                    out.append(np_)
            return out

        key_nodes: set[tuple[int, int]] = set()
        for p in skel_set:
            deg = len(get_neighbors(p))
            if deg != 2:
                key_nodes.add(p)

        graph = nx.Graph()
        visited_edges: set[tuple[tuple[int, int], tuple[int, int]]] = set()

        def edge_key(a: tuple[int, int], b: tuple[int, int]) -> tuple[tuple[int, int], tuple[int, int]]:
            return (a, b) if a <= b else (b, a)

        def add_sampled_chain(chain: list[tuple[int, int]]) -> None:
            if len(chain) < 2:
                return
            kept = [chain[0]]
            acc_dist = 0.0
            for idx in range(1, len(chain) - 1):
                prev_p = chain[idx - 1]
                cur_p = chain[idx]
                acc_dist += float(np.hypot(cur_p[0] - prev_p[0], cur_p[1] - prev_p[1]))
                if acc_dist >= sample_px:
                    kept.append(cur_p)
                    acc_dist = 0.0
            if kept[-1] != chain[-1]:
                kept.append(chain[-1])

            for i in range(len(kept) - 1):
                p0, p1 = kept[i], kept[i + 1]
                if p0 == p1:
                    continue
                if not self._check_line_collision(p0, p1):
                    weight = float(np.hypot(p0[0] - p1[0], p0[1] - p1[1]))
                    graph.add_edge(p0, p1, weight=weight)

        # Trace branches starting from all topological key nodes.
        for start in key_nodes:
            graph.add_node(start)
            for nxt in get_neighbors(start):
                ek = edge_key(start, nxt)
                if ek in visited_edges:
                    continue
                chain = [start, nxt]
                visited_edges.add(ek)
                prev, cur = start, nxt
                while cur not in key_nodes:
                    cands = [n for n in get_neighbors(cur) if n != prev]
                    if not cands:
                        break
                    # Pick unvisited neighbor if available
                    step = next((n for n in cands if edge_key(cur, n) not in visited_edges), None)
                    if step is None:
                        break
                    visited_edges.add(edge_key(cur, step))
                    chain.append(step)
                    prev, cur = cur, step
                add_sampled_chain(chain)

        # Handle pure closed loops (components with no key nodes where every pixel has degree 2).
        for seed in sorted(skel_set):
            if seed in graph:
                continue
            nbs = get_neighbors(seed)
            if not nbs:
                graph.add_node(seed)
                continue
            ek0 = edge_key(seed, nbs[0])
            if ek0 in visited_edges:
                continue
            chain = [seed, nbs[0]]
            visited_edges.add(ek0)
            prev, cur = seed, nbs[0]
            while cur != seed:
                cands = [n for n in get_neighbors(cur) if n != prev]
                if not cands:
                    break
                step = next((n for n in cands if edge_key(cur, n) not in visited_edges), None)
                if step is None:
                    break
                visited_edges.add(edge_key(cur, step))
                chain.append(step)
                prev, cur = cur, step
            if len(chain) >= 3:
                graph.add_node(seed)
                add_sampled_chain(chain)

        # Remove isolated nodes that didn't form any edge (if any exist alongside larger components).
        if graph.number_of_edges() > 0:
            isolated = [n for n in graph.nodes() if graph.degree(n) == 0]
            graph.remove_nodes_from(isolated)

        return graph

    @staticmethod
    def _prune_small_components(graph: nx.Graph, min_length_px: float) -> None:
        """Drop connected components whose total edge length is below min_length_px."""
        if min_length_px <= 0.0:
            return
        to_remove = []
        for comp in nx.connected_components(graph):
            sub = graph.subgraph(comp)
            total_len = sum(data["weight"] for _, _, data in sub.edges(data=True))
            if total_len < min_length_px:
                to_remove.extend(comp)
        if to_remove and len(to_remove) < graph.number_of_nodes():
            graph.remove_nodes_from(to_remove)
