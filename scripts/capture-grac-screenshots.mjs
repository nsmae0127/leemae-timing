import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const chromePath = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const outputDir = resolve("docs/grac-application/screenshots");
const userDataDir = resolve("tmp/chrome-grac-screenshots");
const remotePort = 9224;
const appUrl = process.env.APP_URL ?? "http://127.0.0.1:5174/";

mkdirSync(outputDir, { recursive: true });
mkdirSync(userDataDir, { recursive: true });

const chrome = spawn(chromePath, [
  "--headless=new",
  "--disable-gpu",
  "--no-first-run",
  "--no-default-browser-check",
  `--remote-debugging-port=${remotePort}`,
  `--user-data-dir=${userDataDir}`,
  "--window-size=390,844",
  "about:blank",
], { stdio: ["ignore", "ignore", "pipe"] });

chrome.stderr.on("data", () => {});

const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

async function cdpRequest(path, options) {
  const response = await fetch(`http://127.0.0.1:${remotePort}${path}`, options);
  if (!response.ok) throw new Error(`${path} failed: ${response.status}`);
  return response.json();
}

async function waitForChrome() {
  for (let index = 0; index < 80; index++) {
    try {
      await cdpRequest("/json/version");
      return;
    } catch {
      await delay(100);
    }
  }
  throw new Error("Chrome remote debugging endpoint did not become ready.");
}

class CdpClient {
  constructor(url) {
    this.nextId = 1;
    this.pending = new Map();
    this.socket = new WebSocket(url);
    this.socket.addEventListener("message", event => {
      const message = JSON.parse(event.data);
      if (message.id && this.pending.has(message.id)) {
        const { resolve, reject } = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) reject(new Error(message.error.message));
        else resolve(message.result);
      }
    });
  }

  async open() {
    if (this.socket.readyState === WebSocket.OPEN) return;
    await new Promise((resolve, reject) => {
      this.socket.addEventListener("open", resolve, { once: true });
      this.socket.addEventListener("error", reject, { once: true });
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    this.socket.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
    });
  }

  close() {
    this.socket.close();
  }
}

async function clickText(client, text) {
  const expression = `
    (() => {
      const nodes = [...document.querySelectorAll('button, [role="button"]')];
      const target = nodes.find(node => (node.textContent || '').includes(${JSON.stringify(text)}));
      if (!target) return false;
      target.click();
      return true;
    })()
  `;
  const result = await client.send("Runtime.evaluate", { expression, returnByValue: true });
  if (!result.result.value) throw new Error(`Could not click text: ${text}`);
  await delay(600);
}

async function clickFirstStage(client) {
  const result = await client.send("Runtime.evaluate", {
    expression: `
      (() => {
        const buttons = [...document.querySelectorAll('button')];
        const stage = buttons.find(button => (button.textContent || '').includes('1'));
        if (!stage) return false;
        stage.click();
        return true;
      })()
    `,
    returnByValue: true,
  });
  if (!result.result.value) throw new Error("Could not select first stage.");
  await delay(400);
}

async function screenshot(client, filename) {
  const result = await client.send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: false,
  });
  writeFileSync(join(outputDir, filename), Buffer.from(result.data, "base64"));
}

try {
  await waitForChrome();
  const tab = await cdpRequest("/json/new", { method: "PUT" });
  const client = new CdpClient(tab.webSocketDebuggerUrl);
  await client.open();
  await client.send("Page.enable");
  await client.send("Runtime.enable");
  await client.send("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 844,
    deviceScaleFactor: 2,
    mobile: true,
  });
  await client.send("Page.navigate", { url: appUrl });
  await delay(1800);

  await screenshot(client, "01-home.png");
  await clickText(client, "스테이지");
  await delay(800);
  await screenshot(client, "02-stage-select.png");
  await clickText(client, "1단계 도전하기");
  await delay(700);
  await screenshot(client, "03-stage-ready.png");
  await clickText(client, "게임 시작하기");
  await delay(1000);
  await screenshot(client, "04-playing.png");
  await clickText(client, "정 지");
  await delay(1200);
  await screenshot(client, "05-result.png");
  await client.send("Page.navigate", { url: appUrl });
  await delay(1200);
  await clickText(client, "데일리 랭킹전");
  await delay(700);
  await screenshot(client, "06-daily-ranking-ready.png");
  await clickText(client, "#");
  await delay(700);
  await screenshot(client, "07-leaderboard.png");
  await client.send("Page.navigate", { url: appUrl });
  await delay(1200);
  await clickText(client, "첫 발걸음");
  await delay(700);
  await screenshot(client, "08-title-collection.png");

  client.close();
} finally {
  chrome.kill("SIGTERM");
}
