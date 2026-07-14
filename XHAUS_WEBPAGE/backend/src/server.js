const express = require("express");
const path = require("path");
const { PORT } = require("./config/env");
const loginRoutes = require("./routes/login");
const identityRoutes = require("./routes/identity");
const chatRoutes = require("./routes/chat");
const fusionRoutes = require("./routes/fusion");
const sessionRoutes = require("./routes/session");
const statusRoutes = require("./routes/status");
const xhausRoutes = require("./routes/xhaus");
const sandboxRoutes = require("./routes/sandbox");
const guiRoutes = require("./routes/gui");
const satelliteService = require("./services/satelliteService");
const { validateModelConfiguration } = require("./services/llm/modelRegistry");

const app = express();
const modelConfiguration = validateModelConfiguration();
console.log("model_registry_ready", {
  default_model: modelConfiguration.defaultModelId,
  available_models: modelConfiguration.available,
  disabled_models: modelConfiguration.disabled.map((item) => item.id),
});

app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization, x-user-id, x-session-id, x-user-code, x-bind-code, x-requested-with",
  );
  res.setHeader("Access-Control-Max-Age", "86400");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  return next();
});

app.use(express.json({ limit: "2mb" }));
app.use(express.static(path.join(__dirname, "..", "public")));
app.use(
  "/assets",
  express.static(path.join(__dirname, "..", "..", "miniprogram", "images"))
);
app.use((req, res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.url}`);
  next();
});

app.get("/health", (req, res) => {
  res.json({ status: "ok" });
});

app.use("/api", loginRoutes);
app.use("/api", identityRoutes);
app.use("/api", chatRoutes);
app.use("/api", fusionRoutes);
app.use("/api", sessionRoutes);
app.use("/api", statusRoutes);
app.use("/api", xhausRoutes);
app.use("/api", sandboxRoutes);
app.use("/api", guiRoutes);

app.use((err, req, res, next) => {
  console.error("server_error", err);
  res.status(500).json({
    code: 50000,
    message: "internal_server_error",
    data: null,
  });
});

const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`server_listening_on_${PORT}`);
  satelliteService.startScheduler();
});

module.exports = {
  app,
  server,
};
