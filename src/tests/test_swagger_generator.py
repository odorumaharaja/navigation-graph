import os
import shutil
import tempfile
import unittest

import numpy as np

from src import BaseNavigationGraphGenerator, BaseNavigationGraphGeneratorConfig
from src.graph_generator.swagger import (
    WaypointGraphGenerator,
    WaypointGraphGeneratorConfig,
)


class TestSwaggerGenerator(unittest.TestCase):
    def setUp(self):
        self.test_dir = tempfile.mkdtemp()
        self.resolution = 0.05
        self.safety_distance = 0.1
        self.corridor_map = np.zeros((20, 20), dtype=np.uint8)
        self.corridor_map[8:12, :] = 255
        self.corridor_map[:, 8:12] = 255

    def tearDown(self):
        shutil.rmtree(self.test_dir)

    def test_inherits_base_classes(self):
        cfg = WaypointGraphGeneratorConfig()
        gen = WaypointGraphGenerator(config=cfg)
        self.assertIsInstance(cfg, BaseNavigationGraphGeneratorConfig)
        self.assertIsInstance(gen, BaseNavigationGraphGenerator)

    def test_config_validation(self):
        with self.assertRaises(ValueError):
            WaypointGraphGeneratorConfig(skeleton_sample_distance=0.0)
        with self.assertRaises(ValueError):
            WaypointGraphGeneratorConfig(boundary_inflation_factor=1.0)

    def test_build_graph_corridor_map(self):
        gen = WaypointGraphGenerator()
        graph = gen.build_graph_from_grid_map(
            image=self.corridor_map,
            resolution=self.resolution,
            safety_distance=self.safety_distance,
        )
        self.assertGreater(len(graph.nodes), 0)
        self.assertGreater(len(graph.edges), 0)
        for _, data in graph.nodes(data=True):
            self.assertIn("world", data)
            self.assertIn("pixel", data)
        for src, dst, w in graph.edges(data="weight"):
            p1 = graph.nodes[src]["world"]
            p2 = graph.nodes[dst]["world"]
            self.assertAlmostEqual(w, np.hypot(p1[0] - p2[0], p1[1] - p2[1]), places=3)

        gen.visualize_graph(output_dir=self.test_dir, output_filename="swagger.png")
        vis_path = os.path.join(self.test_dir, "swagger.png")
        self.assertTrue(os.path.exists(vis_path))
        self.assertGreater(os.path.getsize(vis_path), 0)

    def test_build_graph_fully_free_map(self):
        free_map = np.full((20, 20), 255, dtype=np.uint8)
        gen = WaypointGraphGenerator()
        graph = gen.build_graph_from_grid_map(free_map, self.resolution, self.safety_distance)
        self.assertGreater(len(graph.nodes), 0)
        self.assertGreater(len(graph.edges), 0)
        self.assertIsNone(gen.get_node_ids([gen.pixel_to_world(0, 0)])[0])


if __name__ == "__main__":
    unittest.main()
