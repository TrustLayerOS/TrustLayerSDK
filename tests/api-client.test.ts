import { ApiClient } from "../src/api/client";
import { Logger } from "../src/utils/logger";

describe("ApiClient request timeout", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("remains active while reading the response body", async () => {
    const fetchSpy = jest.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
      return new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            init?.signal?.addEventListener(
              "abort",
              () => controller.error(new DOMException("The operation was aborted.", "AbortError")),
              { once: true }
            );
          },
        }),
        { status: 200 }
      );
    });
    const client = new ApiClient(
      {
        apiKey: "tl_public_test",
        apiUrl: "https://api.example.test",
        timeout: 10,
      },
      new Logger(false)
    );

    const outcome = await Promise.race([
      client.request("GET", "/v1/integration").then(
        () => "resolved" as const,
        () => "rejected" as const
      ),
      new Promise<"still-pending">((resolve) => setTimeout(() => resolve("still-pending"), 1200)),
    ]);

    expect(outcome).toBe("rejected");
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });
});

describe("ApiClient retries", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("does not retry writes but retries safe reads", async () => {
    const fetchSpy = jest.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ error: "temporary_failure", message: "try again" }), {
        status: 503,
      })
    );
    const client = new ApiClient(
      {
        apiKey: "tl_public_test",
        apiUrl: "https://api.example.test",
      },
      new Logger(false)
    );

    await expect(client.request("POST", "/v1/sessions", {})).rejects.toThrow();
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    await expect(client.request("GET", "/v1/integration")).rejects.toThrow();
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });
});
