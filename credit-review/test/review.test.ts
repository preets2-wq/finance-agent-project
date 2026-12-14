import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type Anthropic from "@anthropic-ai/sdk";
import { numbersIn } from "../src/claude.ts";
import { indicators } from "../src/figures.ts";
import { renderReport, review } from "../src/review.ts";
import { rankedNextChecks, riskLevel, type TestedExplanation, type Verdict } from "../src/risk.ts";

const EXAMPLE = join(import.meta.dirname, "..", "examples", "textile-borrower");

test("indicators: the textile example trips both oddness triggers", () => {
  const i = indicators({ sales: 1200, owed: 138 }, { sales: 1416, owed: 185 });
  assert.deepEqual([i.salesGrowth, i.owedGrowth, i.daysOwedLastYear, i.daysOwedThisYear], [18, 34, 42, 48]);
  assert.equal(i.reasonsOdd.length, 2);
  assert.equal(indicators({ sales: 1000, owed: 100 }, { sales: 1100, owed: 112 }).reasonsOdd.length, 0);
});

const tested = (name: string, kind: "benign" | "concerning", verdicts: Verdict[], checks = [`check ${name}`]): TestedExplanation => ({
  name, kind, ownersStory: false, description: "",
  verdicts: verdicts.map((verdict, i) => ({ evidenceId: `E${i + 1}`, verdict, why: "" })),
  nextChecks: checks,
});

test("Risk Level rule (Credit Review ADR 0001)", () => {
  const benignOk = tested("Longer terms", "benign", ["supports", "neutral"]);
  assert.equal(riskLevel([benignOk, tested("Stuffing", "concerning", ["neutral", "supports"])]).level, "High");
  assert.match(riskLevel([benignOk, tested("Stuffing", "concerning", ["neutral", "supports"])]).reason, /"Stuffing" is supported by E2/);
  assert.equal(riskLevel([benignOk, tested("Stuffing", "concerning", ["contradicts", "supports"])]).level, "Medium");
  assert.equal(riskLevel([benignOk, tested("Stuffing", "concerning", ["neutral", "neutral"])]).level, "Medium"); // Untested
  assert.equal(riskLevel([benignOk, tested("Stuffing", "concerning", ["contradicts", "neutral"])]).level, "Low");
  assert.equal(riskLevel([tested("Longer terms", "benign", ["neutral", "neutral"]), tested("Stuffing", "concerning", ["contradicts", "neutral"])]).level, "Medium");
});

test("Next Checks: Concerning Explanations still standing come first, duplicates dropped", () => {
  const checks = rankedNextChecks([
    tested("Longer terms", "benign", ["supports"], ["Ask mills for contracts", "Same check"]),
    tested("Stuffing", "concerning", ["supports"], ["Ask distributors for stock levels", "same check"]),
  ]);
  assert.deepEqual(checks.map((c) => c.check), ["Ask distributors for stock levels", "same check", "Ask mills for contracts"]);
});

/** A stand-in for Claude: the first call proposes, later calls test, decided by the system prompt. */
function fakeClaude(answers: { propose: object; test: (explanation: string) => object }, stop_reason = "end_turn") {
  return {
    beta: {
      messages: {
        create: async (params: { system: string; messages: { content: string }[] }) => {
          const body = params.system.includes("Propose") ? answers.propose : answers.test(params.messages[0].content);
          return { stop_reason, content: [{ type: "text", text: JSON.stringify(body) }] };
        },
      },
    },
  } as unknown as Anthropic;
}

const PROPOSALS = {
  explanations: [
    { name: "Mills given longer terms", kind: "benign", ownersStory: true, description: "Cotton mills now take 90 days to pay." },
    { name: "Sales pushed to distributors", kind: "concerning", ownersStory: false, description: "Quarter-end sales later reversed." },
    { name: "Customers struggling to pay", kind: "concerning", ownersStory: false, description: "Money owed grew 34% as buyers weaken." },
  ],
};
const VERDICTS: Record<string, ["supports" | "contradicts" | "neutral", "supports" | "contradicts" | "neutral"]> = {
  "Mills given longer terms": ["neutral", "neutral"],
  "Sales pushed to distributors": ["neutral", "supports"],
  "Customers struggling to pay": ["neutral", "neutral"],
};
const testAnswer = (content: string) => {
  const name = Object.keys(VERDICTS).find((n) => content.includes(`"name": "${n}"`))!;
  return {
    verdicts: VERDICTS[name].map((verdict, i) => ({ evidenceId: `E${i + 1}`, verdict, why: "Because." })),
    nextChecks: [`Check ${name.toLowerCase()}`],
  };
};

test("textile example end to end with a stand-in for Claude: High, owner's story only one of several", async () => {
  const r = await review(EXAMPLE, fakeClaude({ propose: PROPOSALS, test: testAnswer }));
  assert.ok(r.odd);
  assert.equal(r.level.level, "High");
  assert.equal(r.tested.length, 3);
  assert.equal(r.checks[0].settles, "Sales pushed to distributors");
  const report = renderReport("textile-borrower", r);
  assert.match(report, /## Risk Level: High/);
  assert.match(report, /Owner's Story/);
  assert.match(report, /not a lending decision/);
});

test("Claude's answers are rejected for invented numbers, refusals, missing verdicts or no Concerning Explanation", async () => {
  const inventing = { explanations: [...PROPOSALS.explanations.slice(0, 2), { ...PROPOSALS.explanations[2], description: "Owed grew 41%." }] };
  await assert.rejects(review(EXAMPLE, fakeClaude({ propose: inventing, test: testAnswer })), /not in the facts \(41\)/);
  await assert.rejects(review(EXAMPLE, fakeClaude({ propose: PROPOSALS, test: testAnswer }, "refusal")), /declined/);
  await assert.rejects(review(EXAMPLE, fakeClaude({ propose: PROPOSALS, test: () => ({ verdicts: [], nextChecks: ["x"] }) })), /one verdict for each Evidence/);
  const allBenign = { explanations: PROPOSALS.explanations.map((e) => ({ ...e, kind: "benign" })) };
  await assert.rejects(review(EXAMPLE, fakeClaude({ propose: allBenign, test: testAnswer })), /no Concerning Explanation/);
});

test("figures that are not odd need no Claude at all", async () => {
  const dir = mkdtempSync(join(tmpdir(), "credit-review-"));
  writeFileSync(join(dir, "figures.csv"), "year,sales,owed_by_customers\nlast year,1000,100\nthis year,1100,112\n");
  writeFileSync(join(dir, "evidence.csv"), "id,source,finding\nE1,note,All normal.\n");
  const noClaude = { beta: { messages: { create: async () => assert.fail("Claude should not be called") } } } as unknown as Anthropic;
  const r = await review(dir, noClaude);
  assert.equal(r.odd, false);
  assert.match(renderReport("calm", r), /Nothing odd/);
});

test("numbersIn ignores digit grouping", () => {
  assert.deepEqual(numbersIn("₹1,416 lakh, E2, 90 days"), ["1416", "2", "90"]);
});
