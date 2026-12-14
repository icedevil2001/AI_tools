/**
 * Environment access, centralised so a missing variable fails loudly at the
 * point of use with a message naming the variable -- rather than surfacing as
 * an opaque "Invalid API key" from a downstream service.
 */

function required(name: string, value: string | undefined): string {
  // Absent and present-but-blank need different advice. Copying .env.example
  // leaves every key defined with an empty value, so "set it" is the useful
  // instruction there, not "create the file" -- which the person has already
  // done and will waste time re-checking.
  if (value === undefined) {
    throw new Error(
      `Missing required environment variable ${name}. ` +
        `Copy food_logger/.env.example to food_logger/.env.local and fill it in.`,
    );
  }
  if (value.trim() === "") {
    throw new Error(
      `Environment variable ${name} is set but empty. ` +
        `Add its value in food_logger/.env.local, then restart the dev server ` +
        `(Next.js only reads environment variables at startup).`,
    );
  }

  return value.trim();
}

/**
 * Safe to reach the browser. Next.js inlines `NEXT_PUBLIC_*` vars into the
 * client bundle by statically replacing exact `process.env.NEXT_PUBLIC_X`
 * expressions at build time -- a dynamic `process.env[name]` lookup can't be
 * inlined and always reads as undefined in the browser, so these must
 * reference `process.env.<NAME>` directly rather than going through a
 * name-keyed helper.
 */
export const publicEnv = {
  // Inlined into the browser bundle on purpose: the browser must pass the VAPID
  // public key to pushManager.subscribe(). It is a public key -- that is the
  // whole point -- and pairs with VAPID_PRIVATE_KEY, which never leaves the
  // server.
  vapidPublicKey: () => process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "",
  supabaseUrl: () => required("NEXT_PUBLIC_SUPABASE_URL", process.env.NEXT_PUBLIC_SUPABASE_URL),
  supabaseAnonKey: () =>
    required("NEXT_PUBLIC_SUPABASE_ANON_KEY", process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY),
};

/**
 * Server-only. Importing this module from a client component would inline the
 * values into the browser bundle, so every accessor asserts it is running on
 * the server first.
 */
function serverOnly(name: string): string {
  if (typeof window !== "undefined") {
    throw new Error(`${name} is server-only and must never be read in the browser.`);
  }
  return required(name, process.env[name]);
}

export const serverEnv = {
  supabaseServiceRoleKey: () => serverOnly("SUPABASE_SERVICE_ROLE_KEY"),
  openRouterApiKey: () => serverOnly("OPENROUTER_API_KEY"),
  openRouterVisionModel: () =>
    process.env.OPENROUTER_VISION_MODEL ?? "openai/gpt-5.6-luna",
  // Audio-capable models are a different set from vision-capable ones, so this
  // is its own variable rather than a reuse of the vision slug. Optional with a
  // default like the others: a wrong slug surfaces as a 404 that names this
  // variable, rather than as a crash at startup.
  openRouterAudioModel: () =>
    process.env.OPENROUTER_AUDIO_MODEL ?? "google/gemini-2.5-flash",
  // Product search reads a web page and copies a list out of it. That is not a
  // reasoning task, so it runs on the cheapest model that follows a schema --
  // the web search itself costs more per call than the tokens do.
  openRouterSearchModel: () =>
    process.env.OPENROUTER_SEARCH_MODEL ?? "google/gemini-2.5-flash-lite",
  // The fortnightly diary analysis. The only path here asked to reason rather
  // than transcribe, and it runs at most twice a month, so it gets the capable
  // model rather than the cheap one.
  openRouterAnalysisModel: () =>
    process.env.OPENROUTER_ANALYSIS_MODEL ?? "openai/gpt-5.6-sol",
  openRouterSiteUrl: () => process.env.OPENROUTER_SITE_URL ?? "",
  openRouterSiteName: () => process.env.OPENROUTER_SITE_NAME ?? "Food Logger",

  // Web Push. Required only when reminders are switched on -- serverOnly()
  // throws with the variable name, which is what the subscribe route surfaces
  // rather than letting the browser register for pushes that can never arrive.
  vapidPublicKey: () => serverOnly("VAPID_PUBLIC_KEY"),
  vapidPrivateKey: () => serverOnly("VAPID_PRIVATE_KEY"),
  // A mailto: the push service can contact if this app misbehaves. Required by
  // the Web Push spec, not by us.
  vapidSubject: () => process.env.VAPID_SUBJECT ?? "mailto:noreply@example.invalid",
  cronSecret: () => serverOnly("CRON_SECRET"),
};
