import { TrustLayerConfig, DEFAULT_API_URL, DEFAULT_TIMEOUT } from "../config";
import {
  CreateSessionRequest,
  CreateSessionResponse,
  SendEventRequest,
  SendEventResponse,
  TrustScoreResponse,
  RiskScoreResponse,
  EvaluationResponse,
  ApiError,
  TrustLayerError,
  GenerateKeysResponse,
  IssueTokenResponse,
  WebhookEndpoint,
} from "./types";
import { Logger } from "../utils/logger";
import { retry } from "../utils/retry";

export class ApiClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly timeout: number;
  private readonly logger: Logger;

  constructor(config: TrustLayerConfig, logger: Logger) {
    this.apiKey = config.apiKey;
    this.baseUrl = (config.apiUrl ?? DEFAULT_API_URL).replace(/\/$/, "");
    this.timeout = config.timeout ?? DEFAULT_TIMEOUT;
    this.logger = logger;
  }

  // ─── Sessions ──────────────────────────────────────────────────────────────

  async createSession(req: CreateSessionRequest): Promise<CreateSessionResponse> {
    return this.request<CreateSessionResponse>("POST", "/v1/sessions", req);
  }

  async getIntegrationInfo(): Promise<{ id: string; name: string }> {
    return this.request<{ id: string; name: string }>("GET", "/v1/integration");
  }

  async trackPageView(path: string, referrerOrigin?: string): Promise<{ accepted: boolean }> {
    return this.request<{ accepted: boolean }>("POST", "/v1/pageviews", {
      path,
      referrer_origin: referrerOrigin,
    });
  }

  async getSession(sessionId: string): Promise<CreateSessionResponse> {
    return this.request<CreateSessionResponse>("GET", `/v1/sessions/${sessionId}`);
  }

  async completeSession(sessionId: string): Promise<EvaluationResponse> {
    return this.request<EvaluationResponse>("POST", `/v1/sessions/${sessionId}/complete`);
  }

  // ─── Events ────────────────────────────────────────────────────────────────

  async sendEvent(req: SendEventRequest): Promise<SendEventResponse> {
    return this.request<SendEventResponse>("POST", "/v1/events", req, { biometric: true });
  }

  async sendEventBatch(events: SendEventRequest[]): Promise<{
    accepted_count: number;
    event_ids: string[];
    failures?: Array<{ index?: number; error?: string; message?: string }>;
  }> {
    const res = await this.request<{
      accepted_count: number;
      event_ids: string[];
      failures?: Array<{ index?: number; error?: string; message?: string }>;
    }>("POST", "/v1/events/batch", { events }, { biometric: true });
    if (res.failures && res.failures.length > 0) {
      const codes = res.failures
        .map((f) => f.error || f.message || "event_rejected")
        .slice(0, 4)
        .join(", ");
      throw new TrustLayerError(
        `batch rejected ${res.failures.length} event(s): ${codes}`,
        400,
        "event_batch_partial_failure",
        true
      );
    }
    return res;
  }

  /** @deprecated Server-side WebAuthn verification is not implemented. */
  async issuePasskeyChallenge(sessionId: string): Promise<{
    session_id: string;
    challenge_id: string;
    challenge: string;
    ttl_seconds: number;
  }> {
    return this.request("POST", `/v1/sessions/${sessionId}/passkey/challenge`);
  }

  async issueBotChallenge(sessionId: string): Promise<{
    session_id: string;
    challenge_id: string;
    shape: string;
    prompt: string;
    ttl_seconds: number;
  }> {
    return this.request("POST", `/v1/sessions/${sessionId}/bot/challenge`);
  }

  async issueLivenessChallenge(
    sessionId: string,
    count = 3
  ): Promise<{
    session_id: string;
    challenges: Array<{
      challenge_id: string;
      action: string;
      digits?: string;
      nonce: string;
      expires_at: string;
    }>;
    ttl_seconds: number;
  }> {
    return this.request("POST", `/v1/sessions/${sessionId}/liveness/challenge`, { count });
  }

  // ─── Trust Intelligence ────────────────────────────────────────────────────

  async getTrustScore(sessionId: string): Promise<TrustScoreResponse> {
    return this.request<TrustScoreResponse>("GET", `/v1/trust/${sessionId}`);
  }

  async getRiskScore(sessionId: string): Promise<RiskScoreResponse> {
    return this.request<RiskScoreResponse>("GET", `/v1/risk/${sessionId}`);
  }

  async evaluate(sessionId: string, modules?: string[]): Promise<EvaluationResponse> {
    return this.request<EvaluationResponse>("POST", "/v1/evaluate", {
      session_id: sessionId,
      modules,
    });
  }

  // ─── Auth / keys (secret key or JWT) ───────────────────────────────────────

  async generateKeys(name: string, projectId?: string): Promise<GenerateKeysResponse> {
    return this.request<GenerateKeysResponse>("POST", "/v1/auth/keys", {
      name,
      project_id: projectId,
    });
  }

  async issueToken(
    userId: string,
    role = "developer",
    ttlMinutes = 60
  ): Promise<IssueTokenResponse> {
    return this.request<IssueTokenResponse>("POST", "/v1/auth/token", {
      user_id: userId,
      role,
      ttl_minutes: ttlMinutes,
    });
  }

  // ─── Webhooks ──────────────────────────────────────────────────────────────

  async registerWebhook(url: string, events?: string[]): Promise<WebhookEndpoint> {
    return this.request<WebhookEndpoint>("POST", "/v1/webhooks", {
      url,
      events: events ?? [],
    });
  }

  async listWebhooks(): Promise<{ webhooks: WebhookEndpoint[]; count: number }> {
    return this.request("GET", "/v1/webhooks");
  }

  async deleteWebhook(webhookId: string): Promise<{ deleted: boolean; id: string }> {
    return this.request("DELETE", `/v1/webhooks/${webhookId}`);
  }

  // ─── Core HTTP ─────────────────────────────────────────────────────────────

  async request<T>(
    method: string,
    path: string,
    body?: unknown,
    opts?: { biometric?: boolean }
  ): Promise<T> {
    const url = `${this.baseUrl}${path}`;

    this.logger.debug(`${method} ${path}`);

    // A write may have succeeded even if its response was lost; only retry safe reads.
    const attempts = method.toUpperCase() === "GET" ? 2 : 1;
    return retry(
      async () => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), this.timeout);

        try {
          const headers: Record<string, string> = {
            "Content-Type": "application/json",
            Authorization: `Bearer ${this.apiKey}`,
            "X-TrustLayer-SDK": "js/0.1.0",
            "X-TrustLayer-Nonce": createNonce(),
          };
          if (opts?.biometric) {
            headers["X-TrustLayer-Biometric"] = "1";
          }

          const res = await fetch(url, {
            method,
            headers,
            body: body !== undefined ? JSON.stringify(body) : undefined,
            signal: controller.signal,
          });

          if (!res.ok) {
            let errorData: ApiError = {
              error: "request_failed",
              message: `HTTP ${res.status}`,
              code: res.status,
            };
            try {
              errorData = (await res.json()) as ApiError;
            } catch {
              // Use default error data
            }

            if (res.status >= 500) {
              throw new TrustLayerError(
                errorData.message,
                res.status,
                errorData.error
              );
            }

            // 4xx: fail closed immediately — do not burn retries on consent / auth / validation.
            throw new TrustLayerError(
              errorData.message,
              res.status,
              errorData.error,
              true
            );
          }

          const data = (await res.json()) as T;
          this.logger.debug(`${method} ${path} → ${res.status}`);
          return data;
        } finally {
          clearTimeout(timer);
        }
      },
      attempts,
      500
    );
  }
}

function createNonce(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `n_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}
