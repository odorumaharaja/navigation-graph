from dataclasses import dataclass

import numpy as np

from .types import Point


@dataclass(frozen=True)
class MapTransform:
    """Rigid 2D transform between image pixel coordinates and world coordinates.

    Image coordinates use ``(row, col)`` with the origin at the top-left corner,
    ``row`` increasing downward, and ``col`` increasing rightward.
    World coordinates use a right-handed frame with the origin at the bottom-left
    corner of the map (shifted by ``x_offset``, ``y_offset`` and rotated by
    ``rotation`` radians around the Z axis).
    """

    resolution: float
    x_offset: float
    y_offset: float
    cos_rot: float
    sin_rot: float

    @classmethod
    def from_map(
        cls,
        image_height: int,
        resolution: float,
        x_offset: float = 0.0,
        y_offset: float = 0.0,
        rotation: float = 0.0,
    ) -> "MapTransform":
        if resolution <= 0.0:
            raise ValueError(f"resolution must be positive, got {resolution}")
        return cls(
            resolution=resolution,
            x_offset=x_offset,
            y_offset=y_offset + image_height * resolution,
            cos_rot=float(np.cos(rotation)),
            sin_rot=float(np.sin(rotation)),
        )

    def pixel_to_world(self, row: float, col: float) -> Point:
        local_x = col * self.resolution
        local_y = -row * self.resolution
        world_x = local_x * self.cos_rot - local_y * self.sin_rot + self.x_offset
        world_y = local_x * self.sin_rot + local_y * self.cos_rot + self.y_offset
        return Point(x=float(world_x), y=float(world_y), z=0.0)

    def world_to_pixel(self, point: Point) -> tuple[int, int]:
        dx = point.x - self.x_offset
        dy = point.y - self.y_offset
        local_x = dx * self.cos_rot + dy * self.sin_rot
        local_y = -dx * self.sin_rot + dy * self.cos_rot
        col = local_x / self.resolution
        row = -local_y / self.resolution
        return (int(round(row)), int(round(col)))
