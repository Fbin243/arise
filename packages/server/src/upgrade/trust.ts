export interface TrustedKey {
  keyId: string;
  publicKey: string;
  revoked?: boolean;
}

export const TRUSTED_RELEASE_KEYS: readonly TrustedKey[] = [
  {
    keyId: "arise-release-20261201T033543212Z",
    publicKey: "MCowBQYDK2VwAyEAJE4w1U49h/8gua4iyG/Q24qPJKutoGq31CXnd2rDAuI=",
  },
];
