import { loadEnv } from "vite";

const fileEnvironment = loadEnv("production", process.cwd(), "");
const environment = { ...fileEnvironment, ...process.env };
const serverWsUrl = environment.VITE_SERVER_WS_URL;
const authMode = environment.VITE_AUTH_MODE;
const buildProfile = environment.AIT_BUILD_PROFILE ?? "production";
const developmentAuthToken = environment.VITE_DEV_AUTH_TOKEN?.trim();
const clientFallback = environment.VITE_ENABLE_CLIENT_FALLBACK;
const shareUrl = environment.VITE_SHARE_URL?.trim();
const contactsViralModuleId =
  environment.VITE_CONTACTS_VIRAL_MODULE_ID?.trim();
const rankingPromotionEnabled =
  environment.VITE_RANKING_PROMOTION_ENABLED?.trim();
const rankingPromotionCode =
  environment.VITE_RANKING_PROMOTION_CODE?.trim();
const productionShareOrigin = "https://leemae-timing.apps.tossmini.com";
const productionContactsViralModuleId = "5cf78f1c-d0ab-45c3-a9b4-60b1069defdd";

function fail(message) {
  console.error(message);
  process.exit(1);
}

if (!serverWsUrl) {
  fail("VITE_SERVER_WS_URL is required for Apps in Toss deployment builds.");
}

if (buildProfile !== "production" && buildProfile !== "qa") {
  fail("AIT_BUILD_PROFILE must be either 'production' or 'qa'.");
}

const expectedAuthMode = buildProfile === "qa" ? "toss-qa" : "toss";
if (authMode !== expectedAuthMode) {
  fail(`VITE_AUTH_MODE must be '${expectedAuthMode}' for the ${buildProfile} AIT profile.`);
}

if (developmentAuthToken) {
  fail("VITE_DEV_AUTH_TOKEN must not be set for Apps in Toss deployment builds.");
}

if (clientFallback === "true") {
  fail("VITE_ENABLE_CLIENT_FALLBACK must not be enabled for Apps in Toss deployment builds.");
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

if (parsedUrl.username || parsedUrl.password || parsedUrl.hash || parsedUrl.search) {
  fail("VITE_SERVER_WS_URL must not contain credentials, query parameters, or a fragment.");
}

if (parsedUrl.pathname !== "/ws") {
  fail("VITE_SERVER_WS_URL must use the /ws endpoint.");
}

const hostname = parsedUrl.hostname.toLowerCase();
const unwrappedHostname = hostname.replace(/^\[|\]$/g, "");
const isPrivateHost =
  hostname === "localhost" ||
  hostname.endsWith(".localhost") ||
  hostname === "0.0.0.0" ||
  hostname.startsWith("127.") ||
  hostname.startsWith("10.") ||
  hostname.startsWith("192.168.") ||
  hostname.endsWith(".local") ||
  /^172\.(1[6-9]|2\d|3[0-1])\./.test(hostname) ||
  unwrappedHostname === "::1" ||
  /^(fc|fd)[0-9a-f]{2}:/i.test(unwrappedHostname) ||
  /^fe[89ab][0-9a-f]:/i.test(unwrappedHostname);

if (isPrivateHost) {
  fail("VITE_SERVER_WS_URL must point to a public WebSocket endpoint.");
}

if (buildProfile === "qa" && hostname.startsWith("prod.")) {
  fail("The QA AIT profile must not point to a production hostname.");
}

if (buildProfile === "production" && !shareUrl) {
  fail(`VITE_SHARE_URL must be set to ${productionShareOrigin} for production builds.`);
}

if (buildProfile === "production" && contactsViralModuleId !== productionContactsViralModuleId) {
  fail(
    "VITE_CONTACTS_VIRAL_MODULE_ID must match the registered Apps in Toss reward ID " +
    `${productionContactsViralModuleId} for production builds.`,
  );
}

if (rankingPromotionEnabled &&
  rankingPromotionEnabled !== "true" &&
  rankingPromotionEnabled !== "false") {
  fail("VITE_RANKING_PROMOTION_ENABLED must be either 'true' or 'false'.");
}

if (rankingPromotionEnabled === "true" && !rankingPromotionCode) {
  fail("VITE_RANKING_PROMOTION_CODE is required when the ranking promotion is enabled.");
}

if (rankingPromotionEnabled !== "true" && rankingPromotionCode) {
  fail("VITE_RANKING_PROMOTION_CODE must be unset while the ranking promotion is disabled.");
}

if (rankingPromotionEnabled === "true" && rankingPromotionCode) {
  if (buildProfile === "qa" && !rankingPromotionCode.startsWith("TEST_")) {
    fail("QA VITE_RANKING_PROMOTION_CODE must use the TEST_{promotionCode} form.");
  }
  if (buildProfile === "production" && rankingPromotionCode.startsWith("TEST_")) {
    fail("Production VITE_RANKING_PROMOTION_CODE must not use a TEST_ code.");
  }
}

if (shareUrl) {
  let parsedShareUrl;
  try {
    parsedShareUrl = new URL(shareUrl);
  } catch {
    fail(`VITE_SHARE_URL must be a valid URL. Received: ${shareUrl}`);
  }

  if (parsedShareUrl.protocol !== "https:" ||
    parsedShareUrl.username ||
    parsedShareUrl.password ||
    parsedShareUrl.search ||
    parsedShareUrl.hash) {
    fail("VITE_SHARE_URL must be a public https:// URL without credentials, query parameters, or a fragment.");
  }

  if (buildProfile === "production" &&
    (parsedShareUrl.origin !== productionShareOrigin || parsedShareUrl.pathname !== "/")) {
    fail(`Production VITE_SHARE_URL must be ${productionShareOrigin}.`);
  }
}
