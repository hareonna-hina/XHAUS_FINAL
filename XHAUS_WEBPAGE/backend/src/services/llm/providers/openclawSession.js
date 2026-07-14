function applyModelSelection(options, selection) {
  if (!selection) {
    return { ...options };
  }
  return {
    ...options,
    providerModel: selection.gatewayModelRef,
    selectedModel: selection.id,
  };
}

module.exports = {
  applyModelSelection,
};
