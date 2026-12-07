import { ApiClient } from "../src/api/client";
import { EventEmitter } from "../src/events/emitter";
import { Logger } from "../src/utils/logger";

describe("privacy-safe debug logging", () => {
  let debugSpy: jest.SpyInstance;

  beforeEach(() => {
    debugSpy = jest.spyOn(console, "debug").mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("does not log request or response bodies", async () => {
    const requestMarker = "private-request-payload";
    const responseMarker = "private-response-payload";
    jest.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ accepted: true, detail: responseMarker }), {
        status: 200,
      })
    );
    const client = new ApiClient(
      { apiKey: "tl_public_test", apiUrl: "https://api.example.test", debug: true },
      new Logger(true)
    );

    await client.request("POST", "/v1/events", { detail: requestMarker });

    const logs = JSON.stringify(debugSpy.mock.calls);
    expect(logs).not.toContain(requestMarker);
    expect(logs).not.toContain(responseMarker);
  });

  it("does not log queued event data", async () => {
    const eventMarker = "private-biometric-payload";
    const client = new ApiClient(
      { apiKey: "tl_public_test", apiUrl: "https://api.example.test", debug: true },
      new Logger(true)
    );
    jest.spyOn(client, "sendEvent").mockResolvedValue({
      event_id: "evt_test",
      accepted: true,
    });
    const emitter = new EventEmitter(client, "sess_test", new Logger(true));

    emitter.emit("voice_liveness", { audio_pcm: [eventMarker] });
    await emitter.destroy();

    expect(JSON.stringify(debugSpy.mock.calls)).not.toContain(eventMarker);
  });
});
