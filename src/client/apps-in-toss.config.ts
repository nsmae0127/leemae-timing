import { defineConfig } from "@apps-in-toss/web-framework/config";

export default defineConfig({
  appName: "leemae-timing",
  brand: {
    primaryColor: "#3182F6",
  },
  permissions: [],
  webBundleDir: "dist",
  navigationBar: {
    withBackButton: false,
    withHomeButton: false,
    withTitle: true,
    transparentBackground: true,
    theme: "dark",
  },
  webView: {
    bounces: false,
    pullToRefreshEnabled: false,
    overScrollMode: "never",
    allowsBackForwardNavigationGestures: false,
  },
});
