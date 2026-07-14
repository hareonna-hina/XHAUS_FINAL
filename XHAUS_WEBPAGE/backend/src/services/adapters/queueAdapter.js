async function fetchQueue(request = {}) {
  return {
    ok: false,
    provider: "queue-service",
    source: "unavailable",
    updated_at: new Date().toISOString(),
    data: {
      queue_status: "待接入真实排队服务",
      wait_time: "",
      queue_code: request.queue_code || "",
    },
    error: "queue_service_not_configured",
  };
}

module.exports = {
  fetchQueue,
};
