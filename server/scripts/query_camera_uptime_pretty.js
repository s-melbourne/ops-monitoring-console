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

    // Broad search for uptime-like keys
    let items = await zabbix.call("item.get", {
      hostids: hostIds,
      search: { key_: "uptime" },
      output: ["hostid", "itemid", "key_", "name", "lastvalue", "lastclock"],
      limit: 2000,
    });

    if (!items || items.length === 0) {
      items = await zabbix.call("item.get", {
        hostids: hostIds,
        output: ["hostid", "itemid", "key_", "name", "lastvalue", "lastclock"],
        limit: 2000,
      });
    }

    const out = (items || []).map((it) => {
      const lastvalueNum = Number(it.lastvalue);
      let secs = null;
      if (!isNaN(lastvalueNum)) {
        if (/sys.?up/i.test(it.key_ || "")) {
          // sysUpTime commonly reported in hundredths of seconds
          secs = Math.floor(lastvalueNum / 100);
        } else {
          secs = Math.floor(lastvalueNum);
        }
      }

      let lastvalueHuman = null;
      if (secs !== null) {
        const days = Math.floor(secs / 86400);
        const hrs = Math.floor((secs % 86400) / 3600);
        const mins = Math.floor((secs % 3600) / 60);
        const s = secs % 60;
        lastvalueHuman = `${days}d ${hrs}h ${mins}m ${s}s`;
      }

      return {
        hostid: it.hostid,
        itemid: it.itemid,
        key: it.key_,
        name: it.name,
        lastvalue: it.lastvalue,
        lastvalueHuman,
        lastclock: it.lastclock,
        lastclockHuman: it.lastclock
          ? new Date(Number(it.lastclock) * 1000).toISOString()
          : null,
      };
    });

    const outPath = path.resolve(
      __dirname,
      "..",
      "samples",
      "camera_items.json",
    );
    fs.writeFileSync(outPath, JSON.stringify(out, null, 2), "utf8");
    console.log("WROTE", outPath);
  } catch (e) {
    console.error("Error:", e && e.message ? e.message : e);
    process.exit(3);
  }
})();
