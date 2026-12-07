import { TrustLayerError } from "../src/api/types";
import { assertMediaConsent } from "../src/privacy";

describe("assertMediaConsent", () => {
  it("allows when the user consented", () => {
    expect(() => assertMediaConsent(true)).not.toThrow();
  });

  it("blocks camera/mic without consent with a non-retryable consent error", () => {
    expect.assertions(4);

    try {
      assertMediaConsent(false);
    } catch (error) {
      expect(error).toBeInstanceOf(TrustLayerError);
      if (!(error instanceof TrustLayerError)) {
        return;
      }

      expect(error.errorCode).toBe("consent_required");
      expect(error.statusCode).toBe(403);
      expect(error.noRetry).toBe(true);
    }
  });
});
