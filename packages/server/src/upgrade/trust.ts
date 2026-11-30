export interface TrustedKey {
  keyId: string;
  publicKey: string;
  revoked?: boolean;
}

export const TRUSTED_RELEASE_KEYS: readonly TrustedKey[] = [];
