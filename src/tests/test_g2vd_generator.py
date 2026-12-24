import unittest

import numpy as np

from src import BaseNavigationGraphGenerator, BaseNavigationGraphGeneratorConfig
from src.graph_generator import create_generator
from src.graph_generator.G2VD import (
    G2VDGraphGenerator,
    G2VDGraphGeneratorConfig,
)


class TestG2VDGraphGenerator(unittest.TestCase):
    def _make_corridor_map(self, height: int = 120, width: int = 120) -> np.ndarray:
        grid = np.full((height, width), 255, dtype=np.uint8)
        grid[:4, :] = 0
        grid[-4:, :] = 0
        grid[:, :4] = 0
        grid[:, -4:] = 0
        # Two separate interior obstacles so distinct GVD ridges form
        grid[30:55, 30:55] = 0
        grid[65:90, 65:90] = 0
        return grid

    def test_inheritance_and_registry(self):
        cfg = G2VDGraphGeneratorConfig()
        gen = G2VDGraphGenerator(config=cfg)
        self.assertIsInstance(cfg, BaseNavigationGraphGeneratorConfig)
        self.assertIsInstance(gen, BaseNavigationGraphGenerator)

        created = create_generator("g2vd")
        self.assertIsInstance(created, G2VDGraphGenerator)

    def test_config_validation(self):
        with self.assertRaises(ValueError):
            G2VDGraphGeneratorConfig(sample_distance=0.0)
        with self.assertRaises(ValueError):
            G2VDGraphGeneratorConfig(min_branch_length=-0.1)
        with self.assertRaises(ValueError):
            G2VDGraphGeneratorConfig(site_separation_px=-1.0)

    def test_build_graph_produces_valid_nodes_and_edges(self):
        grid = self._make_corridor_map()
        gen = G2VDGraphGenerator(config=G2VDGraphGeneratorConfig(sample_distance=0.8))
        graph = gen.build_graph_from_grid_map(
            image=grid,
            resolution=0.05,
            safety_distance=0.15,
            occupancy_threshold=127,
        )
        self.assertGreater(graph.number_of_nodes(), 0)
        self.assertGreater(graph.number_of_edges(), 0)
        for _, data in graph.nodes(data=True):
            self.assertIn("world", data)
            self.assertIn("pixel", data)
        for _, _, data in graph.edges(data=True):
            self.assertGreater(data["weight"], 0.0)


if __name__ == "__main__":
    unittest.main()
