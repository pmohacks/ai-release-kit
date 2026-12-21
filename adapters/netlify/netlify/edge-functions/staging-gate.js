// Netlify Edge Function adapter wrapping release-core.mjs.
// When copying into a standalone repo, copy release-core.mjs to netlify/edge-functions/_lib/release-core.mjs
// and update the import path below.

import { handleStagingRequest } from "../../../shared/release-core.mjs";

export default async function stagingGate(request, context = {}, testOptions = {}) {
  const netlifyEnv =
    typeof globalThis.Netlify !== "undefined" &&
    globalThis.Netlify.env &&
    typeof globalThis.Netlify.env.toObject === "function"
      ? globalThis.Netlify.env.toObject()
      : {};
  const procEnv = typeof process !== "undefined" && process.env ? process.env : {};
  const rawEnv = { ...procEnv, ...netlifyEnv };
  // Enforce Netlify production safety: if CONTEXT is "production", force ENVIRONMENT=production.
  const effectiveEnvironment =
    rawEnv.CONTEXT === "production"
      ? "production"
      : rawEnv.ENVIRONMENT || (rawEnv.CONTEXT === "branch-deploy" || rawEnv.CONTEXT === "deploy-preview" ? "stage" : "");
  const env = testOptions.env || { ...rawEnv, ENVIRONMENT: effectiveEnvironment };

  const nextFn =
    testOptions.next ||
    (typeof context.next === "function" ? () => context.next() : async () => new Response("OK", { status: 200 }));

  return handleStagingRequest(request, {
    env,
    next: nextFn,
    platform: "Netlify",
    historyStore: testOptions.historyStore,
    fetchImpl: testOptions.fetchImpl,
  });
}

export const config = { path: "/*" };
