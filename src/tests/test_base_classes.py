import os
import shutil
import tempfile
import unittest
from dataclasses import dataclass

import networkx as nx
import numpy as np

from src import (
    BaseGraphManager,
    BaseNavigationGraphGenerator,
    BaseNavigationGraphGeneratorConfig,
    Color,
    MapTransform,
    Point,
)


@dataclass
class DummyConfig(BaseNavigationGraphGeneratorConfig):
    step_pixels: int = 4

    def validate(self) -> None:
        super().validate()
        if self.step_pixels <= 0:
            raise ValueError("step_pixels must be > 0")


class DummyGridGenerator(BaseNavigationGraphGenerator):
    """Minimal concrete generator implementing only _build_graph."""

    def __init__(self, config: DummyConfig | None = None):
        super().__init__(config=config if config is not None else DummyConfig())

    def _build_graph(self, free_map: np.ndarray) -> nx.Graph:
        step = self._config.step_pixels
        height, width = free_map.shape
        graph = nx.Graph()

        for row in range(0, height, step):
            for col in range(0, width, step):
                if self._is_valid_point(row, col):
                    graph.add_node((row, col))

        for row, col in list(graph.nodes()):
            for dr, dc in ((0, step), (step, 0)):
                neighbor = (row + dr, col + dc)
                if neighbor in graph and not self._check_line_collision((row, col), neighbor):
                    dist = float(np.hypot(dr, dc))
                    graph.add_edge((row, col), neighbor, weight=dist, edge_type="grid")

        return graph


class DummyGraphManager(BaseGraphManager):
    """Minimal concrete manager implementing only _create_generator."""

    def _create_generator(
        self,
        config: BaseNavigationGraphGeneratorConfig | None = None,
    ) -> BaseNavigationGraphGenerator:
        return DummyGridGenerator(config=config)


class TestBaseClasses(unittest.TestCase):
    def setUp(self):
        self.test_dir = tempfile.mkdtemp()
        self.resolution = 0.05
        self.safety_distance = 0.1
        # 20x20 free map with a horizontal wall containing a gap
        self.test_map = np.full((20, 20), 255, dtype=np.uint8)
        self.test_map[8:12, :] = 0
        self.test_map[8:12, 6:14] = 255

    def tearDown(self):
        shutil.rmtree(self.test_dir)

    def test_abstract_classes_cannot_be_instantiated(self):
        with self.assertRaises(TypeError):
            BaseNavigationGraphGenerator()
        with self.assertRaises(TypeError):
            BaseGraphManager()

    def test_types_and_config_validation(self):
        c = Color(r=10, g=20, b=30)
        self.assertEqual(c.to_tuple(), (10, 20, 30))
        with self.assertRaises(ValueError):
            Color(r=256, g=0, b=0)

        p = Point.from_nparray(np.array([1.0, 2.0, 3.0]))
        np.testing.assert_allclose(p.to_nparray(), [1.0, 2.0, 3.0])

        cfg = BaseNavigationGraphGeneratorConfig()
        self.assertIsInstance(cfg.edge_color, Color)
        self.assertIsInstance(cfg.node_color, Color)
        with self.assertRaises(TypeError):
            BaseNavigationGraphGeneratorConfig(edge_color=(255, 0, 0))
        with self.assertRaises(ValueError):
            DummyConfig(step_pixels=0)

    def test_map_transform_round_trip(self):
        tf = MapTransform.from_map(
            image_height=20,
            resolution=0.05,
            x_offset=1.0,
            y_offset=2.0,
            rotation=np.pi / 4,
        )
        wp = tf.pixel_to_world(7, 13)
        self.assertEqual(tf.world_to_pixel(wp), (7, 13))

    def test_generator_end_to_end(self):
        gen = DummyGridGenerator(config=DummyConfig(step_pixels=2))
        graph = gen.build_graph_from_grid_map(
            image=self.test_map,
            resolution=self.resolution,
            safety_distance=self.safety_distance,
        )

        self.assertGreater(len(graph.nodes), 0)
        self.assertGreater(len(graph.edges), 0)
        for _, data in graph.nodes(data=True):
            self.assertIn("world", data)
            self.assertIn("pixel", data)

        # Round-trip coordinate transform
        world_pt = gen.pixel_to_world(4, 10)
        self.assertEqual(gen.world_to_pixel(world_pt), (4, 10))

        # Nearest node lookup & routing across the wall gap
        start = gen.pixel_to_world(4, 10)
        goal = gen.pixel_to_world(16, 10)
        node_ids = gen.get_node_ids([start, goal, gen.pixel_to_world(10, 0)])
        self.assertIsNotNone(node_ids[0])
        self.assertIsNotNone(node_ids[1])
        self.assertIsNone(node_ids[2])

        route = gen.find_route(start, goal)
        self.assertGreater(len(route), 2)

        # Visualization
        gen.visualize_graph(output_dir=self.test_dir, output_filename="dummy.png")
        vis_path = os.path.join(self.test_dir, "dummy.png")
        self.assertTrue(os.path.exists(vis_path))
        self.assertGreater(os.path.getsize(vis_path), 0)

    def test_generator_fully_free_map(self):
        free_map = np.full((20, 20), 255, dtype=np.uint8)
        gen = DummyGridGenerator(config=DummyConfig(step_pixels=4))
        graph = gen.build_graph_from_grid_map(free_map, self.resolution, self.safety_distance)
        self.assertGreater(len(graph.nodes), 0)
        self.assertIsNone(gen.get_node_ids([gen.pixel_to_world(0, 0)])[0])

    def test_manager_lifecycle(self):
        manager = DummyGraphManager(visualization_dir=self.test_dir)
        self.assertEqual(manager.errors(), {})
        self.assertIsNone(manager.get_graph("missing"))

        graph = manager.create_graph(
            map_id="m1",
            image=self.test_map,
            resolution=self.resolution,
            safety_distance=self.safety_distance,
            config=DummyConfig(step_pixels=2),
        )
        self.assertTrue(nx.is_isomorphic(graph, manager.get_graph("m1")))

        gen = manager._generators["m1"]
        start = gen.pixel_to_world(4, 10)
        goal = gen.pixel_to_world(16, 10)
        self.assertEqual(len(manager.get_nearest_nodes("m1", [start, goal])), 2)
        self.assertGreater(len(manager.find_route("m1", start, goal)), 2)

        self.assertTrue(manager.visualize_graph("m1"))
        self.assertTrue(os.path.exists(manager.get_visualization_path("m1")))

        self.assertTrue(manager.remove_graph("m1"))
        self.assertFalse(os.path.exists(manager.get_visualization_path("m1")))
        self.assertFalse(manager.remove_graph("m1"))

        manager.create_graph(
            map_id="m2",
            image=self.test_map,
            resolution=self.resolution,
            safety_distance=self.safety_distance,
        )
        manager.clear()
        self.assertIsNone(manager.get_graph("m2"))


if __name__ == "__main__":
    unittest.main()
