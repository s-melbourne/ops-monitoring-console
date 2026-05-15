const path = require("path");
const express = require("express");
const axios = require("axios");

const app = express();
const UI_PORT = Number(process.env.UI_PORT || 8080);
const API_BASE_URL = process.env.API_BASE_URL || "http://127.0.0.1:3001";
const STATIC_ROOT = path.resolve(__dirname, "..", "client", "build");

app.use(express.json({ limit: "2mb" }));

app.use("/api", async (req, res) => {
  try {
    const targetUrl = `${API_BASE_URL}${req.originalUrl}`;
    const upstream = await axios({
      url: targetUrl,
      method: req.method,
      params: req.query,
      data: ["GET", "HEAD"].includes(req.method) ? undefined : req.body,
      timeout: 30000,
      validateStatus: () => true,
    });

    res.status(upstream.status);
    if (typeof upstream.data === "object" && upstream.data !== null) {
      return res.json(upstream.data);
    }

    return res.send(upstream.data ?? "");
  } catch (error) {
    return res.status(502).json({
      error: "API proxy failed",
      detail: error.message,
    });
  }
});

app.use(express.static(STATIC_ROOT));

app.get("*", (req, res) => {
  res.sendFile(path.join(STATIC_ROOT, "index.html"));
});

app.listen(UI_PORT, "0.0.0.0", () => {
  if (process.env.NODE_ENV !== "production") {
    console.log(`UI gateway listening on port ${UI_PORT}`);
    console.log(`Proxying /api to ${API_BASE_URL}`);
  }
});
