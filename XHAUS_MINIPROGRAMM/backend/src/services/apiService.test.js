const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

const API_MODULE = path.resolve(__dirname, "../../../miniprogram/services/apiService.js");

test("mini program requests send both user id and bind code identity headers", async () => {
  let captured = null;
  global.wx = {
    getStorageSync(key) {
      if (key === "xhaus_identity") return { user_id: "u_12345678", bind_code: "ABC234" };
      return "";
    },
    getAccountInfoSync() {
      return { miniProgram: { envVersion: "develop" } };
    },
    request(options) {
      captured = options;
      options.success({ statusCode: 200, data: { code: 0 } });
    },
  };
  delete require.cache[require.resolve(API_MODULE)];
  const api = require(API_MODULE);

  await api.request({ url: "/api/xhaus/satellite/proposal" });

  assert.equal(captured.header["x-user-id"], "u_12345678");
  assert.equal(captured.header["x-bind-code"], "ABC234");
  assert.match(captured.url, /:3001\/api\/xhaus\/satellite\/proposal$/);
  delete global.wx;
});
