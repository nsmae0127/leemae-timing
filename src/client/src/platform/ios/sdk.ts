// Build-time adapter: the Apps in Toss SDK is never bundled in the iOS app.
import { Share } from "@capacitor/share";

export const Analytics = { impression: async (_event: unknown) => {} };
export const share = async ({ message }: { message: string }) => { await Share.share({ text: message }); };
export const setDeviceOrientation = async (_options: unknown) => {}; // Locked by Info.plist.
export const SafeAreaInsets = {
  get: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
  subscribe: (_options: unknown) => () => {},
};
export const Migration = { getOriginStorage: async () => { throw new Error("Toss storage is not available on iOS."); } };
export const appLogin = async (): Promise<{ authorizationCode: string; referrer: "DEFAULT" }> => { throw new Error("Use native Apple authentication."); };
export const isMinVersionSupported = (_options: unknown) => false;
export const contactsViral = (_options: unknown): (() => void) => { throw new Error("Toss contacts rewards are not available on iOS."); };
export const grantPromotionReward = async (_options: unknown) => undefined;
export { loadFullScreenAd, showFullScreenAd } from "./ads";
