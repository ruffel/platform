/**
 * Runs dependency-cruiser and fails on any forbidden import.
 *
 * It also fails when the cruise saw nothing. With a TypeScript version it
 * cannot read, dependency-cruiser cruises no modules and reports success
 * (seen with typescript 7.0 on 2026-12-14), which would pass every rule
 * without checking one.
 */
import { execFileSync } from "node:child_process";

const KNOWN_EDGE = {
  from: "server/cloudflare/worker.ts",
  to: "src/contracts/index.ts",
};

let out;
try {
  out = execFileSync(
    "depcruise",
    ["src", "server", "--config", ".dependency-cruiser.cjs", "--output-type", "json"],
    {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "inherit"],
      maxBuffer: 64 * 1024 * 1024,
    },
  );
} catch (error) {
  // A cruise with violations exits non-zero and still prints its report.
  out = error.stdout;
  if (!out) throw error;
}

const { modules, summary } = JSON.parse(out);
const failures = [];

const sawKnownEdge = modules.some(
  (module) =>
    module.source === KNOWN_EDGE.from &&
    module.dependencies.some((dependency) => dependency.resolved === KNOWN_EDGE.to),
);
if (!sawKnownEdge) {
  failures.push(
    `the cruise did not see ${KNOWN_EDGE.from} import ${KNOWN_EDGE.to}: it is not reading TypeScript`,
  );
}

for (const violation of summary.violations) {
  if (violation.rule.severity !== "error") continue;
  failures.push(`${violation.rule.name}: ${violation.from} -> ${violation.to}`);
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`boundaries: ${failure}`);
  process.exit(1);
}
console.log(
  `boundaries: ${summary.totalCruised} modules, ${summary.totalDependenciesCruised} imports, none forbidden`,
);
