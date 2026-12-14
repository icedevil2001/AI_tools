"use client";

import { useEffect, useState } from "react";

/**
 * False during server rendering and the first client render, true afterwards.
 *
 * Client components are still rendered on the server, so anything that depends
 * on *when* or *where* it runs -- `Date.now()`, `new Date()`, the browser's
 * locale or timezone -- produces different output in the two passes, and React
 * reports a hydration mismatch. The values are not wrong; they simply cannot
 * agree, because the server does not know what time it is on the phone.
 *
 * Gate that content on this hook and render a placeholder until mounted. Use it
 * only for genuinely client-dependent values: hiding a real mismatch behind it
 * would mask a bug rather than fix one.
 */
export function useMounted(): boolean {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return mounted;
}
