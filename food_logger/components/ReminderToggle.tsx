"use client";

import { useEffect, useState } from "react";
import { publicEnv } from "@/lib/supabase/env";

/**
 * Turn meal and episode reminders on for this browser.
 *
 * The iOS story is the reason this component is more than a button. On iPhone,
 * web push works only when the site has been added to the Home Screen (iOS
 * 16.4+) -- in ordinary Safari the API is simply absent. Since the iPhone is
 * the device that matters most here, the failure has to be explained rather
 * than left as a button that does nothing.
 */

/**
 * VAPID keys are base64url; PushManager wants raw bytes.
 *
 * Backed by an explicit ArrayBuffer rather than `new Uint8Array(length)`:
 * current TypeScript types the latter as `Uint8Array<ArrayBufferLike>`, which
 * could be shared memory and so is not assignable to the `BufferSource` that
 * `applicationServerKey` requires.
 */
function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const normalised = (base64 + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(normalised);
  const output = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) output[i] = raw.charCodeAt(i);
  return output;
}

type State =
  | "checking"
  | "unsupported-needs-install"
  | "unsupported"
  | "unconfigured"
  | "off"
  | "on"
  | "denied";

export function ReminderToggle() {
  const [state, setState] = useState<State>("checking");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    const publicKey = publicEnv.vapidPublicKey();
    if (!publicKey) {
      setState("unconfigured");
      return;
    }

    const hasApi =
      "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

    if (!hasApi) {
      // Distinguish "this iPhone needs the app installed first" from "this
      // browser will never support it". Telling an iPhone user their browser
      // is unsupported, when adding to the Home Screen would fix it, is the
      // difference between the feature working and not.
      const isIos = /iPad|iPhone|iPod/.test(navigator.userAgent);
      const standalone =
        window.matchMedia("(display-mode: standalone)").matches ||
        (window.navigator as { standalone?: boolean }).standalone === true;
      setState(isIos && !standalone ? "unsupported-needs-install" : "unsupported");
      return;
    }

    if (Notification.permission === "denied") {
      setState("denied");
      return;
    }

    // Assume "off" immediately, then upgrade to "on" if a subscription turns
    // out to exist.
    //
    // The previous version awaited `navigator.serviceWorker.ready` before
    // showing anything. That promise only settles once a worker is active and
    // controlling the page -- if registration is slow, blocked, or fails, it
    // never settles at all, no catch runs, and the control stays in its
    // "checking" state and renders nothing. A settings toggle that silently
    // disappears is indistinguishable from a feature that was never built.
    setState("off");

    void navigator.serviceWorker
      .getRegistration()
      .then((registration) => registration?.pushManager.getSubscription())
      .then((subscription) => {
        if (subscription) setState("on");
      })
      .catch(() => {
        // Staying "off" is right: the button will register on demand.
      });
  }, []);

  // Registration is separate from subscribing: the worker should be installed
  // and ready before anyone taps the button, so the first tap does not have to
  // wait on it.
  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch((error) => {
        console.error("[reminders] service worker did not register:", error);
      });
    }
  }, []);

  async function enable() {
    setBusy(true);
    setMessage(null);

    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setState(permission === "denied" ? "denied" : "off");
        return;
      }

      // Register on demand rather than relying on the background effect having
      // finished, and await THAT registration rather than `ready`.
      const registration =
        (await navigator.serviceWorker.getRegistration()) ??
        (await navigator.serviceWorker.register("/sw.js"));

      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicEnv.vapidPublicKey()),
      });

      const json = subscription.toJSON() as { keys?: { p256dh?: string; auth?: string } };
      const res = await fetch("/api/push/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          endpoint: subscription.endpoint,
          p256dh: json.keys?.p256dh ?? "",
          auth: json.keys?.auth ?? "",
        }),
      });

      if (!res.ok) {
        const body = await res.json();
        // Don't leave the browser subscribed to a server that has no record of
        // it -- that is a subscription which can never be revoked from here.
        await subscription.unsubscribe();
        setMessage(body.error ?? "Couldn't turn reminders on.");
        return;
      }

      setState("on");
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    setBusy(true);
    setMessage(null);

    try {
      const registration = await navigator.serviceWorker.getRegistration();
      const subscription = await registration?.pushManager.getSubscription();
      if (subscription) {
        await fetch("/api/push/subscribe", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpoint: subscription.endpoint }),
        });
        await subscription.unsubscribe();
      }
      setState("off");
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (state === "checking") return null;

  return (
    <section>
      <h2 className="mb-2 text-sm font-medium text-ink">Reminders</h2>

      {state === "unsupported-needs-install" && (
        <div className="rounded-xl bg-white px-4 py-3 text-sm text-ink/70">
          <p>To get reminders on an iPhone, add this to your Home Screen first.</p>
          <p className="mt-1 text-xs text-ink/50">
            Tap the share button in Safari, then <strong>Add to Home Screen</strong>, and open
            it from there. Apple only allows notifications for installed apps.
          </p>
        </div>
      )}

      {state === "unconfigured" && (
        <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Reminders aren&apos;t set up on this deployment — the notification keys are
          missing. Everything else works normally.
        </p>
      )}

      {state === "unsupported" && (
        <p className="rounded-xl bg-white px-4 py-3 text-sm text-ink/70">
          This browser can&apos;t do reminders. Everything else works normally.
        </p>
      )}

      {state === "denied" && (
        <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Notifications are blocked for this site. You&apos;ll need to allow them in your
          browser settings before reminders can be turned on.
        </p>
      )}

      {(state === "on" || state === "off") && (
        <>
          <button
            type="button"
            onClick={state === "on" ? disable : enable}
            disabled={busy}
            className={[
              "w-full rounded-xl px-4 py-3 text-sm font-medium disabled:opacity-40",
              state === "on"
                ? "border border-ink/15 bg-white text-ink"
                : "bg-ink text-cream",
            ].join(" ")}
          >
            {busy
              ? "Just a moment…"
              : state === "on"
                ? "Turn reminders off"
                : "Remind me to log meals"}
          </button>
          <p className="mt-2 text-xs leading-relaxed text-ink/50">
            {state === "on"
              ? "You'll get a nudge at your usual meal times if nothing's been logged, and a reminder to close off an episode left running."
              : "A nudge at meal times when nothing's been logged, and a reminder if an episode is left open."}
          </p>
        </>
      )}

      {message && (
        <p role="alert" className="mt-3 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {message}
        </p>
      )}
    </section>
  );
}
