const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const REQUIRED_FILES = [
  "SKILL.md",
  "manifest.json",
  "executor.py",
  "tests/eval_cases.json",
  "tests/test_executor.py",
  "CHANGELOG.md",
];
const REQUIRED_MANIFEST_FIELDS = [
  "description",
  "triggers",
  "permissions",
  "dependencies",
  "inputs",
  "outputs",
  "generated_from_spec",
  "generated_at",
  "forge_adapter",
];

function invalid(message) {
  const error = new Error(message);
  error.code = "invalid_proposal";
  return error;
}

function safeSkillName(value) {
  const name = String(value || "").trim();
  return /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(name) ? name : "";
}

function safeSkillVersion(value) {
  const version = String(value || "").trim();
  return /^[A-Za-z0-9](?:[A-Za-z0-9._+-]{0,126}[A-Za-z0-9])?$/.test(version) ? version : "";
}

function contained(root, target) {
  const base = path.resolve(root);
  const resolved = path.resolve(String(target || ""));
  return resolved === base || resolved.startsWith(base + path.sep);
}

function packageFiles(root) {
  const files = [];
  function visit(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const item = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) throw invalid(`proposal_package_symlink_forbidden: ${item}`);
      if (entry.isDirectory()) visit(item);
      else if (entry.isFile()) files.push(item);
    }
  }
  visit(root);
  return files.sort((left, right) => (
    path.relative(root, left).split(path.sep).join("/").localeCompare(
      path.relative(root, right).split(path.sep).join("/"),
    )
  ));
}

function packageDigest(root) {
  const digest = crypto.createHash("sha256");
  for (const file of packageFiles(root)) {
    digest.update(path.relative(root, file).split(path.sep).join("/"), "utf8");
    digest.update(Buffer.from([0]));
    digest.update(fs.readFileSync(file));
    digest.update(Buffer.from([0]));
  }
  return digest.digest("hex");
}

function readJsonStrict(file, label) {
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    throw invalid(`${label}_json_invalid: ${error.message}`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw invalid(`${label}_shape_invalid`);
  }
  return parsed;
}

function validateRegistryPackage({ registryRoot, skillName, version, entry }) {
  const name = safeSkillName(skillName);
  const normalizedVersion = safeSkillVersion(version);
  if (!name || !normalizedVersion || !entry || typeof entry !== "object") {
    throw invalid("proposal_registry_entry_invalid");
  }
  if (entry.skill_name && entry.skill_name !== name) throw invalid("proposal_registry_skill_name_mismatch");
  if (entry.version && String(entry.version) !== normalizedVersion) throw invalid("proposal_registry_version_mismatch");

  const root = fs.realpathSync(path.resolve(registryRoot));
  const declaredPath = path.resolve(String(entry.package_path || ""));
  if (!contained(root, declaredPath) || !fs.existsSync(declaredPath)) {
    throw invalid(`proposal_package_path_invalid: ${name}@${normalizedVersion}`);
  }
  const packagePath = fs.realpathSync(declaredPath);
  if (!contained(root, packagePath) || !fs.statSync(packagePath).isDirectory()) {
    throw invalid(`proposal_package_path_invalid: ${name}@${normalizedVersion}`);
  }
  for (const relative of REQUIRED_FILES) {
    const file = path.join(packagePath, relative);
    if (!contained(packagePath, file) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      throw invalid(`proposal_package_missing_file: ${relative}`);
    }
  }
  const manifest = readJsonStrict(path.join(packagePath, "manifest.json"), "proposal_manifest");
  if (manifest.name !== name || String(manifest.version || "") !== normalizedVersion || manifest.entrypoint !== "executor.py") {
    throw invalid(`proposal_manifest_identity_mismatch: ${name}@${normalizedVersion}`);
  }
  for (const field of REQUIRED_MANIFEST_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(manifest, field)) {
      throw invalid(`proposal_manifest_missing_field: ${field}`);
    }
  }
  let evalCases;
  try {
    evalCases = JSON.parse(fs.readFileSync(path.join(packagePath, "tests", "eval_cases.json"), "utf8"));
  } catch (error) {
    throw invalid(`proposal_eval_cases_invalid: ${error.message}`);
  }
  if (!Array.isArray(evalCases)) throw invalid("proposal_eval_cases_shape_invalid");

  const expectedDigest = String(entry.metadata && entry.metadata.digest || "").toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(expectedDigest)) throw invalid("proposal_package_digest_missing");
  const actualDigest = packageDigest(packagePath);
  if (actualDigest !== expectedDigest) throw invalid("proposal_package_digest_mismatch");
  return { name, version: normalizedVersion, entry, packagePath, digest: actualDigest, manifest };
}

module.exports = {
  REQUIRED_FILES,
  packageDigest,
  readJsonStrict,
  safeSkillName,
  safeSkillVersion,
  validateRegistryPackage,
};
