"use client";

import { useEffect } from "react";
import { syncTimeZone } from "@/app/actions";
import { browserTimeZone } from "@/lib/time";

const STORAGE_KEY = "foodlog:synced-timezone";

/**
 * Reports the browser's zone to the profile once per tab.
 *
 * Server components have no way to know where the user is, so without this
 * every server-rendered time falls back to UTC. Renders nothing.
 *
 * The sessionStorage guard is about noise, not correctness: the action is
 * idempotent, but firing it on every navigation would mean a write on every
 * page view for no benefit. A zone change mid-session (travel, DST is not a
 * zone change) still gets picked up because the stored value is compared, not
 * merely checked for presence.
 */
export function TimezoneSync() {
  useEffect(() => {
    const zone = browserTimeZone();
    let alreadySynced: string | null = null;
    try {
      alreadySynced = window.sessionStorage.getItem(STORAGE_KEY);
    } catch {
      // Private browsing or a blocked storage partition. Fall through and sync.
    }
    if (alreadySynced === zone) return;

    void syncTimeZone({ timeZone: zone }).then((result) => {
      if (!result.ok) return;
      try {
        window.sessionStorage.setItem(STORAGE_KEY, zone);
      } catch {
        // Not being able to remember costs one redundant write next navigation.
      }
    });
  }, []);

  return null;
}
