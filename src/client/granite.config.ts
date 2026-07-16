import { defineConfig } from "@apps-in-toss/web-framework/config";

const webHost = process.env.AIT_WEB_HOST ?? "localhost";

export default defineConfig({
  appName: "leemae-timing",
  brand: {
    displayName: "타이밍",
    primaryColor: "#3182F6",
    icon: "https://static.toss.im/appsintoss/22811/970ff8f1-0865-4196-8167-86ad42f25bdc.png",
  },
  web: {
    host: webHost,
    port: 5173,
    commands: {
      dev: "vite --host 0.0.0.0",
      build: "tsc -b && vite build",
    },
  },
  permissions: [],
  outdir: "dist",
  navigationBar: {
    withBackButton: false,
    withHomeButton: false,
    withTitle: false,
    transparentBackground: true,
    theme: "dark",
  },
  webViewProps: {
    type: "game",
    bounces: false,
    pullToRefreshEnabled: false,
    overScrollMode: "never",
    allowsBackForwardNavigationGestures: false,
  },
});
