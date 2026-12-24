import { describe, expect, it } from "vitest";
import {
  checkLineCollision,
  computeLocalAstarRoute,
  countConnectedComponents,
  csrToGraph,
  graphToCsr,
  graphToGml,
  pixelToWorld,
  worldToPixel,
} from "../utils/coordinates";
import { computeInflatedMask, decodePgm, parseRosMapYaml } from "../utils/pgm";

describe("PGM & ROS YAML decoding", () => {
  it("decodes P2 ASCII PGM with comments", () => {
    const text = "P2\n# occupancy grid\n3 2\n255\n0 128 255\n255 64 0\n";
    const decoded = decodePgm(new TextEncoder().encode(text).buffer);
    expect(decoded.width).toBe(3);
    expect(decoded.height).toBe(2);
    expect(decoded.format).toBe("PGM (P2)");
    expect(decoded.is16Bit).toBe(false);
    expect(Array.from(decoded.gray)).toEqual([0, 128, 255, 255, 64, 0]);
  });

  it("decodes P5 binary PGM", () => {
    const header = new TextEncoder().encode("P5\n2 2\n255\n");
    const bytes = new Uint8Array(header.length + 4);
    bytes.set(header);
    bytes.set([10, 200, 50, 250], header.length);
    const decoded = decodePgm(bytes.buffer);
    expect(decoded.width).toBe(2);
    expect(decoded.height).toBe(2);
    expect(decoded.format).toBe("PGM (P5)");
    expect(Array.from(decoded.gray)).toEqual([10, 200, 50, 250]);
  });

  it("parses ROS nav2 map.yaml metadata", () => {
    const yaml = "image: map.pgm\nresolution: 0.05\norigin: [-10.5, -4.2, 0.25]\nfree_thresh: 0.196\n";
    const parsed = parseRosMapYaml(yaml);
    expect(parsed.resolution).toBe(0.05);
    expect(parsed.x_offset).toBe(-10.5);
    expect(parsed.y_offset).toBe(-4.2);
    expect(parsed.rotation).toBe(0.25);
    expect(parsed.occupancy_threshold).toBe(205);
  });
});

describe("Coordinate transforms, CSR conversion, EDT, and A*", () => {
  it("round-trips pixelToWorld <-> worldToPixel with offset and rotation", () => {
    const tf = { resolution: 0.05, x_offset: 1.5, y_offset: -2.2, rotation: 0.42 };
    const w = pixelToWorld(42, 73, tf, 200);
    const back = worldToPixel(w.x, w.y, tf, 200);
    expect(back.row).toBe(42);
    expect(back.col).toBe(73);
  });

  it("converts SWAGGER CsrGraph to editable nodes/edges and back to CSR & GML", () => {
    const tf = { resolution: 0.05, x_offset: 0, y_offset: 0, rotation: 0 };
    const p0 = pixelToWorld(10, 10, tf, 50);
    const p1 = pixelToWorld(10, 20, tf, 50);
    const p2 = pixelToWorld(20, 20, tf, 50);

    const csr = {
      nodes: [p0, p1, p2],
      offsets: [0, 1, 3, 4],
      edges: [1, 0, 2, 1],
      weights: [0.5, 0.5, 0.5, 0.5],
    };

    const { nodes, edges } = csrToGraph(csr, tf, 50);
    expect(nodes).toHaveLength(3);
    expect(edges).toHaveLength(2);
    expect(nodes[0].row).toBe(10);
    expect(nodes[0].col).toBe(10);
    expect(countConnectedComponents(nodes, edges)).toBe(1);

    const rebuiltCsr = graphToCsr(nodes, edges);
    expect(rebuiltCsr.nodes).toHaveLength(3);
    expect(rebuiltCsr.edges).toEqual([1, 0, 2, 1]);

    const gml = graphToGml(nodes, edges);
    expect(gml).toContain("graph [");
    expect(gml).toContain("source 0");
    expect(gml).toContain("target 1");

    const route = computeLocalAstarRoute(nodes, edges, p0, p2);
    expect(route.length).toBe(5); // start + 3 nodes + goal
  });

  it("computes exact 2D inflated safety mask and detects line collisions", () => {
    const w = 20;
    const h = 20;
    const gray = new Uint8Array(w * h).fill(255);
    gray[10 * w + 10] = 0; // single obstacle pixel in center

    const mask = computeInflatedMask(w, h, gray, 127, 0.15, 0.05); // radius = 3 px
    expect(mask[10 * w + 10]).toBe(1); // obstacle
    expect(mask[10 * w + 12]).toBe(1); // dist 2 < 3 -> inflated
    expect(mask[10 * w + 14]).toBe(0); // dist 4 >= 3 -> free
    expect(mask[0]).toBe(1); // map border pad

    expect(checkLineCollision({ row: 10, col: 5 }, { row: 10, col: 15 }, mask, w, h)).toBe(true);
    expect(checkLineCollision({ row: 4, col: 4 }, { row: 4, col: 15 }, mask, w, h)).toBe(false);
  });
});
