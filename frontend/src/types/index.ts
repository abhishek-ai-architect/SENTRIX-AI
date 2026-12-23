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
  /** Colour theme saved on the account: follow the OS ("system"), or light / dark. */
  theme?: 'system' | 'light' | 'dark';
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
  | 'FAILED'
  /** Training was stopped and rolled back (the document is a draft again). */
  | 'CANCELLED';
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

export interface KnowledgeStopResult {
  document_id: string;
  status: 'DRAFT';
  rolled_back: { threats: string[]; emulations: number; detections: number; entities: number; relations: number; runs: string[] };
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
  /** Generative UI: the answer as typed blocks (assistant messages). */
  blocks?: AssistantBlock[] | null;
  /** A user message that answers a question block: { answers, reply_to }. */
  meta?: {
    answers?: Record<string, unknown> | null;
    reply_to?: string | null;
    /** Answered from the semantic cache: the earlier question with the same meaning. */
    cached?: boolean;
    similarity?: number;
    cached_question?: string;
    cached_at?: number;
  } | null;
  created_at: string;
}

export type BlockTone = 'info' | 'success' | 'warning' | 'danger';

export interface AssistantIncidentRow {
  id: string;
  title: string;
  severity: string;
  status: string;
  category: string;
  mitre: string | null;
  source_ip: string | null;
  target: string | null;
  events: number;
  threat: string | null;
  threat_key: string | null;
  first_seen: string | null;
  last_seen: string | null;
  report_id: string | null;
  approved: boolean;
}

export interface AssistantThreatCard {
  key: string;
  name: string;
  source: string;
  severity: string;
  mitre: string | null;
  category: string;
  learned_at: string | null;
  learned_from: string | null;
  detections: number;
  detection_hits: number;
  last_detected: string | null;
  incidents: number;
  events: number;
  first_incident: string | null;
  last_incident: string | null;
  peak_hour_utc: number | null;
  simulatable: boolean;
  description: string;
}

export interface QuestionOption {
  label: string;
  value: string;
  description?: string;
}

export type AssistantBlock =
  | { type: 'text'; markdown: string }
  | { type: 'callout'; tone: BlockTone; title?: string; text?: string }
  | { type: 'stats'; items: { label: string; value: string; hint?: string; tone?: BlockTone | null }[] }
  | { type: 'steps'; title?: string; items: { title: string; detail?: string; tag?: string }[] }
  | { type: 'table'; title?: string; columns: string[]; rows: string[][] }
  | {
      type: 'chart';
      title?: string;
      chart: 'bar' | 'line' | 'area' | 'pie';
      metric: 'incidents_over_time' | 'incidents_by_severity' | 'incidents_by_threat' | 'top_sources';
      data?: Record<string, string | number>[];
      series?: string[];
      bucket_seconds?: number;
      window?: { from: string; to: string };
      total?: number;
      error?: string;
    }
  | { type: 'incidents'; title?: string; filter: Record<string, unknown>; rows?: AssistantIncidentRow[]; error?: string }
  | { type: 'threats'; title?: string; key?: string | null; items?: AssistantThreatCard[]; error?: string }
  | {
      type: 'evidence';
      incident: string | null;
      limit?: number;
      report_id?: string;
      summary?: string;
      lines?: { time?: string | null; line: string; highlights?: number[][]; status?: number | string | null; source_ip?: string | null; matched?: string[] }[];
      total?: number;
      detections?: string[];
      error?: string;
    }
  | {
      type: 'question';
      id: string;
      prompt: string;
      kind: 'single' | 'multi' | 'date' | 'date_range' | 'time' | 'datetime' | 'text';
      options: QuestionOption[];
      allow_other?: boolean;
      placeholder?: string;
    }
  | { type: 'actions'; items: { label: string; kind: 'prompt' | 'link'; value: string }[] };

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
  source?: 'AUTO' | 'MANUAL';
  severity?: string | null;
  status?: string | null;
  threat_key?: string | null;
  threat_name?: string | null;
  source_ips?: string[] | null;
  event_count?: number;
  first_seen?: string | null;
  last_seen?: string | null;
  updated_at?: string | null;
  data_json?: AttackReportData | null;
}

export interface AttackReportLog {
  id: string;
  time: string | null;
  source_ip: string;
  destination: string | null;
  port: number | null;
  method: string | null;
  path: string | null;
  status: number | null;
  event_type: string;
  severity: string;
  line: string;
  matched: string[];
  highlights: [number, number][];
}

export interface AttackReportData {
  generator: string;
  generated_at: string;
  summary: string;
  incident: Record<string, any>;
  threat: { key: string | null; name: string | null; source?: string | null; learned_at?: string | null; description?: string };
  window: { first_seen: string | null; last_seen: string | null; duration_seconds: number; bucket_seconds: number };
  counts: { events: number; sources: number; targets: number; detections: number; errors: number };
  sources: { ip: string; events: number; first_seen: string | null; last_seen: string | null; status_codes: Record<string, number> }[];
  targets: { target: string; events: number }[];
  status_codes: Record<string, number>;
  timeline: { t: string; count: number }[];
  detections: { name: string; kind?: string; threat_key?: string | null; hits: number; confidence: number; matched?: string }[];
  logs: AttackReportLog[];
  recommendations: { phase: string; action?: string | null; target?: string | null; description?: string | null; risk?: string | null }[];
}

export interface ReportListItem {
  id: string;
  title: string;
  report_type: string;
  incident_id?: string | null;
  source: 'AUTO' | 'MANUAL';
  severity?: string | null;
  status?: string | null;
  threat_key?: string | null;
  threat_name?: string | null;
  source_ips?: string[] | null;
  event_count: number;
  first_seen?: string | null;
  last_seen?: string | null;
  created_at: string;
  updated_at?: string | null;
  summary?: string | null;
  status_codes?: Record<string, number> | null;
}

export interface ReportPage {
  items: ReportListItem[];
  total: number;
  page: number;
  page_size: number;
  pages: number;
}

export interface ReportFilters {
  from?: string;
  to?: string;
  q?: string;
  threat?: string;
  severity?: string[];
  page?: number;
  page_size?: number;
}

export type SmtpSecurity = 'NONE' | 'STARTTLS' | 'SSL';

export interface EmailSettingsView {
  configured: boolean;
  host?: string;
  port?: number;
  security?: SmtpSecurity;
  /** EMAIL_SMTP_USE_TLS: STARTTLS (implicit TLS on port 465); false = plain connection. */
  use_tls?: boolean;
  username?: string | null;
  password_set?: boolean;
  password_masked?: string | null;
  from_email?: string;
  from_name?: string;
  recipients?: string[];
  /** Which alert priorities each recipient receives. */
  recipient_severities?: Record<string, AlertSeverity[]>;
  alert_severities?: string[];
  rules?: NotificationRules;
  /** The rules in words, e.g. "MEDIUM incidents: email after 5 detections within 1 hour". */
  rules_summary?: string[];
  enabled?: boolean;
  last_test_at?: string | null;
  last_test_ok?: boolean;
  last_error?: string | null;
  updated_by?: string | null;
  updated_at?: string | null;
}

/** The SMTP settings an administrator enters (alerts are sent to the From address). */
export interface EmailSettingsInput {
  host: string;
  port: number;
  use_tls: boolean;
  username?: string | null;
  password?: string | null;
  from_email: string;
  from_name: string;
  /** Alert addresses (first save only; afterwards they are saved on their own). Empty: the From address. */
  recipients?: string[];
  recipient_severities?: Record<string, AlertSeverity[]>;
}

export type AlertSeverity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
export type NotificationMode = 'IMMEDIATE' | 'REPEATED' | 'OFF';

export interface NotificationRule {
  mode: NotificationMode;
  /** REPEATED: detections needed within the window. */
  count: number;
  window_minutes: number;
}

export interface ThreatNotificationRule extends NotificationRule {
  key: string;
  name: string;
}

export interface NotificationRules {
  severity: Record<AlertSeverity, NotificationRule>;
  threats: ThreatNotificationRule[];
  /** After a repeated-activity email, stay quiet this long (at least one window). */
  cooldown_minutes: number;
  /** CRITICAL incidents are emailed immediately whatever the threat rules say. */
  critical_always: boolean;
}

export interface EmailPreview {
  subject: string;
  html: string;
  text: string;
}

/** What the notification service did recently (no addresses), for the Agent Floor. */
export interface NotificationActivity {
  email: { configured: boolean; enabled: boolean };
  deliveries: {
    id: string;
    kind: 'INCIDENT_ALERT' | 'REPEAT_ALERT' | string;
    incident_id: string;
    severity: string;
    status: 'SENT' | 'FAILED' | string;
    threat_name: string | null;
    recipients: number;
    rule: string | null;
    detections?: number | null;
    error_kind?: string | null;
    at: string;
  }[];
  reports: { id: string; incident_id: string; severity: string; threat_name: string | null; source_ips: string[]; event_count: number | null; at: string }[];
}

export interface EmailTestResult {
  success: boolean;
  saved: boolean;
  latency_ms?: number;
  error_kind?: string;
  error?: string;
  hint?: string;
  sent_to?: string[];
  settings: EmailSettingsView;
}

export interface EmailDelivery {
  id: string;
  incident_id: string;
  kind: string;
  severity: string;
  status: 'SENT' | 'FAILED' | 'SKIPPED';
  recipients: string[];
  error?: string | null;
  created_at: string;
  attempts: number;
  threat_name?: string | null;
  rule?: string | null;
  detections?: number | null;
}

export interface DashboardMetrics {
  /** Security events ingested per hour, last 24 h, oldest first. */
  event_timeline?: Array<{ timestamp: string; count: number }>;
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
  emulation_id?: string;
  emulation_version?: number;
  source?: ThreatSource;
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
  /** Threat key of the emulation that produced the record. */
  scenario: string;
  category: string;
  signature: string;
  mitre: string | null;
  severity: string;
  /** ATTACK, or OPERATIONAL for conditions such as an upstream outage (not suspicious). */
  kind?: ThreatKind;
  emulation_id?: string | null;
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
  /** Live attack mode: a random learned attack every few seconds. */
  campaign?: CampaignStatus;
}

export interface CampaignAttack {
  key: string;
  name: string;
  records: number;
  source_ips: string[];
  at: string;
}

export interface CampaignStatus {
  running: boolean;
  started_at: string | null;
  launched: number;
  last: CampaignAttack | null;
  next_at: string | null;
  min_gap_seconds: number;
  max_gap_seconds: number;
  /** Learned attacks the mode can launch. */
  attacks: number;
}

/** Location, network and reputation of an address. Lab addresses carry a simulated profile. */
export interface IpGeo {
  ip: string;
  valid: boolean;
  version?: number;
  scope: 'lab' | 'internal' | 'public' | 'invalid';
  simulated: boolean;
  note?: string;
  country?: string | null;
  country_code?: string | null;
  region?: string | null;
  city?: string | null;
  latitude?: number;
  longitude?: number;
  timezone?: string;
  asn?: string;
  org?: string | null;
  network?: string;
  reputation?: { score: number; verdict: string; tags: string[] } | null;
}

export interface IpSummary {
  country: string | null;
  country_code: string | null;
  city: string | null;
  org: string | null;
  verdict: string | null;
  simulated: boolean;
  scope: string;
}

export interface IpIntel {
  ip: string;
  window_hours: number;
  geo: IpGeo;
  activity: {
    events: number;
    requests: number;
    first_seen: string | null;
    last_seen: string | null;
    signatures: { value: string; count: number }[];
    paths: { value: string; count: number }[];
    user_agents: { value: string; count: number }[];
    status_codes: { value: string; count: number }[];
    methods: { value: string; count: number }[];
    targets: { value: string; count: number }[];
    samples: { at: string; method: string | null; host: string | null; path: string; query: string; status: number | null; user_agent: string | null; detail: string | null }[];
  };
  incidents: { id: string; title: string; severity: string; status: string; mitre_technique: string | null; event_count: number; created_at: string; updated_at: string }[];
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
  emulation_id?: string;
  emulation_version?: number;
  source?: ThreatSource;
  /** Last sandbox error while generating this emulation's records, if any. */
  error?: string | null;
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
  | { type: 'cleared' }
  | { type: 'campaign'; attack: CampaignAttack; campaign: CampaignStatus };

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
  /** Threat the pattern detects (threat catalogue key). */
  threat_key?: string | null;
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

// --- Threat Emulation Lab ---------------------------------------------------------------
export type ThreatKind = 'ATTACK' | 'OPERATIONAL';
export type ThreatSource = 'SEED' | 'LEARNED';
export type EmulationSurface = 'WEB' | 'EVENT';
export type EmulationStatus =
  | 'DRAFT'
  | 'VERIFYING'
  | 'AWAITING_APPROVAL'
  | 'APPROVED'
  | 'REJECTED'
  | 'FAILED'
  | 'RETIRED';

export interface ThreatSurfaceState {
  approved: number | null;
  pending: number;
  latest_status: EmulationStatus | null;
}

export interface ThreatSummary {
  id: string;
  key: string;
  name: string;
  kind: ThreatKind;
  source: ThreatSource;
  category: string;
  mitre_technique: string | null;
  severity: string;
  event_type: string;
  description: string;
  surfaces: EmulationSurface[];
  learned_by: string;
  first_document_id?: string | null;
  patterns: number;
  detectable_patterns: number;
  evidence_count: number;
  emulations: Partial<Record<EmulationSurface, ThreatSurfaceState>>;
  pending_approval: number;
  created_at: string;
  updated_at: string;
}

export interface ThreatEvidence {
  document_id: string;
  title: string;
  quote: string;
}

export interface ThreatPatternBrief {
  id: string;
  kind: PatternKind;
  name: string;
  pattern: string;
  match_field: string;
  status: PatternStatus;
  learned_by: string;
  hits: number;
  document_id: string | null;
  document_title: string | null;
  threshold_count: number | null;
  threshold_window_seconds: number | null;
}

export interface VerificationCheck {
  name: 'policy' | 'execution' | 'telemetry' | 'detection' | 'faithfulness' | string;
  status: 'pass' | 'fail' | 'skip';
  detail: string;
}

export interface VerificationAttempt {
  attempt: number;
  author: string | null;
  summary?: string | null;
  passed: boolean;
  failure: string | null;
  detail: string;
}

export interface EmulationScore {
  records: number;
  attack_records?: number;
  benign_records?: number;
  detected?: number;
  detected_by_threat?: number;
  recall?: number | null;
  threat_recall?: number | null;
  attack_sources?: number;
  detected_sources?: number;
  requests_to_detect?: number | null;
  false_alarms?: number;
  false_alarm_rate: number;
  flagged?: number;
  top_patterns?: { pattern_id: string; name: string; hits: number }[];
  issues?: string[];
}

export interface EmulationVerification {
  passed: boolean;
  failure: string | null;
  checks: VerificationCheck[];
  score: EmulationScore | Record<string, never>;
  issues: string[];
  feedback: string;
  logs: string[];
  faithfulness?: { score: number; issues?: string[]; strengths?: string[] } | null;
  duration_ms: number;
  attempts?: VerificationAttempt[];
}

export interface EmulationSummary {
  id: string;
  threat_id: string;
  surface: EmulationSurface;
  version: number;
  name: string;
  description: string;
  status: EmulationStatus;
  authored_by: string;
  change_note: string;
  parent_id: string | null;
  rate_per_second: number;
  approved_by: string | null;
  approved_at: string | null;
  review_note: string | null;
  created_at: string;
  updated_at: string;
  code_sha256: string;
  passed: boolean | null;
  failure: string | null;
  attempts: number;
}

/** A generated record: a web access-log line or a security event, annotated with detections. */
export type EmulationRecord = Record<string, unknown> & {
  threat?: WebLogThreat | null;
  detections?: LearnedDetection[];
};

export interface EmulationRunSummary {
  id: string;
  emulation_id: string;
  purpose: 'MANUAL' | 'VERIFY' | 'SIMULATOR';
  started_by: string | null;
  ok: boolean;
  error: string | null;
  records: number;
  score: EmulationScore | null;
  duration_ms: number;
  created_at: string;
}

export interface EmulationRunResult extends EmulationRunSummary {
  output: EmulationRecord[];
  logs: string[];
  issues: string[];
  error_kind?: string | null;
  error_line?: number | null;
}

export interface EmulationDetail extends EmulationSummary {
  code: string;
  verification: EmulationVerification | null;
  sample_output: EmulationRecord[];
  runs: EmulationRunSummary[];
}

export interface ThreatDetail {
  id: string;
  key: string;
  name: string;
  kind: ThreatKind;
  source: ThreatSource;
  category: string;
  mitre_technique: string | null;
  severity: string;
  event_type: string;
  description: string;
  procedure: string[];
  observables: Record<string, unknown>;
  evidence: ThreatEvidence[];
  learned_by: string;
  first_document_id: string | null;
  surfaces: EmulationSurface[];
  triggers: string[];
  watch: string[];
  created_at: string;
  updated_at: string;
  patterns: ThreatPatternBrief[];
  emulations: EmulationSummary[];
}

export interface PipelineStep {
  stage: string;
  status: 'running' | 'queued' | 'done' | 'failed' | 'waiting' | string;
  message: string;
  threat: string | null;
  at: string;
  /** Structured facts about the step (checks, counts, code preview, the admin instruction...). */
  data?: Record<string, unknown>;
}

export interface ThreatPipelineRun {
  id: string;
  document_id: string | null;
  document_title: string | null;
  threat_id: string | null;
  threat_key: string | null;
  trigger: 'TRAINING' | 'REBUILD' | 'REWRITE' | 'EDIT';
  status: 'RUNNING' | 'AWAITING_APPROVAL' | 'DONE' | 'FAILED' | 'CANCELLED';
  stage: string;
  steps: PipelineStep[];
  summary: {
    emulation_ids?: string[];
    new_threats?: string[];
    known_threats?: string[];
    threat_ids?: string[];
  };
  created_at: string;
  updated_at: string;
}

export interface EmulationSdk {
  reference: string;
  allowed_imports: string[];
  max_code_bytes: number;
  surfaces: EmulationSurface[];
}

/** One event of the assistant's NDJSON answer stream. */
export type ChatStreamEvent =
  | { type: 'start'; user_message: ChatMessage }
  | { type: 'status'; stage: string; text: string }
  | { type: 'delta'; text: string }
  | { type: 'blocks'; blocks: AssistantBlock[] }
  | { type: 'done'; message: ChatMessage }
  | { type: 'error'; message: string };

// --- Live AI investigation (POST /agents/investigate/stream) ---
export interface InvestigationStepInfo {
  id: string;
  title: string;
}

export interface ReportResponseStep {
  step?: number;
  action?: string;
  target?: string;
  description?: string;
  risk_level?: string;
  requires_human_approval?: boolean;
}

export interface InvestigationReport {
  incident_id: string;
  title: string;
  severity: string;
  category?: string | null;
  mitre_technique?: string | null;
  generated_at: string;
  model: string;
  /** "ai" when the configured model wrote the prose, "heuristic" for the offline engine. */
  engine: 'ai' | 'heuristic';
  executive_summary: string;
  attack_narrative: string;
  impact: string;
  root_cause: string;
  recommendations: string[];
  confidence: number;
  attacker: {
    attacker_ip?: string | null;
    other_ips?: string[];
    target?: string | null;
    geo?: IpGeo | null;
    events: number;
    records: number;
    first_seen?: string | null;
    last_seen?: string | null;
    duration_seconds?: number;
    user_agents?: string[];
  };
  top_paths: { path: string; count: number }[];
  samples: { time?: string | null; method?: string | null; path: string; status?: number | null; detail?: string | null }[];
  timeline: { time?: string | null; what: string; severity?: string }[];
  indicators: { type: string; value: string; note?: string }[];
  learned_detections: { name: string; kind?: string; confidence?: number; matched?: string; events: number }[];
  hypotheses: { rank?: number; title: string; confidence?: number; supporting_evidence?: string[]; contradictory_evidence?: string[] }[];
  gaps: string[];
  investigation_notes?: string | null;
  citations: { title?: string; document_id?: string }[];
  response: {
    containment_steps: ReportResponseStep[];
    eradication_steps: ReportResponseStep[];
    recovery_steps: ReportResponseStep[];
    overall_impact_assessment?: string | null;
    requires_human_approval: boolean;
  };
}

export type InvestigationStreamEvent =
  | { type: 'start'; run_id: string; model: string; steps: InvestigationStepInfo[]; incident: { id: string; title: string; severity: string } }
  | { type: 'step'; id: string; status: 'active' | 'done'; detail?: string }
  | { type: 'thought'; step: string; text: string }
  | { type: 'report'; report: InvestigationReport; run_id: string; duration_ms: number }
  | { type: 'done'; run_id: string }
  | { type: 'error'; message: string };
