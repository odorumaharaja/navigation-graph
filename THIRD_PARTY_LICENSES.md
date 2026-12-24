# Third-Party Licenses

This repository incorporates code derived from the following third-party project:

## SWAGGER

- **Repository**: https://github.com/nvidia-isaac/SWAGGER
- **Copyright**: Copyright (c) 2025 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
- **License**: Apache License 2.0 (see [LICENSE](https://github.com/nvidia-isaac/SWAGGER/blob/main/LICENSE) and the repository's [LICENSE](./LICENSE))

### Covered Directories

The files under the following directories originate from / are derived from [SWAGGER](https://github.com/nvidia-isaac/SWAGGER), and are governed by SWAGGER's license (Apache-2.0):

- `docs/swagger/`
  - `docs/swagger/algorithm.md`
  - `docs/swagger/evaluation.md`
  - `docs/swagger/tutorial.md`
  - `docs/swagger/images/`
- `scripts/`
  - `scripts/evaluate_graph.py`
  - `scripts/generate_graph.py`
  - `scripts/rest_api.py`
  - `scripts/test_api_client.py`
- `src/graph_generator/swagger/`
  - `src/graph_generator/swagger/__init__.py`
  - `src/graph_generator/swagger/waypoint_graph_generator.py`

### Apache License 2.0 Notice

```text
SPDX-FileCopyrightText: Copyright (c) 2025 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
SPDX-License-Identifier: Apache-2.0

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
```

---

## GSRM / GSORM (miriam)

- **Repository**: https://github.com/ct2034/miriam/tree/main/roadmaps/gsorm
- **Paper**: *GSRM: Building Roadmaps for Query-Efficient and Near-Optimal Path Planning Using a Reaction Diffusion System* (https://arxiv.org/abs/2410.11024)
- **License**: GNU General Public License v3.0 (GPL-3.0) — see the upstream [LICENSE](https://github.com/ct2034/miriam/blob/main/LICENSE)

### Covered Directory

The implementation under the following directory is derived from / references the GSORM implementation and GSRM paper above, and follows the upstream source's license terms:

- `src/graph_generator/GRSM/`
  - `src/graph_generator/GRSM/__init__.py`
  - `src/graph_generator/GRSM/grsm_graph_generator.py`

---

## G2VD (G^2VD Planner)

- **Paper**: *G^2VD Planner: Efficient Motion Planning With Grid-based Generalized Voronoi Diagrams* (https://arxiv.org/abs/2201.12981v4)
- **Repository**: https://github.com/NKU-MobFly-Robotics/g2vd_planner
- **License**: BSD 3-Clause License — see the upstream [LICENSE](https://github.com/NKU-MobFly-Robotics/g2vd_planner/blob/main/LICENSE)

### Covered Directory

The implementation under the following directory references the G²VD paper and repository above, and follows the upstream source's license terms:

- `src/graph_generator/G2VD/`
  - `src/graph_generator/G2VD/__init__.py`
  - `src/graph_generator/G2VD/g2vd_graph_generator.py`

### Implementation Note

As of writing, the upstream repository does not yet release source code (only README, LICENSE, and figures). Accordingly, `src/graph_generator/G2VD/` is implemented from the concepts described in the paper as:
1. G²VD ridge extraction using Euclidean Distance Transform (EDT) nearest-obstacle labels,
2. skeletonization of the Voronoi ridges, and
3. topological branch/junction sampling into a navigation graph.
