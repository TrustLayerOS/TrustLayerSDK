import { TrustModule, SessionType } from "../config";

// ─── Session ──────────────────────────────────────────────────────────────────

export interface CreateSessionRequest {
  type: SessionType;
  user_id?: string;
  modules?: TrustModule[];
  risk_threshold?: number;
  metadata?: Record<string, unknown>;
}

export interface CreateSessionResponse {
  id: string;
  organization_id: string;
  user_id?: string;
  type: SessionType;
  status: "created" | "active" | "evaluating" | "completed" | "expired";
  modules: string[];
  risk_threshold: number;
  expires_at: string;
  created_at: string;
}

// ─── Events ───────────────────────────────────────────────────────────────────

export interface SendEventRequest {
  session_id: string;
  type: string;
  timestamp?: string;
  data?: Record<string, unknown>;
}

export interface SendEventResponse {
  event_id: string;
  accepted: boolean;
}

// ─── Trust & Risk ─────────────────────────────────────────────────────────────

export interface TrustScoreResponse {
  trust_score: number;
  confidence: number;
  status: "very_trusted" | "trusted" | "suspicious" | "high_risk";
  reasons: string[];
  components?: {
    identity_score: number;
    device_score: number;
    behavior_score: number;
    network_score: number;
    reputation_score: number;
    risk_penalty: number;
  };
}

export interface RiskScoreResponse {
  risk_score: number;
  level: "low" | "moderate" | "high" | "critical";
  factors: string[];
  confidence: number;
  primary_factors: string[];
  dimensions?: {
    identity_risk: number;
    device_risk: number;
    behavior_risk: number;
    network_risk: number;
    reputation_risk: number;
    content_risk: number;
  };
}

export interface EvaluationModules {
  interview?: {
    integrity_score: number;
    ai_assistance_probability: number;
    identity_consistency: number;
    risk_factors: string[];
    recommendation: string;
  };
  deepfake?: {
    deepfake_probability: number;
    confidence: number;
    status: string;
    replay_risk?: number;
    voice_clone_risk?: number;
    liveness_passed?: boolean;
    face_match?: number;
    /** onnx | heuristic_fallback | mixed — reject heuristic_fallback in partner demos */
    implementation?: string;
    reasons?: string[];
  };
  bot?: {
    bot_probability: number;
    human_probability: number;
    is_bot: boolean;
    confidence: number;
    signals: string[];
  };
  fraud?: {
    fraud_probability: number;
    risk_score: number;
    factors: string[];
  };
  anomaly?: {
    anomaly_score: number;
    is_anomaly: boolean;
    deviations: string[];
  };
  spam?: {
    spam_probability: number;
    spam_score: number;
    is_spam: boolean;
    signals: string[];
    action: string;
  };
  agent?: {
    /** Always "heuristic" until a labeled agent model ships */
    implementation?: string;
    trust_score: number;
    is_authorized: boolean;
    owner_verified: boolean;
    behavior_risk: number;
    permission_violations: string[];
    recommendation: string;
    signals: string[];
  };
  marketplace?: {
    implementation?: string;
    trust_score: number;
    role: "buyer" | "seller" | "unknown";
    recommendation: "verified_buyer" | "verified_seller" | "monitor" | "review" | "block";
    risk_factors: string[];
    fraud_probability: number;
    review_integrity: number;
  };
}

/** How a top-level evaluate field was produced (onnx / calibrated_tabular / rule / heuristic_fallback). */
export interface FieldProvenance {
  field: string;
  source: string;
  note: string;
}

export interface EvaluationResponse {
  session_id: string;
  human_probability: number;
  deepfake_risk: number;
  integrity_score: number;
  recommendation: "allow" | "monitor" | "verify" | "review" | "restrict" | "block";
  reasons: string[];
  confidence: number;
  trust_score: TrustScoreResponse;
  risk_score: RiskScoreResponse;
  explanation: string[];
  policy_actions?: string[];
  modules?: EvaluationModules;
  field_provenance?: FieldProvenance[];
  shadow_scores?: Record<string, unknown>;
  created_at?: string;
}

// ─── Errors ───────────────────────────────────────────────────────────────────

export interface ApiError {
  error: string;
  message: string;
  code?: number;
}

export interface GenerateKeysResponse {
  public_key: string;
  secret_key: string;
  project_id: string;
  name: string;
  warning: string;
  created_at: string;
}

export interface IssueTokenResponse {
  token: string;
  token_type: string;
  expires_in: number;
  user_id: string;
  org_id: string;
}

export interface WebhookEndpoint {
  id: string;
  organization_id: string;
  url: string;
  events: string[];
  secret?: string;
  active: boolean;
  created_at: string;
  warning?: string;
}

export class TrustLayerError extends Error {
  public readonly statusCode: number;
  public readonly errorCode: string;
  /** When true, ApiClient retry must not re-attempt (typically HTTP 4xx). */
  public readonly noRetry: boolean;

  constructor(
    message: string,
    statusCode: number,
    errorCode: string,
    noRetry = false
  ) {
    super(message);
    this.name = "TrustLayerError";
    this.statusCode = statusCode;
    this.errorCode = errorCode;
    this.noRetry = noRetry;
  }
}
