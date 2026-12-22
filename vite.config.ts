import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

const appVersion = `${process.env.npm_package_version ?? "0.0.0"}+${process.env.GITHUB_SHA?.slice(0, 7) ?? "dev"}`;

export default defineConfig(({ mode }) => {
  const parent = process.env.VITE_PARENT_ORIGIN || "https://learning.home.arpa";
  if (new URL(parent).origin !== parent || !parent.startsWith("https://")) throw Error("Expected an exact HTTPS parent origin");
  const subject = mode === "russian" || mode === "multiplication" ? mode : "";
  const base = subject ? `/utilities/${subject}/` : "/utilities/";
  return {
    root: subject || ".",
    base,
    build: { outDir: resolve("dist", subject), emptyOutDir: true },
    define: { __APP_VERSION__: JSON.stringify(appVersion) },
    plugins: [
      react(),
      {
        name: "parent-api-csp",
        transformIndexHtml(html) {
          return html.replace("connect-src 'self';", "connect-src 'self' " + parent + ";");
        },
      },
      {
        name: "subject-public-assets",
        apply: "serve",
        configureServer(server) {
          if (subject) return;
          // In the combined dev server each subject still owns its public directory.
          server.middlewares.use((request, _response, next) => {
            request.url = request.url?.replace(
              /^(\/utilities\/(?:russian|multiplication)\/)(?=audio\/|icons\/|manifest\.webmanifest)/,
              "$1public/",
            );
            next();
          });
        },
      },
      VitePWA({
        registerType: "prompt",
        injectRegister: false,
        manifest: false,
        scope: base,
        workbox: {
          clientsClaim: true,
          // Workbox legacy-cache cleanup matches scope substrings. The root
          // scope also matches both child workers. Each worker still removes
          // stale entries from its own current precache during activation.
          cleanupOutdatedCaches: Boolean(subject),
          globPatterns: ["**/*.{css,html,js,json,png,svg,webmanifest}", ...(subject === "multiplication" ? [] : ["audio/**/*.pack"])],
          dontCacheBustURLsMatching: /(?:^assets\/|[a-f\d]{16}\.pack$)/,
          navigateFallback: "index.html",
          ...(subject ? { cacheId: "learning-" + subject } : {
            globIgnores: ["russian/**", "multiplication/**", "stt-lab/**"],
            navigateFallbackDenylist: [/^\/utilities\/(?:russian|multiplication|stt-lab)(?:\/|$)/],
          }),
        },
      }),
    ],
  };
});
