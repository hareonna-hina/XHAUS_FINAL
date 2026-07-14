const fs = require("fs");
const path = require("path");

const SATELLITE_SCRIPT_RELATIVE_PATH = path.join("scripts", "run_satellite.py");

function resolveSatelliteRuntime(root) {
  const satelliteRoot = path.resolve(
    root || require("./projectPaths").SATELLITE_ROOT,
  );
  return {
    script: path.join(satelliteRoot, SATELLITE_SCRIPT_RELATIVE_PATH),
    cwd: satelliteRoot,
    prefixArgs: ["run"],
  };
}

function invalidEntryError(script, reason) {
  return new Error(
    `Invalid Satellite CLI entry "${script}": ${reason}. ` +
      "Expected scripts/run_satellite.py to exist and be a file.",
  );
}

function validateSatelliteRuntime(runtime) {
  let stat;
  try {
    stat = fs.statSync(runtime.script);
  } catch (error) {
    throw invalidEntryError(runtime.script, "entry is missing or inaccessible");
  }

  if (!stat.isFile()) {
    throw invalidEntryError(runtime.script, "entry is not a file");
  }

  return runtime;
}

module.exports = {
  resolveSatelliteRuntime,
  validateSatelliteRuntime,
};
