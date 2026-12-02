import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

const projectRoot = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig(({ mode }) => {
  const desktopBuild = mode === "desktop";
  const androidBuild = mode === "android";
  return {
    base: desktopBuild || androidBuild ? "./" : "/",
    plugins: [
      react(),
      ...(desktopBuild || androidBuild
        ? []
        : [
            VitePWA({
              registerType: "autoUpdate",
              includeAssets: [
                "favicon.svg",
                "favicon-16.png",
                "favicon-32.png",
                "apple-touch-icon.png",
                "anytoany-mark.svg",
              ],
              manifest: {
                name: "AnyToAny Universal File Converter",
                short_name: "AnyToAny",
                description: "Private, local-first file conversion across compatible formats.",
                theme_color: "#f6f6f3",
                background_color: "#f6f6f3",
                display: "standalone",
                start_url: "/",
                icons: [
                  { src: "/pwa-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
                  { src: "/pwa-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
                  {
                    src: "/pwa-512-maskable.png",
                    sizes: "512x512",
                    type: "image/png",
                    purpose: "maskable",
                  },
                ],
              },
              workbox: {
                globPatterns: ["**/*.{js,css,html,svg,webmanifest,wasm}"],
                globIgnores: [
                  "**/assets/heic-to-*.js",
                  "**/assets/pdf.worker-*.mjs",
                  "**/assets/pdf.worker-*.js",
                  "**/assets/universal-conversion.worker-*.js",
                  "**/assets/magick-wasm-*.js",
                  "**/assets/magick-*.wasm",
                  "**/assets/ffmpeg-core-*.js",
                  "**/assets/*.wasm",
                ],
                runtimeCaching: [
                  {
                    urlPattern:
                      /\/assets\/(?:heic-to|pdf\.worker|magick-wasm|magick|ffmpeg-core|universal-conversion\.worker)[^/]*\.(?:js|mjs|wasm)$/,
                    handler: "CacheFirst",
                    options: {
                      cacheName: "anytoany-local-codecs",
                      cacheableResponse: { statuses: [200] },
                      expiration: { maxEntries: 8, maxAgeSeconds: 31536000 },
                    },
                  },
                ],
                cleanupOutdatedCaches: true,
              },
            }),
          ]),
    ],
    resolve:
      desktopBuild || androidBuild
        ? {
            alias: {
              "virtual:pwa-register": path.resolve(projectRoot, "src/web/pwa-register-desktop.ts"),
            },
          }
        : undefined,
    worker: {
      format: "es",
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks(id: string) {
            if (id.includes("@imagemagick/magick-wasm")) return "magick-wasm";
            if (id.includes("pdfjs-dist")) return "pdf-engine";
            if (id.includes("pdf-lib")) return "pdf-tools";
          },
        },
      },
    },
    server: { host: "0.0.0.0" },
  };
});
