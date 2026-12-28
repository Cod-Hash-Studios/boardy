import type { PublicConfigDTO } from "./dto";

/** Every option off. `overrides` replaces a part whole. */
export function aConfig(overrides: Partial<PublicConfigDTO> = {}): PublicConfigDTO {
  return {
    auth: {
      google: false,
      googleIdToken: false,
      apple: false,
      appleWeb: false,
      github: false,
      anonymous: false,
      testCode: null,
    },
    mobile: {
      ios: { minimumVersion: null, storeUrl: null },
      android: { minimumVersion: null, storeUrl: null },
    },
    push: { web: null },
    storage: { readOrigin: null },
    screens: { origin: "http://localhost:3003" },
    hostedAgent: false,
    ...overrides,
  };
}
