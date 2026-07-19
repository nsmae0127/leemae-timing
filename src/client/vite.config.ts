import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";
import { readFileSync } from "node:fs";

const connectSourceToken = "__TIMING_CONNECT_SRC__";
const clientPackage = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf8"),
) as { version: string };

export function createConnectSourceDirective(serverWsUrl: string | undefined, developmentServer = false) {
  const sources = ["'self'"];
  const configuredUrl = serverWsUrl?.trim();

  if (configuredUrl) {
    const parsedUrl = new URL(configuredUrl);
    if (parsedUrl.protocol !== "ws:" && parsedUrl.protocol !== "wss:") {
      throw new Error("VITE_SERVER_WS_URL must use ws:// or wss://.");
    }
    if (parsedUrl.username || parsedUrl.password) {
      throw new Error("VITE_SERVER_WS_URL must not contain credentials.");
    }
    sources.push(`${parsedUrl.protocol}//${parsedUrl.host}`);
  }

  if (developmentServer) {
    sources.push("ws:");
  }

  return [...new Set(sources)].join(" ");
}

export default defineConfig(({ command, mode }) => {
  const fileEnvironment = loadEnv(mode, process.cwd(), "VITE_");
  const serverWsUrl = process.env.VITE_SERVER_WS_URL ?? fileEnvironment.VITE_SERVER_WS_URL;
  const connectSources = createConnectSourceDirective(serverWsUrl, command === "serve");

  return {
    define: {
      __TIMING_APP_VERSION__: JSON.stringify(clientPackage.version),
    },
    plugins: [
      {
        name: "timing-csp-connect-src",
        transformIndexHtml(html) {
          const tokenCount = html.split(connectSourceToken).length - 1;
          if (tokenCount !== 1) {
            throw new Error(`Expected exactly one ${connectSourceToken} placeholder in index.html.`);
          }
          return html.replace(connectSourceToken, connectSources);
        },
      },
      react(),
      tailwindcss(),
    ],
    server: {
      host: "0.0.0.0",
      port: 5173,
    },
    preview: {
      host: "0.0.0.0",
      port: 4173,
    },
  };
});
