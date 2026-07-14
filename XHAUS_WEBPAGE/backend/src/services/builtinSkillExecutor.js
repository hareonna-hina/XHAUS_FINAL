const xhausToolRegistry = require("./xhausTools/registry");

module.exports = {
  listTools: xhausToolRegistry.listTools,
  maybeExecute: xhausToolRegistry.maybeExecute,
};
