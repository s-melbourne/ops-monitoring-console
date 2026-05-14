const fs = require("fs");
const path = require("path");

const samplesDir = path.resolve(__dirname, "..", "samples");
const hostsPath = path.join(samplesDir, "hosts.json");
const itemsPath = path.join(samplesDir, "camera_items.json");

if (!fs.existsSync(hostsPath) || !fs.existsSync(itemsPath)) {
  console.error("Required sample files missing");
  process.exit(1);
}

const hostsRaw = fs.readFileSync(hostsPath, "utf8");
const hostsData = JSON.parse(hostsRaw);
const hosts = Array.isArray(hostsData)
  ? hostsData
  : hostsData.value || hostsData;

const items = JSON.parse(fs.readFileSync(itemsPath, "utf8"));

const hostMap = Object.fromEntries(
  hosts.map((h) => [String(h.hostid), h.name || h.host || null]),
);

const out = items.map((it) => ({
  hostid: it.hostid,
  hostName: hostMap[it.hostid] || null,
  key: it.key,
  lastvalueHuman: it.lastvalueHuman,
  lastclockHuman: it.lastclockHuman,
}));

fs.writeFileSync(
  path.join(samplesDir, "camera_uptime_summary.json"),
  JSON.stringify(out, null, 2),
  "utf8",
);
console.log("WROTE", path.join(samplesDir, "camera_uptime_summary.json"));
