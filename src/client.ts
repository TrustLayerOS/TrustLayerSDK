import { TrustLayerConfig, TrustModule, DEFAULT_API_URL, DEFAULT_TIMEOUT } from "./config";
import { ApiClient } from "./api/client";
import {
  SessionManager,
  TrustSession,
  CreateSessionOptions,
  VerifyHumanOptions,
} from "./session";
import {
  modulesForThreats,
  needsMedia,
  sessionTypeForThreats,
  type Threat,
} from "./check";
import { planForPreset, type HumanPreset } from "./presets";
import { FraudShield } from "./modules/fraud";
import { BotShield } from "./modules/bot";
import { InterviewShield } from "./modules/interview";
import { DeepfakeShield } from "./modules/deepfake";
import { AnomalyShield } from "./modules/anomaly";
import { SpamShield } from "./modules/spam";
import { AgentShield } from "./modules/agent";
import { Logger } from "./utils/logger";
import {
  EvaluationResponse,
  GenerateKeysResponse,
  IssueTokenResponse,
  TrustLayerError,
  WebhookEndpoint,
} from "./api/types";

/**
 * TrustLayer — the main SDK client.
 *
 * @example
 * ```typescript
 * const tl = TrustLayer.initialize({ apiKey: "tl_public_xxx" })
 *
 * const session = await tl.createSession({ type: "interview" })
 * session.startSignalCollection()
 *
 * const shield = tl.interview(session)
 * shield.startMonitoring()
 *
 * // ... interview happens ...
 *
 * const result = await shield.getIntegrityScore()
 * await session.complete()
 * ```
 */
export class TrustLayer {
  private readonly apiClient: ApiClient;
  private readonly sessionManager: SessionManager;
  private readonly logger: Logger;
  private readonly config: TrustLayerConfig;

  constructor(config: TrustLayerConfig) {
    this.config = {
      apiUrl: DEFAULT_API_URL,
      timeout: DEFAULT_TIMEOUT,
      debug: false,
      ...config,
    };

    this.logger = new Logger(this.config.debug ?? false);
    this.apiClient = new ApiClient(this.config, this.logger);
    this.sessionManager = new SessionManager(
      this.config,
      this.apiClient,
      this.logger
    );

    this.logger.info("TrustLayer SDK initialized", {
      apiUrl: this.config.apiUrl,
      modules: this.config.modules ?? [],
    });
  }

  /**
   * Creates a new trust evaluation session.
   */
  async createSession(options: CreateSessionOptions): Promise<TrustSession> {
    return this.sessionManager.create(options);
  }

  async getIntegrationInfo(): Promise<{ id: string; name: string }> {
    return this.apiClient.getIntegrationInfo();
  }

  /** Record a page path and optional referrer origin without creating a trust session. */
  async trackPageView(path: string, referrerOrigin?: string): Promise<{ accepted: boolean }> {
    return this.apiClient.trackPageView(path, referrerOrigin);
  }

  /**
   * Resumes an existing session by ID.
   */
  async getSession(sessionId: string): Promise<TrustSession> {
    return this.sessionManager.get(sessionId);
  }

  /**
   * One-shot: create a session, run liveness / media (browser), evaluate.
   * Same JSON as POST /v1/evaluate (`human_probability`, `recommendation`).
   */
  async verifyHuman(
    options: VerifyHumanOptions & Partial<CreateSessionOptions> = {}
  ): Promise<EvaluationResponse> {
    const session = await this.createSession({
      type: options.type ?? "interview",
      userId: options.userId,
      modules: options.modules ?? (["interview", "deepfake", "bot"] as TrustModule[]),
      riskThreshold: options.riskThreshold,
      metadata: options.metadata,
    });
    return this.runOneShot(session, () => session.verifyHuman(options));
  }

  /**
   * Voice-only check (cloned speech / replay). Works on a mic or any audio track
   * from Zoom, Meet-sidecar, Twilio, etc.
   */
  /**
   * One function for every threat you care about.
   * Picks session type + modules, optionally samples media / text, then evaluate.
   */
  async check(
    options: VerifyHumanOptions &
      Partial<CreateSessionOptions> & {
        threats?: Threat[];
        preset?: HumanPreset;
        text?: string;
        agentId?: string;
        ownerOrg?: string;
        /** Passkey checks currently fail explicitly as server-side WebAuthn verification is unsupported. */
        passkey?: boolean;
        /**
         * Click-the-shape, checked server-side. Defaults on for bot checks that do not open a camera.
         */
        botChallenge?: boolean;
      } = {}
  ): Promise<EvaluationResponse> {
    const plan = options.preset ? planForPreset(options.preset) : undefined;
    const threats = options.threats ?? plan?.threats ?? ["human"];
    const modules = options.modules ?? modulesForThreats(threats);
    const useMedia = Boolean(options.source) || (plan ? plan.media : needsMedia(threats));
    const wantPasskey = options.passkey ?? plan?.passkey ?? false;
    const wantBotChallenge = options.botChallenge ?? (!useMedia && threats.includes("bot"));
    const session = await this.createSession({
      type: options.type ?? plan?.type ?? sessionTypeForThreats(threats),
      userId: options.userId,
      modules,
      riskThreshold: options.riskThreshold,
      metadata: { ...options.metadata, ...(plan ? { preset: plan.preset } : {}) },
    });

    return this.runOneShot(session, async () => {
      if (options.text) {
        await session.trackEvent("custom", {
          signal_type: "message",
          message_content: options.text,
        });
      }
      if (options.agentId) {
        await session.trackEvent("custom", {
          agent_id: options.agentId,
          owner_org: options.ownerOrg,
        });
      }

      if (wantPasskey) {
        const passkeyStatus = await session.verifyPasskey();
        if (passkeyStatus !== "verified") {
          throw new TrustLayerError(
            "Passkey verification is unavailable until the server verifies WebAuthn proofs.",
            501,
            "passkey_verification_unsupported",
            true
          );
        }
      }
      if (useMedia) {
        if (wantBotChallenge) {
          await session.runBotChallenge();
        }
        return session.verifyHuman({ ...options, modules });
      }

      session.startSignalCollection();
      if (wantBotChallenge) {
        await session.runBotChallenge();
      }
      session.stopSignalCollection();
      return session.evaluate(modules);
    });
  }

  async verifyVoice(
    options: Omit<VerifyHumanOptions, "video" | "liveness"> & Partial<CreateSessionOptions> = {}
  ): Promise<EvaluationResponse> {
    const session = await this.createSession({
      type: options.type ?? "interview",
      userId: options.userId,
      modules: options.modules ?? (["interview", "deepfake", "bot"] as TrustModule[]),
      riskThreshold: options.riskThreshold,
      metadata: options.metadata,
    });
    return this.runOneShot(session, () => session.verifyVoice(options));
  }

  private async runOneShot<T>(
    session: TrustSession,
    operation: () => Promise<T>
  ): Promise<T> {
    let operationFailed = false;
    try {
      return await operation();
    } catch (error) {
      operationFailed = true;
      throw error;
    } finally {
      try {
        await session.dispose();
      } catch (cleanupError) {
        if (!operationFailed) throw cleanupError;
        this.logger.error("session cleanup failed after one-shot operation failure", cleanupError);
      }
    }
  }

  generateKeys(name: string, projectId?: string): Promise<GenerateKeysResponse> {
    return this.apiClient.generateKeys(name, projectId);
  }

  issueToken(
    userId: string,
    opts?: { role?: string; ttlMinutes?: number }
  ): Promise<IssueTokenResponse> {
    return this.apiClient.issueToken(userId, opts?.role, opts?.ttlMinutes);
  }

  registerWebhook(url: string, events?: string[]): Promise<WebhookEndpoint> {
    return this.apiClient.registerWebhook(url, events);
  }

  listWebhooks(): Promise<{ webhooks: WebhookEndpoint[]; count: number }> {
    return this.apiClient.listWebhooks();
  }

  deleteWebhook(webhookId: string): Promise<{ deleted: boolean; id: string }> {
    return this.apiClient.deleteWebhook(webhookId);
  }

  // ─── Module Access ─────────────────────────────────────────────────────────

  /** Access Fraud Shield for the given session. */
  fraud(session: TrustSession): FraudShield {
    return new FraudShield(session);
  }

  /** Access Interview Shield for the given session. */
  interview(session: TrustSession): InterviewShield {
    return new InterviewShield(session);
  }

  /** Access Bot Shield for the given session. */
  bot(session: TrustSession): BotShield {
    return new BotShield(session);
  }

  /** Access Deepfake Shield for the given session. */
  deepfake(session: TrustSession): DeepfakeShield {
    return new DeepfakeShield(session);
  }

  /** Access Anomaly Shield for the given session. */
  anomaly(session: TrustSession): AnomalyShield {
    return new AnomalyShield(session);
  }

  /** Access Spam Shield for the given session. Marketplace stays unwired. */
  spam(session: TrustSession): SpamShield {
    return new SpamShield(session);
  }

  /** Access Agent Shield for the given session. */
  agent(session: TrustSession): AgentShield {
    return new AgentShield(session);
  }

  // ─── Static convenience ────────────────────────────────────────────────────

  /**
   * Static factory method.
   * ```typescript
   * const tl = TrustLayer.initialize({ apiKey: "tl_public_xxx" })
   * ```
   */
  static initialize(config: TrustLayerConfig): TrustLayer {
    return new TrustLayer(config);
  }
}
