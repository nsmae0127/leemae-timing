import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { prepareTossStorage } from "./bridge/storageMigration";
import { isIosApp } from "./platform/runtime";
import "./styles.css";

async function startApp() {
  if (isIosApp) {
    const { installIosLifecycle } = await import("./platform/ios/lifecycle");
    await installIosLifecycle();
  }
  const storageResult = await prepareTossStorage();
  if (storageResult === "retry-next-launch") {
    // Do not log the snapshot: it can contain user-specific reward receipts.
    console.warn("SDK storage migration deferred; existing local data was retained.");
  }
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void startApp();
