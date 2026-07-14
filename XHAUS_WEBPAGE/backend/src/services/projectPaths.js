const fs = require("fs");
const path = require("path");

const WORKSPACE_MARKERS = [
  { relativePath: path.join("XHAUS", "main.py"), type: "file" },
  { relativePath: path.join("Satellite", "SKILL.md"), type: "file" },
  { relativePath: path.join("Sand_box", "skills"), type: "directory" },
];

function findProjectRoot(startDir = __dirname, explicitRoot) {
  if (explicitRoot) {
    return path.resolve(explicitRoot);
  }

  let current = path.resolve(startDir);
  while (true) {
    if (fs.existsSync(path.join(current, "backend", "package.json"))) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }

  return path.resolve(startDir, "..", "..", "..");
}

function isWorkspaceRoot(candidate) {
  return WORKSPACE_MARKERS.every(({ relativePath, type }) => {
    try {
      const stat = fs.statSync(path.join(candidate, relativePath));
      return type === "file" ? stat.isFile() : stat.isDirectory();
    } catch (error) {
      return false;
    }
  });
}

function findWorkspaceRoot(startDir, explicitRoot) {
  const start = path.resolve(startDir || __dirname);
  if (explicitRoot) {
    const candidate = path.resolve(explicitRoot);
    if (isWorkspaceRoot(candidate)) {
      return candidate;
    }
    throw new Error(
      `Invalid XHUAS workspace root "${candidate}". Expected XHAUS/main.py, ` +
        "Satellite/SKILL.md, and Sand_box/skills. Set XHUAS_WORKSPACE_ROOT " +
        "to a valid workspace, or configure XHAUS_ROOT, SATELLITE_ROOT, and SANDBOX_ROOT.",
    );
  }

  let current = start;
  while (true) {
    if (isWorkspaceRoot(current)) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }

  throw new Error(
    `Unable to find an XHUAS workspace from "${start}". Expected XHAUS/main.py, ` +
      "Satellite/SKILL.md, and Sand_box/skills. Set XHUAS_WORKSPACE_ROOT " +
      "or configure XHAUS_ROOT, SATELLITE_ROOT, and SANDBOX_ROOT.",
  );
}

const PROJECT_ROOT = findProjectRoot(
  __dirname,
  process.env.XHUAS_PROJECT_ROOT || process.env.XHAUS_PROJECT_ROOT,
);
const BACKEND_ROOT = path.join(PROJECT_ROOT, "backend");
const hasAllComponentRootOverrides =
  process.env.XHAUS_ROOT && process.env.SATELLITE_ROOT && process.env.SANDBOX_ROOT;
const WORKSPACE_ROOT =
  hasAllComponentRootOverrides && !process.env.XHUAS_WORKSPACE_ROOT
    ? null
    : findWorkspaceRoot(path.dirname(PROJECT_ROOT), process.env.XHUAS_WORKSPACE_ROOT);
const XHAUS_ROOT = process.env.XHAUS_ROOT
  ? path.resolve(process.env.XHAUS_ROOT)
  : path.join(WORKSPACE_ROOT, "XHAUS");
const SATELLITE_ROOT = process.env.SATELLITE_ROOT
  ? path.resolve(process.env.SATELLITE_ROOT)
  : path.join(WORKSPACE_ROOT, "Satellite");

const SANDBOX_ROOT = process.env.SANDBOX_ROOT
  ? path.resolve(process.env.SANDBOX_ROOT)
  : path.join(WORKSPACE_ROOT, "Sand_box");
const SANDBOX_SKILLS_ROOT = process.env.SANDBOX_SKILLS_ROOT
  ? path.resolve(process.env.SANDBOX_SKILLS_ROOT)
  : path.join(SANDBOX_ROOT, "skills");

module.exports = {
  findProjectRoot,
  findWorkspaceRoot,
  PROJECT_ROOT,
  BACKEND_ROOT,
  WORKSPACE_ROOT,
  XHAUS_ROOT,
  SATELLITE_ROOT,
  SANDBOX_ROOT,
  SANDBOX_SKILLS_ROOT,
};
