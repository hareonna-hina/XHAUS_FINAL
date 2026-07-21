const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { execFileSync } = require("node:child_process");

const {
  resolveSatelliteRuntime,
  validateSatelliteRuntime,
} = require("./satelliteRuntime");

const SATELLITE_SERVICE_MODULE = require.resolve("./satelliteService");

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

test("satelliteService records a missing unified CLI without starting Python", () => {
  withTempDir((root) => {
    const xhausRoot = path.join(root, "XHAUS");
    const satelliteRoot = path.join(root, "Satellite");
    const skillsRoot = path.join(root, "skills");
    const pythonSentinel = path.join(root, "python-sentinel.sh");
    const pythonStarted = path.join(root, "python-started");
    const installedSkill = path.join(skillsRoot, "Satellite", "SKILL.md");

    fs.mkdirSync(satelliteRoot, { recursive: true });
    fs.writeFileSync(path.join(satelliteRoot, "SKILL.md"), "");
    fs.mkdirSync(path.dirname(installedSkill), { recursive: true });
    fs.writeFileSync(installedSkill, "");
    fs.writeFileSync(pythonSentinel, `#!/bin/sh\nprintf started > ${JSON.stringify(pythonStarted)}\n`);
    fs.chmodSync(pythonSentinel, 0o755);

    const script = `
      const assert = require("node:assert/strict");
      const fs = require("node:fs");
      const path = require("node:path");

      (async () => {
        const satelliteService = require(${JSON.stringify(SATELLITE_SERVICE_MODULE)});
        const userId = "u_12345678";
        const state = await satelliteService.runNow({ force: true, userId });
        const stateFile = path.join(
          ${JSON.stringify(root)},
          "server-runtime",
          "users",
          userId,
          "satellite",
          "state.json"
        );
        const persisted = JSON.parse(fs.readFileSync(stateFile, "utf8"));

        assert.equal(state.status, "error");
        assert.equal(persisted.status, "error");
        assert.match(state.last_message, /scripts\\/run_satellite\\.py/);
        assert.match(persisted.last_message, /scripts\\/run_satellite\\.py/);
        assert.equal(fs.existsSync(${JSON.stringify(pythonStarted)}), false);
      })().catch((error) => {
        console.error(error.stack || error);
        process.exitCode = 1;
      });
    `;

    execFileSync(process.execPath, ["-e", script], {
      cwd: path.dirname(SATELLITE_SERVICE_MODULE),
      env: Object.assign({}, process.env, {
        XHAUS_ROOT: xhausRoot,
        SATELLITE_ROOT: satelliteRoot,
        XHAUS_SKILLS_DIR: skillsRoot,
        XHAUS_PYTHON: pythonSentinel,
        XHUAS_SERVER_RUNTIME_ROOT: path.join(root, "server-runtime"),
        HOME: path.join(root, "home"),
        USERPROFILE: path.join(root, "home"),
      }),
      encoding: "utf8",
    });

    assert.equal(fs.existsSync(pythonStarted), false);
  });
});

test("satelliteService creates a durable pending proposal from lifecycle JSON only", () => {
  withTempDir((root) => {
    const xhausRoot = path.join(root, "XHAUS");
    const satelliteRoot = path.join(root, "Satellite");
    const skillsRoot = path.join(root, "skills");
    const cli = path.join(satelliteRoot, "scripts", "run_satellite.py");
    const installedSkill = path.join(skillsRoot, "Satellite", "SKILL.md");
    fs.mkdirSync(path.dirname(cli), { recursive: true });
    fs.mkdirSync(path.dirname(installedSkill), { recursive: true });
    fs.writeFileSync(path.join(satelliteRoot, "SKILL.md"), "satellite");
    fs.writeFileSync(installedSkill, "satellite");
    fs.writeFileSync(cli, `
      const fs = require("node:fs");
      const path = require("node:path");
      const args = process.argv.slice(2);
      const value = (flag) => args[args.indexOf(flag) + 1];
      if (!args.includes("--proposal-only")) process.exit(9);
      const registryDir = value("--registry-dir");
      const resultFile = value("--result-file");
      const runId = value("--run-id");
      fs.writeFileSync(path.join(path.dirname(resultFile), "invocation.json"), JSON.stringify({
        db: value("--db"),
        skillsDir: value("--skills-dir"),
      }));
      const packageDir = path.join(registryDir, "packages", "demo-skill", "0.1.0");
      fs.mkdirSync(packageDir, { recursive: true });
      fs.writeFileSync(path.join(packageDir, "SKILL.md"), "demo");
      fs.writeFileSync(path.join(registryDir, "registry.json"), JSON.stringify({
        schema_version: 1,
        skills: { "demo-skill": { "0.1.0": { status: "shadow", package_path: packageDir } } },
        events: [],
      }));
      fs.mkdirSync(path.dirname(resultFile), { recursive: true });
      fs.writeFileSync(resultFile, JSON.stringify({
        schema_version: 1,
        run_id: runId,
        terminal_state: "proposal_ready",
        skill_spec: { name: "demo-skill", version: "0.1.0", problem: "Reusable demo" },
        registry_version: "0.1.0",
        evaluation_summary: { score: { final_score: 0.91, allowed_for_shadow: true } },
        shadow_summary: { success: true, success_rate: 1 },
      }));
      process.stdout.write("legacy-looking failure noise must be ignored");
    `);

    const script = `
      const assert = require("node:assert/strict");
      (async () => {
        const service = require(${JSON.stringify(SATELLITE_SERVICE_MODULE)});
        const userId = "u_87654321";
        const state = await service.runNow({ force: true, userId });
        const proposal = service.getProposal(userId);
        const paths = service._test.userPaths(userId);
        const invocation = JSON.parse(fs.readFileSync(path.join(paths.proposalRoot, "invocation.json"), "utf8"));
        assert.equal(state.status, "proposal_ready");
        assert.equal(proposal.status, "proposal_ready");
        assert.equal(proposal.lifecycle.skill_spec.name, "demo-skill");
        assert.equal(proposal.lifecycle.evaluation_summary.score.final_score, 0.91);
        assert.equal(invocation.db, paths.databasePath);
        assert.equal(invocation.skillsDir, paths.skillsRoot);
      })().catch((error) => { console.error(error.stack || error); process.exitCode = 1; });
    `;

    execFileSync(process.execPath, ["-e", script], {
      cwd: path.dirname(SATELLITE_SERVICE_MODULE),
      env: Object.assign({}, process.env, {
        XHAUS_ROOT: xhausRoot,
        SATELLITE_ROOT: satelliteRoot,
        XHAUS_SKILLS_DIR: skillsRoot,
        XHAUS_PYTHON: process.execPath,
        XHUAS_SERVER_RUNTIME_ROOT: path.join(root, "server-runtime"),
        HOME: path.join(root, "home"),
        USERPROFILE: path.join(root, "home"),
      }),
      encoding: "utf8",
    });
  });
});
