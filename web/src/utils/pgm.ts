import type { LoadedMap } from "../types/graph";

export interface DecodedPgm {
  width: number;
  height: number;
  gray: Uint8Array;
  format: string;
  is16Bit: boolean;
}

/**
 * Decode a PGM (P2 ASCII or P5 Binary, 8-bit or 16-bit) ArrayBuffer into 8-bit grayscale data.
 */
export function decodePgm(buffer: ArrayBuffer): DecodedPgm {
  const bytes = new Uint8Array(buffer);
  let pos = 0;

  const skipWhitespaceAndComments = () => {
    while (pos < bytes.length) {
      const ch = bytes[pos];
      if (ch === 35) {
        while (pos < bytes.length && bytes[pos] !== 10) pos++;
      } else if (ch === 32 || ch === 9 || ch === 10 || ch === 13) {
        pos++;
      } else {
        break;
      }
    }
  };

  const readToken = (): string => {
    skipWhitespaceAndComments();
    const start = pos;
    while (pos < bytes.length) {
      const ch = bytes[pos];
      if (ch === 32 || ch === 9 || ch === 10 || ch === 13 || ch === 35) break;
      pos++;
    }
    return new TextDecoder("ascii").decode(bytes.subarray(start, pos));
  };

  const magic = readToken();
  if (magic !== "P5" && magic !== "P2") {
    throw new Error(`サポートされていないPGM形式です: "${magic}" (P2 / P5 のみ対応)`);
  }

  const width = parseInt(readToken(), 10);
  const height = parseInt(readToken(), 10);
  const maxVal = parseInt(readToken(), 10);

  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error("PGMヘッダーの画像サイズが不正です");
  }
  if (!Number.isFinite(maxVal) || maxVal <= 0 || maxVal > 65535) {
    throw new Error(`PGMの maxval が不正です: ${maxVal}`);
  }

  const pixelCount = width * height;
  const gray = new Uint8Array(pixelCount);
  const is16Bit = maxVal > 255;

  if (magic === "P5") {
    if (pos < bytes.length && (bytes[pos] === 32 || bytes[pos] === 9 || bytes[pos] === 10 || bytes[pos] === 13)) {
      pos++;
    }
    if (!is16Bit) {
      if (pos + pixelCount > bytes.length) {
        throw new Error("PGM (P5) のデータ長が不足しています");
      }
      if (maxVal === 255) {
        gray.set(bytes.subarray(pos, pos + pixelCount));
      } else {
        for (let i = 0; i < pixelCount; i++) {
          gray[i] = Math.round((bytes[pos + i] * 255) / maxVal);
        }
      }
    } else {
      if (pos + pixelCount * 2 > bytes.length) {
        throw new Error("16-bit PGM (P5) のデータ長が不足しています");
      }
      for (let i = 0; i < pixelCount; i++) {
        const val16 = (bytes[pos + i * 2] << 8) | bytes[pos + i * 2 + 1];
        gray[i] = Math.round((val16 * 255) / maxVal);
      }
    }
  } else {
    for (let i = 0; i < pixelCount; i++) {
      const tok = readToken();
      if (!tok) throw new Error("PGM (P2) のピクセルデータが不足しています");
      const val = parseInt(tok, 10);
      gray[i] = maxVal === 255 ? Math.max(0, Math.min(255, val)) : Math.round((val * 255) / maxVal);
    }
  }

  return { width, height, gray, format: `PGM (${magic})`, is16Bit };
}

export function grayscaleToCanvas(width: number, height: number, gray: Uint8Array): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  const imgData = ctx.createImageData(width, height);
  const dst = imgData.data;
  for (let i = 0; i < gray.length; i++) {
    const v = gray[i];
    const j = i * 4;
    dst[j] = v;
    dst[j + 1] = v;
    dst[j + 2] = v;
    dst[j + 3] = 255;
  }
  ctx.putImageData(imgData, 0, 0);
  return canvas;
}

async function canvasToPngFile(canvas: HTMLCanvasElement, filename: string): Promise<File> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("PNG変換に失敗しました"))), "image/png");
  });
  return new File([blob], filename, { type: "image/png" });
}

/**
 * Decode a user-selected PNG or PGM file into a renderable canvas + grayscale pixel buffer
 * + a File guaranteed to be accepted by unmodified SWAGGER REST API (/v1/graph/generate).
 */
export async function loadMapImageFile(file: File): Promise<LoadedMap> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".pgm")) {
    const buf = await file.arrayBuffer();
    const { width, height, gray, format, is16Bit } = decodePgm(buf);
    const canvas = grayscaleToCanvas(width, height, gray);
    // Unmodified SWAGGER REST API requires 8-bit image with MIME starting with "image/".
    // For 8-bit PGM, send the raw PGM directly with image/x-portable-graymap;
    // for 16-bit PGM, convert losslessly to 8-bit PNG so SWAGGER accepts it cleanly.
    const uploadFile = is16Bit
      ? await canvasToPngFile(canvas, file.name.replace(/\.pgm$/i, ".png"))
      : new File([buf], file.name, { type: "image/x-portable-graymap" });

    return {
      file,
      uploadFile,
      name: file.name,
      format,
      width,
      height,
      gray,
      canvas,
    };
  }

  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`画像の読み込みに失敗しました: ${file.name}`));
      el.src = url;
    });

    const width = img.naturalWidth;
    const height = img.naturalHeight;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(img, 0, 0);

    const rgba = ctx.getImageData(0, 0, width, height).data;
    const gray = new Uint8Array(width * height);
    for (let i = 0; i < gray.length; i++) {
      const j = i * 4;
      gray[i] = Math.round(0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2]);
    }

    const ext = lower.includes(".") ? lower.split(".").pop()!.toUpperCase() : "IMAGE";
    const uploadFile = file.type.startsWith("image/")
      ? file
      : new File([await file.arrayBuffer()], file.name, { type: "image/png" });

    return {
      file,
      uploadFile,
      name: file.name,
      format: ext,
      width,
      height,
      gray,
      canvas,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function buildThresholdCanvas(
  width: number,
  height: number,
  gray: Uint8Array,
  threshold: number,
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  const imgData = ctx.createImageData(width, height);
  const dst = imgData.data;
  for (let i = 0; i < gray.length; i++) {
    const free = gray[i] > threshold;
    const j = i * 4;
    if (free) {
      dst[j] = 226;
      dst[j + 1] = 232;
      dst[j + 2] = 240;
      dst[j + 3] = 255;
    } else {
      dst[j] = 30;
      dst[j + 1] = 41;
      dst[j + 2] = 59;
      dst[j + 3] = 255;
    }
  }
  ctx.putImageData(imgData, 0, 0);
  return canvas;
}

/**
 * Felzenszwalb & Huttenlocher 1D squared Euclidean distance transform in O(n).
 */
function edt1d(
  f: Float32Array,
  n: number,
  d: Float32Array,
  v: Int32Array,
  z: Float32Array,
): void {
  let k = 0;
  v[0] = 0;
  z[0] = -Infinity;
  z[1] = Infinity;

  for (let q = 1; q < n; q++) {
    let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = Infinity;
  }

  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const diff = q - v[k];
    d[q] = diff * diff + f[v[k]];
  }
}

/**
 * Compute exact 2D inflated obstacle mask matching SWAGGER's _distance_transform
 * (1-pixel zero border pad + exact L2 EDT < safety_distance / resolution).
 * Returns Uint8Array of length width*height where 1 = obstacle or inside safety margin, 0 = free.
 */
export function computeInflatedMask(
  width: number,
  height: number,
  gray: Uint8Array,
  occupancyThreshold: number,
  safetyDistanceMeters: number,
  resolution: number,
): Uint8Array {
  const pad = 1;
  const pw = width + 2 * pad;
  const ph = height + 2 * pad;
  const INF = 1e12;

  const grid = new Float32Array(pw * ph);
  // Pad border = obstacle (distance 0)
  for (let r = 0; r < ph; r++) {
    for (let c = 0; c < pw; c++) {
      if (r === 0 || r === ph - 1 || c === 0 || c === pw - 1) {
        grid[r * pw + c] = 0;
      } else {
        const isFree = gray[(r - pad) * width + (c - pad)] > occupancyThreshold;
        grid[r * pw + c] = isFree ? INF : 0;
      }
    }
  }

  const maxDim = Math.max(pw, ph);
  const f = new Float32Array(maxDim);
  const d = new Float32Array(maxDim);
  const v = new Int32Array(maxDim);
  const z = new Float32Array(maxDim + 1);

  // Transform along columns
  for (let c = 0; c < pw; c++) {
    for (let r = 0; r < ph; r++) f[r] = grid[r * pw + c];
    edt1d(f, ph, d, v, z);
    for (let r = 0; r < ph; r++) grid[r * pw + c] = d[r];
  }

  // Transform along rows
  for (let r = 0; r < ph; r++) {
    const rowOff = r * pw;
    for (let c = 0; c < pw; c++) f[c] = grid[rowOff + c];
    edt1d(f, pw, d, v, z);
    for (let c = 0; c < pw; c++) grid[rowOff + c] = d[c];
  }

  const radiusPx = resolution > 0 ? safetyDistanceMeters / resolution : 0;
  const radiusSq = radiusPx * radiusPx;
  const mask = new Uint8Array(width * height);

  for (let r = 0; r < height; r++) {
    const srcRow = (r + pad) * pw + pad;
    const dstRow = r * width;
    for (let c = 0; c < width; c++) {
      mask[dstRow + c] = grid[srcRow + c] < radiusSq ? 1 : 0;
    }
  }

  return mask;
}

/**
 * Render an RGBA overlay canvas highlighting only the inflated safety margin around obstacles.
 */
export function buildSafetyZoneCanvas(
  width: number,
  height: number,
  gray: Uint8Array,
  inflatedMask: Uint8Array,
  occupancyThreshold: number,
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  const imgData = ctx.createImageData(width, height);
  const dst = imgData.data;

  for (let i = 0; i < gray.length; i++) {
    const isFreeOriginal = gray[i] > occupancyThreshold;
    if (inflatedMask[i] === 1 && isFreeOriginal) {
      const j = i * 4;
      dst[j] = 245;
      dst[j + 1] = 158;
      dst[j + 2] = 11;
      dst[j + 3] = 95;
    }
  }
  ctx.putImageData(imgData, 0, 0);
  return canvas;
}

export interface RosMapYamlParams {
  resolution?: number;
  x_offset?: number;
  y_offset?: number;
  rotation?: number;
  occupancy_threshold?: number;
}

/**
 * Lightweight parser for standard ROS nav2 map.yaml files.
 */
export function parseRosMapYaml(yamlText: string): RosMapYamlParams {
  const result: RosMapYamlParams = {};

  const resMatch = yamlText.match(/^\s*resolution\s*:\s*([+-]?\d*\.?\d+(?:[eE][+-]?\d+)?)/m);
  if (resMatch) result.resolution = parseFloat(resMatch[1]);

  const originMatch = yamlText.match(
    /^\s*origin\s*:\s*\[\s*([+-]?\d*\.?\d+(?:[eE][+-]?\d+)?)\s*,\s*([+-]?\d*\.?\d+(?:[eE][+-]?\d+)?)\s*,\s*([+-]?\d*\.?\d+(?:[eE][+-]?\d+)?)\s*\]/m,
  );
  if (originMatch) {
    result.x_offset = parseFloat(originMatch[1]);
    result.y_offset = parseFloat(originMatch[2]);
    result.rotation = parseFloat(originMatch[3]);
  }

  const freeMatch = yamlText.match(/^\s*free_thresh\s*:\s*([+-]?\d*\.?\d+)/m);
  if (freeMatch) {
    const freeThresh = parseFloat(freeMatch[1]);
    if (freeThresh >= 0 && freeThresh <= 1) {
      result.occupancy_threshold = Math.round(255 * (1 - freeThresh));
    }
  }

  return result;
}
