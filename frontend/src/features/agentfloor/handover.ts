/**
 * Who takes over next: from the beat being acted out, the agent (or human) the pipeline hands the
 * work to, and what they will do. Pure, so the narration panel and tests share one answer.
 */
import type { AgentId } from './agents';
import type { Beat } from './storyboard';

export interface NextUp {
  /** null: a human (you) or nobody. */
  agent: AgentId | null;
  human?: boolean;
  text: string;
}

export function whatsNext(beat: Beat | null, running: boolean): NextUp | null {
  if (!beat) return null;
  const d = beat.data;
  const found = (d.newThreats?.length ?? 0) + (d.knownThreats?.length ?? 0);
  switch (beat.kind) {
    case 'intake':
      return { agent: 'analyst', text: 'Threat Analyst reads the document: chunks, embeddings, entities.' };
    case 'read':
      return d.phase === 'index'
        ? { agent: 'analyst', text: 'Threat Analyst hunts the document for attack techniques.' }
        : { agent: 'analyst', text: 'Threat Analyst keeps reading, then adds it to the knowledge graph.' };
    case 'discover_start':
      return { agent: 'analyst', text: 'Threat Analyst pins what it finds on the threat board.' };
    case 'discover_done':
      return found
        ? { agent: 'detection', text: 'Detection Engineer writes detections and tests them on normal traffic.' }
        : { agent: null, text: 'Nothing to emulate: the run ends after indexing.' };
    case 'detect_done':
      return { agent: 'engineer', text: 'Threat Analyst hands the threats to the Emulation Engineer.' };
    case 'handoff':
    case 'request':
    case 'emulate_start':
      return { agent: 'engineer', text: 'Emulation Engineer writes the attack emulation, then hands it to the Judge.' };
    case 'emulate_done':
      return { agent: 'judge', text: 'The Judge runs it in the sandbox and checks schema, recall and faithfulness.' };
    case 'emulate_failed':
      return { agent: 'engineer', text: 'Emulation Engineer tries again from the error.' };
    case 'verify_start':
      return { agent: 'judge', text: 'Verdict next: a pass goes to your approval tray, a fail back to the engineer.' };
    case 'verify_pass':
      return { agent: null, human: true, text: 'You approve or reject it at the approval tray.' };
    case 'verify_fail':
      return d.failure === 'detection'
        ? { agent: 'detection', text: 'Detection Engineer refines the detections the attack slipped past.' }
        : { agent: 'engineer', text: `Emulation Engineer fixes what the Judge flagged${d.attempt ? ` (attempt ${d.attempt + 1})` : ''}.` };
    case 'refine_start':
      return { agent: 'detection', text: 'Detection Engineer adds a detection, then the Judge re-checks.' };
    case 'refine_done':
    case 'refine_failed':
      return { agent: 'judge', text: 'The Judge verifies the emulation again.' };
    case 'gave_up':
      return { agent: null, human: true, text: 'You review the best attempt (or ask the AI to rewrite it).' };
    case 'awaiting':
      return { agent: null, human: true, text: 'Waiting for you: approve to publish it to the simulators.' };
    case 'approval':
      return d.decision === 'approved'
        ? { agent: 'judge', text: 'The Judge publishes it to the simulators.' }
        : { agent: 'engineer', text: 'Rejected: ask the AI to rewrite it, or edit the code by hand.' };
    case 'published':
      return { agent: null, human: true, text: 'Simulate it below: the red team attacks the lab and the team detects it live.' };
    case 'failed':
      return { agent: null, text: running ? 'The pipeline stopped on an error.' : 'The run ended with an error. Train again after fixing it.' };
    default:
      return null;
  }
}
