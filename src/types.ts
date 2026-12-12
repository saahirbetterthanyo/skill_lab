export type TimeWindow = "15m" | "1h" | "6h" | "24h" | "all";
export type Severity = "ERROR" | "WARN" | "INFO";
export type Confidence = "High" | "Medium" | "Low";
export type ValidationStatus = "GROUNDED" | "REVIEW_REQUIRED";

export interface TimelineItem {
  time: string;
  severity: Severity;
  event: string;
}

export interface RootCauseItem {
  rank: number;
  hypothesis: string;
  confidence: Confidence;
  evidence: string[];
}

export interface AnalysisResult {
  timeline: TimelineItem[];
  root_causes: RootCauseItem[];
  next_steps: string[];
}

export interface ValidationReport {
  is_valid: boolean;
  status: ValidationStatus;
  errors: string[];
  warnings: string[];
}

export interface CondensedPattern {
  signature: string;
  level: Severity;
  service: string;
  count: number;
  first_seen: string | null;
  last_seen: string | null;
  example: string;
  stack_trace?: string;
}

export interface CondensedLogSummary {
  window: TimeWindow;
  service: string;
  total_lines: number;
  matched_lines: number;
  unique_patterns: number;
  time_range: {
    start: string | null;
    end: string | null;
  };
  patterns: CondensedPattern[];
  timeline_hints: Array<{
    time: string;
    level: Severity;
    service: string;
    count: number;
    signature: string;
  }>;
}

export interface AnalysisStats {
  total_lines: number;
  matched_lines: number;
  patterns_kept: number;
  raw_tokens: number;
  condensed_tokens: number;
  reduction_pct: number;
  tokenizer: string;
  processing_ms: number;
}

export interface AnalysisResponse {
  id: string;
  created_at: string;
  service: string;
  window: string;
  top_n: number;
  source_type: string;
  sample_id: string | null;
  provider: string;
  model_name: string;
  retries?: number;
  result: AnalysisResult;
  validation: ValidationReport;
  condensed: CondensedLogSummary;
  stats: AnalysisStats;
}

export interface HistoryRow {
  id: string;
  created_at: string;
  service: string;
  window: string;
  top_n: number;
  source_type: string;
  sample_id: string | null;
  total_lines: number;
  patterns_kept: number;
  raw_tokens: number;
  condensed_tokens: number;
  reduction_pct: number;
  processing_ms: number;
  provider: string;
  model_name: string;
  validation_status: ValidationStatus;
  top_hypothesis: string;
  top_confidence: string;
}

export interface SampleIncidentMeta {
  id: string;
  title: string;
  filename: string;
  service: string;
  is_synthetic_sample: boolean;
  line_count: number;
  size_bytes: number;
  root_cause_label: string;
  description: string;
  keywords: string[];
  content?: string;
}

export interface EvalIncidentRecord {
  id: string;
  title: string;
  service: string;
  planted_cause: string;
  predicted_top_cause: string;
  top1_correct: boolean;
  top3_correct: boolean;
  validation_status: ValidationStatus;
  raw_tokens: number;
  condensed_tokens: number;
  reduction_pct: number;
  latency_ms: number;
  miss_reason: string | null;
}

export interface EvalReport {
  executed: boolean;
  message?: string;
  generated_at?: string;
  provider?: string;
  model_name?: string;
  tokenizer?: string;
  headline?: string;
  summary: {
    x_mean_reduction_pct: number;
    y_top1_correct: number;
    z_total_incidents: number;
    top3_correct: number;
    top3_accuracy_pct: number;
    mean_latency_ms: number;
    grounded_count: number;
  } | null;
  incidents: EvalIncidentRecord[];
}

export interface HealthInfo {
  status: string;
  provider: string;
  model_name: string;
  api_key_configured: boolean;
  max_input_bytes: number;
  rate_limit_per_minute: number;
  allowed_origins_count?: number;
}
