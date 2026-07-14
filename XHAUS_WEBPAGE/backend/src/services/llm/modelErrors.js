function readableModelError(err, selection) {
  const detail = err && err.message ? err.message : String(err || "");
  const modelName = selection ? selection.displayName : "所选模型";
  if (/abort|timed?\s*out|timeout|请求超时/i.test(detail)) {
    return `${modelName} 响应超时，请稍后重试或切换模型。`;
  }
  if (/429|rate.?limit|too many requests|频率|限流/i.test(detail)) {
    return `${modelName} 当前请求较多，请稍后重试或切换模型。`;
  }
  if (/insufficient|quota|balance|credit|余额|额度|资源包/i.test(detail)) {
    return `${modelName} 的额度或余额不足，请联系管理员或切换模型。`;
  }
  if (/401|403|unauthori|forbidden|api.?key|鉴权|认证/i.test(detail)) {
    return `${modelName} 的服务鉴权失败，请联系管理员检查 API Key。`;
  }
  if (/model not allowed|unknown model|not found|unavailable|暂不可用/i.test(detail)) {
    return `${modelName} 暂时不可用，请切换其他模型。`;
  }
  if (/unexpected|invalid.*response|异常格式|json/i.test(detail)) {
    return `${modelName} 返回了无法识别的响应，请稍后重试。`;
  }
  return "模型服务连接失败，请稍后重试或切换模型。";
}

module.exports = { readableModelError };
