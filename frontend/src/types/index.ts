export type SeverityLevel = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'INFO';

export type IncidentStatus = 'NEW' | 'TRIAGED' | 'INVESTIGATING' | 'CONTAINED' | 'RESOLVED' | 'CLOSED';

export type AttackCategory =
  | 'INITIAL_ACCESS'
  | 'EXECUTION'
  | 'PERSISTENCE'
  | 'PRIVILEGE_ESCALATION'
  | 'DEFENSE_EVASION'
  | 'CREDENTIAL_ACCESS'
  | 'DISCOVERY'
  | 'LATERAL_MOVEMENT'
  | 'COLLECTION'
  | 'COMMAND_AND_CONTROL'
  | 'EXFILTRATION'
  | 'IMPACT'
  | 'SUSPICIOUS_ACTIVITY';

export interface User {
  id: string;
  username: string;
  email: string;
  role: 'admin' | 'analyst' | 'auditor';
  is_active: boolean;
  require_password_change: boolean;
  created_at: string;
}

export interface SecurityEvent {
  id: string;
  timestamp: string;
  event_type: string;
  source_ip: string;
  destination_ip: string;
  protocol: string;
  port?: number | null;
  severity: SeverityLevel;
  mitre_technique_id?: string | null;
  signature_name: string;
  payload_json: Record<string, any>;
  is_simulated: boolean;
  created_at: string;
}

export interface Hypothesis {
  rank: number;
  title: string;
  confidence: number;
  supporting_evidence: string[];
  contradictory_evidence: string[];
}

export interface ResponseActionStep {
  step: number;
  action: string;
  target: string;
  description: string;
  risk_level: string;
  requires_human_approval: boolean;
}

export interface ResponsePlan {
  containment_steps: ResponseActionStep[];
  eradication_steps: ResponseActionStep[];
  recovery_steps: ResponseActionStep[];
  overall_impact_assessment: string;
}

export interface Incident {
  id: string;
  title: string;
  description: string;
  severity: SeverityLevel;
  status: IncidentStatus;
  attack_category: string;
  mitre_technique?: string | null;
  source_ip?: string | null;
  destination_ip?: string | null;
  event_count: number;
  assigned_to_id?: string | null;
  triage_summary?: string | null;
  investigation_notes?: string | null;
  hypotheses_json?: Hypothesis[] | null;
  response_recommendations?: ResponsePlan | null;
  human_approved: boolean;
  approved_by_id?: string | null;
  created_at: string;
  updated_at: string;
  analyst_verdict?: 'TRUE_POSITIVE' | 'FALSE_POSITIVE' | null;
}

export interface AgentRun {
  id: string;
  incident_id?: string | null;
  agent_type: string;
  status: 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED';
  model_used: string;
  input_state: Record<string, any>;
  output_state?: Record<string, any> | null;
  tool_calls?: any[] | null;
  error_message?: string | null;
  execution_time_ms?: number | null;
  created_at: string;
  completed_at?: string | null;
}

export type KnowledgeStatus = 'DRAFT' | 'QUEUED' | 'PROCESSING' | 'INDEXED' | 'FAILED';
export type KnowledgeStage =
  | 'QUEUED'
  | 'CHUNKING'
  | 'EMBEDDING'
  | 'EXTRACTING'
  | 'LEARNING'
  | 'GRAPH'
  | 'INDEXING'
  | 'INDEXED'
  | 'FAILED';
export type RetrievalMode = 'naive' | 'local' | 'global' | 'hybrid' | 'mix';

export interface KnowledgeDocument {
  id: string;
  title: string;
  category: string;
  version: string;
  source_reference?: string | null;
  /** Full extracted text: only present on the detail endpoint. */
  content?: string;
  content_preview: string;
  chunk_count: number;
  faiss_index_version: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  source_type: 'SEEDED' | 'TEXT' | 'PDF' | 'DOCX' | 'TXT' | 'MARKDOWN' | string;
  original_filename?: string | null;
  mime_type?: string | null;
  file_size_bytes?: number | null;
  page_count?: number | null;
  char_count: number;
  token_count: number;
  uploaded_by?: string | null;
  status: KnowledgeStatus;
  is_embedded: boolean;
  training_stage?: KnowledgeStage | null;
  training_progress: number;
  training_error?: string | null;
  training_started_at?: string | null;
  trained_at?: string | null;
  embedding_model?: string | null;
  extraction_method?: string | null;
  entity_count: number;
  relation_count: number;
  /** Detection patterns learned from this document (signatures, IOCs, thresholds, watch items). */
  pattern_count?: number;
}

export interface KnowledgeUploadResult {
  document: KnowledgeDocument;
  warnings: string[];
}

export interface KnowledgeTrainResult {
  document_id: string;
  status: KnowledgeStatus;
  dispatched_to: 'celery' | 'in_process';
}

export interface KnowledgeStats {
  documents_total: number;
  documents_by_status: Record<KnowledgeStatus, number>;
  chunks: number;
  entities: number;
  relations: number;
  patterns?: number;
  embedding_model: string;
  embedding_dimension: number;
  embedding_backend: 'fastembed-onnx' | 'hash-fallback';
  index: { version: string; chunks: number; entities: number; relations: number; built_at: number };
  chunk_token_size: number;
  chunk_overlap_tokens: number;
  max_upload_mb: number;
}

export interface KnowledgeChunk {
  id: string;
  chunk_order: number;
  heading?: string | null;
  token_count: number;
  content: string;
  embedding_model?: string | null;
  has_embedding: boolean;
}

export interface KnowledgeGraph {
  document_id: string;
  entities: {
    id: string;
    name: string;
    entity_type: string;
    description: string;
    document_count: number;
    chunk_count: number;
  }[];
  relations: {
    id: string;
    src_name: string;
    tgt_name: string;
    keywords: string;
    description: string;
    weight: number;
  }[];
  total_entities: number;
  total_relations: number;
}

export interface RetrievedChunk {
  chunk_id: string;
  document_id: string;
  title: string;
  category: string;
  source?: string | null;
  text: string;
  heading?: string | null;
  chunk_order?: number;
  relevance_score: number;
  retrieval: string;
}

export interface RetrieveResult {
  query: string;
  mode: RetrievalMode;
  chunks: RetrievedChunk[];
  entities: { id: string; name: string; type: string; description: string; degree: number; score: number }[];
  relations: { id: string; src: string; tgt: string; keywords: string; description: string; weight: number; score: number }[];
  latency_ms: number;
  embedding_model: string;
  index_version: string;
}

export interface ChatCitation {
  document_id?: string;
  title?: string;
  category?: string;
  source?: string;
  score?: number;
}

export interface ChatMessage {
  id: string;
  session_id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  citations?: ChatCitation[] | null;
  model?: string | null;
  created_at: string;
}

export interface ChatSession {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
  message_count?: number;
}

export interface Report {
  id: string;
  title: string;
  report_type: string;
  incident_id?: string | null;
  markdown_content: string;
  metadata_json?: Record<string, any> | null;
  created_by_id?: string | null;
  created_at: string;
}

export interface DashboardMetrics {
  total_events: number;
  active_incidents: number;
  critical_incidents: number;
  high_severity_incidents: number;
  resolved_incidents: number;
  attack_category_distribution: Record<string, number>;
  severity_distribution: Record<string, number>;
  status_distribution: Record<string, number>;
  recent_activity_timeline: Array<{
    id: string;
    title: string;
    severity: SeverityLevel;
    status: IncidentStatus;
    timestamp: string;
    attack_category: string;
    event_count: number;
  }>;
}

export interface SimulatorScenario {
  key: string;
  name: string;
  category: string;
  description: string;
  vector: string;
  mitre: string | null;
  severity: string;
  event_type: string;
  /** Any learned pattern (including watch guidance) exists for this technique. */
  learned: boolean;
  detectable_patterns: number;
  known_patterns: number;
  documents: string[];
}

export interface SimulatorStatus {
  is_running: boolean;
  active_scenario?: string | null;
  rate_per_minute: number;
  total_events_generated: number;
  last_burst_timestamp?: string | null;
}

export interface PaginatedResult<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

export type ConnectionState = 'CONNECTING' | 'CONNECTED' | 'RECONNECTING' | 'DISCONNECTED';

// --- LLM Providers & Models (Settings > AI Models) ---
export type LlmTier = 'free' | 'budget' | 'standard' | 'premium';
export type LlmCapability = 'json_mode' | 'tools' | 'reasoning' | 'vision' | 'long_context' | 'fast';
export type LlmProviderStatus = 'NOT_CONFIGURED' | 'CONFIGURED' | 'FAILED' | 'UNTESTED';

export interface LlmModel {
  id: string;
  name: string;
  context_window: number | null;
  input_cost_per_m: number | null;
  output_cost_per_m: number | null;
  tier: LlmTier | null;
  capabilities: LlmCapability[];
  recommended: boolean;
  description: string;
  source: 'catalog' | 'live';
}

export interface LlmProviderConfigState {
  status: LlmProviderStatus;
  model: string | null;
  api_key_masked: string | null;
  has_api_key: boolean;
  base_url: string | null;
  is_active: boolean;
  last_tested_at: string | null;
  last_test_latency_ms: number | null;
  last_error: string | null;
}

export interface LlmProvider {
  id: string;
  name: string;
  description: string;
  requires_api_key: boolean;
  api_key_placeholder: string;
  api_key_url: string;
  default_base_url: string | null;
  base_url_configurable: boolean;
  supports_live_catalog: boolean;
  live_catalog_requires_key: boolean;
  free_tier_note: string;
  env_key_detected: boolean;
  models: LlmModel[];
  config: LlmProviderConfigState;
}

export interface LlmActiveRuntime {
  provider: string;
  provider_name: string;
  model: string;
  source: 'database' | 'environment' | 'default';
  api_key_masked: string | null;
}

export interface LlmProvidersResponse {
  active: LlmActiveRuntime;
  providers: LlmProvider[];
}

export interface LlmSaveTestResult {
  success: boolean;
  provider: string;
  model: string;
  status: 'CONFIGURED' | 'FAILED';
  message: string;
  error_kind: string | null;
  latency_ms: number | null;
  response_preview: string | null;
  api_key_masked: string | null;
  is_active: boolean;
  tested_at: string;
}

export interface LlmLiveModelsResponse {
  provider: string;
  count: number;
  models: LlmModel[];
  fetched_at: string;
}

// --- Knowledge graph explorer ---
export interface GraphNode {
  id: string;
  name: string;
  entity_type: string;
  description: string;
  degree: number;
  chunk_count: number;
  document_ids: string[];
  matched: boolean;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  keywords: string;
  description: string;
  weight: number;
}

export interface GraphDocumentRef {
  id: string;
  title: string;
  category: string;
}

export interface GraphExplorerData {
  nodes: GraphNode[];
  edges: GraphEdge[];
  total_nodes: number;
  total_edges: number;
  truncated: boolean;
  type_counts: Record<string, number>;
  documents: GraphDocumentRef[];
  index_version: string;
  embedding_model: string;
}

export interface GraphEntityDetail {
  id: string;
  name: string;
  entity_type: string;
  description: string;
  degree: number;
  neighbours: {
    relation_id: string;
    entity_id: string;
    name: string;
    entity_type: string;
    keywords: string;
    description: string;
    weight: number;
  }[];
  chunks: { chunk_id: string; document_id: string; title: string; heading?: string | null; excerpt: string }[];
  documents: GraphDocumentRef[];
}

/* ---------- Ask the graph (live retrieval trace) ---------- */

export type GraphEntityMatch = 'exact' | 'semantic' | 'relation';

export interface GraphAskEntity {
  id: string;
  name: string;
  type: string;
  score: number;
  match: GraphEntityMatch;
  degree: number;
}

export interface GraphAskRelation {
  id: string;
  src_id: string;
  tgt_id: string;
  src: string;
  tgt: string;
  keywords: string;
  score: number;
  via: 'semantic' | 'neighbour';
  from_entity_id: string | null;
}

export interface GraphAskChunk {
  n: number;
  chunk_id: string;
  document_id: string;
  title: string;
  heading?: string | null;
  score: number;
  retrieval: string;
  entity_ids: string[];
  excerpt: string;
}

export interface GraphAskCitation {
  n: number;
  document_id: string;
  title: string;
  chunk_id: string;
}

export type GraphAskEvent =
  | { type: 'start'; query: string; mode: RetrievalMode; model: string; index_version: string; embedding_model: string }
  | { type: 'keywords'; low_level: string[]; high_level: string[]; retrieval_ms: number }
  | { type: 'entities'; items: GraphAskEntity[] }
  | { type: 'relations'; items: GraphAskRelation[] }
  | { type: 'subgraph'; nodes: GraphNode[]; edges: GraphEdge[] }
  | { type: 'chunks'; items: GraphAskChunk[] }
  | { type: 'answer_start'; model: string }
  | { type: 'answer_thinking'; chars: number }
  | { type: 'answer_delta'; text: string }
  | { type: 'answer_retry'; reason: string }
  | { type: 'answer_done'; model: string; fallback: boolean; fallback_reason?: string | null; citations: GraphAskCitation[] }
  | { type: 'done'; retrieval_ms: number; total_ms: number }
  | { type: 'error'; message: string };

/* ---------- Live web logs (synthetic traffic) ---------- */

export type WebLogLevel = 'INFO' | 'WARN' | 'ERROR' | 'CRITICAL';

export interface WebLogThreat {
  scenario: string;
  category: string;
  signature: string;
  mitre: string | null;
  severity: string;
}

export interface WebLogRecord {
  id: string;
  timestamp: string;
  host: string;
  method: string;
  path: string;
  query: string;
  status: number;
  latency_ms: number;
  bytes: number;
  client_ip: string;
  user_agent: string;
  referer: string;
  level: WebLogLevel;
  message: string;
  /** Simulator ground truth (what the attack generator injected); not what SENTRIX detected. */
  threat: WebLogThreat | null;
  /** Learned patterns that fired on this request: SENTRIX's own detection. */
  detections?: LearnedDetection[];
  /** Set when the record was escalated into a SENTRIX security event. */
  event_id?: string;
}

export interface WebLogStatus {
  running: boolean;
  rate_per_second: number;
  scenarios: Record<string, number>;
  host: string;
  buffered: number;
  started_at: string | null;
  total_records: number;
  escalated_events: number;
  subscribers: number;
}

export interface WebLogScenario {
  key: string;
  name: string;
  description: string;
  category: string;
  mitre: string | null;
  severity: string;
  max_rate: number;
  /** Operational condition (e.g. upstream outage), not an attack: always available. */
  operational?: boolean;
  /** SENTRIX has active learned patterns that detect this attack. */
  learned?: boolean;
  detectable_patterns?: number;
  learned_from?: string[];
}

export interface WebLogStats {
  window_seconds: number;
  requests: number;
  rps: number;
  status_classes: Record<'2xx' | '3xx' | '4xx' | '5xx', number>;
  levels: Record<WebLogLevel, number>;
  threats: Record<string, number>;
  unique_clients: number;
  p95_latency_ms: number;
  top_paths: { path: string; count: number }[];
  top_clients: { client_ip: string; count: number; flagged: boolean }[];
  series: { t: number; '2xx': number; '3xx': number; '4xx': number; '5xx': number }[];
  escalated_events: number;
  running: boolean;
  detection?: DetectionCoverage;
}

export type WebLogStreamEvent =
  | { type: 'snapshot'; records: WebLogRecord[]; status: WebLogStatus }
  | { type: 'batch'; records: WebLogRecord[] }
  | { type: 'ping'; status: WebLogStatus }
  | { type: 'cleared' };

// --- Threat-pattern learning ---------------------------------------------------------------
export type PatternKind = 'SIGNATURE' | 'IOC' | 'THRESHOLD' | 'WATCH';
export type PatternStatus = 'ACTIVE' | 'DISABLED' | 'NOISY';

export interface ThreatPattern {
  id: string;
  document_id?: string | null;
  document_title?: string | null;
  kind: PatternKind;
  name: string;
  pattern: string;
  match_field: string;
  category: string;
  mitre_technique?: string | null;
  severity: string;
  event_type: string;
  threshold_count?: number | null;
  threshold_window_seconds?: number | null;
  rationale: string;
  evidence: string;
  learned_by: string;
  status: PatternStatus;
  confidence: number;
  prior_confidence: number;
  hits: number;
  true_positives: number;
  false_positives: number;
  last_matched_at?: string | null;
  created_at: string;
  updated_at: string;
  enabled_note?: string | null;
}

export interface LearningSummary {
  total: number;
  documents: number;
  by_kind: Partial<Record<PatternKind, number>>;
  by_status: Record<PatternStatus, number>;
  hits: number;
  true_positives: number;
  false_positives: number;
  techniques: { technique: string | null; category: string; patterns: number; kinds: Partial<Record<PatternKind, number>>; hits: number }[];
  live_matcher: { active: number; by_kind: Partial<Record<PatternKind, number>> };
}

/** A learned pattern that fired on a log record or security event. */
export interface LearnedDetection {
  pattern_id: string;
  name: string;
  kind: PatternKind;
  category: string;
  mitre_technique?: string | null;
  severity: string;
  event_type: string;
  confidence: number;
  matched: string;
  events?: number;
}

export interface PatternTestResult {
  detections: LearnedDetection[];
  patterns_evaluated: number;
  note: string;
}

export interface KnowledgeWipeResult {
  documents: number;
  chunks: number;
  entities: number;
  relations: number;
  patterns: number;
}

export interface VerdictResult {
  incident: Incident;
  pattern_updates: { pattern_id: string; name: string; before: number; after: number; status: PatternStatus }[];
}

export interface DetectionCoverage {
  learned_patterns: number;
  patterns_by_kind: Partial<Record<PatternKind, number>>;
  attack_requests: number;
  detected_attack_requests: number;
  missed_attack_requests: number;
  false_alarms: number;
  attack_sources: number;
  detected_sources: number;
  source_recall: number | null;
  recall: number | null;
  precision: number | null;
  /** learned = SENTRIX has active patterns for this attack type (a miss is then a tuning issue). */
  by_scenario: Record<string, { total: number; detected: number; sources?: number; detected_sources?: number; requests_to_detect: number | null; learned?: boolean }>;
  top_patterns: { pattern_id: string; name: string; hits: number }[];
}
