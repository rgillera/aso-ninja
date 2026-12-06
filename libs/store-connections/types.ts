export type AppleStoreCredential = {
  provider: "apple";
  issuerId: string;
  keyId: string;
  privateKey: string;
  vendorNumber: string;
};

export type GoogleStoreCredential = {
  provider: "google";
  serviceAccountJson: string;
  bucketId: string;
};

export type StoreCredential = AppleStoreCredential | GoogleStoreCredential;

export type ConnectionStatus = {
  connected: boolean;
  status?: "connected" | "error";
  displayLabel?: string | null;
  lastError?: string | null;
  lastSyncedOn?: string | null;
  // Other apps in the workspace on the same store with no credential yet —
  // drives the "use these credentials for my other apps" option.
  unconnectedOtherApps?: number;
};

// Outcome of reusing one credential for the workspace's other apps.
export type OtherAppsResult = {
  connected: string[];
  failed: { name: string; error: string }[];
};

// Provider-side failures (outage, rate limit) that say nothing about whether
// the credential works, so a sync hitting one is retried rather than marking
// the connection broken.
export function isTransientStatus(status: number): boolean {
  return status >= 500 || status === 429;
}
