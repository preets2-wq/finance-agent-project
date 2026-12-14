import Anthropic from "@anthropic-ai/sdk";
import type { Evidence } from "./inputs.ts";
import type { EvidenceVerdict, Explanation, TestedExplanation } from "./risk.ts";

export const REVIEW_MODEL = "claude-opus-5-5";

/** The facts Claude may see and quote. Every number in them was computed by code. */
export type Facts = { figures: Record<string, string>; whyOdd: string[]; evidence: Evidence[] };

const PROPOSE_SYSTEM = `You help a bank's credit analyst look past a borrower's story.
You get the borrower's figures (computed by code), why they look odd, and the evidence collected so far.
Propose 3 to 5 distinct, plausible explanations for the odd figures. Do not judge yet which one is true.
- If the evidence records the owner's or manager's own explanation, include it as one explanation with ownersStory true; otherwise no explanation has ownersStory true.
- Mark each explanation "benign" if the figures are honest and the borrower's ability to repay is intact, or "concerning" if the figures overstate the borrower's health or its ability to repay is weakening. Include at least one concerning explanation.
- Give each a short name (at most 8 words) and a one-sentence description.
Copy any number exactly as written in the facts. Never calculate, round or invent a number.`;

const TEST_SYSTEM = `You help a bank's credit analyst test ONE explanation for a borrower's odd figures against the evidence.
For every evidence item, give exactly one verdict:
- "supports" only if that evidence is clearly more likely to exist if this explanation is true;
- "contradicts" only if it is clearly less likely to exist if this explanation is true;
- otherwise "neutral". Be strict: a claim that merely repeats the explanation, with nothing independent behind it, is neutral.
Give a one-sentence reason for each verdict.
Then give 1 to 3 next checks: specific things the analyst can do to confirm or rule out this explanation, naming who to ask for which document or record.
Never recommend approving, declining or pricing a loan; the analyst decides.
Copy any number exactly as written in the facts. Never calculate, round or invent a number.`;

const PROPOSE_SCHEMA = {
  type: "object",
  properties: {
    explanations: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string" },
          kind: { type: "string", enum: ["benign", "concerning"] },
          ownersStory: { type: "boolean" },
          description: { type: "string" },
        },
        required: ["name", "kind", "ownersStory", "description"],
        additionalProperties: false,
      },
    },
  },
  required: ["explanations"],
  additionalProperties: false,
};

const TEST_SCHEMA = {
  type: "object",
  properties: {
    verdicts: {
      type: "array",
      items: {
        type: "object",
        properties: {
          evidenceId: { type: "string" },
          verdict: { type: "string", enum: ["supports", "contradicts", "neutral"] },
          why: { type: "string" },
        },
        required: ["evidenceId", "verdict", "why"],
        additionalProperties: false,
      },
    },
    nextChecks: { type: "array", items: { type: "string" } },
  },
  required: ["verdicts", "nextChecks"],
  additionalProperties: false,
};

/** Proposes the Explanations, then tests each in its own call so none is judged in the shadow of another. */
export async function proposeAndTest(facts: Facts, client: Anthropic = new Anthropic()): Promise<TestedExplanation[]> {
  const factsText = JSON.stringify(facts, null, 2);
  const { explanations } = await askJson<{ explanations: Explanation[] }>(client, PROPOSE_SYSTEM, factsText, PROPOSE_SCHEMA);
  if (explanations.length < 3 || explanations.length > 5) throw new Error(`Claude proposed ${explanations.length} Explanations; 3 to 5 are needed.`);
  if (!explanations.some((e) => e.kind === "concerning")) throw new Error("Claude proposed no Concerning Explanation.");
  if (explanations.filter((e) => e.ownersStory).length > 1) throw new Error("Claude marked more than one Explanation as the Owner's Story.");

  return Promise.all(explanations.map(async (explanation) => {
    const { verdicts, nextChecks } = await askJson<{ verdicts: EvidenceVerdict[]; nextChecks: string[] }>(
      client, TEST_SYSTEM, `${factsText}\n\nExplanation to test:\n${JSON.stringify(explanation, null, 2)}`, TEST_SCHEMA,
    );
    const ids = facts.evidence.map((e) => e.id);
    const answered = verdicts.map((v) => v.evidenceId);
    if (answered.length !== ids.length || !ids.every((id) => answered.includes(id))) {
      throw new Error(`Claude's test of "${explanation.name}" did not give one verdict for each Evidence item.`);
    }
    if (nextChecks.length === 0) throw new Error(`Claude gave no Next Check for "${explanation.name}".`);
    return { ...explanation, verdicts, nextChecks };
  }));
}

async function askJson<T>(client: Anthropic, system: string, content: string, schema: object): Promise<T> {
  const response = await client.beta.messages.create({
    model: REVIEW_MODEL,
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default", // if a safety filter declines, the API retries on a fallback model in the same call
    output_config: { effort: "high", format: { type: "json_schema", schema } },
    system,
    messages: [{ role: "user", content }],
  } as Anthropic.Beta.Messages.MessageCreateParamsNonStreaming);

  if (response.stop_reason === "refusal") throw new Error("Claude declined this review.");
  if (response.stop_reason === "max_tokens") throw new Error("Claude's answer was cut off.");
  const text = response.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
  const answer = JSON.parse(text) as T;

  const invented = numbersIn(text).filter((n) => !numbersIn(content).includes(n));
  if (invented.length) throw new Error(`Claude wrote numbers not in the facts (${invented.join(", ")}).`);
  return answer;
}

/** Every number in a text, with digit-grouping commas removed. */
export const numbersIn = (text: string): string[] => (text.match(/\d[\d,]*/g) ?? []).map((n) => n.replace(/,/g, "")).filter(Boolean);
