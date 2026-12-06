// Slice: detector.
// make eval: builds a made-up graph with planted fake groups, runs the detector, prints the numbers,
// and exits with a non-zero status when a number is under the bar written in eval/README.org.
import { report } from "./harness";

const result = report();
for (const line of result.lines) console.log(line);
process.exit(result.pass ? 0 : 1);
