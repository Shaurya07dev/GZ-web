// Notifications from this browser, through Firebase Cloud Messaging. The SDK is
// loaded only when someone presses the button, never on page load.
//
// Needs NEXT_PUBLIC_FIREBASE_VAPID_KEY (Firebase console > Project settings >
// Cloud Messaging > Web Push certificates) and the messaging sender id. Without
// them the option is not shown.
import { http } from "@/lib/api";

const VAPID_KEY = process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY;
const SENDER_ID = process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID;
/** The token this browser registered, kept so signing out can take it off the account. */
const TOKEN_KEY = "gz_push_token";

export function browserPushSupported(): boolean {
  return Boolean(VAPID_KEY && SENDER_ID) && typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

export function browserPushOn(): boolean {
  return browserPushSupported() && Notification.permission === "granted" && localStorage.getItem(TOKEN_KEY) !== null;
}

/** Asks for permission and registers this browser. Throws words that can be shown. */
export async function enableBrowserPush(): Promise<void> {
  if ((await Notification.requestPermission()) !== "granted") {
    throw new Error("Your browser is blocking notifications from GalleryZone. Allow them in the browser's site settings, then try again.");
  }
  const [{ getMessaging, getToken }, { firebaseApp }] = await Promise.all([import("firebase/messaging"), import("@/lib/firebase")]);
  await navigator.serviceWorker.register("/gz-push-sw.js");
  const token = await getToken(getMessaging(firebaseApp()), { vapidKey: VAPID_KEY, serviceWorkerRegistration: await navigator.serviceWorker.ready });
  await http.post("/v1/account/notifications/devices", { token, platform: "web", deviceLabel: "Browser" });
  localStorage.setItem(TOKEN_KEY, token);
}

/** Takes this browser off the account. Never throws: it runs during sign-out. */
export async function disableBrowserPush(): Promise<void> {
  try {
    const token = localStorage.getItem(TOKEN_KEY);
    if (!token) return;
    localStorage.removeItem(TOKEN_KEY);
    await http.delete(`/v1/account/notifications/devices/${encodeURIComponent(token)}`, { timeout: 4000 });
    const [{ deleteToken, getMessaging }, { firebaseApp }] = await Promise.all([import("firebase/messaging"), import("@/lib/firebase")]);
    await deleteToken(getMessaging(firebaseApp()));
  } catch (error) {
    console.warn("Could not switch browser notifications off cleanly.", error);
  }
}
