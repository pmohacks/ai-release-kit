// Starter fallback data for /release/ Hub (updated by scripts/staging-release-status.mjs).
export const RELEASE_DATA = {
  updatedAt: "",
  updatedLabel: "Just now",
  sync: {
    syncedWithProd: true,
    commitsBehindMain: 0,
    commitsAheadOfMain: 0,
    stagingRef: "HEAD",
    prodRef: "main",
  },
  stackedOnStaging: [],
  inPipeline: [],
  recentlyLive: [],
};
