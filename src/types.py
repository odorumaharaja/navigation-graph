from dataclasses import dataclass

import numpy as np


@dataclass(frozen=True)
class Color:
    """RGB color tuple with values in the inclusive range [0, 255]."""

    r: int
    g: int
    b: int

    def __post_init__(self) -> None:
        for channel_name, value in (("r", self.r), ("g", self.g), ("b", self.b)):
            if not (0 <= value <= 255):
                raise ValueError(f"Color channel '{channel_name}' must be between 0 and 255, got {value}")

    def to_tuple(self) -> tuple[int, int, int]:
        return (self.r, self.g, self.b)


@dataclass
class Point:
    """3D point in world coordinates."""

    x: float
    y: float
    z: float = 0.0

    def to_nparray(self) -> np.ndarray:
        return np.array([self.x, self.y, self.z], dtype=np.float64)

    @classmethod
    def from_nparray(cls, arr: np.ndarray) -> "Point":
        z = float(arr[2]) if len(arr) > 2 else 0.0
        return cls(x=float(arr[0]), y=float(arr[1]), z=z)
