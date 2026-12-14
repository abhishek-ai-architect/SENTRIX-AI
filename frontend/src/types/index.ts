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
  | { type: 'answer_done'; model: string; fallback: boolean; citations: GraphAskCitation[] }
  | { type: 'done'; retrieval_ms: number; total_ms: number }
  | { type: 'error'; message: string };
