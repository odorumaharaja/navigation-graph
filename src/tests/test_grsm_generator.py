import unittest

import numpy as np

from src import BaseNavigationGraphGenerator, BaseNavigationGraphGeneratorConfig
from src.graph_generator import create_generator
from src.graph_generator.GRSM import (
    GRSMGraphGenerator,
    GRSMGraphGeneratorConfig,
)


class TestGRSMGraphGenerator(unittest.TestCase):
    def _make_room_map(self, height: int = 120, width: int = 120) -> np.ndarray:
        grid = np.full((height, width), 255, dtype=np.uint8)
        grid[:4, :] = 0
        grid[-4:, :] = 0
        grid[:, :4] = 0
        grid[:, -4:] = 0
        grid[50:70, 50:70] = 0
        return grid

    def test_inheritance_and_registry(self):
        cfg = GRSMGraphGeneratorConfig()
        gen = GRSMGraphGenerator(config=cfg)
        self.assertIsInstance(cfg, BaseNavigationGraphGeneratorConfig)
        self.assertIsInstance(gen, BaseNavigationGraphGenerator)

        created = create_generator("grsm")
        self.assertIsInstance(created, GRSMGraphGenerator)

    def test_config_validation(self):
        with self.assertRaises(ValueError):
            GRSMGraphGeneratorConfig(iterations=0)
        with self.assertRaises(ValueError):
            GRSMGraphGeneratorConfig(spot_threshold=1.0)
        with self.assertRaises(ValueError):
            GRSMGraphGeneratorConfig(sim_resolution=4)

    def test_build_graph_produces_valid_nodes_and_edges(self):
        grid = self._make_room_map()
        cfg = GRSMGraphGeneratorConfig(iterations=400, sim_resolution=80, seed=42)
        gen = GRSMGraphGenerator(config=cfg)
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
