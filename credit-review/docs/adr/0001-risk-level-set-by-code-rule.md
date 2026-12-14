# The Risk Level is set by a code rule, not by Claude

Claude proposes Explanations and, in a separate call per Explanation, marks each piece of Evidence as supporting, contradicting or neutral; code then sets the Risk Level from those verdicts with a fixed rule (High: a Concerning Explanation is supported and never contradicted; Medium: a Concerning Explanation is supported but also contradicted, or nothing settles the odd figures; Low: only Benign Explanations survive). Claude writes the one-line reason but cannot change the level. We chose this so that the same inputs always give the same level and an Analyst can trace exactly why a Borrower was rated as it was.

## Considered Options

- **Claude judges the Risk Level directly**: rejected because the level could change between runs on the same inputs and the reason behind it could not be audited.
- **One call that proposes and tests every Explanation**: rejected because the first story told, usually the Owner's Story, would colour how the others are judged, which is the anchoring this tool exists to prevent.
