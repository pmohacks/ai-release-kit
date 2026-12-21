// Vercel Edge Middleware adapter (zero external Next.js runtime dependency).
// Copy into repository root as middleware.js (and place release-core.mjs alongside it or adjust import).

import { handleStagingRequest } from "../shared/release-core.mjs";

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};

export default async function middleware(request, testOptions = {}) {
  const procEnv = typeof process !== "undefined" && process.env ? process.env : {};
  // Enforce Vercel safety rule: if VERCEL_ENV is "production", treat runtime as production unconditionally.
  const effectiveEnvironment =
    procEnv.VERCEL_ENV === "production" ? "production" : procEnv.ENVIRONMENT || (procEnv.VERCEL_ENV === "preview" ? "stage" : "");
  const env = testOptions.env || { ...procEnv, ENVIRONMENT: effectiveEnvironment };

  const nextFn =
    testOptions.next ||
    (async () =>
      new Response(null, {
        status: 200,
        headers: { "x-middleware-next": "1" },
      }));

  return handleStagingRequest(request, {
    env,
    next: nextFn,
    platform: "Vercel",
    historyStore: testOptions.historyStore,
    fetchImpl: testOptions.fetchImpl,
  });
}
