require("dotenv").config();
const express = require("express");
const cors = require("cors");
const axios = require("axios");
const crypto = require("crypto");
const zabbix = require("./zabbixClient");

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.json());

// Lightweight in-memory session store for single-admin dashboard access.
const AUTH_COOKIE_NAME = "emc_sid";
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const sessions = new Map();

function parseCookies(req) {
  const header = req.headers?.cookie;
  if (!header) return {};
  return header
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean)
    .reduce((acc, part) => {
      const idx = part.indexOf("=");
      if (idx < 0) return acc;
      const key = part.slice(0, idx);
      const value = decodeURIComponent(part.slice(idx + 1));
      acc[key] = value;
      return acc;
    }, {});
}

function buildCookie(name, value, maxAgeMs = SESSION_TTL_MS) {
  const attrs = [
    `${name}=${encodeURIComponent(value)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${Math.floor(maxAgeMs / 1000)}`,
  ];

  if (process.env.NODE_ENV === "production") attrs.push("Secure");
  return attrs.join("; ");
}

function clearCookie(name) {
  return `${name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

function getSession(req) {
  const cookies = parseCookies(req);
  const sid = cookies[AUTH_COOKIE_NAME];
  if (!sid) return null;

  const session = sessions.get(sid);
  if (!session) return null;

  const isExpired = Date.now() - session.lastSeenAt > SESSION_TTL_MS;
  if (isExpired) {
    sessions.delete(sid);
    return null;
  }

  session.lastSeenAt = Date.now();
  return { sid, ...session };
}

function requireAuth(req, res, next) {
  const session = getSession(req);
  if (!session) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  req.session = session;
  return next();
}

async function verifyZabbixCredentials(username, password) {
  const zabbixUrl =
    process.env.ZABBIX_URL || "http://localhost/zabbix/api_jsonrpc.php";

  const attempt = async (params) => {
    const response = await axios.post(
      zabbixUrl,
      {
        jsonrpc: "2.0",
        method: "user.login",
        params,
        id: 1,
      },
      { timeout: 8000 },
    );

    if (response.data?.error) {
      throw new Error(
        response.data.error.data ||
          response.data.error.message ||
          "Authentication failed",
      );
    }

    return response.data?.result;
  };

  try {
    return await attempt({ username, password });
  } catch (firstError) {
    // Older Zabbix versions can still expect `user` key.
    return attempt({ user: username, password });
  }
}

app.get("/api/auth-check", (req, res) => {
  const session = getSession(req);
  return res.json({ authenticated: Boolean(session) });
});

app.post("/api/login", async (req, res) => {
  const username = String(req.body?.username || "").trim();
  const password = String(req.body?.password || "");

  if (!username || !password) {
    return res
      .status(400)
      .json({ error: "Username and password are required." });
  }

  try {
    await verifyZabbixCredentials(username, password);
    const sid = crypto.randomUUID();
    sessions.set(sid, { username, lastSeenAt: Date.now() });

    res.setHeader("Set-Cookie", buildCookie(AUTH_COOKIE_NAME, sid));
    return res.json({ ok: true });
  } catch (error) {
    return res.status(401).json({ error: "Invalid Zabbix credentials." });
  }
});

app.post("/api/logout", (req, res) => {
  const cookies = parseCookies(req);
  const sid = cookies[AUTH_COOKIE_NAME];
  if (sid) sessions.delete(sid);
  res.setHeader("Set-Cookie", clearCookie(AUTH_COOKIE_NAME));
  return res.json({ ok: true });
});

function mapIndicatorToStatus(ind) {
  if (!ind) return null;
  const v = String(ind).toLowerCase();
  if (
    v === "none" ||
    v === "operational" ||
    v === "up" ||
    v === "ok" ||
    v === "good" ||
    v === "available"
  )
    return { status: "up", ok: true };
  if (
    v === "minor" ||
    v === "degraded" ||
    v === "partial" ||
    v === "maintenance" ||
    v === "degraded_performance"
  )
    return { status: "partial", ok: false };
  if (
    v === "major" ||
    v === "down" ||
    v === "major_outage" ||
    v === "outage" ||
    v === "critical" ||
    v === "unavailable"
  )
    return { status: "down", ok: false };
  return null;
}

function inspectTextForStatus(text) {
  if (!text) return null;
  const lower = String(text).toLowerCase();
  const downWords = [
    "major outage",
    "major outage",
    "outage",
    "down",
    "unavailable",
    "service disruption",
    "service disrupted",
    "offline",
    "critical",
  ];
  const partialWords = [
    "degrad",
    "partial",
    "degradat",
    "performance issue",
    "maintenance",
    "investigat",
  ];
  const upWords = [
    "all systems operational",
    "operational",
    "up",
    "available",
    "no incidents",
    "all clear",
    "good",
  ];

  for (const w of downWords)
    if (lower.includes(w)) return { status: "down", ok: false };
  for (const w of partialWords)
    if (lower.includes(w)) return { status: "partial", ok: false };
  for (const w of upWords)
    if (lower.includes(w)) return { status: "up", ok: true };
  return null;
}

function findStrings(obj, acc = []) {
  if (obj == null) return acc;
  if (typeof obj === "string") return acc.concat(obj);
  if (typeof obj === "number" || typeof obj === "boolean")
    return acc.concat(String(obj));
  if (Array.isArray(obj)) {
    obj.forEach((item) => findStrings(item, acc));
    return acc;
  }
  if (typeof obj === "object") {
    Object.values(obj).forEach((v) => findStrings(v, acc));
    return acc;
  }
  return acc;
}

function interpretResponseContent(response) {
  try {
    const ct = String(response.headers?.["content-type"] || "").toLowerCase();
    // JSON responses
    if (ct.includes("application/json") || typeof response.data === "object") {
      const data =
        typeof response.data === "object"
          ? response.data
          : JSON.parse(String(response.data || "{}"));

      // statuspage style: page.status.indicator
      const pageIndicator =
        data?.page?.status?.indicator ||
        data?.status?.indicator ||
        data?.page?.status?.description;
      if (pageIndicator) {
        const mapped = mapIndicatorToStatus(pageIndicator);
        if (mapped) return { ...mapped, reason: "page-indicator" };
      }

      // direct status string
      if (typeof data.status === "string") {
        const mapped = mapIndicatorToStatus(data.status);
        if (mapped) return { ...mapped, reason: "status-field" };
      }

      // First, look for any time-windowed status entries (notices/outages/maintenance)
      function findStatusWindows(obj, acc = []) {
        if (!obj || typeof obj !== "object") return acc;
        if (obj.status && (obj.from || obj.to)) acc.push(obj);
        Object.values(obj).forEach((v) => findStatusWindows(v, acc));
        return acc;
      }

      const nowTs = Date.now();
      const windows = findStatusWindows(data, []);
      if (windows.length > 0) {
        let seenDown = false;
        let seenPartial = false;
        windows.forEach((w) => {
          try {
            const from = w.from ? Date.parse(w.from) : 0;
            const to = w.to ? Date.parse(w.to) : 0;
            if (!isNaN(from) && !isNaN(to) && nowTs >= from && nowTs <= to) {
              const mapped = mapIndicatorToStatus(w.status);
              if (mapped && mapped.status === "down") seenDown = true;
              if (mapped && mapped.status === "partial") seenPartial = true;
              if (
                !mapped &&
                /major|outage|down|critical/.test(
                  String(w.status).toLowerCase(),
                )
              )
                seenDown = true;
              if (
                !mapped &&
                /degrad|partial|mainten/.test(String(w.status).toLowerCase())
              )
                seenPartial = true;
            }
          } catch (e) {
            // ignore parse errors
          }
        });
        if (seenDown)
          return { status: "down", ok: false, reason: "active-window" };
        if (seenPartial)
          return { status: "partial", ok: false, reason: "active-window" };
      }

      // If the raw text/JSON contains an explicit OPERATIONAL marker and
      // there are no active non-operational windows, prefer `up`.
      const rawText =
        typeof response.data === "string"
          ? response.data
          : JSON.stringify(response.data);
      if (
        /"status"\s*:\s*"OPERATIONAL"/i.test(rawText) ||
        /\boperational\b/i.test(rawText)
      ) {
        return { status: "up", ok: true, reason: "explicit-operational" };
      }

      // components array (common shape)
      if (Array.isArray(data.components) && data.components.length > 0) {
        let seenDown = false;
        let seenPartial = false;
        data.components.forEach((c) => {
          const s = String(c.status || c.indicator || "").toLowerCase();
          const mapped = mapIndicatorToStatus(s);
          if (mapped && mapped.status === "down") seenDown = true;
          if (mapped && mapped.status === "partial") seenPartial = true;
          // some APIs use plain words
          if (!mapped && /down|outage|major/.test(s)) seenDown = true;
          if (!mapped && /degrad|partial|minor|mainten/.test(s))
            seenPartial = true;
        });
        if (seenDown)
          return { status: "down", ok: false, reason: "components" };
        if (seenPartial)
          return { status: "partial", ok: false, reason: "components" };
      }

      // scan all string leaves for known phrases
      const strings = findStrings(data);
      const joined = strings.join("\n");
      const textResult = inspectTextForStatus(joined);
      if (textResult) return { ...textResult, reason: "json-text-scan" };
      return { status: null, ok: null, reason: "json-unknown" };
    }

    // HTML / plaintext
    const bodyText = String(response.data || "");
    // Prefer explicit OPERATIONAL markers in HTML before generic negative scans
    if (
      /"status"\s*:\s*"OPERATIONAL"/i.test(bodyText) ||
      /\boperational\b/i.test(bodyText)
    ) {
      return { status: "up", ok: true, reason: "explicit-operational" };
    }
    const textResult = inspectTextForStatus(bodyText);
    if (textResult) return { ...textResult, reason: "html-scan" };

    return { status: null, ok: null, reason: "unknown" };
  } catch (err) {
    return {
      status: null,
      ok: null,
      reason: `parse-error:${String(err.message || err)}`,
    };
  }
}
function deriveAvailability(host) {
  const interfaces = Array.isArray(host.interfaces) ? host.interfaces : [];

  if (interfaces.length > 0) {
    const preferredInterface =
      interfaces.find((iface) => iface.main === "1") || interfaces[0];
    return String(preferredInterface.available ?? "0");
  }

  return String(host.available ?? "0");
}

function normalizeHost(host) {
  const normalizedGroups = Array.isArray(host.groups)
    ? host.groups
    : Array.isArray(host.hostgroups)
      ? host.hostgroups
      : [];

  return {
    ...host,
    name: host.name || host.host || "Unnamed host",
    status: String(host.status ?? "0"),
    available: deriveAvailability(host),
    interfaces: Array.isArray(host.interfaces) ? host.interfaces : [],
    groups: normalizedGroups,
  };
}

async function enrichJamfStatusForHosts(hosts) {
  try {
    const hostIds = (hosts || []).map((h) => String(h.hostid));
    if (hostIds.length === 0)
      return hosts.map((h) => ({ ...h, jamfStatus: null }));

    const jamfItems = await zabbix.call("item.get", {
      hostids: hostIds,
      search: { key_: "jamf.device.online" },
      output: ["hostid", "lastvalue", "lastclock"],
    });

    const jamfGroupItems = await zabbix.call("item.get", {
      hostids: hostIds,
      search: { key_: "jamf.device.groups" },
      output: ["hostid", "lastvalue", "lastclock"],
    });

    const jamfLastSeenAgeItems = await zabbix.call("item.get", {
      hostids: hostIds,
      search: { key_: "jamf.device.lastseen.age" },
      output: ["hostid", "lastvalue", "lastclock"],
    });

    const jamfLastSeenItems = await zabbix.call("item.get", {
      hostids: hostIds,
      search: { key_: "jamf.device.lastseen" },
      output: ["hostid", "lastvalue", "lastclock"],
    });

    // Fetch any uptime-like items (broad search) and include the key to decide conversion
    const uptimeItems = await zabbix.call("item.get", {
      hostids: hostIds,
      search: { key_: "uptime" },
      output: ["hostid", "lastvalue", "lastclock", "key_"],
      limit: 1000,
    });

    const jamfMap = Object.fromEntries(
      (jamfItems || []).map((i) => [String(i.hostid), i]),
    );
    const jamfGroupMap = Object.fromEntries(
      (jamfGroupItems || []).map((i) => [String(i.hostid), i]),
    );
    const jamfLastSeenAgeMap = Object.fromEntries(
      (jamfLastSeenAgeItems || []).map((i) => [String(i.hostid), i]),
    );
    const jamfLastSeenMap = Object.fromEntries(
      (jamfLastSeenItems || []).map((i) => [String(i.hostid), i]),
    );

    // Group uptime items by host so we can pick the best candidate per host
    const uptimeByHost = {};
    (uptimeItems || []).forEach((i) => {
      const hid = String(i.hostid);
      uptimeByHost[hid] = uptimeByHost[hid] || [];
      uptimeByHost[hid].push(i);
    });

    return hosts.map((h) => {
      const jamfItem = jamfMap[String(h.hostid)] || null;
      const jamfGroupItem = jamfGroupMap[String(h.hostid)] || null;
      const jamfLastSeenAgeItem = jamfLastSeenAgeMap[String(h.hostid)] || null;
      const jamfLastSeenItem = jamfLastSeenMap[String(h.hostid)] || null;
      const uptimeCandidates = uptimeByHost[String(h.hostid)] || [];

      let uptimeSeconds = null;
      let uptimeUpdatedAt = null;

      if (uptimeCandidates.length > 0) {
        // prefer items with keys that explicitly look like sysUptime/system.uptime
        uptimeCandidates.sort(
          (a, b) => Number(b.lastclock || 0) - Number(a.lastclock || 0),
        );
        let chosen =
          uptimeCandidates.find((it) =>
            /sysUptime|system\.uptime|sys\.?up/i.test(it.key_),
          ) || uptimeCandidates[0];
        const raw = chosen?.lastvalue;
        const key = chosen?.key_ || "";
        const val = raw != null && raw !== "" ? Number(raw) : NaN;
        if (!isNaN(val)) {
          if (/sysUptime|sys\.?up/i.test(key)) {
            // Zabbix `sysUptime` is commonly in hundredths of seconds
            uptimeSeconds = Math.floor(val / 100);
          } else {
            uptimeSeconds = Math.floor(val);
          }
          uptimeUpdatedAt = chosen?.lastclock ? Number(chosen.lastclock) : null;
        }
      }

      return {
        ...h,
        jamfStatus: jamfItem?.lastvalue || null,
        jamfStatusUpdatedAt: jamfItem?.lastclock
          ? Number(jamfItem.lastclock)
          : null,
        "jamf.device.online": jamfItem?.lastvalue || null,
        "jamf.device.groups": jamfGroupItem?.lastvalue || null,
        "jamf.device.groups.updatedAt": jamfGroupItem?.lastclock
          ? Number(jamfGroupItem.lastclock)
          : null,
        "jamf.device.lastseen.age": jamfLastSeenAgeItem?.lastvalue || null,
        "jamf.device.lastseen.age.updatedAt": jamfLastSeenAgeItem?.lastclock
          ? Number(jamfLastSeenAgeItem.lastclock)
          : null,
        "jamf.device.lastseen": jamfLastSeenItem?.lastvalue || null,
        "jamf.device.lastseen.updatedAt": jamfLastSeenItem?.lastclock
          ? Number(jamfLastSeenItem.lastclock)
          : null,
        uptimeSeconds,
        uptimeUpdatedAt,
      };
    });
  } catch (err) {
    console.error("enrichJamfStatusForHosts error", err.message || err);
    return hosts.map((h) => ({
      ...h,
      jamfStatus: null,
      jamfStatusUpdatedAt: null,
      "jamf.device.online": null,
      "jamf.device.groups": null,
      "jamf.device.groups.updatedAt": null,
      "jamf.device.lastseen.age": null,
      "jamf.device.lastseen.age.updatedAt": null,
      "jamf.device.lastseen": null,
      "jamf.device.lastseen.updatedAt": null,
      uptimeSeconds: null,
      uptimeUpdatedAt: null,
    }));
  }
}

// Health check
app.get("/api/health", (req, res) => res.json({ status: "ok" }));

// Get all monitored hosts with status
app.get("/api/hosts", requireAuth, async (req, res) => {
  try {
    const hosts = await zabbix.call("host.get", {
      output: ["hostid", "host", "name", "status"],
      selectInterfaces: ["ip", "type", "available", "main"],
      selectGroups: ["name"],
      selectHostGroups: ["name"],
    });
    let normalized = (hosts || []).map(normalizeHost);
    normalized = await enrichJamfStatusForHosts(normalized);
    res.json(normalized);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Get active problems / alerts
app.get("/api/alerts", requireAuth, async (req, res) => {
  try {
    const problems = await zabbix.call("problem.get", {
      output: [
        "eventid",
        "objectid",
        "name",
        "severity",
        "clock",
        "acknowledged",
      ],
      selectAcknowledges: "count",
      recent: true,
      sortfield: ["eventid"],
      sortorder: "DESC",
      limit: 100,
    });

    const triggerIds = Array.from(
      new Set(
        (problems || [])
          .map((problem) => String(problem.objectid))
          .filter(Boolean),
      ),
    );

    let triggerHostMap = {};
    if (triggerIds.length > 0) {
      const triggers = await zabbix.call("trigger.get", {
        output: ["triggerid"],
        triggerids: triggerIds,
        selectHosts: ["hostid", "name"],
      });

      triggerHostMap = Object.fromEntries(
        (triggers || []).map((trigger) => [
          String(trigger.triggerid),
          Array.isArray(trigger.hosts) ? trigger.hosts : [],
        ]),
      );
    }

    const normalizedProblems = (problems || []).map((problem) => {
      const relatedHosts = triggerHostMap[String(problem.objectid)] || [];
      const primaryHost = relatedHosts[0] || null;

      return {
        ...problem,
        hostid: primaryHost?.hostid || null,
        hostname: primaryHost?.name || null,
        hosts: relatedHosts,
      };
    });

    res.json(normalizedProblems);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Get host groups (for network map grouping)
app.get("/api/groups", requireAuth, async (req, res) => {
  try {
    const groups = await zabbix.call("hostgroup.get", {
      output: ["groupid", "name"],
      real_hosts: true,
    });
    res.json(groups);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Get dashboard summary stats
app.get("/api/summary", requireAuth, async (req, res) => {
  try {
    const [hosts, problems] = await Promise.all([
      zabbix.call("host.get", {
        output: ["hostid", "status"],
        selectInterfaces: ["available", "main"],
      }),
      zabbix.call("problem.get", {
        output: ["severity"],
        recent: true,
      }),
    ]);

    let normalizedHosts = (hosts || []).map(normalizeHost);
    // Enrich Jamf status for hosts so Jamf-managed devices use jamf.item values
    normalizedHosts = await enrichJamfStatusForHosts(normalizedHosts);

    let online = 0;
    let offline = 0;
    let unknown = 0;

    normalizedHosts.forEach((h) => {
      if (h.jamfStatus) {
        const v = String(h.jamfStatus).toLowerCase();
        if (v === "online") online += 1;
        else if (v === "offline") offline += 1;
        else unknown += 1;
      } else {
        if (h.available === "1") online += 1;
        else if (h.available === "2") offline += 1;
        else unknown += 1;
      }
    });

    const severityCounts = {
      disaster: 0,
      high: 0,
      average: 0,
      warning: 0,
      info: 0,
    };
    problems.forEach((p) => {
      const map = {
        5: "disaster",
        4: "high",
        3: "average",
        2: "warning",
        1: "info",
      };
      const key = map[p.severity];
      if (key) severityCounts[key]++;
    });

    res.json({
      hosts: { total: normalizedHosts.length, online, offline, unknown },
      problems: { total: problems.length, ...severityCounts },
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Probe one or more external status pages and report up/down
// Supports comma-separated URLs in EXTERNAL_STATUS_URLS or a single EXTERNAL_STATUS_URL
// Entries may be plain URLs or labelled like "Compass=https://status.compass.education" or "Compass|https://..."
app.get("/api/external-status", requireAuth, async (req, res) => {
  const raw =
    process.env.EXTERNAL_STATUS_URLS ||
    process.env.EXTERNAL_STATUS_URL ||
    "https://status.compass.education/";
  const entries = String(raw)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const results = await Promise.all(
    entries.map(async (entry) => {
      let label = null;
      let url = entry;
      if (entry.includes("=")) {
        const parts = entry.split("=");
        label = parts[0].trim();
        url = parts.slice(1).join("=").trim();
      } else if (entry.includes("|")) {
        const parts = entry.split("|");
        label = parts[0].trim();
        url = parts.slice(1).join("|").trim();
      }

      try {
        const response = await axios.get(url, {
          timeout: 5000,
          validateStatus: null,
          responseType: "text",
        });
        const checkedAt = Math.floor(Date.now() / 1000);
        const derived = interpretResponseContent(response);
        let ok;
        let statusStr;
        if (derived && typeof derived.ok === "boolean") {
          ok = derived.ok;
          statusStr = derived.status || (ok ? "up" : "down");
        } else {
          ok = response.status >= 200 && response.status < 400;
          statusStr = ok ? "up" : "down";
        }

        return {
          label: label || url,
          url,
          ok,
          status: statusStr,
          code: response.status,
          checkedAt,
          reason: derived?.reason || "http",
        };
      } catch (err) {
        const checkedAt = Math.floor(Date.now() / 1000);
        // If axios received a response (non-network error), try to interpret it
        if (err.response) {
          const derived = interpretResponseContent(err.response);
          const ok =
            derived && typeof derived.ok === "boolean"
              ? derived.ok
              : err.response.status >= 200 && err.response.status < 400;
          const statusStr =
            derived && derived.status ? derived.status : ok ? "up" : "down";
          return {
            label: label || url,
            url,
            ok,
            status: statusStr,
            code: err.response.status,
            checkedAt,
            reason: derived?.reason || "http-error",
            error: String(err.message),
          };
        }

        return {
          label: label || url,
          url,
          ok: false,
          status: "down",
          code: null,
          checkedAt,
          error: String(err.message),
          reason: "network",
        };
      }
    }),
  );

  // Log results for debugging client consumption shape
  try {
    console.log("external-status results =>", JSON.stringify(results, null, 2));
  } catch (e) {
    console.log("external-status results (raw) =>", results);
  }

  res.json(results);
});

app.listen(PORT, () =>
  console.log(`Endpoint Monitoring Console API running on port ${PORT}`),
);
