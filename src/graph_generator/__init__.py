from src.base_graph_generator import (
    BaseNavigationGraphGenerator,
    BaseNavigationGraphGeneratorConfig,
)
from src.graph_generator.GRSM import (
    GRSMGraphGenerator,
    GRSMGraphGeneratorConfig,
)
from src.graph_generator.swagger import (
    WaypointGraphGenerator,
    WaypointGraphGeneratorConfig,
)

GENERATORS: dict[str, tuple[type[BaseNavigationGraphGenerator], type[BaseNavigationGraphGeneratorConfig]]] = {
    "swagger": (WaypointGraphGenerator, WaypointGraphGeneratorConfig),
    "grsm": (GRSMGraphGenerator, GRSMGraphGeneratorConfig),
}


def create_generator(
    algorithm: str = "swagger",
    config: BaseNavigationGraphGeneratorConfig | None = None,
) -> BaseNavigationGraphGenerator:
    """Instantiate a registered navigation graph generator by algorithm name."""
    key = algorithm.strip().lower()
    if key not in GENERATORS:
        available = ", ".join(sorted(GENERATORS))
        raise ValueError(f"Unknown algorithm '{algorithm}'. Available: {available}")
    generator_cls, config_cls = GENERATORS[key]
    return generator_cls(config=config if config is not None else config_cls())


__all__ = [
    "GENERATORS",
    "create_generator",
    "GRSMGraphGenerator",
    "GRSMGraphGeneratorConfig",
    "WaypointGraphGenerator",
    "WaypointGraphGeneratorConfig",
]
