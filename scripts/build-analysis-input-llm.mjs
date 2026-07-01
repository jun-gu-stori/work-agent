import { pathToFileURL } from "url";
import { parseArgs } from "./lib/parse-args.mjs";
import { runBuildLlmAnalysisInput } from "./lib/llm-analysis-input-builder.mjs";

export function runBuildAnalysisInputLlm(args = parseArgs()) {
  return runBuildLlmAnalysisInput(args);
}

async function main() {
  const result = runBuildAnalysisInputLlm();
  console.log(JSON.stringify({
    ok: true, runDate: result.runDate, llm_input_path: result.llm_input_path,
    message_id_map_path: result.message_id_map_path, messages_count: result.messages_count,
    raw_size_bytes: result.raw_size_bytes, llm_size_bytes: result.llm_size_bytes,
    compression_ratio: result.compression_ratio,
  }));
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) { main().catch((err) => { console.error(err); process.exit(1); }); }
