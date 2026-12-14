import type Anthropic from "@anthropic-ai/sdk";
import { proposeAndTest, type Facts } from "./claude.ts";
import { indicators, type Indicators } from "./figures.ts";
import { readEvidence, readFigures } from "./inputs.ts";
import { rankedNextChecks, riskLevel, standing, type TestedExplanation } from "./risk.ts";

export type Review =
  | { odd: false; indicators: Indicators }
  | { odd: true; indicators: Indicators; tested: TestedExplanation[]; level: ReturnType<typeof riskLevel>; checks: ReturnType<typeof rankedNextChecks> };

const lakh = (n: number) => `₹${n.toLocaleString("en-IN")} lakh`;

/** Reads a Borrower folder; when the figures are odd, has Claude propose and test Explanations. */
export async function review(dir: string, client?: Anthropic): Promise<Review> {
  const { lastYear, thisYear } = readFigures(dir);
  const evidence = readEvidence(dir);
  const ind = indicators(lastYear, thisYear);
  if (ind.reasonsOdd.length === 0) return { odd: false, indicators: ind };

  const facts: Facts = {
    figures: {
      salesLastYear: lakh(lastYear.sales),
      salesThisYear: lakh(thisYear.sales),
      owedByCustomersLastYear: lakh(lastYear.owed),
      owedByCustomersThisYear: lakh(thisYear.owed),
      salesGrowth: `${ind.salesGrowth}%`,
      owedByCustomersGrowth: `${ind.owedGrowth}%`,
      daysOwedLastYear: `${ind.daysOwedLastYear} days`,
      daysOwedThisYear: `${ind.daysOwedThisYear} days`,
      owedGrowthMinusSalesGrowth: `${ind.owedGrowth - ind.salesGrowth} percentage points`,
      daysOwedChange: `${ind.daysOwedThisYear - ind.daysOwedLastYear} days`,
    },
    whyOdd: ind.reasonsOdd,
    evidence,
  };
  const tested = await proposeAndTest(facts, client);
  return { odd: true, indicators: ind, tested, level: riskLevel(tested), checks: rankedNextChecks(tested) };
}

/** The report the Analyst reads and attaches to the loan file. */
export function renderReport(name: string, r: Review): string {
  const i = r.indicators;
  const lines = [
    `# Credit Review: ${name}`,
    "",
    `Sales grew ${i.salesGrowth}%; money owed by customers grew ${i.owedGrowth}%; Days Owed went from ${i.daysOwedLastYear} to ${i.daysOwedThisYear}.`,
    "",
  ];
  if (!r.odd) return [...lines, "Nothing odd in the figures, so no Explanations were needed.", ""].join("\n");

  lines.push(...i.reasonsOdd.map((why) => `- ${why}`), "", `## Risk Level: ${r.level.level}`, "", r.level.reason, "", "This is advice for the Analyst, not a lending decision.", "", "## Explanations", "");
  for (const t of r.tested) {
    const tags = [t.kind === "concerning" ? "Concerning" : "Benign", t.ownersStory ? "Owner's Story" : "", standing(t)].filter(Boolean).join(" · ");
    lines.push(`### ${t.name} (${tags})`, "", t.description, "");
    for (const v of t.verdicts) lines.push(`- **${v.evidenceId}** ${v.verdict}: ${v.why}`);
    lines.push("");
  }
  lines.push("## Next Checks", "", ...r.checks.map((c, n) => `${n + 1}. ${c.check} _(settles: ${c.settles})_`), "");
  return lines.join("\n");
}
