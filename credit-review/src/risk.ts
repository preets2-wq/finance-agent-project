export type Kind = "benign" | "concerning";
export type Verdict = "supports" | "contradicts" | "neutral";

export type Explanation = { name: string; kind: Kind; ownersStory: boolean; description: string };
export type EvidenceVerdict = { evidenceId: string; verdict: Verdict; why: string };
export type TestedExplanation = Explanation & { verdicts: EvidenceVerdict[]; nextChecks: string[] };

export type Standing = "supported" | "contested" | "contradicted" | "untested";
export type RiskLevel = "Low" | "Medium" | "High";

export const idsWhere = (t: TestedExplanation, verdict: Verdict) => t.verdicts.filter((v) => v.verdict === verdict).map((v) => v.evidenceId);

export function standing(t: TestedExplanation): Standing {
  const s = idsWhere(t, "supports").length;
  const c = idsWhere(t, "contradicts").length;
  return s && !c ? "supported" : s && c ? "contested" : c ? "contradicted" : "untested";
}

/**
 * The fixed rule from Credit Review ADR 0001: the Risk Level and its reason come from the
 * Evidence verdicts alone, so the same inputs always give the same answer.
 */
export function riskLevel(tested: TestedExplanation[]): { level: RiskLevel; reason: string } {
  const concerning = tested.filter((t) => t.kind === "concerning");
  const quote = (t: TestedExplanation) => `"${t.name}"`;

  const supported = concerning.find((t) => standing(t) === "supported");
  if (supported) {
    return { level: "High", reason: `${quote(supported)} is supported by ${idsWhere(supported, "supports").join(", ")} and contradicted by nothing.` };
  }
  const contested = concerning.find((t) => standing(t) === "contested");
  if (contested) {
    return { level: "Medium", reason: `${quote(contested)} is supported by ${idsWhere(contested, "supports").join(", ")} but contradicted by ${idsWhere(contested, "contradicts").join(", ")}.` };
  }
  const untested = concerning.find((t) => standing(t) === "untested");
  if (untested) {
    return { level: "Medium", reason: `No Evidence yet speaks to ${quote(untested)}; check it before relying on the figures.` };
  }
  const benign = tested.find((t) => t.kind === "benign" && standing(t) === "supported");
  if (!benign) {
    return { level: "Medium", reason: "No Explanation is supported by the Evidence, so the odd figures remain unexplained." };
  }
  return { level: "Low", reason: `Every Concerning Explanation is contradicted, and ${quote(benign)} is supported by ${idsWhere(benign, "supports").join(", ")}.` };
}

/** Next Checks, most urgent first: those that could confirm a Concerning Explanation not yet ruled out. */
export function rankedNextChecks(tested: TestedExplanation[]): { check: string; settles: string }[] {
  const urgency = (t: TestedExplanation) => {
    const s = standing(t);
    if (t.kind === "concerning") return s === "supported" ? 0 : s === "contested" ? 1 : s === "untested" ? 2 : 4;
    return s === "contradicted" ? 5 : 3;
  };
  const seen = new Set<string>();
  return [...tested]
    .sort((a, b) => urgency(a) - urgency(b))
    .flatMap((t) => t.nextChecks.map((check) => ({ check, settles: t.name })))
    .filter(({ check }) => !seen.has(check.toLowerCase()) && seen.add(check.toLowerCase()));
}
