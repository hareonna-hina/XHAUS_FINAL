const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const {
  resolveSatelliteRuntime,
  validateSatelliteRuntime,
} = require("./satelliteRuntime");

function withTempDir(run) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "xhuas-satellite-runtime-"));
  try {
    return run(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test("resolveSatelliteRuntime maps a Satellite root to the unified CLI", () => {
  withTempDir((root) => {
    const runtime = resolveSatelliteRuntime(root);

    assert.equal(runtime.script, path.join(root, "scripts", "run_satellite.py"));
    assert.equal(runtime.cwd, root);
  });
});

test("resolveSatelliteRuntime prefixes unified CLI runs with the run command", () => {
  withTempDir((root) => {
    const runtime = resolveSatelliteRuntime(root);

    assert.deepEqual(runtime.prefixArgs, ["run"]);
  });
});

test("validateSatelliteRuntime accepts a unified CLI file", () => {
  withTempDir((root) => {
    const script = path.join(root, "scripts", "run_satellite.py");
    fs.mkdirSync(path.dirname(script), { recursive: true });
    fs.writeFileSync(script, "");
    const runtime = resolveSatelliteRuntime(root);

    assert.equal(validateSatelliteRuntime(runtime), runtime);
  });
});

test("validateSatelliteRuntime reports a missing unified CLI path", () => {
  withTempDir((root) => {
    const runtime = resolveSatelliteRuntime(root);

    assert.throws(
      () => validateSatelliteRuntime(runtime),
      (error) =>
        error.message.includes(runtime.script) &&
        error.message.includes("scripts/run_satellite.py"),
    );
  });
});

test("validateSatelliteRuntime rejects a non-file unified CLI entry", () => {
  withTempDir((root) => {
    const script = path.join(root, "scripts", "run_satellite.py");
    fs.mkdirSync(script, { recursive: true });
    const runtime = resolveSatelliteRuntime(root);

    assert.throws(
      () => validateSatelliteRuntime(runtime),
      (error) =>
        error.message.includes(runtime.script) &&
        error.message.includes("scripts/run_satellite.py") &&
        error.message.includes("file"),
    );
  });
});
