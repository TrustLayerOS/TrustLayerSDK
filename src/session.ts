import { TrustLayerConfig, SessionType, TrustModule } from "./config";
import { ApiClient } from "./api/client";
import {
  CreateSessionResponse,
  TrustScoreResponse,
  RiskScoreResponse,
  EvaluationResponse,
  TrustLayerError,
} from "./api/types";
import { EventEmitter } from "./events/emitter";
import { EventType } from "./events/types";
import { BehaviorCollector } from "./signals/behavior";
import { collectAutomationFlags, collectDeviceSignals } from "./signals/device";
import { installHoneypot } from "./signals/honeypot";
import { runBotChallenge } from "./modules/botChallenge";
import { collectNetworkSignals } from "./signals/network";
import { collectIdentitySignals } from "./signals/identity";
import { Logger } from "./utils/logger";
import {
  createMediaSampler,
  createMediaSamplerFrom,
  extractFrameFeatures,
  flowEnergy,
  frameDigest,
  isBrowser,
  mouthBandEnergy,
  screenEdgeEnergy,
  type FrameSample,
  type MediaSource,
} from "./signals/media";
import { runLivenessChallenge, type LivenessPrompt } from "./modules/liveness";
import { assertMediaConsent } from "./privacy";

export interface CreateSessionOptions {
  type: SessionType;
  userId?: string;
  modules?: TrustModule[];
  riskThreshold?: number;
  metadata?: Record<string, unknown>;
}

export interface VerifyHumanOptions {
  liveness?: boolean;
  video?: boolean;
  audio?: boolean;
  /** Consented reference portrait. The server compares it to the liveness crop. */
  referenceImageB64?: string;
  /** Consented enrollment speech. Compared with a spectral embedding, not ECAPA. */
  referenceAudioPcm?: number[];
  /** 8000 for phone audio, 16000 for the browser mic. */
  sampleRate?: number;
  /** Must be true (or confirmed via onConsent) before camera/mic. */
  consent?: boolean;
  onConsent?: () => boolean | Promise<boolean>;
  onPrompt?: (prompt: LivenessPrompt) => void;
  /**
   * Existing Meet / Zoom / WebRTC / file stream. When set, the SDK does not
   * call getUserMedia and liveness defaults to off (remote tiles cannot look left).
   */
  source?: MediaSource;
  /** Override evaluate modules. Default interview + deepfake + bot. */
  modules?: string[];
}

/**
 * Manages trust session lifecycle.
 */
export class SessionManager {
  constructor(
    private readonly config: TrustLayerConfig,
    private readonly apiClient: ApiClient,
    private readonly logger: Logger
  ) {}

  async create(options: CreateSessionOptions): Promise<TrustSession> {
    const response = await this.apiClient.createSession({
      type: options.type,
      user_id: options.userId,
      modules: options.modules ?? this.config.modules,
      risk_threshold: options.riskThreshold,
      metadata: options.metadata,
    });

    this.logger.info(`session created: ${response.id}`, { type: options.type });

    return new TrustSession(
      response,
      this.config,
      this.apiClient,
      this.logger
    );
  }

  async get(sessionId: string): Promise<TrustSession> {
    const response = await this.apiClient.getSession(sessionId);
    return new TrustSession(response, this.config, this.apiClient, this.logger);
  }
}
/**
 * Represents an active trust evaluation session.
 * Handles event emission, signal collection, and score retrieval.
 */
export class TrustSession {
  readonly sessionId: string;
  readonly type: SessionType;

  private readonly emitter: EventEmitter;
  private readonly behaviorCollector: BehaviorCollector;
  private readonly logger: Logger;
  private readonly apiClient: ApiClient;
  private readonly config: TrustLayerConfig;
  private collectingSignals = false;
  private disposed = false;
  private disposeTask: Promise<void> | null = null;
  private initialSignalsTask: Promise<void> | null = null;
  private honeypotFilled: () => boolean = () => false;

  constructor(
    data: CreateSessionResponse,
    config: TrustLayerConfig,
    apiClient: ApiClient,
    logger: Logger
  ) {
    this.sessionId = data.id;
    this.type = data.type;
    this.config = config;
    this.apiClient = apiClient;
    this.logger = logger;
    this.emitter = new EventEmitter(apiClient, data.id, logger);
    this.behaviorCollector = new BehaviorCollector();

    this.emitter.emit("session_started", { type: data.type });
  }

  async trackEvent(
    type: EventType,
    data?: Record<string, unknown>
  ): Promise<void> {
    if (this.disposed) {
      throw new TrustLayerError("session has been disposed", 410, "session_disposed", true);
    }
    this.emitter.emit(type, data);
  }

  async issueLivenessChallenge(count = 3) {
    return this.apiClient.issueLivenessChallenge(this.sessionId, count);
  }

  async issuePasskeyChallenge() {
    return this.apiClient.issuePasskeyChallenge(this.sessionId);
  }

  async issueBotChallenge() {
    return this.apiClient.issueBotChallenge(this.sessionId);
  }

  /** Click-the-shape. No camera. Skipped outside a browser. */
  runBotChallenge(): Promise<"passed" | "failed" | "skipped"> {
    return runBotChallenge(this);
  }

  async flushEvents(): Promise<void> {
    await this.initialSignalsTask;
    await this.emitter.flush();
  }

  /** Passkey scoring is disabled until the server verifies WebAuthn proofs. */
  async verifyPasskey(): Promise<"verified" | "unavailable" | "cancelled"> {
    return "unavailable";
  }

  startSignalCollection(): void {
    if (this.disposed) {
      throw new TrustLayerError("session has been disposed", 410, "session_disposed", true);
    }
    if (this.collectingSignals) return;
    this.collectingSignals = true;

    const sigConfig = this.config.signalCollection ?? {};

    if (sigConfig.behavior !== false) {
      this.behaviorCollector.start();
      this.honeypotFilled = installHoneypot();
    }

    const initialSignalsTask = this.sendInitialSignals(sigConfig);
    this.initialSignalsTask = this.initialSignalsTask
      ? Promise.all([this.initialSignalsTask, initialSignalsTask]).then(() => undefined)
      : initialSignalsTask;
    this.logger.debug("signal collection started");
  }

  stopSignalCollection(): void {
    if (!this.collectingSignals) return;
    this.collectingSignals = false;

    const signals = this.behaviorCollector.getSignals();
    this.behaviorCollector.stop();

    this.emitter.emit("mouse_activity", {
      mouse_movements: signals.mouseMovements,
      velocity_variance: signals.velocityVariance,
      straight_line_ratio: signals.straightLineRatio,
      curvature: signals.curvature,
      teleport_gaps: signals.teleportGaps,
      robotic: signals.straightLineRatio >= 0.9 && signals.mouseMovements > 8,
      mouse_dx: signals.mouseDx,
      mouse_dy: signals.mouseDy,
    });

    if (signals.keystrokes > 0 || signals.pasteBursts > 0) {
      this.emitter.emit("typing_pattern", {
        keystrokes: signals.keystrokes,
        avg_typing_speed: signals.avgTypingSpeed,
        cadence_variance: signals.cadenceVariance,
        automated: signals.cadenceVariance < 0.05,
        paste_burst: signals.pasteBursts > 0,
        no_corrections: signals.pasteBursts > 0 && signals.corrections === 0,
        corrections: signals.corrections,
        key_delays: signals.keyDelays,
      });
    }

    if (this.honeypotFilled()) {
      this.emitter.emit("suspicious_activity", { honeypot: true });
    }

    if (signals.windowSwitches > 0) {
      for (let i = 0; i < signals.windowSwitches; i++) {
        this.emitter.emit("window_switch", {
          count: signals.windowSwitches,
        });
      }
    }
  }

  async getTrustScore(): Promise<TrustScoreResponse> {
    await this.flushEvents();
    return this.apiClient.getTrustScore(this.sessionId);
  }

  async getRiskScore(): Promise<RiskScoreResponse> {
    await this.flushEvents();
    return this.apiClient.getRiskScore(this.sessionId);
  }

  async evaluate(modules?: string[]): Promise<EvaluationResponse> {
    await this.flushEvents();
    return this.apiClient.evaluate(this.sessionId, modules);
  }

  /**
   * Voice-only: sample mic or an existing audio track (Meet / Zoom / file).
   * Sends `voice_liveness` + `voice_clone_risk`, then evaluate.
   */
  async verifyVoice(
    options: Omit<VerifyHumanOptions, "video" | "liveness"> = {}
  ): Promise<EvaluationResponse> {
    return this.verifyHuman({
      ...options,
      video: false,
      liveness: false,
      audio: true,
      modules: options.modules ?? ["deepfake", "bot"],
    });
  }

  /** Store a reference portrait after explicit user consent. */
  async enrollReference(imageB64: string, consented = false): Promise<void> {
    assertMediaConsent(consented);
    await this.trackEvent("face_reference", {
      image_b64: imageB64,
      consent: true,
    });
    await this.emitter.flush();
  }

  async verifyHuman(options: VerifyHumanOptions = {}): Promise<EvaluationResponse> {
    const attached = Boolean(options.source);
    const liveness = attached ? options.liveness === true : options.liveness !== false;
    const video = options.video !== false;
    const audio = options.audio !== false;
    const hasReferenceAudio = Boolean(options.referenceAudioPcm?.length);
    const requiresMediaConsent =
      liveness || video || audio || Boolean(options.referenceImageB64) || hasReferenceAudio;

    let consented = options.consent === true;
    if (options.consent === undefined && options.onConsent) {
      consented = !!(await options.onConsent());
    }
    if (
      options.consent === undefined &&
      !options.onConsent &&
      isBrowser() &&
      requiresMediaConsent
    ) {
      consented = window.confirm(
        "TrustLayer will process the biometric media you provide for this check. Features are scored; raw media is not stored."
      );
    }
    if (requiresMediaConsent) {
      assertMediaConsent(consented);
    }

    this.startSignalCollection();
    if (options.referenceImageB64) {
      await this.enrollReference(options.referenceImageB64, consented);
    }
    if (hasReferenceAudio) {
      await this.trackEvent("speaker_reference", {
        audio_pcm: options.referenceAudioPcm,
        sample_rate: options.sampleRate ?? 16000,
        consent: true,
      });
    }

    if (liveness) {
      const live = await runLivenessChallenge(this, { onPrompt: options.onPrompt });
      if (!live.passed) {
        await this.emitter.flush();
        throw new TrustLayerError(
          `liveness_failed:${live.reason ?? "challenge"}`,
          403,
          "liveness_failed"
        );
      }
    }

    let capturedMedia = false;
    if ((video || audio) && isBrowser()) {
      let sampler;
      try {
        sampler = options.source
          ? await createMediaSamplerFrom(options.source)
          : await createMediaSampler();
        await sampler.start({ video, audio });
        if (video) {
          let prev: FrameSample | null = null;
          for (let i = 0; i < 8; i++) {
            const frame = await sampler.sampleFrame();
            if (frame) {
              const features = extractFrameFeatures(frame, prev);
              const hash = frameDigest(frame.data, frame.width, frame.height);
              const prevHash = prev ? frameDigest(prev.data, prev.width, prev.height) : "";
              await this.trackEvent("face_frame", {
                ml_features: features,
                image_b64: sampler.sampleJpeg() ?? undefined,
                sample_index: i,
                consent: true,
                virtual_camera: sampler.virtualCamera(),
                capture_label: sampler.virtualCamera() ? "virtual" : "",
                frame_hash: hash,
                repeated_frame: hash !== "" && hash === prevHash,
                screen_edge: screenEdgeEnergy(frame.data, frame.width, frame.height),
                flow_energy: prev ? flowEnergy(prev, frame) : undefined,
                mouth_energy: prev ? mouthBandEnergy(prev, frame) : undefined,
              });
              prev = frame;
              capturedMedia = true;
            }
            await new Promise((r) => setTimeout(r, 250));
          }
        }
        if (audio) {
          const feats = await sampler.sampleAudio(1200);
          if (feats) {
            const voice = {
              ml_features: feats,
              consent: true,
              sample_rate: options.sampleRate ?? 16000,
              audio_energy: sampler.lastAudioEnergy(),
            };
            await this.trackEvent("voice_liveness", voice);
            await this.trackEvent("voice_clone_risk", voice);
            capturedMedia = true;
          }
        }
      } catch (err) {
        await this.trackEvent("liveness_challenge_failed", {
          reason: "no_camera",
          error: err instanceof Error ? err.message : String(err),
        });
        await this.emitter.flush();
        throw new TrustLayerError(
          err instanceof Error ? err.message : "media_capture_failed",
          403,
          "media_capture_failed"
        );
      } finally {
        sampler?.stop();
      }

      if ((video || audio) && !capturedMedia) {
        throw new TrustLayerError(
          "required media samples were not captured",
          403,
          "insufficient_media"
        );
      }
    } else if ((video || audio) && !isBrowser()) {
      throw new TrustLayerError(
        "media capture requires a browser; post face_frame / voice_liveness events from your app, or set video/audio false for signal-only checks",
        403,
        "insufficient_media",
        true
      );
    }

    return this.evaluate(options.modules ?? ["interview", "deepfake", "bot"]);
  }

  async complete(): Promise<EvaluationResponse> {
    await this.dispose();
    return this.apiClient.completeSession(this.sessionId);
  }

  dispose(): Promise<void> {
    if (this.disposeTask) return this.disposeTask;
    this.disposed = true;
    this.stopSignalCollection();
    this.disposeTask = this.finishDispose();
    return this.disposeTask;
  }

  private async finishDispose(): Promise<void> {
    await this.initialSignalsTask;
    this.emitter.emit("session_ended", {});
    await this.emitter.destroy();
  }

  private async sendInitialSignals(
    sigConfig: NonNullable<TrustLayerConfig["signalCollection"]>
  ): Promise<void> {
    if (sigConfig.device !== false) {
      try {
        const deviceSignals = await collectDeviceSignals();
        this.emitter.emit("device_change", {
          ...deviceSignals,
          is_initial: true,
        });
        const automation = collectAutomationFlags();
        if (automation.automation_framework) {
          this.emitter.emit("suspicious_activity", { ...automation });
        }
      } catch (err) {
        this.logger.warn("failed to collect device signals", err);
      }
    }

    if (sigConfig.network !== false) {
      try {
        const networkSignals = await collectNetworkSignals();
        this.emitter.emit("custom", {
          signal_type: "network",
          ...networkSignals,
        });
      } catch (err) {
        this.logger.warn("failed to collect network signals", err);
      }
    }

    if (sigConfig.identity !== false) {
      try {
        const identitySignals = collectIdentitySignals();
        this.emitter.emit("custom", {
          signal_type: "identity",
          ...identitySignals,
        });
      } catch (err) {
        this.logger.warn("failed to collect identity signals", err);
      }
    }
  }
}
