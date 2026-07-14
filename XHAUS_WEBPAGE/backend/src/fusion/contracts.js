const EVENT_TYPES = Object.freeze({
  TEXT: "text",
  FUSION_PATCH: "fusion.patch",
  FUSION_OPEN: "fusion.open",
  FUSION_CLOSE: "fusion.close",
  FUSION_ACTION: "fusion.action",
});

const NODE_TYPES = Object.freeze([
  "overview",
  "navigation",
  "location",
  "price_compare",
  "reservation",
  "queue",
  "schedule",
  "confirmation",
  "progress",
  "risk",
  "result",
  "generic",
]);

const NODE_STATUSES = Object.freeze([
  "draft",
  "planning",
  "loading",
  "ready",
  "waiting_confirmation",
  "executing",
  "completed",
  "failed",
  "skipped",
]);

const ARTIFACT_STATUSES = Object.freeze([
  "draft",
  "planning",
  "ready",
  "waiting_confirmation",
  "executing",
  "completed",
  "failed",
  "closed",
]);

const RELATION_TYPES = Object.freeze([
  "then",
  "depends_on",
  "parallel",
  "alternative",
  "compare",
  "confirm_before",
  "data_source",
  "fallback",
]);

const PORTS = Object.freeze(["in", "out", "aux"]);

const PATCH_OPERATIONS = Object.freeze([
  "upsert_node",
  "patch_node_data",
  "remove_node",
  "upsert_edge",
  "remove_edge",
  "set_artifact_status",
  "set_active_node",
]);

const ACTION_TYPES = Object.freeze([
  "reservation",
  "phone_call",
  "message",
  "queue",
  "schedule_update",
  "ride_hailing",
  "open_link",
  "generic",
]);

const ACTION_STATUSES = Object.freeze([
  "waiting_confirmation",
  "executing",
  "completed",
  "failed",
  "cancelled",
]);

const DEFAULT_PORTS = Object.freeze({
  in: "Input",
  out: "Next",
  aux: "Context",
});

function isoNow() {
  return new Date().toISOString();
}

module.exports = {
  ACTION_STATUSES,
  ACTION_TYPES,
  ARTIFACT_STATUSES,
  DEFAULT_PORTS,
  EVENT_TYPES,
  NODE_STATUSES,
  NODE_TYPES,
  PATCH_OPERATIONS,
  PORTS,
  RELATION_TYPES,
  isoNow,
};
