import { SafeAreaInsets } from "@apps-in-toss/web-framework";
import { isAppsInTossWebView } from "./toss";

export interface ViewportSafeAreaInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

const emptyInsets: ViewportSafeAreaInsets = {
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
};

const cssVariables = [
  "--ait-safe-top",
  "--ait-safe-right",
  "--ait-safe-bottom",
  "--ait-safe-left",
  "--ait-native-navigation-clearance",
] as const;

type ViewportRoot = Pick<HTMLElement, "style">;

interface SafeAreaBridge {
  get: () => Partial<ViewportSafeAreaInsets>;
  subscribe: (options: {
    onEvent: (value: Partial<ViewportSafeAreaInsets>) => void;
  }) => () => void;
}

function normalizeInset(value: unknown) {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(200, Math.max(0, value))
    : 0;
}

export function normalizeSafeAreaInsets(value: Partial<ViewportSafeAreaInsets> | undefined) {
  return {
    top: normalizeInset(value?.top),
    right: normalizeInset(value?.right),
    bottom: normalizeInset(value?.bottom),
    left: normalizeInset(value?.left),
  } satisfies ViewportSafeAreaInsets;
}

export function installAppsInTossViewport(
  root: ViewportRoot = document.documentElement,
  embedded = isAppsInTossWebView(),
  safeAreaBridge: SafeAreaBridge = SafeAreaInsets,
) {

  const applyInsets = (value: Partial<ViewportSafeAreaInsets> | undefined) => {
    const insets = normalizeSafeAreaInsets(value);
    root.style.setProperty("--ait-safe-top", `${insets.top}px`);
    root.style.setProperty("--ait-safe-right", `${insets.right}px`);
    root.style.setProperty("--ait-safe-bottom", `${insets.bottom}px`);
    root.style.setProperty("--ait-safe-left", `${insets.left}px`);
  };

  applyInsets(emptyInsets);
  root.style.setProperty("--ait-native-navigation-clearance", embedded ? "58px" : "0px");

  if (!embedded) {
    return () => {
      cssVariables.forEach(variable => root.style.removeProperty(variable));
    };
  }

  try {
    applyInsets(safeAreaBridge.get());
  } catch {
    // Fall back to CSS env() insets when an older Toss client lacks the constant bridge.
  }

  let unsubscribe = () => {};
  try {
    unsubscribe = safeAreaBridge.subscribe({
      onEvent: applyInsets,
    });
  } catch {
    // The initial insets are still usable when change subscriptions are unavailable.
  }

  return () => {
    unsubscribe();
    cssVariables.forEach(variable => root.style.removeProperty(variable));
  };
}
