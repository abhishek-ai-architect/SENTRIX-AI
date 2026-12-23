/** The four AI agents of the threat pipeline, as they appear on the Agent Floor. */
export type AgentId = 'analyst' | 'detection' | 'engineer' | 'judge';

export interface AgentProfile {
  id: AgentId;
  name: string;
  role: string;
  /** What the agent does, in one plain sentence. */
  blurb: string;
  /** Its two jobs in a few words, for the name tag on the floor (training · SOC). */
  duty: string;
  /** Body colour (vinyl), accent and a CSS colour for the 2D UI. */
  color: string;
  accent: string;
  css: string;
  /** Pipeline stages this agent owns. */
  stages: string[];
}

export const AGENTS: Record<AgentId, AgentProfile> = {
  analyst: {
    id: 'analyst',
    name: 'Threat Analyst',
    role: 'Reads documents, learns attack techniques',
    blurb: 'Reads each training document and pins every attack technique it teaches on the threat board.',
    color: '#e5484d',
    accent: '#ffd1d1',
    css: '#ff6b6e',
    duty: 'what the attack is · triage + reports',
    stages: ['DISCOVER'],
  },
  detection: {
    id: 'detection',
    name: 'Detection Engineer',
    role: 'Writes and refines detection logic',
    blurb: 'Turns each threat into validated detections, and writes new ones when an attack slips through.',
    color: '#30a46c',
    accent: '#c9f2d9',
    css: '#4cc38a',
    duty: 'how to spot it · raises alerts',
    stages: ['DETECT', 'REFINE'],
  },
  engineer: {
    id: 'engineer',
    name: 'Emulation Engineer',
    role: 'Writes attack emulation code (build and rewrite)',
    blurb: 'Writes sandboxed code that produces synthetic attack telemetry, and rewrites it from an admin instruction.',
    color: '#3e63dd',
    accent: '#d3defd',
    css: '#6e8ff5',
    duty: 'safe attack replays',
    stages: ['EMULATE'],
  },
  judge: {
    id: 'judge',
    name: 'The Judge',
    role: 'Runs the sandbox and verifies every emulation',
    blurb: 'Runs each emulation in the sandbox, checks policy, telemetry, detection and faithfulness, then rules.',
    color: '#f5b417',
    accent: '#fff1c2',
    css: '#ffc53d',
    duty: 'verifies · approves reports',
    stages: ['VERIFY', 'AWAITING_APPROVAL'],
  },
};

export const AGENT_ORDER: AgentId[] = ['analyst', 'detection', 'engineer', 'judge'];
