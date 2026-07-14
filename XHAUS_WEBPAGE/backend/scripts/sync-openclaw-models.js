#!/usr/bin/env node
const fs = require("fs");
const os = require("os");
const path = require("path");
const dotenv = require("dotenv");

dotenv.config({ path: path.join(__dirname, "..", ".env") });

const { buildOpenClawCatalog } = require("../src/services/llm/openclawCatalog");
const { validateModelConfiguration } = require("../src/services/llm/modelRegistry");

function configPath() {
  if (process.env.OPENCLAW_CONFIG_PATH) return path.resolve(process.env.OPENCLAW_CONFIG_PATH);
  const stateDir = process.env.OPENCLAW_STATE_DIR || path.join(os.homedir(), ".openclaw");
  return path.join(stateDir, "openclaw.json");
}

function main() {
  const target = configPath();
  if (!fs.existsSync(target)) {
    throw new Error(`OpenClaw config not found: ${target}`);
  }
  const current = JSON.parse(fs.readFileSync(target, "utf8"));
  const result = buildOpenClawCatalog(current, process.env);
  const validation = validateModelConfiguration(process.env);

  if (process.argv.includes("--dry-run")) {
    console.log(JSON.stringify({
      config: target,
      synced_models: result.syncedModels,
      disabled_models: validation.disabled.map((item) => ({ id: item.id, reason: item.reason })),
    }, null, 2));
    return;
  }

  const backup = `${target}.multi-model.bak`;
  const temporary = `${target}.tmp-${process.pid}`;
  fs.copyFileSync(target, backup);
  fs.writeFileSync(temporary, `${JSON.stringify(result.config, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(temporary, target);
  fs.chmodSync(target, 0o600);
  console.log(`Synced ${result.syncedModels.length} model(s) into OpenClaw config.`);
  for (const model of result.syncedModels) console.log(`- ${model.id}: ${model.ref}`);
  console.log(`Backup: ${backup}`);
  console.log("Restart OpenClaw Gateway to load the updated catalog.");
}

try {
  main();
} catch (err) {
  console.error(err && err.message ? err.message : String(err));
  process.exitCode = 1;
}
