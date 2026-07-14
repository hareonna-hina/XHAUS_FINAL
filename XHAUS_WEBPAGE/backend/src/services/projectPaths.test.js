const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const PROJECT_PATHS_MODULE = require.resolve("./projectPaths");
const SATELLITE_SERVICE_MODULE = require.resolve("./satelliteService");
const PATH_ENV_NAMES = [
  "XHUAS_PROJECT_ROOT",
  "XHAUS_PROJECT_ROOT",
  "XHUAS_WORKSPACE_ROOT",
  "XHAUS_ROOT",
  "SATELLITE_ROOT",
  "SANDBOX_ROOT",
  "SANDBOX_SKILLS_ROOT",
];

function withTempDir(run) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "xhuas-project-paths-"));
  try {
    return run(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function createEntry(target, type) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  if (type === "directory") {
    fs.mkdirSync(target, { recursive: true });
  } else {
    fs.writeFileSync(target, "");
  }
}

function createWorkspace(
  root,
  {
    xhausMain = "file",
    satelliteSkill = "file",
    satelliteScript = "file",
    sandboxSkills = "directory",
  } = {},
) {
  createEntry(path.join(root, "XHAUS", "main.py"), xhausMain);
  createEntry(path.join(root, "Satellite", "SKILL.md"), satelliteSkill);
  if (satelliteScript) {
    createEntry(path.join(root, "Satellite", "scripts", "run_satellite.py"), satelliteScript);
  }
  createEntry(path.join(root, "Sand_box", "skills"), sandboxSkills);
}

function loadProjectPaths(env) {
  const previous = new Map(
    PATH_ENV_NAMES.map((name) => [
      name,
      Object.prototype.hasOwnProperty.call(process.env, name) ? process.env[name] : undefined,
    ]),
  );

  for (const name of PATH_ENV_NAMES) {
    delete process.env[name];
  }
  for (const [name, value] of Object.entries(env)) {
    if (value !== undefined) {
      process.env[name] = value;
    }
  }
  delete require.cache[PROJECT_PATHS_MODULE];

  try {
    return require(PROJECT_PATHS_MODULE);
  } finally {
    delete require.cache[PROJECT_PATHS_MODULE];
    for (const [name, value] of previous) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  }
}

function loadResolver(tempRoot) {
  const workspaceRoot = path.join(tempRoot, "module-workspace");
  const projectRoot = path.join(workspaceRoot, "XHUAS_WEBPAGE");
  createWorkspace(workspaceRoot);
  fs.mkdirSync(projectRoot, { recursive: true });
  return loadProjectPaths({
    XHUAS_PROJECT_ROOT: projectRoot,
    XHUAS_WORKSPACE_ROOT: workspaceRoot,
  });
}

test("findWorkspaceRoot discovers a valid workspace by walking upward", () => {
  withTempDir((tempRoot) => {
    const { findWorkspaceRoot } = loadResolver(tempRoot);
    const workspaceRoot = path.join(tempRoot, "workspace");
    const startDir = path.join(workspaceRoot, "XHUAS_WEBPAGE", "backend", "src", "services");
    createWorkspace(workspaceRoot);
    fs.mkdirSync(startDir, { recursive: true });

    assert.equal(findWorkspaceRoot(startDir), workspaceRoot);
  });
});

test("findWorkspaceRoot prefers an explicit valid workspace", () => {
  withTempDir((tempRoot) => {
    const { findWorkspaceRoot } = loadResolver(tempRoot);
    const discoveredRoot = path.join(tempRoot, "discovered");
    const explicitRoot = path.join(tempRoot, "explicit");
    const startDir = path.join(discoveredRoot, "backend", "src");
    createWorkspace(discoveredRoot);
    createWorkspace(explicitRoot);
    fs.mkdirSync(startDir, { recursive: true });

    assert.equal(findWorkspaceRoot(startDir, explicitRoot), explicitRoot);
  });
});

test("findWorkspaceRoot gives configuration guidance when no workspace is valid", () => {
  withTempDir((tempRoot) => {
    const { findWorkspaceRoot } = loadResolver(tempRoot);
    const startDir = path.join(tempRoot, "missing", "backend");
    fs.mkdirSync(startDir, { recursive: true });

    assert.throws(
      () => findWorkspaceRoot(startDir),
      (error) =>
        error.message.includes("Satellite/SKILL.md") &&
        error.message.includes("XHAUS_ROOT") &&
        error.message.includes("SATELLITE_ROOT") &&
        error.message.includes("SANDBOX_ROOT"),
    );
  });
});

test("default workspace discovery starts above the Web project", () => {
  withTempDir((tempRoot) => {
    const workspaceRoot = path.join(tempRoot, "workspace");
    const projectRoot = path.join(workspaceRoot, "XHUAS_WEBPAGE");
    createWorkspace(workspaceRoot);
    createWorkspace(projectRoot);
    fs.mkdirSync(path.join(projectRoot, "backend"), { recursive: true });
    fs.writeFileSync(path.join(projectRoot, "backend", "package.json"), "{}");

    const resolved = loadProjectPaths({
      XHUAS_PROJECT_ROOT: projectRoot,
    });

    assert.equal(resolved.WORKSPACE_ROOT, workspaceRoot);
    assert.equal(resolved.SATELLITE_ROOT, path.join(workspaceRoot, "Satellite"));
  });
});

test("project and backend roots stay anchored to the Web product", () => {
  withTempDir((tempRoot) => {
    const { findProjectRoot, findWorkspaceRoot } = loadResolver(tempRoot);
    const workspaceRoot = path.join(tempRoot, "workspace");
    const projectRoot = path.join(workspaceRoot, "XHUAS_WEBPAGE");
    const backendRoot = path.join(projectRoot, "backend");
    const startDir = path.join(backendRoot, "src", "services");
    createWorkspace(workspaceRoot);
    fs.mkdirSync(startDir, { recursive: true });
    fs.writeFileSync(path.join(backendRoot, "package.json"), "{}");

    const resolvedProjectRoot = findProjectRoot(startDir);

    assert.equal(resolvedProjectRoot, projectRoot);
    assert.equal(path.join(resolvedProjectRoot, "backend"), backendRoot);
    assert.equal(findWorkspaceRoot(startDir), workspaceRoot);
  });
});

test("all component overrides allow loading without a unified workspace", () => {
  withTempDir((tempRoot) => {
    const projectRoot = path.join(tempRoot, "web-product");
    const xhausRoot = path.join(tempRoot, "components", "xhaus");
    const satelliteRoot = path.join(tempRoot, "components", "satellite");
    const sandboxRoot = path.join(tempRoot, "components", "sandbox");
    for (const root of [projectRoot, xhausRoot, satelliteRoot, sandboxRoot]) {
      fs.mkdirSync(root, { recursive: true });
    }

    let resolved;
    assert.doesNotThrow(() => {
      resolved = loadProjectPaths({
        XHUAS_PROJECT_ROOT: projectRoot,
        XHAUS_ROOT: xhausRoot,
        SATELLITE_ROOT: satelliteRoot,
        SANDBOX_ROOT: sandboxRoot,
      });
    });

    assert.equal(resolved.PROJECT_ROOT, projectRoot);
    assert.equal(resolved.BACKEND_ROOT, path.join(projectRoot, "backend"));
    assert.equal(resolved.WORKSPACE_ROOT, null);
    assert.equal(resolved.XHAUS_ROOT, xhausRoot);
    assert.equal(resolved.SATELLITE_ROOT, satelliteRoot);
    assert.equal(resolved.SANDBOX_ROOT, sandboxRoot);
  });
});

test("partial component overrides win while defaults use the discovered workspace", () => {
  withTempDir((tempRoot) => {
    const workspaceRoot = path.join(tempRoot, "workspace");
    const projectRoot = path.join(workspaceRoot, "XHUAS_WEBPAGE");
    const xhausOverride = path.join(tempRoot, "separate-xhaus");
    createWorkspace(workspaceRoot);
    fs.mkdirSync(projectRoot, { recursive: true });
    fs.mkdirSync(xhausOverride, { recursive: true });

    const resolved = loadProjectPaths({
      XHUAS_PROJECT_ROOT: projectRoot,
      XHAUS_ROOT: xhausOverride,
    });

    assert.equal(resolved.WORKSPACE_ROOT, workspaceRoot);
    assert.equal(resolved.XHAUS_ROOT, xhausOverride);
    assert.equal(resolved.SATELLITE_ROOT, path.join(workspaceRoot, "Satellite"));
    assert.equal(resolved.SANDBOX_ROOT, path.join(workspaceRoot, "Sand_box"));
  });
});

test("explicit workspace wins over upward discovery for component defaults", () => {
  withTempDir((tempRoot) => {
    const discoveredRoot = path.join(tempRoot, "discovered");
    const explicitRoot = path.join(tempRoot, "explicit");
    const projectRoot = path.join(discoveredRoot, "XHUAS_WEBPAGE");
    createWorkspace(discoveredRoot);
    createWorkspace(explicitRoot);
    fs.mkdirSync(projectRoot, { recursive: true });

    const resolved = loadProjectPaths({
      XHUAS_PROJECT_ROOT: projectRoot,
      XHUAS_WORKSPACE_ROOT: explicitRoot,
    });

    assert.equal(resolved.WORKSPACE_ROOT, explicitRoot);
    assert.equal(resolved.XHAUS_ROOT, path.join(explicitRoot, "XHAUS"));
    assert.equal(resolved.SATELLITE_ROOT, path.join(explicitRoot, "Satellite"));
    assert.equal(resolved.SANDBOX_ROOT, path.join(explicitRoot, "Sand_box"));
  });
});

test("workspace requires XHAUS main.py to be a file", () => {
  withTempDir((tempRoot) => {
    const { findWorkspaceRoot } = loadResolver(tempRoot);
    const candidate = path.join(tempRoot, "invalid-main");
    createWorkspace(candidate, { xhausMain: "directory" });

    assert.throws(() => findWorkspaceRoot(candidate, candidate), /Invalid XHUAS workspace root/);
  });
});

test("workspace requires Satellite SKILL.md to be a file", () => {
  withTempDir((tempRoot) => {
    const { findWorkspaceRoot } = loadResolver(tempRoot);
    const candidate = path.join(tempRoot, "invalid-satellite");
    createWorkspace(candidate, { satelliteSkill: "directory" });

    assert.throws(() => findWorkspaceRoot(candidate, candidate), /Invalid XHUAS workspace root/);
  });
});

test("workspace requires Sand_box skills to be a directory", () => {
  withTempDir((tempRoot) => {
    const { findWorkspaceRoot } = loadResolver(tempRoot);
    const candidate = path.join(tempRoot, "invalid-skills");
    createWorkspace(candidate, { sandboxSkills: "file" });

    assert.throws(() => findWorkspaceRoot(candidate, candidate), /Invalid XHUAS workspace root/);
  });
});

test("missing Satellite CLI loads services and becomes a persisted run error", () => {
  withTempDir((tempRoot) => {
    const workspaceRoot = path.join(tempRoot, "workspace");
    const projectRoot = path.join(workspaceRoot, "XHUAS_WEBPAGE");
    const homeRoot = path.join(tempRoot, "home");
    const pythonSentinel = path.join(tempRoot, "python-sentinel.sh");
    const pythonStarted = path.join(tempRoot, "python-started");
    const installedSkill = path.join(homeRoot, ".xhaus", "skills", "Satellite", "SKILL.md");

    createWorkspace(workspaceRoot, { satelliteScript: null });
    fs.mkdirSync(path.join(projectRoot, "backend"), { recursive: true });
    fs.writeFileSync(path.join(projectRoot, "backend", "package.json"), "{}");
    fs.mkdirSync(path.dirname(installedSkill), { recursive: true });
    fs.writeFileSync(installedSkill, "");
    fs.writeFileSync(
      pythonSentinel,
      `#!/bin/sh\nprintf started > "${pythonStarted}"\n`,
    );
    fs.chmodSync(pythonSentinel, 0o755);

    const env = Object.assign({}, process.env, {
      XHUAS_PROJECT_ROOT: projectRoot,
      XHUAS_SERVER_RUNTIME_ROOT: path.join(tempRoot, "server-runtime"),
      HOME: homeRoot,
      USERPROFILE: homeRoot,
      XHAUS_PYTHON: pythonSentinel,
      XHAUS_SKILLS_DIR: path.join(homeRoot, ".xhaus", "skills"),
      XHAUS_SATELLITE_AUTO_INSTALL: "",
      XHAUS_SATELLITE_APPLY_MODE: "proposal",
    });
    for (const name of PATH_ENV_NAMES) {
      if (name !== "XHUAS_PROJECT_ROOT") {
        delete env[name];
      }
    }

    const script = `
      const assert = require("node:assert/strict");
      const fs = require("node:fs");
      const path = require("node:path");

      (async () => {
        const projectPaths = require(${JSON.stringify(PROJECT_PATHS_MODULE)});
        const satelliteService = require(${JSON.stringify(SATELLITE_SERVICE_MODULE)});
        const state = await satelliteService.runNow({ force: true });
        const stateFile = path.join(
          projectPaths.XHAUS_ROOT,
          "runtime",
          "satellite",
          "state.json",
        );
        const persisted = JSON.parse(fs.readFileSync(stateFile, "utf8"));

        assert.equal(projectPaths.WORKSPACE_ROOT, ${JSON.stringify(workspaceRoot)});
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
      cwd: path.dirname(PROJECT_PATHS_MODULE),
      env,
      encoding: "utf8",
    });
    assert.equal(fs.existsSync(pythonStarted), false);
  });
});
