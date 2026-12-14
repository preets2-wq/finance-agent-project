#!/usr/bin/env node
import { writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { indicators } from "./figures.ts";
import { readFigures } from "./inputs.ts";
import { renderReport, review } from "./review.ts";

async function main(dir: string | undefined): Promise<void> {
  if (!dir) {
    console.error("Usage: credit-review <borrower-folder>   (a folder holding figures.csv and evidence.csv)");
    process.exitCode = 1;
    return;
  }
  try {
    const report = renderReport(basename(resolve(dir)), await review(dir));
    console.log(report);
    writeFileSync(join(dir, "review.md"), report);
    console.log(`Saved to ${join(dir, "review.md")}`);
  } catch (err) {
    if (!/authentication method|api.?key/i.test((err as Error).message)) throw err;
    // Without Claude: show what code alone can say, then stop.
    const { lastYear, thisYear } = readFigures(dir);
    console.log(renderReport(basename(resolve(dir)), { odd: false, indicators: indicators(lastYear, thisYear) }).split("\n").slice(0, 3).join("\n"));
    for (const why of indicators(lastYear, thisYear).reasonsOdd) console.log(`- ${why}`);
    console.error("\nThe figures look odd, but Claude is not set up on this computer, so no Explanations could be proposed.\nRun `ant auth login` (or set ANTHROPIC_API_KEY) and try again.");
    process.exitCode = 1;
  }
}

main(process.argv[2]).catch((err: Error) => {
  console.error(`Error: ${err.message}`);
  process.exitCode = 1;
});
