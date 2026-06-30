const serverWsUrl = process.env.VITE_SERVER_WS_URL;

function fail(message) {
  console.error(message);
  process.exit(1);
}

if (!serverWsUrl) {
  fail("VITE_SERVER_WS_URL is required for Apps in Toss deployment builds.");
}

let parsedUrl;
try {
  parsedUrl = new URL(serverWsUrl);
} catch {
  fail(`VITE_SERVER_WS_URL must be a valid URL. Received: ${serverWsUrl}`);
}

if (parsedUrl.protocol !== "wss:") {
  fail("VITE_SERVER_WS_URL must use wss:// for Apps in Toss deployment builds.");
}

const hostname = parsedUrl.hostname.toLowerCase();
const isPrivateHost =
  hostname === "localhost" ||
  hostname === "0.0.0.0" ||
  hostname.startsWith("127.") ||
  hostname.startsWith("10.") ||
  hostname.startsWith("192.168.") ||
  hostname.endsWith(".local") ||
  /^172\.(1[6-9]|2\d|3[0-1])\./.test(hostname);

if (isPrivateHost) {
  fail("VITE_SERVER_WS_URL must point to a public production WebSocket endpoint.");
}
