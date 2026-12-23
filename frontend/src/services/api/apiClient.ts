import {
  InvestigationStreamEvent,
  AgentRun,
  ChatMessage,
  ChatStreamEvent,
  ChatSession,
  DashboardMetrics,
  Incident,
  GraphAskEvent,
  WebLogRecord,
  WebLogScenario,
  EmulationDetail,
  EmulationRunResult,
  EmulationSdk,
  EmulationSummary,
  EmulationSurface,
  ThreatDetail,
  ThreatPipelineRun,
  ThreatSummary,
  WebLogStats,
  WebLogStatus,
  CampaignStatus,
  IpIntel,
  IpSummary,
  WebLogStreamEvent,
  GraphEntityDetail,
  GraphExplorerData,
  KnowledgeChunk,
  KnowledgeDocument,
  KnowledgeGraph,
  KnowledgeStats,
  KnowledgeTrainResult,
  KnowledgeStopResult,
  KnowledgeUploadResult,
  KnowledgeWipeResult,
  LearningSummary,
  PatternTestResult,
  ThreatPattern,
  VerdictResult,
  RetrievalMode,
  RetrieveResult,
  LlmLiveModelsResponse,
  LlmProvidersResponse,
  LlmSaveTestResult,
  PaginatedResult,
  Report,
  ReportFilters,
  ReportPage,
  EmailSettingsView,
  AlertSeverity,
  EmailSettingsInput,
  EmailTestResult,
  EmailDelivery,
  EmailPreview,
  NotificationActivity,
  NotificationRules,
  SecurityEvent,
  SimulatorScenario,
  SimulatorStatus,
  User
} from '@/types';

export class ApiError extends Error {
  code: string;
  status: number;
  constructor(message: string, status: number, code: string = 'ERROR') {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

class ApiClient {
  private baseUrl = '/api/v1';
  private accessToken: string | null = null;
  private isRefreshing = false;
  private refreshSubscribers: ((token: string) => void)[] = [];

  setAccessToken(token: string | null) {
    this.accessToken = token;
  }

  getAccessToken(): string | null {
    return this.accessToken;
  }

  private onTokenRefreshed(token: string) {
    this.refreshSubscribers.forEach((callback) => callback(token));
    this.refreshSubscribers = [];
  }

  private addRefreshSubscriber(callback: (token: string) => void) {
    this.refreshSubscribers.push(callback);
  }

  async request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
    const url = endpoint.startsWith('http') ? endpoint : `${this.baseUrl}${endpoint}`;
    const headers = new Headers(options.headers || {});

    if (this.accessToken && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${this.accessToken}`);
    }

    if (!headers.has('Content-Type') && !(options.body instanceof FormData)) {
      headers.set('Content-Type', 'application/json');
    }

    const config: RequestInit = {
      ...options,
      headers,
      credentials: 'include', // Sends HttpOnly refresh cookies
    };

    let response = await fetch(url, config);

    // If 401 Unauthorized, attempt silent token renewal once
    if (response.status === 401 && !endpoint.includes('/auth/login') && !endpoint.includes('/auth/refresh')) {
      if (!this.isRefreshing) {
        this.isRefreshing = true;
        try {
          const refreshRes = await fetch(`${this.baseUrl}/auth/refresh`, {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
          });

          if (refreshRes.ok) {
            const data = await refreshRes.json();
            this.accessToken = data.access_token;
            this.onTokenRefreshed(data.access_token);
          } else {
            this.accessToken = null;
            window.dispatchEvent(new CustomEvent('sentrix:auth_expired'));
            throw new ApiError('Session expired. Please log in again.', 401, 'UNAUTHORIZED');
          }
        } finally {
          this.isRefreshing = false;
        }
      } else {
        // Wait for active refresh
        await new Promise<string>((resolve) => {
          this.addRefreshSubscriber((token) => resolve(token));
        });
      }

      // Replay request with new token
      if (this.accessToken) {
        headers.set('Authorization', `Bearer ${this.accessToken}`);
      }
      response = await fetch(url, { ...config, headers });
    }

    if (!response.ok) {
      let errDetail = 'Request failed';
      let errCode = 'ERROR';
      try {
        const errorData = await response.json();
        errDetail = errorData?.error?.message || errorData?.detail || response.statusText;
        errCode = errorData?.error?.code || 'ERROR';
      } catch {
        errDetail = response.statusText;
      }
      throw new ApiError(errDetail, response.status, errCode);
    }

    if (response.status === 204) {
      return {} as T;
    }

    return response.json();
  }

  // --- Auth APIs ---
  async login(payload: { username_or_email: string; password: string; remember_me: boolean }) {
    const res = await this.request<{ user: User; tokens: { access_token: string }; is_persistent_session: boolean }>(
      '/auth/login',
      { method: 'POST', body: JSON.stringify(payload) }
    );
    this.accessToken = res.tokens.access_token;
    return res;
  }

  async logout() {
    try {
      await this.request('/auth/logout', { method: 'POST' });
    } finally {
      this.accessToken = null;
    }
  }

  async getCurrentUser(): Promise<User> {
    return this.request<User>('/auth/me');
  }

  async updatePreferences(prefs: { theme: 'system' | 'light' | 'dark' }): Promise<User> {
    return this.request<User>('/auth/me/preferences', { method: 'PUT', body: JSON.stringify(prefs) });
  }

  async refreshSession(): Promise<{ access_token: string }> {
    const res = await this.request<{ access_token: string }>('/auth/refresh', { method: 'POST' });
    this.accessToken = res.access_token;
    return res;
  }

  // --- Dashboard & Metrics ---
  async getDashboardMetrics(): Promise<DashboardMetrics> {
    return this.request<DashboardMetrics>('/dashboard/metrics');
  }

  // --- Events & Simulator ---
  async getEvents(params: { page?: number; page_size?: number; severity?: string; event_type?: string; search?: string } = {}) {
    const query = new URLSearchParams();
    if (params.page) query.set('page', params.page.toString());
    if (params.page_size) query.set('page_size', params.page_size.toString());
    if (params.severity) query.set('severity', params.severity);
    if (params.event_type) query.set('event_type', params.event_type);
    if (params.search) query.set('search', params.search);
    return this.request<PaginatedResult<SecurityEvent>>(`/events?${query.toString()}`);
  }

  async getEvent(eventId: string): Promise<SecurityEvent> {
    return this.request<SecurityEvent>(`/events/${eventId}`);
  }

  async getSimulatorScenarios(): Promise<SimulatorScenario[]> {
    return this.request<SimulatorScenario[]>('/simulator/scenarios');
  }

  async getSimulatorStatus(): Promise<SimulatorStatus> {
    return this.request<SimulatorStatus>('/simulator/status');
  }

  async triggerSimulatorBurst(scenario: string, count: number = 5) {
    return this.request('/simulator/trigger-burst', {
      method: 'POST',
      body: JSON.stringify({ scenario, burst_count: count }),
    });
  }

  async toggleSimulator(enable: boolean, scenario?: string, rate?: number) {
    const query = new URLSearchParams({ enable: enable.toString() });
    if (scenario) query.set('scenario', scenario);
    if (rate) query.set('rate_per_minute', rate.toString());
    return this.request<SimulatorStatus>(`/simulator/toggle?${query.toString()}`, { method: 'POST' });
  }

  // --- Incidents ---
  async getIncidents(params: { page?: number; page_size?: number; severity?: string; status?: string; attack_category?: string; search?: string } = {}) {
    const query = new URLSearchParams();
    if (params.page) query.set('page', params.page.toString());
    if (params.page_size) query.set('page_size', params.page_size.toString());
    if (params.severity) query.set('severity', params.severity);
    if (params.status) query.set('status', params.status);
    if (params.attack_category) query.set('attack_category', params.attack_category);
    if (params.search) query.set('search', params.search);
    return this.request<PaginatedResult<Incident>>(`/incidents?${query.toString()}`);
  }

  async getIncident(incidentId: string): Promise<Incident> {
    return this.request<Incident>(`/incidents/${incidentId}`);
  }

  async getIncidentEvents(incidentId: string): Promise<SecurityEvent[]> {
    return this.request<SecurityEvent[]>(`/incidents/${incidentId}/events`);
  }

  async updateIncidentStatus(incidentId: string, status: string, notes?: string): Promise<Incident> {
    return this.request<Incident>(`/incidents/${incidentId}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status, notes }),
    });
  }

  async approveIncidentResponse(incidentId: string, approved: boolean, comments?: string): Promise<Incident> {
    return this.request<Incident>(`/incidents/${incidentId}/approve-response`, {
      method: 'POST',
      body: JSON.stringify({ approved, analyst_comments: comments }),
    });
  }

  // --- Agent Workflows ---
  /** Run the agents on an incident with the model configured in Settings > AI Models. */
  async triggerInvestigation(incidentId: string): Promise<AgentRun> {
    return this.request<AgentRun>('/agents/investigate', {
      method: 'POST',
      body: JSON.stringify({ incident_id: incidentId }),
    });
  }

  /** Live investigation: step / thought events while the agents work, then the attack report. */
  streamInvestigation(incidentId: string, onEvent: (event: InvestigationStreamEvent) => void, signal?: AbortSignal): Promise<void> {
    return this.streamNdjson<InvestigationStreamEvent>(
      '/agents/investigate/stream',
      { method: 'POST', body: JSON.stringify({ incident_id: incidentId }) },
      onEvent,
      signal,
    );
  }

  async getAgentRuns(page: number = 1, pageSize: number = 20, status?: string): Promise<PaginatedResult<AgentRun>> {
    const query = new URLSearchParams({ page: page.toString(), page_size: pageSize.toString() });
    if (status) query.set('status', status);
    return this.request<PaginatedResult<AgentRun>>(`/agents/runs?${query.toString()}`);
  }

  async getAgentRun(runId: string): Promise<AgentRun> {
    return this.request<AgentRun>(`/agents/runs/${runId}`);
  }

  // --- Knowledge & RAG ---
  async getKnowledgeDocs(category?: string, status?: string): Promise<KnowledgeDocument[]> {
    const params = new URLSearchParams();
    if (category) params.set('category', category);
    if (status) params.set('status', status);
    const query = params.toString() ? `?${params.toString()}` : '';
    return this.request<KnowledgeDocument[]>(`/knowledge${query}`);
  }

  async getKnowledgeDoc(docId: string): Promise<KnowledgeDocument> {
    return this.request<KnowledgeDocument>(`/knowledge/${encodeURIComponent(docId)}`);
  }

  async getKnowledgeStats(): Promise<KnowledgeStats> {
    return this.request<KnowledgeStats>('/knowledge/stats');
  }

  async getKnowledgeChunks(docId: string): Promise<KnowledgeChunk[]> {
    return this.request<KnowledgeChunk[]>(`/knowledge/${encodeURIComponent(docId)}/chunks`);
  }

  async getKnowledgeGraph(docId: string): Promise<KnowledgeGraph> {
    return this.request<KnowledgeGraph>(`/knowledge/${encodeURIComponent(docId)}/graph`);
  }

  async trainKnowledgeDocument(docId: string): Promise<KnowledgeTrainResult> {
    return this.request<KnowledgeTrainResult>(`/knowledge/${encodeURIComponent(docId)}/train`, {
      method: 'POST',
    });
  }

  /** Stop a training (document pipeline or its emulation build) and roll back everything it did. */
  async stopKnowledgeTraining(docId: string): Promise<KnowledgeStopResult> {
    return this.request<KnowledgeStopResult>(`/knowledge/${encodeURIComponent(docId)}/stop`, { method: 'POST' });
  }

  async deleteKnowledgeDocument(docId: string): Promise<void> {
    await this.request(`/knowledge/${encodeURIComponent(docId)}`, { method: 'DELETE' });
  }

  /** Administrator: delete every document with its chunks, embeddings, graph and learned patterns. */
  async deleteAllEvents(): Promise<Record<string, number>> {
    return this.request<Record<string, number>>(`/events?confirm=${encodeURIComponent('DELETE ALL')}`, { method: 'DELETE' });
  }

  async deleteAllIncidents(): Promise<Record<string, number>> {
    return this.request<Record<string, number>>(`/incidents?confirm=${encodeURIComponent('DELETE ALL')}`, { method: 'DELETE' });
  }

  async deleteAllAgentRuns(): Promise<Record<string, number>> {
    return this.request<Record<string, number>>(`/agents/runs?confirm=${encodeURIComponent('DELETE ALL')}`, { method: 'DELETE' });
  }

  async deleteAllKnowledge(): Promise<KnowledgeWipeResult> {
    return this.request<KnowledgeWipeResult>(`/knowledge?confirm=${encodeURIComponent('DELETE ALL')}`, {
      method: 'DELETE',
    });
  }

  // --- Threat Emulation Lab ---
  getThreats(): Promise<ThreatSummary[]> {
    return this.request<ThreatSummary[]>('/threats');
  }

  getThreat(id: string): Promise<ThreatDetail> {
    return this.request<ThreatDetail>(`/threats/${encodeURIComponent(id)}`);
  }

  getPipelineRuns(params: { document_id?: string; threat_id?: string; status?: string; limit?: number } = {}): Promise<ThreatPipelineRun[]> {
    const query = new URLSearchParams(
      Object.entries(params).filter(([, v]) => v != null && v !== '').map(([k, v]) => [k, String(v)])
    ).toString();
    return this.request<ThreatPipelineRun[]>(`/threats/pipeline-runs${query ? `?${query}` : ''}`);
  }

  getEmulation(id: string): Promise<EmulationDetail> {
    return this.request<EmulationDetail>(`/emulations/${encodeURIComponent(id)}`);
  }

  getEmulationRun(id: string): Promise<EmulationRunResult> {
    return this.request<EmulationRunResult>(`/emulation-runs/${encodeURIComponent(id)}`);
  }

  runEmulation(id: string, body: { count?: number; seed?: number | null } = {}): Promise<EmulationRunResult> {
    return this.request<EmulationRunResult>(`/emulations/${encodeURIComponent(id)}/run`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  saveEmulationEdit(
    threatId: string,
    body: { surface: EmulationSurface; code: string; rate_per_second?: number | null; change_note?: string; base_id?: string | null }
  ): Promise<{ run_id: string; dispatch: string }> {
    return this.request(`/threats/${encodeURIComponent(threatId)}/emulations`, { method: 'POST', body: JSON.stringify(body) });
  }

  rewriteEmulation(id: string, instruction: string): Promise<{ run_id: string; dispatch: string }> {
    return this.request(`/emulations/${encodeURIComponent(id)}/rewrite`, { method: 'POST', body: JSON.stringify({ instruction }) });
  }

  approveEmulation(id: string, note?: string): Promise<EmulationSummary> {
    return this.request<EmulationSummary>(`/emulations/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
      body: JSON.stringify({ note: note || null }),
    });
  }

  rejectEmulation(id: string, note?: string): Promise<EmulationSummary> {
    return this.request<EmulationSummary>(`/emulations/${encodeURIComponent(id)}/reject`, {
      method: 'POST',
      body: JSON.stringify({ note: note || null }),
    });
  }

  rebuildThreat(id: string): Promise<{ run_id: string; dispatch: string }> {
    return this.request(`/threats/${encodeURIComponent(id)}/rebuild`, { method: 'POST' });
  }

  getEmulationSdk(): Promise<EmulationSdk> {
    return this.request<EmulationSdk>('/emulation-sdk');
  }

  // --- Threat-pattern learning ---
  async getLearnedPatterns(params: { kind?: string; status?: string; document_id?: string; q?: string } = {}): Promise<ThreatPattern[]> {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => v && qs.set(k, v));
    const query = qs.toString();
    return this.request<ThreatPattern[]>(`/learning/patterns${query ? `?${query}` : ''}`);
  }

  async getLearningSummary(): Promise<LearningSummary> {
    return this.request<LearningSummary>('/learning/summary');
  }

  async updateLearnedPattern(id: string, status: 'ACTIVE' | 'DISABLED', note?: string): Promise<ThreatPattern> {
    return this.request<ThreatPattern>(`/learning/patterns/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ status, note }),
    });
  }

  async testLearnedPatterns(text: string): Promise<PatternTestResult> {
    return this.request<PatternTestResult>('/learning/test', { method: 'POST', body: JSON.stringify({ text }) });
  }

  async relearnPatterns(): Promise<{ documents: number; patterns: number }> {
    return this.request('/learning/relearn', { method: 'POST' });
  }

  async recordIncidentVerdict(
    incidentId: string,
    verdict: 'TRUE_POSITIVE' | 'FALSE_POSITIVE',
    notes?: string
  ): Promise<VerdictResult> {
    return this.request<VerdictResult>(`/incidents/${encodeURIComponent(incidentId)}/verdict`, {
      method: 'POST',
      body: JSON.stringify({ verdict, notes }),
    });
  }

  async retrieveKnowledge(query: string, mode: RetrievalMode = 'mix', topK = 5): Promise<RetrieveResult> {
    return this.request<RetrieveResult>('/knowledge/retrieve', {
      method: 'POST',
      body: JSON.stringify({ query, mode, top_k: topK }),
    });
  }

  async exploreKnowledgeGraph(params: {
    documentId?: string;
    types?: string[];
    q?: string;
    limit?: number;
    focus?: string;
    depth?: number;
  }): Promise<GraphExplorerData> {
    const qs = new URLSearchParams();
    if (params.documentId) qs.set('document_id', params.documentId);
    if (params.types?.length) qs.set('types', params.types.join(','));
    if (params.q) qs.set('q', params.q);
    if (params.limit) qs.set('limit', String(params.limit));
    if (params.focus) qs.set('focus', params.focus);
    if (params.depth) qs.set('depth', String(params.depth));
    return this.request<GraphExplorerData>(`/knowledge/graph/explore?${qs.toString()}`);
  }

  async getGraphEntity(entityId: string): Promise<GraphEntityDetail> {
    return this.request<GraphEntityDetail>(`/knowledge/graph/entity/${encodeURIComponent(entityId)}`);
  }

  /**
   * Ask the knowledge graph. The server streams NDJSON events (retrieval trace, then the answer);
   * each parsed event is handed to `onEvent` as it arrives. Retries once after a token refresh on 401.
   */
  async askKnowledgeGraph(
    query: string,
    mode: RetrievalMode,
    onEvent: (event: GraphAskEvent) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    return this.streamNdjson<GraphAskEvent>(
      '/knowledge/graph/ask',
      { method: 'POST', body: JSON.stringify({ query, mode }) },
      onEvent,
      signal,
    );
  }

  /** Download a report as a designed PDF or Excel workbook (saved by the browser). */
  async downloadReport(reportId: string, format: 'pdf' | 'xlsx'): Promise<void> {
    const send = () => {
      const headers = new Headers();
      if (this.accessToken) headers.set('Authorization', `Bearer ${this.accessToken}`);
      return fetch(`${this.baseUrl}/reports/${encodeURIComponent(reportId)}/export?format=${format}`, { headers, credentials: 'include' });
    };
    let response = await send();
    if (response.status === 401) {
      await this.refreshSession();
      response = await send();
    }
    if (!response.ok) throw new ApiError(`Export failed (${response.status})`, response.status, 'ERROR');
    const blob = await response.blob();
    const name = /filename="([^"]+)"/.exec(response.headers.get('Content-Disposition') ?? '')?.[1] ?? `SENTRIX-${reportId}.${format}`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  /**
   * Read an NDJSON streaming endpoint, handing each parsed line to `onEvent` as it arrives.
   * Retries once after a token refresh on 401. Resolves when the server closes the stream.
   */
  private async streamNdjson<T>(
    endpoint: string,
    init: RequestInit,
    onEvent: (event: T) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    const send = () => {
      const headers = new Headers({ 'Content-Type': 'application/json', Accept: 'application/x-ndjson' });
      if (this.accessToken) headers.set('Authorization', `Bearer ${this.accessToken}`);
      return fetch(`${this.baseUrl}${endpoint}`, { ...init, headers, credentials: 'include', signal });
    };
    let response = await send();
    if (response.status === 401) {
      await this.refreshSession().catch(() => {
        window.dispatchEvent(new CustomEvent('sentrix:auth_expired'));
        throw new ApiError('Session expired. Please log in again.', 401, 'UNAUTHORIZED');
      });
      response = await send();
    }
    if (!response.ok || !response.body) {
      let detail = response.statusText || 'Request failed';
      try {
        const data = await response.json();
        detail = data?.error?.message || (typeof data?.detail === 'string' ? data.detail : detail);
      } catch {
        /* keep statusText */
      }
      throw new ApiError(detail, response.status, 'ERROR');
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const flush = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        onEvent(JSON.parse(trimmed) as T);
      } catch {
        /* ignore a malformed line rather than abort the whole stream */
      }
    };
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl = buffer.indexOf('\n');
      while (nl >= 0) {
        flush(buffer.slice(0, nl));
        buffer = buffer.slice(nl + 1);
        nl = buffer.indexOf('\n');
      }
    }
    flush(buffer + decoder.decode());
  }

  /* ---------- Live web logs ---------- */

  streamWebLogs(onEvent: (event: WebLogStreamEvent) => void, signal?: AbortSignal, backlog = 400): Promise<void> {
    return this.streamNdjson<WebLogStreamEvent>(`/weblogs/stream?backlog=${backlog}`, { method: 'GET' }, onEvent, signal);
  }

  /** Live attack mode on or off (random learned attacks every few seconds). */
  setLiveAttacks(running: boolean): Promise<CampaignStatus> {
    return this.request<CampaignStatus>('/weblogs/campaign', { method: 'POST', body: JSON.stringify({ running }) });
  }

  getIpIntel(ip: string, hours = 24): Promise<IpIntel> {
    return this.request<IpIntel>(`/intel/ip/${encodeURIComponent(ip)}?hours=${hours}`);
  }

  getIpSummaries(ips: string[]): Promise<Record<string, IpSummary | null>> {
    const q = ips.map((ip) => `ip=${encodeURIComponent(ip)}`).join('&');
    return this.request<Record<string, IpSummary | null>>(`/intel/ips?${q}`);
  }

  getWebLogStatus(): Promise<WebLogStatus> {
    return this.request<WebLogStatus>('/weblogs/status');
  }

  getWebLogScenarios(): Promise<WebLogScenario[]> {
    return this.request<WebLogScenario[]>('/weblogs/scenarios');
  }

  getWebLogStats(): Promise<WebLogStats> {
    return this.request<WebLogStats>('/weblogs/stats');
  }

  controlWebLogs(body: { running?: boolean; rate_per_second?: number; scenarios?: Record<string, number> }): Promise<WebLogStatus> {
    return this.request<WebLogStatus>('/weblogs/control', { method: 'POST', body: JSON.stringify(body) });
  }

  burstWebLogs(scenario: string, count = 20): Promise<{ scenario: string; records: number; escalated: number }> {
    return this.request('/weblogs/burst', { method: 'POST', body: JSON.stringify({ scenario, count }) });
  }

  clearWebLogs(): Promise<void> {
    return this.request<void>('/weblogs', { method: 'DELETE' });
  }

  getRecentWebLogs(limit = 300): Promise<WebLogRecord[]> {
    return this.request<WebLogRecord[]>(`/weblogs/recent?limit=${limit}`);
  }

  async searchKnowledge(query: string, topK: number = 4) {
    return this.request('/knowledge/query', {
      method: 'POST',
      body: JSON.stringify({ query, top_k: topK }),
    });
  }

  /**
   * Multipart upload with real byte-level progress (fetch() cannot report upload progress,
   * so this uses XMLHttpRequest). Retries once after a silent token refresh on 401.
   */
  uploadKnowledgeDocument(
    form: FormData,
    onProgress?: (loaded: number, total: number) => void,
    signal?: AbortSignal
  ): Promise<KnowledgeUploadResult> {
    const send = (token: string | null) =>
      new Promise<{ status: number; body: any }>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', `${this.baseUrl}/knowledge/upload`);
        xhr.withCredentials = true;
        if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
        xhr.upload.onprogress = (e) => {
          if (e.lengthComputable && onProgress) onProgress(e.loaded, e.total);
        };
        xhr.onload = () => {
          let body: any = null;
          try {
            body = xhr.responseText ? JSON.parse(xhr.responseText) : null;
          } catch {
            body = null;
          }
          resolve({ status: xhr.status, body });
        };
        xhr.onerror = () => reject(new ApiError('Network error during upload', 0, 'NETWORK_ERROR'));
        xhr.onabort = () => reject(new ApiError('Upload cancelled', 0, 'ABORTED'));
        signal?.addEventListener('abort', () => xhr.abort());
        xhr.send(form);
      });

    return (async () => {
      let res = await send(this.accessToken);
      if (res.status === 401) {
        const refreshRes = await fetch(`${this.baseUrl}/auth/refresh`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
        });
        if (!refreshRes.ok) {
          this.accessToken = null;
          window.dispatchEvent(new CustomEvent('sentrix:auth_expired'));
          throw new ApiError('Session expired. Please log in again.', 401, 'UNAUTHORIZED');
        }
        this.accessToken = (await refreshRes.json()).access_token;
        res = await send(this.accessToken);
      }
      if (res.status < 200 || res.status >= 300) {
        const message =
          res.body?.error?.message ||
          (Array.isArray(res.body?.detail) ? res.body.detail[0]?.msg : res.body?.detail) ||
          (res.status === 413 ? 'File is too large' : 'Upload failed');
        throw new ApiError(message, res.status, res.body?.error?.code || 'ERROR');
      }
      return res.body as KnowledgeUploadResult;
    })();
  }

  // --- Assistant Chat ---
  async getChatSessions(): Promise<ChatSession[]> {
    return this.request<ChatSession[]>('/assistant/sessions');
  }

  async createChatSession(title?: string): Promise<ChatSession> {
    return this.request<ChatSession>('/assistant/sessions', {
      method: 'POST',
      body: JSON.stringify({ title }),
    });
  }

  async getChatMessages(sessionId: string): Promise<ChatMessage[]> {
    return this.request<ChatMessage[]>(`/assistant/sessions/${sessionId}/messages`);
  }

  async sendChatMessage(
    sessionId: string,
    content: string,
    incidentId?: string,
    answer?: { answers: Record<string, unknown>; reply_to: string },
  ): Promise<ChatMessage> {
    return this.request<ChatMessage>(`/assistant/sessions/${sessionId}/messages`, {
      method: 'POST',
      body: JSON.stringify({ content, incident_id: incidentId, ...(answer ?? {}) }),
    });
  }

  /** Ask the assistant and receive the answer as it is written (NDJSON events). */
  streamChatMessage(
    sessionId: string,
    content: string,
    onEvent: (event: ChatStreamEvent) => void,
    options: { incidentId?: string; answer?: { answers: Record<string, unknown>; reply_to: string }; signal?: AbortSignal } = {},
  ): Promise<void> {
    return this.streamNdjson<ChatStreamEvent>(
      `/assistant/sessions/${sessionId}/messages/stream`,
      { method: 'POST', body: JSON.stringify({ content, incident_id: options.incidentId, ...(options.answer ?? {}) }) },
      onEvent,
      options.signal,
    );
  }

  // --- Reports ---
  async getReports(filters: ReportFilters = {}): Promise<ReportPage> {
    const q = new URLSearchParams();
    if (filters.from) q.set('from', filters.from);
    if (filters.to) q.set('to', filters.to);
    if (filters.q) q.set('q', filters.q);
    if (filters.threat) q.set('threat', filters.threat);
    if (filters.severity?.length) q.set('severity', filters.severity.join(','));
    q.set('page', String(filters.page ?? 1));
    q.set('page_size', String(filters.page_size ?? 20));
    return this.request<ReportPage>(`/reports?${q.toString()}`);
  }

  async getReportThreats(): Promise<{ key: string; name: string; reports: number }[]> {
    return this.request('/reports/threats');
  }

  async getEmailSettings(): Promise<EmailSettingsView> {
    return this.request<EmailSettingsView>('/settings/email');
  }

  async saveAndTestEmailSettings(input: EmailSettingsInput): Promise<EmailTestResult> {
    return this.request<EmailTestResult>('/settings/email/save-test', { method: 'POST', body: JSON.stringify(input) });
  }

  async sendTestEmail(to?: string): Promise<EmailTestResult> {
    return this.request<EmailTestResult>('/settings/email/test', { method: 'POST', body: JSON.stringify({ to: to || null }) });
  }

  async setEmailAlertsEnabled(enabled: boolean): Promise<EmailSettingsView> {
    return this.request<EmailSettingsView>('/settings/email/enabled', { method: 'POST', body: JSON.stringify({ enabled }) });
  }

  async getEmailDeliveries(): Promise<EmailDelivery[]> {
    return this.request<EmailDelivery[]>('/settings/email/deliveries');
  }

  async saveEmailRecipients(recipients: string[], recipientSeverities: Record<string, AlertSeverity[]>): Promise<EmailSettingsView> {
    return this.request<EmailSettingsView>('/settings/email/recipients', {
      method: 'PUT',
      body: JSON.stringify({ recipients, recipient_severities: recipientSeverities }),
    });
  }

  async saveNotificationRules(rules: NotificationRules): Promise<EmailSettingsView> {
    return this.request<EmailSettingsView>('/settings/email/rules', { method: 'PUT', body: JSON.stringify(rules) });
  }

  async getEmailPreview(kind: 'INCIDENT_ALERT' | 'REPEAT_ALERT' | 'TEST', severity: string): Promise<EmailPreview> {
    return this.request<EmailPreview>(`/settings/email/preview?kind=${kind}&severity=${encodeURIComponent(severity)}`);
  }

  async getNotificationActivity(minutes = 60): Promise<NotificationActivity> {
    return this.request<NotificationActivity>(`/notifications/activity?minutes=${minutes}`);
  }

  async deleteEmailSettings(): Promise<void> {
    await this.request('/settings/email', { method: 'DELETE' });
  }

  async getReport(reportId: string): Promise<Report> {
    return this.request<Report>(`/reports/${reportId}`);
  }

  async generateReport(incidentId: string, reportType: string = 'INCIDENT_SUMMARY', customTitle?: string): Promise<Report> {
    return this.request<Report>('/reports/generate', {
      method: 'POST',
      body: JSON.stringify({ incident_id: incidentId, report_type: reportType, custom_title: customTitle }),
    });
  }

  // --- LLM Providers & Models ---
  async getLlmProviders(): Promise<LlmProvidersResponse> {
    return this.request<LlmProvidersResponse>('/llm/providers');
  }

  async saveAndTestLlmProvider(
    providerId: string,
    payload: { model: string; api_key?: string; base_url?: string; activate?: boolean }
  ): Promise<LlmSaveTestResult> {
    return this.request<LlmSaveTestResult>(`/llm/providers/${encodeURIComponent(providerId)}/save-test`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async deleteLlmProviderConfig(providerId: string): Promise<void> {
    await this.request(`/llm/providers/${encodeURIComponent(providerId)}`, { method: 'DELETE' });
  }

  async getLiveLlmModels(
    providerId: string,
    payload: { api_key?: string; base_url?: string } = {}
  ): Promise<LlmLiveModelsResponse> {
    return this.request<LlmLiveModelsResponse>(`/llm/providers/${encodeURIComponent(providerId)}/models/live`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }
}

export const api = new ApiClient();

