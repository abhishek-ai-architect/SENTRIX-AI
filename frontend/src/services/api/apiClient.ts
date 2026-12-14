import {
  AgentRun,
  ChatMessage,
  ChatSession,
  DashboardMetrics,
  Incident,
  KnowledgeDocument,
  LlmLiveModelsResponse,
  LlmProvidersResponse,
  LlmSaveTestResult,
  PaginatedResult,
  Report,
  SecurityEvent,
  SimulatorStatus,
  User
} from '@/types';

class ApiError extends Error {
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
  async triggerInvestigation(incidentId: string, modelOverride?: string): Promise<AgentRun> {
    return this.request<AgentRun>('/agents/investigate', {
      method: 'POST',
      body: JSON.stringify({ incident_id: incidentId, model_override: modelOverride }),
    });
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
  async getKnowledgeDocs(category?: string): Promise<KnowledgeDocument[]> {
    const query = category ? `?category=${category}` : '';
    return this.request<KnowledgeDocument[]>(`/knowledge${query}`);
  }

  async getKnowledgeDoc(docId: string): Promise<KnowledgeDocument> {
    return this.request<KnowledgeDocument>(`/knowledge/${docId}`);
  }

  async searchKnowledge(query: string, topK: number = 4) {
    return this.request('/knowledge/query', {
      method: 'POST',
      body: JSON.stringify({ query, top_k: topK }),
    });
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

  async sendChatMessage(sessionId: string, content: string, incidentId?: string): Promise<ChatMessage> {
    return this.request<ChatMessage>(`/assistant/sessions/${sessionId}/messages`, {
      method: 'POST',
      body: JSON.stringify({ content, incident_id: incidentId }),
    });
  }

  // --- Reports ---
  async getReports(): Promise<Report[]> {
    return this.request<Report[]>('/reports');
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

