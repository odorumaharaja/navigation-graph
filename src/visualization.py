import os

import networkx as nx
import numpy as np
from PIL import Image
from skimage.draw import disk, line

from .types import Color


def render_graph_image(
    occupancy_map: np.ndarray,
    graph: nx.Graph,
    edge_color: Color,
    node_color: Color,
    node_radius: int = 2,
) -> np.ndarray:
    """Render a waypoint graph overlaid on a grayscale occupancy grid."""
    gray = np.asarray(occupancy_map, dtype=np.uint8)
    canvas = np.stack([gray, gray, gray], axis=-1)
    height, width = gray.shape

    edge_rgb = edge_color.to_tuple()
    for src, dst in graph.edges():
        sr, sc = graph.nodes[src]["pixel"]
        dr, dc = graph.nodes[dst]["pixel"]
        rr, cc = line(int(sr), int(sc), int(dr), int(dc))
        mask = (rr >= 0) & (rr < height) & (cc >= 0) & (cc < width)
        canvas[rr[mask], cc[mask]] = edge_rgb

    node_rgb = node_color.to_tuple()
    for _, pixel in graph.nodes(data="pixel"):
        rr, cc = disk((int(pixel[0]), int(pixel[1])), node_radius + 1e-3, shape=(height, width))
        canvas[rr, cc] = node_rgb

    return canvas


def save_graph_image(canvas: np.ndarray, output_path: str | os.PathLike) -> None:
    """Write an RGB uint8 image array to disk."""
    os.makedirs(os.path.dirname(os.path.abspath(output_path)), exist_ok=True)
    Image.fromarray(np.asarray(canvas, dtype=np.uint8), mode="RGB").save(output_path)
