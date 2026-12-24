import fs from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

const SWAGGER_API_TARGET = process.env.VITE_SWAGGER_API_URL || "http://localhost:8000";
const SAMPLE_MAPS_DIR = path.resolve(__dirname, "../maps");

/**
 * Optional read-only dev middleware that exposes sample PNG/PGM files from
 * ../maps so users can try the WebUI immediately.
 */
function sampleMapsDevPlugin(): Plugin {
  const handleSampleRequest = (
    req: { url?: string },
    res: {
      statusCode: number;
      setHeader: (k: string, v: string) => void;
      end: (body?: string | Buffer) => void;
    },
    next: () => void,
  ) => {
    const url = req.url || "";
    if (url === "/sample-maps" || url === "/sample-maps/") {
      if (!fs.existsSync(SAMPLE_MAPS_DIR)) {
        res.setHeader("Content-Type", "application/json");
        res.end("[]");
        return;
      }
      const files = fs
        .readdirSync(SAMPLE_MAPS_DIR)
        .filter((name) => /\.(png|pgm)$/i.test(name))
        .sort()
        .map((filename) => ({
          name: filename.replace(/\.[^.]+$/, ""),
          filename,
        }));
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(files));
      return;
    }

    if (url.startsWith("/sample-maps/")) {
      const requested = decodeURIComponent(url.slice("/sample-maps/".length).split("?")[0]);
      const safeName = path.basename(requested);
      const target = path.resolve(SAMPLE_MAPS_DIR, safeName);
      if (
        safeName === requested &&
        target.startsWith(SAMPLE_MAPS_DIR + path.sep) &&
        fs.existsSync(target) &&
        fs.statSync(target).isFile()
      ) {
        const isPgm = /\.pgm$/i.test(safeName);
        res.setHeader("Content-Type", isPgm ? "image/x-portable-graymap" : "image/png");
        res.end(fs.readFileSync(target));
        return;
      }
      res.statusCode = 404;
      res.end("Not found");
      return;
    }
    next();
  };

  return {
    name: "swagger-sample-maps",
    configureServer(server) {
      server.middlewares.use(handleSampleRequest);
    },
    configurePreviewServer(server) {
      server.middlewares.use(handleSampleRequest);
    },
  };
}

export default defineConfig({
  plugins: [react(), sampleMapsDevPlugin()],
  server: {
    host: "0.0.0.0",
    port: 5173,
    proxy: {
      "/v1": {
        target: SWAGGER_API_TARGET,
        changeOrigin: true,
      },
    },
  },
  preview: {
    host: "0.0.0.0",
    port: 4173,
    proxy: {
      "/v1": {
        target: SWAGGER_API_TARGET,
        changeOrigin: true,
      },
    },
  },
});
