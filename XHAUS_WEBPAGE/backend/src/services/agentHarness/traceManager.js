const crypto = require("crypto");

function createTraceId(prefix = "run") {
  return `${prefix}_${crypto.randomUUID()}`;
}

module.exports = {
  createTraceId,
};
