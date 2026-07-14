const { isoNow } = require("../fusion/contracts");
const workspaceService = require("./fusionWorkspaceService");

function stringifyValue(value) {
  if (value === null || value === undefined || value === "") {
    return "";
  }
  if (Array.isArray(value)) {
    return value
      .map((item) => (typeof item === "object" ? JSON.stringify(item) : String(item)))
      .slice(0, 5)
      .join("; ");
  }
  if (typeof value === "object") {
    return Object.entries(value)
      .slice(0, 6)
      .map(([key, item]) => `${key}: ${stringifyValue(item)}`)
      .join("; ");
  }
  return String(value);
}

function summarizeArtifact(artifact) {
  if (!artifact) {
    return "# App Fusion Context\n\nNo active Fusion artifact.\n";
  }
  const lines = [
    "# App Fusion Context",
    "",
    `Updated: ${isoNow()}`,
    `Artifact: ${artifact.title || artifact.artifact_id}`,
    `Status: ${artifact.status || "planning"}`,
    `Revision: ${artifact.revision || 0}`,
    "",
    "## Nodes",
  ];
  for (const node of (artifact.nodes || []).slice(0, 12)) {
    const dataText = stringifyValue(node.data).slice(0, 360);
    lines.push(`- ${node.id} [${node.type}/${node.status || "ready"}]: ${node.title || ""}${dataText ? ` | ${dataText}` : ""}`);
  }
  if (artifact.edges && artifact.edges.length) {
    lines.push("", "## Relations");
    for (const edge of artifact.edges.slice(0, 12)) {
      lines.push(`- ${edge.from?.node || ""}.${edge.from?.port || "out"} -> ${edge.to?.node || ""}.${edge.to?.port || "in"} (${edge.relation || "then"})`);
    }
  }
  lines.push("");
  return `${lines.join("\n")}\n`;
}

async function loadActiveContext(context = {}) {
  try {
    const workspace = await workspaceService.ensureWorkspace(context);
    return workspaceService.readActiveContext(workspace);
  } catch (err) {
    return "";
  }
}

async function saveActiveContext(context = {}, artifact) {
  const workspace = await workspaceService.ensureWorkspace(context);
  const summary = summarizeArtifact(artifact);
  await workspaceService.writeActiveContext(workspace, summary);
  return summary;
}

module.exports = {
  loadActiveContext,
  saveActiveContext,
  summarizeArtifact,
};
