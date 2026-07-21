const { envList } = require("../envList");

const API_BASE_OVERRIDE_KEY = "xhaus_api_base";
const IDENTITY_KEY = "xhaus_identity";

function normalizeApiBase(base) {
  return String(base || "").trim().replace(/\/+$/, "");
}

function getApiBase() {
  try {
    const stored = wx.getStorageSync(API_BASE_OVERRIDE_KEY);
    if (stored) {
      return normalizeApiBase(stored);
    }
  } catch (err) {
    // Fall back to env config.
  }

  let envVersion = "develop";
  try {
    const accountInfo = wx.getAccountInfoSync && wx.getAccountInfoSync();
    if (accountInfo && accountInfo.miniProgram && accountInfo.miniProgram.envVersion) {
      envVersion = accountInfo.miniProgram.envVersion;
    }
  } catch (err) {
    // Use develop.
  }

  const matched = envList.find((item) => item.envVersion === envVersion);
  const develop = envList.find((item) => item.envVersion === "develop");
  return normalizeApiBase((matched && matched.apiBase) || (develop && develop.apiBase) || "http://127.0.0.1:3001");
}

function request({ url, method = "GET", data, headers }) {
  return new Promise((resolve, reject) => {
    let identity = null;
    try {
      identity = wx.getStorageSync(IDENTITY_KEY);
    } catch (err) {
      identity = null;
    }
    const mergedHeaders = Object.assign({ "Content-Type": "application/json" }, headers || {});
    if (identity && identity.user_id) {
      mergedHeaders["x-user-id"] = identity.user_id;
    }
    if (identity && identity.bind_code) {
      mergedHeaders["x-bind-code"] = identity.bind_code;
    }
    wx.request({
      url: `${getApiBase()}${url}`,
      method,
      data,
      header: mergedHeaders,
      success(res) {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(res.data);
          return;
        }
        reject(res.data || { message: "request_failed" });
      },
      fail(err) {
        reject(err);
      },
    });
  });
}

function saveIdentity(identity) {
  wx.setStorageSync(IDENTITY_KEY, {
    user_id: identity.user_id,
    bind_code: identity.bind_code || "",
  });
}

function getIdentity() {
  try {
    return wx.getStorageSync(IDENTITY_KEY) || null;
  } catch (err) {
    return null;
  }
}

function ensureIdentity() {
  const cached = getIdentity();
  if (cached && cached.user_id) {
    return Promise.resolve(cached);
  }
  return request({
    url: "/api/identity/create",
    method: "POST",
    data: {},
  }).then((response) => {
    const identity = (response && response.data) || {};
    saveIdentity(identity);
    return identity;
  });
}

function restoreIdentity(bindCode) {
  return request({
    url: "/api/identity/restore",
    method: "POST",
    data: { bind_code: bindCode },
  }).then((response) => {
    const identity = (response && response.data) || {};
    saveIdentity(identity);
    return identity;
  });
}

module.exports = {
  ensureIdentity,
  getApiBase,
  getIdentity,
  normalizeApiBase,
  request,
  restoreIdentity,
};
