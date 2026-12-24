import math
import unittest

import networkx as nx
import numpy as np

from src.graph_evaluator import NavigationGraphEvaluator


class TestNavigationGraphEvaluator(unittest.TestCase):
    def _make_open_map(self, height: int = 100, width: int = 100) -> np.ndarray:
        occupancy_map = np.full((height, width), 255, dtype=np.uint8)
        occupancy_map[0, :] = 0
        occupancy_map[-1, :] = 0
        occupancy_map[:, 0] = 0
        occupancy_map[:, -1] = 0
        return occupancy_map

    def test_out_of_bounds_node_raises(self):
        occupancy_map = self._make_open_map()
        graph = nx.Graph()
        graph.add_node(0, pixel=(120, 50))
        with self.assertRaises(ValueError):
            NavigationGraphEvaluator(
                graph=graph,
                occupancy_map=occupancy_map,
                resolution=0.05,
                safety_distance=0.1,
                occupancy_threshold=127,
            )

    def test_empty_graph_metrics(self):
        occupancy_map = self._make_open_map()
        evaluator = NavigationGraphEvaluator(
            graph=nx.Graph(),
            occupancy_map=occupancy_map,
            resolution=0.05,
            safety_distance=0.1,
            occupancy_threshold=127,
        )
        metrics = evaluator.evaluate_all(num_path_samples=10, print_metrics=True)
        self.assertEqual(metrics["coverage"]["free_space_coverage"], 0.0)
        self.assertTrue(math.isnan(metrics["coverage"]["average_distance_to_node"]))
        self.assertEqual(metrics["graph_structure"]["num_nodes"], 0)
        self.assertEqual(metrics["graph_structure"]["num_edges"], 0)
        self.assertEqual(metrics["path_planning"]["path_success_rate"], 0.0)
        self.assertTrue(metrics["validation"]["collision_free"])
        self.assertTrue(metrics["validation"]["connectivity"])
        self.assertEqual(metrics["validation"]["num_subgraphs"], 0)

    def test_valid_connected_graph(self):
        occupancy_map = self._make_open_map()
        graph = nx.Graph()
        graph.add_node(0, pixel=(20, 20))
        graph.add_node(1, pixel=(20, 50))
        graph.add_node(2, pixel=(20, 80))
        graph.add_edge(0, 1, weight=30.0)
        graph.add_edge(1, 2, weight=30.0)

        evaluator = NavigationGraphEvaluator(
            graph=graph,
            occupancy_map=occupancy_map,
            resolution=0.05,
            safety_distance=0.1,
            occupancy_threshold=127,
        )
        metrics = evaluator.evaluate_all(num_path_samples=20, print_metrics=False)

        self.assertAlmostEqual(metrics["coverage"]["free_space_coverage"], 1.0)
        self.assertEqual(metrics["graph_structure"]["num_nodes"], 3)
        self.assertEqual(metrics["graph_structure"]["num_edges"], 2)
        self.assertAlmostEqual(metrics["graph_structure"]["average_edge_length"], 30.0)
        self.assertEqual(metrics["graph_structure"]["graph_diameter"], 2)
        self.assertAlmostEqual(metrics["path_planning"]["path_success_rate"], 1.0)
        self.assertAlmostEqual(metrics["path_planning"]["average_path_smoothness"], 1.0)
        self.assertGreater(metrics["path_planning"]["average_path_clearance"], 0.0)
        self.assertTrue(metrics["validation"]["collision_free"])
        self.assertTrue(metrics["validation"]["node_validity"])
        self.assertTrue(metrics["validation"]["connectivity"])
        self.assertEqual(metrics["validation"]["num_subgraphs"], 1)
        self.assertTrue(metrics["validation"]["edge_length_validity"])

    def test_edge_collision_detected(self):
        occupancy_map = self._make_open_map()
        occupancy_map[45:55, 45:55] = 0  # obstacle in the center

        graph = nx.Graph()
        graph.add_node(0, pixel=(50, 20))
        graph.add_node(1, pixel=(50, 80))
        graph.add_edge(0, 1, weight=60.0)

        evaluator = NavigationGraphEvaluator(
            graph=graph,
            occupancy_map=occupancy_map,
            resolution=0.05,
            safety_distance=0.1,
            occupancy_threshold=127,
        )
        validation = evaluator.calculate_validation_metrics()
        self.assertFalse(validation["collision_free"])
        self.assertTrue(validation["node_validity"])

    def test_disconnected_graph(self):
        occupancy_map = self._make_open_map()
        graph = nx.Graph()
        graph.add_node(0, pixel=(20, 20))
        graph.add_node(1, pixel=(80, 80))

        evaluator = NavigationGraphEvaluator(
            graph=graph,
            occupancy_map=occupancy_map,
            resolution=0.05,
            safety_distance=0.1,
            occupancy_threshold=127,
        )
        structure = evaluator.calculate_graph_metrics()
        validation = evaluator.calculate_validation_metrics()
        path_metrics = evaluator.calculate_path_metrics(num_samples=10)

        self.assertEqual(structure["average_edge_length"], 0.0)
        self.assertTrue(math.isinf(structure["graph_diameter"]))
        self.assertFalse(validation["connectivity"])
        self.assertEqual(validation["num_subgraphs"], 2)
        self.assertEqual(path_metrics["path_success_rate"], 0.0)


if __name__ == "__main__":
    unittest.main()
