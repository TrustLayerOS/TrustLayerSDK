import { ApiClient } from "../src/api/client";
import type { CreateSessionResponse } from "../src/api/types";
import type { TrustLayerConfig } from "../src/config";
import { TrustLayer } from "../src/client";
import { createMobileClient } from "../src/mobile";
import { TrustSession } from "../src/session";
import { Logger } from "../src/utils/logger";

const config: TrustLayerConfig = {
  apiKey: "tl_public_test",
  apiUrl: "https://api.example.test",
  signalCollection: { device: false, behavior: false },
};

function createSession(): { session: TrustSession; apiClient: ApiClient } {
  const logger = new Logger(false);
  const apiClient = new ApiClient(config, logger);
  jest.spyOn(apiClient, "sendEventBatch").mockResolvedValue({
    accepted_count: 2,
    event_ids: ["evt_started", "evt_ended"],
  });
  const response: CreateSessionResponse = {
    id: "sess_test",
    organization_id: "org_test",
    type: "interview",
    status: "created",
    modules: [],
    risk_threshold: 50,
    expires_at: "2030-01-01T00:00:00.000Z",
    created_at: "2030-01-01T00:00:00.000Z",
  };
  return {
    session: new TrustSession(response, config, apiClient, logger),
    apiClient,
  };
}

describe("TrustSession lifecycle", () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it("does not start collectors or send reference media without consent", async () => {
    jest.useFakeTimers();
    const { session } = createSession();
    const startCollection = jest.spyOn(session, "startSignalCollection");
    const trackEvent = jest.spyOn(session, "trackEvent");

    await expect(
      session.verifyHuman({
        liveness: false,
        video: false,
        audio: false,
        referenceImageB64: "reference-image",
        onConsent: () => false,
      })
    ).rejects.toThrow("consent");

    expect(startCollection).not.toHaveBeenCalled();
    expect(trackEvent).not.toHaveBeenCalled();
    await session.dispose();
    expect(jest.getTimerCount()).toBe(0);
  });

  it("disposes the emitter timer once even when cleanup is requested repeatedly", async () => {
    jest.useFakeTimers();
    const { session, apiClient } = createSession();
    expect(jest.getTimerCount()).toBe(1);

    const firstDispose = session.dispose();
    const secondDispose = session.dispose();
    expect(secondDispose).toBe(firstDispose);
    await firstDispose;

    expect(jest.getTimerCount()).toBe(0);
    expect(apiClient.sendEventBatch).toHaveBeenCalledTimes(1);
  });

  it("does not report client-created credentials as verified", async () => {
    jest.useFakeTimers();
    const { session } = createSession();
    await expect(session.verifyPasskey()).resolves.toBe("unavailable");
    await session.dispose();
  });

  it("fails closed for a preset that requires unsupported passkey verification", async () => {
    jest.useFakeTimers();
    const fetchSpy = jest.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/v1/sessions")) {
        return new Response(
          JSON.stringify({
            id: "sess_test",
            organization_id: "org_test",
            type: "authentication",
            status: "created",
            modules: ["bot", "fraud"],
            risk_threshold: 50,
            expires_at: "2030-01-01T00:00:00.000Z",
            created_at: "2030-01-01T00:00:00.000Z",
          }),
          { status: 201 }
        );
      }
      if (url.endsWith("/v1/events/batch")) {
        return new Response(JSON.stringify({ accepted_count: 2, event_ids: [] }), {
          status: 200,
        });
      }
      throw new Error(`unexpected request: ${url}`);
    });

    const client = TrustLayer.initialize(config);
    await expect(client.check({ preset: "login", passkey: true })).rejects.toMatchObject({
      errorCode: "passkey_verification_unsupported",
    });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(jest.getTimerCount()).toBe(0);
  });

  it("requires explicit consent before the mobile bridge accepts biometric data", async () => {
    const mobile = createMobileClient({ apiKey: config.apiKey, apiUrl: config.apiUrl });
    await expect(
      mobile.check({ preset: "call", imageB64: "image-data" })
    ).rejects.toMatchObject({ errorCode: "consent_required" });
  });
});
