type Input = Record<string, unknown>;

export interface TranscriptSummary {
  lastTool?: { id: string; name: string; input: Input; at: number };
  pendingTool?: { id: string; name: string; input: Input; since: number };
  pendingQuestion?: { text: string; since: number };
  lastAssistantText?: { text: string; at: number };
  titles: { custom?: string; ai?: string; agent?: string };
  lastEventAt?: number;
}

export interface TranscriptTracker { ingest(lines: string[]): void; summary(): TranscriptSummary }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const nonEmpty = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v : undefined);

/** String content or a text block; a tool_result (or a blank prompt) is not a human prompt. */
function isHumanPrompt(content: unknown): boolean {
  if (typeof content === 'string') return content.trim() !== '';
  return Array.isArray(content) && content.some((c) => isObj(c) && c.type === 'text' && nonEmpty(c.text) !== undefined);
}

function firstQuestion(input: Input): string | undefined {
  const qs = input.questions;
  if (!Array.isArray(qs)) return undefined;
  const q = qs[0];
  return isObj(q) ? nonEmpty(q.question) : undefined;
}

/**
 * Folds transcript lines (from a TailReader) into the little the monitor needs. State is kept
 * between `ingest` calls so a tool_result in a later chunk clears a tool_use from an earlier one.
 */
export function createTranscriptTracker(): TranscriptTracker {
  const pending = new Map<string, { id: string; name: string; input: Input; since: number }>();
  const titles: TranscriptSummary['titles'] = {};
  let lastTool: TranscriptSummary['lastTool'];
  let lastAssistantText: TranscriptSummary['lastAssistantText'];
  let lastEventAt: number | undefined;

  function handle(d: Record<string, unknown>): void {
    switch (d.type) {
      case 'custom-title': { const v = nonEmpty(d.customTitle); if (v) titles.custom = v; return; }
      case 'ai-title': { const v = nonEmpty(d.aiTitle); if (v) titles.ai = v; return; }
      case 'agent-name': { const v = nonEmpty(d.agentName); if (v) titles.agent = v; return; }
    }
    if (d.isSidechain === true) return;
    const at = typeof d.timestamp === 'string' ? Date.parse(d.timestamp) : NaN;
    if (Number.isNaN(at)) return;
    if (d.type !== 'assistant' && d.type !== 'user' && d.type !== 'system') return;
    lastEventAt = Math.max(lastEventAt ?? at, at);

    if (d.type === 'system') {
      if (d.subtype === 'turn_duration') pending.clear(); // the turn is over; nothing can still be running
      return;
    }
    const message = d.message;
    const content = isObj(message) ? message.content : undefined;
    // A human prompt answers whatever the assistant last asked: only a question that is still the
    // last conversational message may count as waiting.
    if (d.type === 'user' && d.isMeta !== true && isHumanPrompt(content)) lastAssistantText = undefined;
    if (!Array.isArray(content)) return;
    for (const c of content) {
      if (!isObj(c)) continue;
      if (d.type === 'assistant' && c.type === 'tool_use' && typeof c.id === 'string' && typeof c.name === 'string') {
        const input = isObj(c.input) ? c.input : {};
        lastTool = { id: c.id, name: c.name, input, at };
        pending.set(c.id, { id: c.id, name: c.name, input, since: at });
      } else if (d.type === 'assistant' && c.type === 'text') {
        const text = nonEmpty(c.text);
        if (text) lastAssistantText = { text, at };
      } else if (d.type === 'user' && c.type === 'tool_result' && typeof c.tool_use_id === 'string') {
        pending.delete(c.tool_use_id);
      }
    }
  }

  return {
    ingest(lines) {
      for (const line of lines) {
        let d: unknown;
        try { d = JSON.parse(line); } catch { continue; }
        if (isObj(d)) handle(d);
      }
    },
    summary() {
      const tools = [...pending.values()];
      const pendingTool = tools[tools.length - 1];
      let pendingQuestion: TranscriptSummary['pendingQuestion'];
      for (let i = tools.length - 1; i >= 0 && !pendingQuestion; i--) {
        const t = tools[i];
        if (t.name !== 'AskUserQuestion') continue;
        const text = firstQuestion(t.input);
        if (text) pendingQuestion = { text, since: t.since };
      }
      return {
        ...(lastTool && { lastTool }),
        ...(pendingTool && { pendingTool }),
        ...(pendingQuestion && { pendingQuestion }),
        ...(lastAssistantText && { lastAssistantText }),
        titles: { ...titles },
        ...(lastEventAt !== undefined && { lastEventAt }),
      };
    },
  };
}
