// Code-level guard refusing live payment keys outside Production and hiding Dev/Stage test routes on Production.

const NON_PROD_ENVS = new Set(["staging", "stage", "dev"]);
const LIVE_PAYMENT_KEY_PATTERNS = [
  /^sk_live_/i,
  /^rk_live_/i,
  /^pk_live_/i,
  /^whsec_live_/i,
  /^paddle_live_/i,
  /^polar_live_/i,
];

/**
 * Throws immediately if a live payment key is configured when ENVIRONMENT is not "production".
 * Call this before initializing any checkout, subscription, or payment webhook handler.
 */
export function assertSafePaymentKey(secretKey, env = {}) {
  const key = String(secretKey || "").trim();
  const environment = String(env.ENVIRONMENT || "stage").trim().toLowerCase();
  if (!key || environment === "production") {
    return true;
  }
  if (LIVE_PAYMENT_KEY_PATTERNS.some((re) => re.test(key))) {
    throw new Error(
      `BLOCKED: Refusing live payment key in '${environment}' environment. Only test/sandbox keys are allowed outside Production.`,
    );
  }
  return true;
}

/**
 * Returns true ONLY on non-Production environments (dev, stage, staging) when host is not a Production host.
 * Test billing, sandbox reset, or stage debug endpoints MUST return 404 when this returns false.
 */
export function isStagingTestEndpointAllowed(request, env = {}) {
  const environment = String(env.ENVIRONMENT || "").trim().toLowerCase();
  if (!NON_PROD_ENVS.has(environment)) return false;
  const prodHosts = String(env.PRODUCTION_HOSTS || "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  try {
    const host = new URL(request.url).hostname.toLowerCase();
    if (prodHosts.includes(host)) return false;
  } catch {
    return false;
  }
  return true;
}

export const isNonProdTestEndpointAllowed = isStagingTestEndpointAllowed;
