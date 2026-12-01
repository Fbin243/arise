export interface ReleaseSigningEnv {
  privateKey: string | undefined;
  keyId: string | undefined;
  publicKey: string | undefined;
}

export function releaseSigningEnv(vars: Record<string, string | undefined> = Bun.env): ReleaseSigningEnv {
  return {
    privateKey: vars["ARISE_RELEASE_SIGNING_KEY"],
    keyId: vars["ARISE_RELEASE_KEY_ID"],
    publicKey: vars["ARISE_RELEASE_PUBLIC_KEY"],
  };
}
