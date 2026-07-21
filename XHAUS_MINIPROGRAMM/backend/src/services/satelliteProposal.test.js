const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { packageDigest } = require("./satellitePackage");

function loadService(root) {
  process.env.XHUAS_SERVER_RUNTIME_ROOT = path.join(root, "runtime");
  process.env.XHAUS_ROOT = path.join(root, "xhaus");
  process.env.SATELLITE_ROOT = path.join(root, "Satellite");
  delete require.cache[require.resolve("./identityService")];
  delete require.cache[require.resolve("./historyArchiveService")];
  delete require.cache[require.resolve("./satelliteService")];
  return require("./satelliteService");
}

test("proposal paths are isolated per user", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "satellite-proposal-"));
  try {
    const service = loadService(root);
    const a = service._test.userPaths("u_aaaaaaaa");
    const b = service._test.userPaths("u_bbbbbbbb");
    assert.notEqual(a.proposalRoot, b.proposalRoot);
    assert.equal(service._test.assertContained(a.proposalRoot, path.join(a.proposalRoot, "registry")), path.join(a.proposalRoot, "registry"));
    assert.throws(() => service._test.assertContained(a.proposalRoot, b.proposalRoot));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("publishSkill replaces active skill and preserves backup", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "satellite-publish-"));
  try {
    const service = loadService(root);
    const paths = service._test.userPaths("u_cccccccc");
    const source = path.join(root, "source");
    fs.mkdirSync(source, { recursive: true });
    fs.writeFileSync(path.join(source, "SKILL.md"), "new");
    const active = path.join(paths.skillsRoot, "demo");
    fs.mkdirSync(active, { recursive: true });
    fs.writeFileSync(path.join(active, "SKILL.md"), "old");
    const result = service._test.publishSkill(source, "demo", paths);
    assert.equal(fs.readFileSync(path.join(active, "SKILL.md"), "utf8"), "new");
    assert.equal(fs.readFileSync(path.join(result.backup, "SKILL.md"), "utf8"), "old");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("per-user running locks do not block another user", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "satellite-lock-"));
  try {
    const service = loadService(root);
    service._test.runningUsers.add("u_dddddddd");
    assert.equal(service._test.runningUsers.has("u_dddddddd"), true);
    assert.equal(service._test.runningUsers.has("u_eeeeeeee"), false);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("completed synchronous runs report the released per-user lock", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "satellite-lock-release-"));
  try {
    const service = loadService(root);
    const userId = "u_lockdone1";
    const paths = service._test.userPaths(userId);
    fs.mkdirSync(path.dirname(paths.proposalRecord), { recursive: true });
    fs.writeFileSync(paths.proposalRecord, JSON.stringify({
      status: "proposal_ready",
      run_id: "pending-run",
      lifecycle: {},
    }), "utf8");

    const state = await service.runNow({ userId });

    assert.equal(state.status, "proposal_ready");
    assert.equal(state.running, false);
    assert.equal(service.getStatus(userId).running, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function writeSkill(dir, content) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "SKILL.md"), content, "utf8");
}

function writeValidPackage(dir, name, version, content = "new") {
  fs.mkdirSync(path.join(dir, "tests"), { recursive: true });
  fs.writeFileSync(path.join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: test\n---\n${content}\n`, "utf8");
  fs.writeFileSync(path.join(dir, "executor.py"), "def run(**kwargs):\n    return {'success': True}\n", "utf8");
  fs.writeFileSync(path.join(dir, "tests", "eval_cases.json"), "[]\n", "utf8");
  fs.writeFileSync(path.join(dir, "tests", "test_executor.py"), "def test_executor():\n    assert True\n", "utf8");
  fs.writeFileSync(path.join(dir, "CHANGELOG.md"), "# Changelog\n", "utf8");
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({
    name,
    version,
    entrypoint: "executor.py",
    description: "test",
    triggers: [],
    permissions: [],
    dependencies: [],
    inputs: {},
    outputs: {},
    generated_from_spec: { name, version },
    generated_at: "2026-07-13T00:00:00Z",
    forge_adapter: "native",
  }), "utf8");
  return packageDigest(dir);
}

test("syncRegistry preserves unrelated durable skills and can be rolled back", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "satellite-registry-"));
  try {
    const service = loadService(root);
    const paths = service._test.userPaths("u_ffffffff");
    const proposalRegistry = paths.proposalRegistry;
    const packagePath = path.join(proposalRegistry, "packages", "new-skill", "0.1.0");
    const digest = writeValidPackage(packagePath, "new-skill", "0.1.0");
    fs.writeFileSync(path.join(proposalRegistry, "registry.json"), JSON.stringify({
      schema_version: 1,
      skills: { "new-skill": { "0.1.0": {
        skill_name: "new-skill", version: "0.1.0", status: "shadow", package_path: packagePath, metadata: { digest },
      } } },
      events: [],
    }), "utf8");

    const oldPackage = path.join(paths.durableRegistry, "packages", "old-skill", "1.0.0");
    writeSkill(oldPackage, "old");
    fs.writeFileSync(path.join(paths.durableRegistry, "registry.json"), JSON.stringify({
      schema_version: 1,
      skills: { "old-skill": { "1.0.0": { status: "active", package_path: oldPackage } } },
      events: [{ event_type: "existing" }],
    }), "utf8");

    const proposal = {
      registry_dir: proposalRegistry,
      lifecycle: { skill_spec: { name: "new-skill" }, registry_version: "0.1.0" },
    };
    const item = service._test.proposalEntry(proposal, paths);
    const transaction = service._test.syncRegistry(item, paths);
    const durable = JSON.parse(fs.readFileSync(path.join(paths.durableRegistry, "registry.json"), "utf8"));
    assert.equal(durable.skills["old-skill"]["1.0.0"].status, "active");
    assert.equal(durable.skills["new-skill"]["0.1.0"].status, "active");
    assert.match(fs.readFileSync(path.join(transaction.packageTarget, "SKILL.md"), "utf8"), /new/);

    service._test.rollbackRegistry(transaction);
    const restored = JSON.parse(fs.readFileSync(path.join(paths.durableRegistry, "registry.json"), "utf8"));
    assert.deepEqual(Object.keys(restored.skills), ["old-skill"]);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("syncRegistry carries proposal Registry baselines into the durable Registry", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "satellite-registry-baseline-"));
  try {
    const service = loadService(root);
    const paths = service._test.userPaths("u_baseline");
    const selected = path.join(paths.proposalRegistry, "packages", "new-skill", "0.1.0");
    const digest = writeValidPackage(selected, "new-skill", "0.1.0");
    const baseline = path.join(paths.proposalRegistry, "packages", "existing", "0.0.0-imported");
    writeValidPackage(baseline, "existing", "0.0.0-imported", "baseline");
    fs.writeFileSync(path.join(paths.proposalRegistry, "registry.json"), JSON.stringify({
      schema_version: 1,
      skills: {
        existing: { "0.0.0-imported": { skill_name: "existing", version: "0.0.0-imported", status: "active", package_path: baseline } },
        "new-skill": { "0.1.0": { skill_name: "new-skill", version: "0.1.0", status: "shadow", package_path: selected, metadata: { digest } } },
      },
      events: [],
    }), "utf8");
    const item = service._test.proposalEntry({ registry_dir: paths.proposalRegistry, lifecycle: { skill_spec: { name: "new-skill" }, registry_version: "0.1.0" } }, paths);
    service._test.syncRegistry(item, paths);
    const durable = JSON.parse(fs.readFileSync(path.join(paths.durableRegistry, "registry.json"), "utf8"));
    assert.equal(durable.skills.existing["0.0.0-imported"].status, "active");
    assert.equal(durable.skills["new-skill"]["0.1.0"].status, "active");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("proposalEntry rejects unsafe Skill names before joining runtime paths", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "satellite-traversal-"));
  try {
    const service = loadService(root);
    const paths = service._test.userPaths("u_traversal");
    fs.mkdirSync(paths.proposalRegistry, { recursive: true });
    fs.writeFileSync(path.join(paths.proposalRegistry, "registry.json"), JSON.stringify({
      schema_version: 1,
      skills: { "../../escape": { "1.0.0": { package_path: paths.proposalRegistry } } },
      events: [],
    }), "utf8");
    const proposal = {
      registry_dir: paths.proposalRegistry,
      lifecycle: { skill_spec: { name: "../../escape", version: "1.0.0" }, registry_version: "1.0.0" },
    };

    assert.throws(() => service._test.proposalEntry(proposal, paths), /proposal_skill_name_invalid/);
    assert.equal(fs.existsSync(path.join(paths.runtimeRoot, "escape")), false);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("proposalEntry rejects path-like versions before Registry paths are joined", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "satellite-version-traversal-"));
  try {
    const service = loadService(root);
    const paths = service._test.userPaths("u_versionescape");
    fs.mkdirSync(paths.proposalRegistry, { recursive: true });
    fs.writeFileSync(path.join(paths.proposalRegistry, "registry.json"), JSON.stringify({
      schema_version: 1,
      skills: { safe: { "../../outside": { package_path: paths.proposalRegistry } } },
      events: [],
    }), "utf8");
    assert.throws(() => service._test.proposalEntry({
      registry_dir: paths.proposalRegistry,
      lifecycle: { skill_spec: { name: "safe" }, registry_version: "../../outside" },
    }, paths), /proposal_skill_version_invalid|proposal_registry_entry_not_found/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("proposalEntry rejects unsafe version path segments", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "satellite-version-traversal-"));
  try {
    const service = loadService(root);
    const paths = service._test.userPaths("u_version1");
    fs.mkdirSync(paths.proposalRegistry, { recursive: true });
    fs.writeFileSync(path.join(paths.proposalRegistry, "registry.json"), JSON.stringify({
      schema_version: 1,
      skills: { "safe-skill": { "../../outside": { package_path: paths.proposalRegistry } } },
      events: [],
    }), "utf8");
    const proposal = {
      registry_dir: paths.proposalRegistry,
      lifecycle: {
        skill_spec: { name: "safe-skill", version: "../../outside" },
        registry_version: "../../outside",
      },
    };

    assert.throws(() => service._test.proposalEntry(proposal, paths), /proposal_skill_version_invalid/);
    assert.equal(fs.existsSync(path.join(paths.runtimeRoot, "outside")), false);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("syncRegistry carries imported runtime baselines into the first durable Registry", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "satellite-registry-baseline-"));
  try {
    const service = loadService(root);
    const paths = service._test.userPaths("u_baseline1");
    const activeBaseline = path.join(paths.skillsRoot, "existing-skill");
    writeSkill(activeBaseline, "existing baseline");
    const baselineDigest = packageDigest(activeBaseline);
    const packagePath = path.join(paths.proposalRegistry, "packages", "new-skill", "0.1.0");
    const digest = writeValidPackage(packagePath, "new-skill", "0.1.0");
    fs.writeFileSync(path.join(paths.proposalRegistry, "registry.json"), JSON.stringify({
      schema_version: 1,
      skills: {
        "existing-skill": { "0.0.0-imported": {
          skill_name: "existing-skill",
          version: "0.0.0-imported",
          status: "active",
          package_path: activeBaseline,
          metadata: { imported: true, digest: baselineDigest },
        } },
        "new-skill": { "0.1.0": {
          skill_name: "new-skill",
          version: "0.1.0",
          status: "shadow",
          package_path: packagePath,
          metadata: { digest },
        } },
      },
      events: [],
    }), "utf8");
    const item = service._test.proposalEntry({
      registry_dir: paths.proposalRegistry,
      lifecycle: { skill_spec: { name: "new-skill" }, registry_version: "0.1.0" },
    }, paths);

    service._test.syncRegistry(item, paths);

    const durable = JSON.parse(fs.readFileSync(path.join(paths.durableRegistry, "registry.json"), "utf8"));
    assert.equal(durable.skills["existing-skill"]["0.0.0-imported"].status, "active");
    assert.equal(durable.skills["existing-skill"]["0.0.0-imported"].package_path, activeBaseline);
    assert.equal(durable.skills["new-skill"]["0.1.0"].status, "active");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("syncRegistry rejects a corrupt durable Registry without replacing it", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "satellite-corrupt-registry-"));
  try {
    const service = loadService(root);
    const paths = service._test.userPaths("u_corrupt1");
    const packagePath = path.join(paths.proposalRegistry, "packages", "safe-skill", "0.1.0");
    const digest = writeValidPackage(packagePath, "safe-skill", "0.1.0");
    fs.writeFileSync(path.join(paths.proposalRegistry, "registry.json"), JSON.stringify({
      schema_version: 1,
      skills: { "safe-skill": { "0.1.0": {
        skill_name: "safe-skill", version: "0.1.0", status: "shadow", package_path: packagePath, metadata: { digest },
      } } },
      events: [],
    }), "utf8");
    fs.mkdirSync(paths.durableRegistry, { recursive: true });
    const durableFile = path.join(paths.durableRegistry, "registry.json");
    fs.writeFileSync(durableFile, "{broken-json", "utf8");
    const item = service._test.proposalEntry({
      registry_dir: paths.proposalRegistry,
      lifecycle: { skill_spec: { name: "safe-skill" }, registry_version: "0.1.0" },
    }, paths);

    assert.throws(() => service._test.syncRegistry(item, paths), /durable_registry_json_invalid/);
    assert.equal(fs.readFileSync(durableFile, "utf8"), "{broken-json");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("cognition application de-duplicates text and restores prior documents", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "satellite-cognition-"));
  try {
    const service = loadService(root);
    const paths = service._test.userPaths("u_gggggggg");
    fs.mkdirSync(paths.selfCognitionDir, { recursive: true });
    const userFile = path.join(paths.selfCognitionDir, "USER.md");
    fs.writeFileSync(userFile, "# USER\n\n- Likes tea.\n", "utf8");
    const proposal = { lifecycle: { cognition_proposal: { proposals: [
      { target_document: "USER", proposed_text: "- Likes tea." },
      { target_document: "USER", proposed_text: "- Prefers quiet mornings." },
    ] } } };

    const transaction = service._test.applyCognition(proposal, paths);
    const changed = fs.readFileSync(userFile, "utf8");
    assert.equal((changed.match(/Likes tea\./g) || []).length, 1);
    assert.match(changed, /Prefers quiet mornings\./);
    service._test.rollbackCognition(transaction);
    assert.equal(fs.readFileSync(userFile, "utf8"), "# USER\n\n- Likes tea.\n");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("cognition-only proposals do not require a Registry package", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "satellite-cognition-only-"));
  try {
    const service = loadService(root);
    const paths = service._test.userPaths("u_hhhhhhhh");
    const proposal = {
      registry_dir: paths.proposalRegistry,
      lifecycle: { cognition_proposal: { proposals: [{ target_document: "USER", proposed_text: "Keeps notes." }] } },
    };
    assert.equal(service._test.proposalEntry(proposal, paths), null);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("applyProposal rolls back Registry, runtime Skill, and cognition on failure", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "satellite-apply-rollback-"));
  const originalRename = fs.renameSync;
  try {
    const service = loadService(root);
    const userId = "u_iiiiiiii";
    const paths = service._test.userPaths(userId);
    const packagePath = path.join(paths.proposalRegistry, "packages", "demo", "0.2.0");
    const digest = writeValidPackage(packagePath, "demo", "0.2.0", "new");
    fs.writeFileSync(path.join(paths.proposalRegistry, "registry.json"), JSON.stringify({
      schema_version: 1,
      skills: { demo: { "0.2.0": {
        skill_name: "demo", version: "0.2.0", status: "shadow", package_path: packagePath, metadata: { digest },
      } } },
      events: [],
    }), "utf8");
    const activeSkill = path.join(paths.skillsRoot, "demo");
    writeSkill(activeSkill, "old");
    fs.mkdirSync(paths.selfCognitionDir, { recursive: true });
    const userFile = path.join(paths.selfCognitionDir, "USER.md");
    fs.writeFileSync(userFile, "# USER\n\n- Existing.\n", "utf8");
    fs.writeFileSync(paths.proposalRecord, JSON.stringify({
      status: "proposal_ready",
      run_id: "rollback-run",
      registry_dir: paths.proposalRegistry,
      lifecycle: {
        skill_spec: { name: "demo", version: "0.2.0" },
        registry_version: "0.2.0",
        cognition_proposal: { proposals: [{ target_document: "USER", proposed_text: "New preference." }] },
      },
    }), "utf8");

    fs.renameSync = (source, target) => {
      if (target === userFile) throw new Error("simulated_cognition_write_failure");
      return originalRename(source, target);
    };
    await assert.rejects(service.applyProposal(userId, "rollback-run"), /simulated_cognition_write_failure/);
    fs.renameSync = originalRename;

    assert.equal(fs.readFileSync(path.join(activeSkill, "SKILL.md"), "utf8"), "old");
    assert.equal(fs.readFileSync(userFile, "utf8"), "# USER\n\n- Existing.\n");
    assert.equal(fs.existsSync(paths.durableRegistry), false);
    assert.equal(service.getProposal(userId).status, "proposal_ready");
  } finally {
    fs.renameSync = originalRename;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("applyProposal rolls back all formal state when relink fails", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "satellite-relink-rollback-"));
  try {
    const service = loadService(root);
    const userId = "u_jjjjjjjj";
    const paths = service._test.userPaths(userId);
    const packagePath = path.join(paths.proposalRegistry, "packages", "relink-demo", "0.3.0");
    const digest = writeValidPackage(packagePath, "relink-demo", "0.3.0", "new");
    fs.writeFileSync(path.join(paths.proposalRegistry, "registry.json"), JSON.stringify({
      schema_version: 1,
      skills: { "relink-demo": { "0.3.0": {
        skill_name: "relink-demo", version: "0.3.0", status: "shadow", package_path: packagePath, metadata: { digest },
      } } },
      events: [],
    }), "utf8");
    const activeSkill = path.join(paths.skillsRoot, "relink-demo");
    writeSkill(activeSkill, "old");
    fs.mkdirSync(path.dirname(paths.proposalRecord), { recursive: true });
    fs.writeFileSync(paths.proposalRecord, JSON.stringify({
      status: "proposal_ready",
      run_id: "relink-run",
      registry_dir: paths.proposalRegistry,
      lifecycle: { skill_spec: { name: "relink-demo", version: "0.3.0" }, registry_version: "0.3.0" },
    }), "utf8");
    const relinkRoots = [];
    service._test.setRelinkAgentSkills(async (roots) => {
      relinkRoots.push(roots);
      return relinkRoots.length === 1
        ? { ok: false, stdout: "", stderr: "simulated relink failure" }
        : { ok: true, stdout: "restored links", stderr: "" };
    });

    await assert.rejects(service.applyProposal(userId, "relink-run"), /skill_relink_failed/);

    assert.equal(fs.readFileSync(path.join(activeSkill, "SKILL.md"), "utf8"), "old");
    assert.equal(fs.existsSync(paths.durableRegistry), false);
    assert.equal(service.getProposal(userId).status, "proposal_ready");
    assert.deepEqual(relinkRoots, [[paths.skillsRoot], [paths.skillsRoot]]);
  } finally {
    try { loadService(root)._test.resetRelinkAgentSkills(); } catch (error) {}
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("relink treats per-agent link errors as process failure", () => {
  const source = fs.readFileSync(require.resolve("./satelliteService"), "utf8");
  assert.match(source, /if result\.errors:/);
  assert.match(source, /raise SystemExit\(1\)/);
});
