import type Anthropic from "@anthropic-ai/sdk";
import { numbersIn, PROMPT_MODEL } from "./prompts.ts";

/**
 * The chat helper's loop. Claude may only call read-only tools that run the forecasting code (ADR 0001): it words
 * and explains, it never computes. Every number in its reply must already appear in a tool result, in what the
 * visitor typed, or in the fixed help text; otherwise it gets one chance to rewrite, then a safe fallback is shown.
 */
export type ChatTool = {
  name: string;
  description: string;
  input_schema: { type: "object"; properties: Record<string, unknown>; required?: string[] };
  run: (input: Record<string, unknown>) => unknown;
};
export type ChatTurn = { role: "user" | "assistant"; content: string };

export const CHAT_FALLBACK = "I could not give a reliable answer to that. Please try asking in a different way, or use the Forecast, Shortfall Alerts and Scenarios pages.";
export const MAX_TURNS = 12;
export const MAX_TURN_CHARS = 1000;

export async function chatReply(opts: { client: Anthropic; system: string; tools: ChatTool[]; turns: ChatTurn[]; maxSteps?: number }): Promise<{ reply: string; guarded: boolean }> {
  const { client, system, tools, turns } = opts;
  const allowed = new Set([...numbersIn(system), ...turns.flatMap((t) => numbersIn(t.content))]);
  const messages: Anthropic.MessageParam[] = turns.map((t) => ({ role: t.role, content: t.content }));
  const specs = tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.input_schema }));
  let retried = false;

  for (let step = 0; step < (opts.maxSteps ?? 6); step++) {
    const response = await client.messages.create({ model: PROMPT_MODEL, max_tokens: 2000, output_config: { effort: "low" }, system, tools: specs, messages });
    if (response.stop_reason === "refusal") return { reply: CHAT_FALLBACK, guarded: true };
    messages.push({ role: "assistant", content: response.content });

    const calls = response.content.flatMap((b) => (b.type === "tool_use" ? [b] : []));
    if (calls.length > 0) {
      const results: Anthropic.ToolResultBlockParam[] = calls.map((call) => {
        const tool = tools.find((t) => t.name === call.name);
        try {
          if (!tool) throw new Error(`There is no tool called ${call.name}.`);
          const text = JSON.stringify(tool.run((call.input ?? {}) as Record<string, unknown>));
          for (const n of numbersIn(text)) allowed.add(n);
          return { type: "tool_result", tool_use_id: call.id, content: text };
        } catch (err) {
          const text = (err as Error).message.slice(0, 300); // messages from the forecasting code are written for the shopkeeper
          for (const n of numbersIn(text)) allowed.add(n);
          return { type: "tool_result", tool_use_id: call.id, content: text, is_error: true };
        }
      });
      messages.push({ role: "user", content: results });
      continue;
    }

    const text = response.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n").trim();
    if (!text) return { reply: CHAT_FALLBACK, guarded: true };
    const invented = [...new Set(numbersIn(text).filter((n) => !allowed.has(n)))];
    if (invented.length === 0) return { reply: text, guarded: false };
    if (retried) return { reply: CHAT_FALLBACK, guarded: true };
    retried = true;
    messages.push({ role: "user", content: `Your reply used numbers that are not in the data (${invented.join(", ")}). Rewrite it using only numbers from the tool results or from the user's message, or say you cannot tell.` });
  }
  return { reply: CHAT_FALLBACK, guarded: true };
}

/** A day's cap on assistant messages for the whole site, because every message costs money. */
export class DailyCap {
  private day = "";
  private used = 0;
  private readonly limit: number;
  private readonly today: () => string;
  constructor(limit: number, today: () => string = () => new Date().toISOString().slice(0, 10)) {
    this.limit = limit;
    this.today = today;
  }
  /** Gives one message back, when a request failed before Claude could answer. */
  give() {
    if (this.used > 0) this.used--;
  }
  /** Takes one message from today's allowance; false when it is used up. */
  take(): boolean {
    const d = this.today();
    if (d !== this.day) {
      this.day = d;
      this.used = 0;
    }
    if (this.used >= this.limit) return false;
    this.used++;
    return true;
  }
}
