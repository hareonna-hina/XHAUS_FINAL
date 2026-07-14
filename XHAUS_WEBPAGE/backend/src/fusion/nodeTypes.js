const { NODE_TYPES } = require("./contracts");

const NODE_TYPE_META = Object.freeze({
  overview: { theme: "orange", label: "Overview" },
  navigation: { theme: "blue", label: "Navigation" },
  location: { theme: "green", label: "Location" },
  price_compare: { theme: "green", label: "Price Compare" },
  reservation: { theme: "violet", label: "Reservation" },
  queue: { theme: "violet", label: "Queue" },
  schedule: { theme: "orange", label: "Schedule" },
  confirmation: { theme: "violet", label: "Confirmation" },
  progress: { theme: "blue", label: "Progress" },
  risk: { theme: "orange", label: "Risk" },
  result: { theme: "green", label: "Result" },
  generic: { theme: "blue", label: "Generic" },
});

function nodeMeta(type) {
  return NODE_TYPE_META[NODE_TYPES.includes(type) ? type : "generic"];
}

module.exports = {
  NODE_TYPE_META,
  nodeMeta,
};
