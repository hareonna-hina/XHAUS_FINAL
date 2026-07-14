function parseReservationInput(request = {}) {
  const text = String(request.text || request.message || "");
  const peopleMatch = text.match(/(\d+)\s*(?:人|位|个人)/);
  const timeMatch = text.match(/(今天|明天|后天|周[一二三四五六日天]|星期[一二三四五六日天])?[^，。,.\n]*(\d{1,2})\s*[点:：]\s*(\d{0,2})?/);
  return {
    people: peopleMatch ? `${peopleMatch[1]}` : request.people || "",
    time: timeMatch ? timeMatch[0].trim() : request.time || "",
  };
}

async function fetchReservation(request = {}) {
  const parsed = parseReservationInput(request);
  return {
    ok: false,
    provider: "reservation-service",
    source: "unavailable",
    updated_at: new Date().toISOString(),
    data: {
      people: parsed.people || "待确认",
      time: parsed.time || "待确认",
      availability: "待接入真实预约服务",
    },
    error: "reservation_service_not_configured",
  };
}

module.exports = {
  fetchReservation,
};
