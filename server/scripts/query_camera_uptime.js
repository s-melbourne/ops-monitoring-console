require("dotenv").config();
const fs = require("fs");
const path = require("path");
const zabbix = require("../zabbixClient");

(async () => {
  try {
    const samplesPath = path.resolve(__dirname, "..", "samples", "hosts.json");
    if (!fs.existsSync(samplesPath)) {
      console.error("samples/hosts.json not found");
      process.exit(2);
    }

    const raw = fs.readFileSync(samplesPath, "utf8");
    const data = JSON.parse(raw);
    const hosts = Array.isArray(data) ? data : data.value || data;

    const cameras = hosts.filter((h) => {
      const g = Array.isArray(h.groups)
        ? h.groups
        : Array.isArray(h.hostgroups)
          ? h.hostgroups
          : [];
      return g.some((x) => String(x.name).trim() === "CCTV NVR");
    });

    if (!cameras.length) {
      console.error("No camera hosts found in samples");
      process.exit(1);
    }

    const hostIds = cameras.map((h) => String(h.hostid)).filter(Boolean);
    console.log("Found camera host IDs:", hostIds.join(", "));

    // Query Zabbix for system.uptime items for these hosts
    let items = await zabbix.call("item.get", {
      hostids: hostIds,
      search: { key_: "system.uptime" },
      output: ["hostid", "lastvalue", "lastclock", "key_", "name"],
      limit: 1000,
    });

    if (!items || items.length === 0) {
      console.log(
        'No items for key "system.uptime"; trying a generic "uptime" search in keys',
      );
      items = await zabbix.call("item.get", {
        hostids: hostIds,
        search: { key_: "uptime" },
        output: ["hostid", "lastvalue", "lastclock", "key_", "name"],
        limit: 1000,
      });
    }

    if (!items || items.length === 0) {
      console.log(
        "No uptime-like items found; listing a sample of item keys for these hosts",
      );
      items = await zabbix.call("item.get", {
        hostids: hostIds,
        output: ["hostid", "itemid", "name", "key_"],
        limit: 200,
      });
    }

    console.log(JSON.stringify(items || [], null, 2));
  } catch (err) {
    console.error("Error:", err && err.message ? err.message : err);
    process.exit(3);
  }
})();
