import { useEffect, useMemo, useRef, useState } from "react";
import axios from "axios";

const REFRESH_INTERVAL = 30000;
const JAMF_LATE_THRESHOLD_SECONDS = 6 * 3600;
const JAMF_GLOBAL_GROUP = "All Devices";
const SEVERITY_ORDER = ["info", "warning", "average", "high", "disaster"];
const SEVERITY_LABELS = {
  0: "not-classified",
  1: "info",
  2: "warning",
  3: "average",
  4: "high",
  5: "disaster",
};

const SEVERITY_RANK = {
  "not-classified": 0,
  info: 1,
  warning: 2,
  average: 3,
  high: 4,
  disaster: 5,
};

function readRouteFromLocation() {
  const path = window.location.pathname.toLowerCase();
  const search = new URLSearchParams(window.location.search);
  const page =
    path === "/incidents"
      ? "incidents"
      : path === "/entities" || path === "/devices"
        ? "entities"
        : path === "/services"
          ? "services"
          : "dashboard";
  const rawDeviceType = search.get("type") || "all";
  const normalizedDeviceType =
    rawDeviceType === "ipad" ? "jamf" : rawDeviceType;

  return {
    page,
    incidentStatus: search.get("status") || "active",
    incidentSeverity: search.get("severity") || "all",
    selectedIncident: search.get("incident") || "",
    selectedExternal: search.get("external") || "",
    deviceType: normalizedDeviceType,
    deviceState: search.get("state") || "all",
    selectedDevice: search.get("device") || "",
    jamfGroup:
      (search.get("jamfGroup") || "") === JAMF_GLOBAL_GROUP
        ? ""
        : search.get("jamfGroup") || "",
    jamfShowHealthy: search.get("jamfHealthy") === "1",
    group: search.get("group") || "",
  };
}

function classifyDeviceType(host) {
  const name = `${host.name || host.host || ""}`.toLowerCase();
  const hostGroups = Array.isArray(host.groups) ? host.groups : [];
  const groupsText = hostGroups
    .map((g) => (g?.name || "").toLowerCase())
    .join(" ");

  // Jamf-managed Apple devices (iPads, iPhones, macOS) or hosts with 'jamf' in the host string/groups
  if (
    /(jamf|ipad|iphone|ipados|ios|tablet|mobile)/.test(name) ||
    /(jamf|ipad|tablet|mobile|ios|iphone)/.test(groupsText)
  )
    return "jamf";
  if (
    /(macbook|macbookpro|macmini|imac|mac-pro|mac\b|macos|osx)/.test(name) ||
    /(macbook|mac|macos|osx)/.test(groupsText)
  )
    return "jamf";

  if (
    /(camera|cctv|cam\d+|\bcam[-_\s]?\d*|ipc|ipcam|nvr|dvr|hikvision|axis)/.test(
      name,
    ) ||
    /(camera|cctv|video surveillance|security camera|nvr|dvr|hikvision|axis)/.test(
      groupsText,
    )
  )
    return "camera";
  if (
    /switch|edge-sw|core-sw|\bsw\d|\bsw\b/.test(name) ||
    /switch/.test(groupsText)
  )
    return "switch";
  if (
    /server|zabbix|vmh|dhcp|dc|sql|web|app|ilo|idrac|esx|esxi/.test(name) ||
    /server/.test(groupsText)
  )
    return "server";
  if (
    /wireless|wifi|\bap\b|ruckus|aruba|wap/.test(name) ||
    /wireless|ap/.test(groupsText)
  )
    return "wireless";
  if (/printer|xerox|ricoh|canon|hp-/.test(name) || /printer/.test(groupsText))
    return "printer";
  if (
    /firewall|fortigate|palo|sonicwall|asa|\bfw\b/.test(name) ||
    /firewall/.test(groupsText)
  )
    return "firewall";

  return "other";
}

function availabilityLabel(available) {
  if (String(available) === "1") return "online";
  if (String(available) === "2") return "offline";
  return "unknown";
}

function timeAgo(unixTimestamp) {
  const diff = Math.max(
    0,
    Math.floor(Date.now() / 1000) - Number(unixTimestamp || 0),
  );
  if (diff < 60) return `${diff}s`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
  return `${Math.floor(diff / 86400)}d`;
}

function stateDotClass(state) {
  if (state === "online") return "status-dot-online";
  if (state === "offline") return "status-dot-offline";
  return "status-dot-unknown";
}

function severityDotClass(severity) {
  if (severity === "disaster" || severity === "high")
    return "status-dot-offline";
  if (severity === "average" || severity === "warning")
    return "status-dot-warning";
  return "status-dot-unknown";
}

function getPrimaryIp(entity) {
  return (
    entity.interfaces?.find((item) => item.main === "1")?.ip ||
    entity.interfaces?.[0]?.ip ||
    "no-ip"
  );
}

function getPrimaryRole(entity) {
  return entity.groups?.[0]?.name || "ungrouped";
}

function getEntityImpact(entity) {
  if (entity.incidentCount > 0 && entity.state === "offline")
    return "active outage";
  if (entity.incidentCount > 0) return "incident under investigation";
  if (entity.state === "offline") return "service risk";
  if (entity.state === "unknown") return "needs verification";
  return "stable";
}

function formatRecordedChange(lastChangeClock) {
  return lastChangeClock ? timeAgo(lastChangeClock) : "none recorded";
}

function formatUptime(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return "none recorded";
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

function jamfStatusValue(entity) {
  const raw = String(
    entity["jamf.device.online"] || entity.jamfStatus || entity.state || "",
  ).toLowerCase();
  if (raw === "online") return "online";
  if (raw === "late") return "late";
  if (raw === "offline") return "offline";
  return "unknown";
}

function jamfLastSeenAgeSeconds(entity) {
  const directAge = Number(entity["jamf.device.lastseen.age"]);
  if (Number.isFinite(directAge) && directAge >= 0)
    return Math.floor(directAge);

  const lastSeenClock = Number(
    entity.statusUpdatedClock || entity.jamfStatusUpdatedAt || 0,
  );
  if (!lastSeenClock) return null;
  return Math.max(0, Math.floor(Date.now() / 1000) - lastSeenClock);
}

function jamfDeviceState(entity) {
  const status = jamfStatusValue(entity);
  if (status !== "unknown") return status;

  const age = jamfLastSeenAgeSeconds(entity);
  if (typeof age === "number" && age > JAMF_LATE_THRESHOLD_SECONDS)
    return "late";
  return "unknown";
}

function jamfHealthState(entity) {
  const state = jamfDeviceState(entity);
  if (state === "offline") return "Offline";
  if (state === "late" || state === "unknown" || entity.incidentCount > 0)
    return "At Risk";
  return "Stable";
}

function formatJamfLastSeen(entity) {
  const age = jamfLastSeenAgeSeconds(entity);
  if (age === null) return "Not reported by Jamf";
  if (age < 60) return `${age}s ago`;
  if (age < 3600) return `${Math.floor(age / 60)}m ago`;
  if (age < 86400) return `${Math.floor(age / 3600)}h ago`;
  return `${Math.floor(age / 86400)}d ago`;
}

function jamfLastSeenAbsolute(entity) {
  const raw = entity["jamf.device.lastseen"];
  if (raw) {
    const asNumber = Number(raw);
    if (Number.isFinite(asNumber) && asNumber > 0) {
      const epoch = asNumber > 9999999999 ? asNumber : asNumber * 1000;
      return new Date(epoch).toLocaleString();
    }

    const parsed = Date.parse(String(raw));
    if (!Number.isNaN(parsed)) return new Date(parsed).toLocaleString();
  }

  const age = jamfLastSeenAgeSeconds(entity);
  if (age === null) return "Not reported by Jamf";
  return new Date(Date.now() - age * 1000).toLocaleString();
}

function jamfGroupsFromField(entity) {
  const raw = String(entity["jamf.device.groups"] || "").trim();
  if (raw) {
    return raw
      .split("|")
      .map((name) => name.trim())
      .filter(Boolean);
  }

  const fallbackGroups = Array.isArray(entity.groups) ? entity.groups : [];
  const fallback = fallbackGroups
    .map((group) => (group?.name || "").trim())
    .filter(Boolean);
  return fallback.length > 0 ? fallback : ["Ungrouped"];
}

function jamfGroupsForEntity(entity) {
  const names = jamfGroupsFromField(entity);
  const nonGlobal = names.filter((name) => name !== JAMF_GLOBAL_GROUP);
  const primary = nonGlobal[0] || names[0] || "Ungrouped";

  return {
    primary,
    additional: names.filter((name) => name !== primary),
    all: names,
    nonGlobal:
      nonGlobal.length > 0
        ? nonGlobal
        : primary === JAMF_GLOBAL_GROUP
          ? ["Ungrouped"]
          : [primary],
  };
}

function jamfStatusBadgeClass(status) {
  if (status === "offline") return "status-dot-offline";
  if (status === "late") return "status-dot-warning";
  if (status === "online") return "status-dot-online";
  return "status-dot-unknown";
}

function jamfStatusLabel(status) {
  if (status === "online") return "Online";
  if (status === "late") return "Late";
  if (status === "offline") return "Offline";
  return "Unknown";
}

function nonJamfGroupNames(entity) {
  const groupList = Array.isArray(entity.groups) ? entity.groups : [];
  const names = groupList
    .map((group) => (group?.name || "").trim())
    .filter(Boolean);
  return names.length > 0 ? names : ["Ungrouped"];
}

function hostFromUrl(url) {
  try {
    return new URL(url).host;
  } catch (e) {
    return url;
  }
}

function isServiceUp(service) {
  if (!service || typeof service !== "object") return false;

  if (typeof service.ok === "boolean") return service.ok;

  const status = String(service.status || "").toLowerCase();
  if (
    status === "up" ||
    status === "operational" ||
    status === "ok" ||
    status === "available"
  )
    return true;
  if (
    status === "down" ||
    status === "outage" ||
    status === "major_outage" ||
    status === "critical"
  )
    return false;

  if (typeof service.ok === "string") {
    const okValue = service.ok.toLowerCase();
    if (okValue === "true" || okValue === "1" || okValue === "yes") return true;
    if (okValue === "false" || okValue === "0" || okValue === "no")
      return false;
  }

  const code = Number(service.code);
  if (Number.isFinite(code)) return code >= 200 && code < 400;

  return false;
}

export default function App({ onLogout }) {
  const [route, setRouteState] = useState(readRouteFromLocation());
  const [summary, setSummary] = useState(null);
  const [hosts, setHosts] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [externalStatuses, setExternalStatuses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const [sidebarExpanded, setSidebarExpanded] = useState(false);
  const expandTimeoutRef = useRef(null);

  const handleSidebarEnter = () => {
    if (expandTimeoutRef.current) {
      clearTimeout(expandTimeoutRef.current);
      expandTimeoutRef.current = null;
    }
    setSidebarExpanded(true);
  };

  const handleSidebarLeave = () => {
    if (expandTimeoutRef.current) clearTimeout(expandTimeoutRef.current);
    expandTimeoutRef.current = setTimeout(() => {
      setSidebarExpanded(false);
      expandTimeoutRef.current = null;
    }, 150);
  };

  const handleLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);

    try {
      await axios.post("/api/logout");
    } catch (error) {
      // Ignore logout API errors and clear local session state regardless.
    } finally {
      delete axios.defaults.headers.common.Authorization;
      localStorage.removeItem("zabbixToken");
      sessionStorage.removeItem("zabbixToken");
      sessionStorage.removeItem("zabbixUsername");

      if (typeof onLogout === "function") {
        onLogout();
        return;
      }

      window.history.replaceState(null, "", "/");
      window.location.replace("/");
    }
  };

  const fetchAll = async () => {
    try {
      const [sumRes, hostsRes, alertsRes, extRes] = await Promise.all([
        axios.get("/api/summary"),
        axios.get("/api/hosts"),
        axios.get("/api/alerts"),
        axios.get("/api/external-status"),
      ]);
      setSummary(sumRes.data);

      // Normalize hosts response shape to avoid runtime map errors.
      const hostsData = hostsRes.data;
      let normalizedHosts = [];
      if (Array.isArray(hostsData)) normalizedHosts = hostsData;
      else if (hostsData && Array.isArray(hostsData.value))
        normalizedHosts = hostsData.value;
      else if (hostsData && Array.isArray(hostsData.hosts))
        normalizedHosts = hostsData.hosts;
      setHosts(normalizedHosts);

      const alertsData = alertsRes.data;
      let normalizedAlerts = [];
      if (Array.isArray(alertsData)) normalizedAlerts = alertsData;
      else if (alertsData && Array.isArray(alertsData.value))
        normalizedAlerts = alertsData.value;
      else if (alertsData && Array.isArray(alertsData.alerts))
        normalizedAlerts = alertsData.alerts;
      setAlerts(normalizedAlerts);
      // Normalize external-status response shapes:
      // - API may return an array directly
      // - Some clients/tools may wrap the array as { value: [...] }
      // - Fallback: wrap single object into an array
      const extData = extRes.data;
      let normalizedExternal = [];
      if (Array.isArray(extData)) normalizedExternal = extData;
      else if (extData && Array.isArray(extData.value))
        normalizedExternal = extData.value;
      else if (extData) normalizedExternal = [extData];
      const normalizedWithState = normalizedExternal.map((item) => {
        const up = isServiceUp(item);
        return {
          ...item,
          ok: up,
          status: item.status || (up ? "up" : "down"),
        };
      });

      setExternalStatuses(normalizedWithState);
      console.debug("external-status fetched:", normalizedWithState);
      setLastUpdated(new Date());
    } catch (e) {
      console.error("Fetch error:", e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAll();
    const interval = setInterval(fetchAll, REFRESH_INTERVAL);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    const onPopState = () => setRouteState(readRouteFromLocation());
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const hostsById = useMemo(
    () =>
      Object.fromEntries(
        (Array.isArray(hosts) ? hosts : []).map((h) => [h.hostid, h]),
      ),
    [hosts],
  );

  const incidents = useMemo(() => {
    return (Array.isArray(alerts) ? alerts : []).map((alert) => {
      const severity =
        SEVERITY_LABELS[String(alert.severity)] || "not-classified";
      const resolvedHostId = String(
        alert.hostid || alert.hosts?.[0]?.hostid || alert.objectid || "",
      );
      const host = hostsById[resolvedHostId] || null;
      return {
        id: String(alert.eventid),
        severity,
        status: "active",
        name: alert.name,
        hostId: resolvedHostId,
        hostName: host
          ? host.name || host.host
          : alert.hostname || "unknown-entity",
        summary: `${host ? host.name || host.host : "unknown-entity"} impacted`,
        clock: alert.clock,
        acknowledged: Number(alert.acknowledges || 0) > 0,
      };
    });
  }, [alerts, hostsById]);

  const incidentStatsByHost = useMemo(() => {
    return incidents.reduce((acc, incident) => {
      const current = acc[incident.hostId] || {
        count: 0,
        lastChangeClock: 0,
        highestSeverity: "not-classified",
      };
      current.count += 1;
      current.lastChangeClock = Math.max(
        current.lastChangeClock,
        Number(incident.clock || 0),
      );
      if (
        SEVERITY_RANK[incident.severity] >
        SEVERITY_RANK[current.highestSeverity]
      ) {
        current.highestSeverity = incident.severity;
      }
      acc[incident.hostId] = current;
      return acc;
    }, {});
  }, [incidents]);

  const typedHosts = useMemo(() => {
    return (Array.isArray(hosts) ? hosts : [])
      .map((host) => {
        const incidentStats = incidentStatsByHost[host.hostid] || {
          count: 0,
          lastChangeClock: 0,
          highestSeverity: "not-classified",
        };
        const type = classifyDeviceType(host);
        let state = availabilityLabel(host.available);
        const statusUpdatedClock = Number(
          host.jamfStatusUpdatedAt || host.uptimeUpdatedAt || 0,
        );

        // Jamf devices use jamf.device.online semantics, not infrastructure availability.
        if (type === "jamf") {
          const jamfState = jamfStatusValue(host);
          if (jamfState === "online" || jamfState === "late") state = "online";
          else if (jamfState === "offline") state = "offline";
          else state = "unknown";
        }

        return {
          ...host,
          type,
          state,
          statusUpdatedClock,
          uptimeSeconds: Number.isFinite(Number(host.uptimeSeconds))
            ? Number(host.uptimeSeconds)
            : null,
          incidentCount: incidentStats.count,
          highestSeverity: incidentStats.highestSeverity,
          lastChangeClock: incidentStats.lastChangeClock,
          entityType: "device",
        };
      })
      .sort((left, right) => {
        if (left.state !== right.state) {
          const stateOrder = { offline: 0, unknown: 1, online: 2 };
          return stateOrder[left.state] - stateOrder[right.state];
        }

        if (right.incidentCount !== left.incidentCount) {
          return right.incidentCount - left.incidentCount;
        }

        return (left.name || left.host || "").localeCompare(
          right.name || right.host || "",
        );
      });
  }, [hosts, incidentStatsByHost]);

  function setRoute(next) {
    const merged = { ...route, ...next };
    const hasDeviceTypeInNext = Object.prototype.hasOwnProperty.call(
      next,
      "deviceType",
    );
    const hasGroupInNext = Object.prototype.hasOwnProperty.call(next, "group");

    if (hasDeviceTypeInNext && !hasGroupInNext) {
      merged.group = "";
    }

    if (merged.deviceType === "ipad") merged.deviceType = "jamf";
    if (merged.jamfGroup === JAMF_GLOBAL_GROUP) merged.jamfGroup = "";
    if (merged.deviceType === "jamf") {
      merged.group = "";
    } else {
      merged.jamfGroup = "";
      merged.jamfShowHealthy = false;
    }
    const path =
      merged.page === "incidents"
        ? "/incidents"
        : merged.page === "entities"
          ? "/entities"
          : merged.page === "services"
            ? "/services"
            : "/";
    const params = new URLSearchParams();

    if (merged.page === "incidents") {
      if (merged.incidentStatus && merged.incidentStatus !== "all")
        params.set("status", merged.incidentStatus);
      if (merged.incidentSeverity && merged.incidentSeverity !== "all")
        params.set("severity", merged.incidentSeverity);
      if (merged.selectedIncident)
        params.set("incident", merged.selectedIncident);
    }

    if (merged.page === "entities") {
      if (merged.deviceType && merged.deviceType !== "all")
        params.set("type", merged.deviceType);
      if (merged.deviceState && merged.deviceState !== "all")
        params.set("state", merged.deviceState);
      if (merged.selectedDevice) params.set("device", merged.selectedDevice);
      if (merged.deviceType === "jamf" && merged.jamfGroup)
        params.set("jamfGroup", merged.jamfGroup);
      if (merged.deviceType === "jamf" && merged.jamfShowHealthy)
        params.set("jamfHealthy", "1");
      if (merged.group) params.set("group", merged.group);
    }

    if (merged.page === "services") {
      if (merged.selectedExternal)
        params.set("external", merged.selectedExternal);
    }

    const query = params.toString();
    const url = query ? `${path}?${query}` : path;
    window.history.pushState({}, "", url);
    setRouteState(merged);
  }

  const incidentSeverityCounts = useMemo(() => {
    return incidents.reduce(
      (acc, incident) => {
        acc[incident.severity] = (acc[incident.severity] || 0) + 1;
        return acc;
      },
      { info: 0, warning: 0, average: 0, high: 0, disaster: 0 },
    );
  }, [incidents]);

  const filteredIncidents = useMemo(() => {
    return incidents
      .filter((incident) => {
        if (
          route.incidentStatus !== "all" &&
          incident.status !== route.incidentStatus
        )
          return false;
        if (
          route.incidentSeverity !== "all" &&
          incident.severity !== route.incidentSeverity
        )
          return false;
        return true;
      })
      .sort((left, right) => {
        if (SEVERITY_RANK[right.severity] !== SEVERITY_RANK[left.severity]) {
          return SEVERITY_RANK[right.severity] - SEVERITY_RANK[left.severity];
        }

        return Number(right.clock || 0) - Number(left.clock || 0);
      });
  }, [incidents, route.incidentSeverity, route.incidentStatus]);

  const selectedIncident = useMemo(() => {
    if (!route.selectedIncident) return null;
    return (
      filteredIncidents.find(
        (incident) => incident.id === route.selectedIncident,
      ) || null
    );
  }, [filteredIncidents, route.selectedIncident]);

  const filteredDevices = useMemo(() => {
    return typedHosts.filter((entity) => {
      if (route.deviceType !== "all" && entity.type !== route.deviceType)
        return false;
      if (route.deviceState !== "all" && entity.state !== route.deviceState)
        return false;
      return true;
    });
  }, [typedHosts, route.deviceType, route.deviceState]);

  const nonJamfDevicesInGroup = useMemo(() => {
    if (
      !route.group ||
      route.deviceType === "jamf" ||
      route.deviceType === "all"
    )
      return filteredDevices;
    return typedHosts.filter((entity) => {
      if (entity.type !== route.deviceType) return false;
      if (route.deviceState !== "all" && entity.state !== route.deviceState)
        return false;
      return nonJamfGroupNames(entity).includes(route.group);
    });
  }, [
    typedHosts,
    filteredDevices,
    route.group,
    route.deviceType,
    route.deviceState,
  ]);

  const jamfDevices = useMemo(() => {
    return typedHosts.filter((entity) => entity.type === "jamf");
  }, [typedHosts]);

  const typeGroups = useMemo(() => {
    if (
      !route.deviceType ||
      route.deviceType === "all" ||
      route.deviceType === "jamf"
    )
      return [];
    const grouped = {};
    typedHosts
      .filter((h) => h.type === route.deviceType)
      .forEach((device) => {
        const deviceGroups = Array.isArray(device.groups) ? device.groups : [];
        let groupNames = deviceGroups
          .map((g) => (g?.name || "").trim())
          .filter(Boolean);
        if (groupNames.length === 0) groupNames = ["Ungrouped"];
        const status = device.state;
        groupNames.forEach((groupName) => {
          if (!grouped[groupName])
            grouped[groupName] = {
              groupName,
              total: 0,
              online: 0,
              offline: 0,
              unknown: 0,
              worstState: "ok",
            };
          const bucket = grouped[groupName];
          bucket.total += 1;
          if (status === "offline") bucket.offline += 1;
          else if (status === "unknown") bucket.unknown += 1;
          else bucket.online += 1;
          if (bucket.offline > 0) bucket.worstState = "offline";
          else if (bucket.unknown > 0) bucket.worstState = "unknown";
          else bucket.worstState = "ok";
        });
      });

    const severityOrder = { offline: 0, unknown: 1, ok: 2 };
    return Object.values(grouped).sort((left, right) => {
      if (severityOrder[left.worstState] !== severityOrder[right.worstState])
        return severityOrder[left.worstState] - severityOrder[right.worstState];
      if (left.offline !== right.offline) return right.offline - left.offline;
      return left.groupName.localeCompare(right.groupName);
    });
  }, [typedHosts, route.deviceType]);

  const jamfGroupCards = useMemo(() => {
    const grouped = {};

    jamfDevices.forEach((device) => {
      const membership = jamfGroupsForEntity(device);
      const status = jamfDeviceState(device);

      membership.nonGlobal.forEach((groupName) => {
        if (!grouped[groupName]) {
          grouped[groupName] = {
            groupName,
            total: 0,
            online: 0,
            offline: 0,
            late: 0,
            unknown: 0,
            worstState: "ok",
          };
        }

        const bucket = grouped[groupName];

        bucket.total += 1;
        if (status === "offline") bucket.offline += 1;
        else if (status === "late") bucket.late += 1;
        else if (status === "unknown") bucket.unknown += 1;
        else bucket.online += 1;

        if (bucket.offline > 0) bucket.worstState = "offline";
        else if (bucket.late > 0) bucket.worstState = "late";
        else bucket.worstState = "ok";
      });
    });

    const severityOrder = { offline: 0, late: 1, ok: 2 };
    return Object.values(grouped).sort((left, right) => {
      if (severityOrder[left.worstState] !== severityOrder[right.worstState]) {
        return severityOrder[left.worstState] - severityOrder[right.worstState];
      }

      if (left.offline !== right.offline) return right.offline - left.offline;
      if (left.late !== right.late) return right.late - left.late;
      return left.groupName.localeCompare(right.groupName);
    });
  }, [jamfDevices]);

  const jamfGlobalSummary = useMemo(() => {
    const summary = {
      total: 0,
      online: 0,
      late: 0,
      offline: 0,
      unknown: 0,
      worstState: "ok",
    };

    jamfDevices.forEach((device) => {
      const status = jamfDeviceState(device);
      summary.total += 1;
      if (status === "offline") summary.offline += 1;
      else if (status === "late") summary.late += 1;
      else if (status === "unknown") summary.unknown += 1;
      else summary.online += 1;
    });

    if (summary.offline > 0) summary.worstState = "offline";
    else if (summary.late > 0) summary.worstState = "late";
    else summary.worstState = "ok";

    return summary;
  }, [jamfDevices]);

  const jamfDevicesInGroup = useMemo(() => {
    if (!route.jamfGroup) return [];

    return jamfDevices
      .filter((device) => {
        const membership = jamfGroupsForEntity(device);
        return membership.all.includes(route.jamfGroup);
      })
      .filter((device) => {
        if (route.jamfShowHealthy) return true;
        const status = jamfDeviceState(device);
        return (
          status === "offline" || status === "late" || status === "unknown"
        );
      })
      .sort((left, right) => {
        const leftAge = jamfLastSeenAgeSeconds(left);
        const rightAge = jamfLastSeenAgeSeconds(right);
        if ((rightAge ?? -1) !== (leftAge ?? -1))
          return (rightAge ?? -1) - (leftAge ?? -1);
        return (left.name || left.host || "").localeCompare(
          right.name || right.host || "",
        );
      });
  }, [jamfDevices, route.jamfGroup, route.jamfShowHealthy]);

  const jamfGroupDeviceTotals = useMemo(() => {
    if (!route.jamfGroup) return { total: 0, hiddenHealthy: 0 };

    const devices = jamfDevices.filter((device) => {
      const membership = jamfGroupsForEntity(device);
      return membership.all.includes(route.jamfGroup);
    });

    const hiddenHealthy = devices.filter(
      (device) => jamfDeviceState(device) === "online",
    ).length;
    return { total: devices.length, hiddenHealthy };
  }, [jamfDevices, route.jamfGroup]);

  const selectedDevice = useMemo(() => {
    if (!route.selectedDevice) return null;
    return (
      typedHosts.find(
        (device) => String(device.hostid) === route.selectedDevice,
      ) || null
    );
  }, [typedHosts, route.selectedDevice]);

  const selectedDeviceIncidents = useMemo(() => {
    if (!selectedDevice) return [];
    return incidents
      .filter(
        (incident) => String(incident.hostId) === String(selectedDevice.hostid),
      )
      .sort((left, right) => {
        if (SEVERITY_RANK[right.severity] !== SEVERITY_RANK[left.severity]) {
          return SEVERITY_RANK[right.severity] - SEVERITY_RANK[left.severity];
        }

        return Number(right.clock || 0) - Number(left.clock || 0);
      });
  }, [incidents, selectedDevice]);

  const selectedService = useMemo(() => {
    if (!route.selectedExternal) return null;
    return (
      externalStatuses.find(
        (s) =>
          s.url === route.selectedExternal ||
          s.label === route.selectedExternal,
      ) || null
    );
  }, [externalStatuses, route.selectedExternal]);

  const deviceTypeCards = useMemo(() => {
    const seeded = {
      camera: {
        label: "Cameras",
        icon: "📷",
        total: 0,
        online: 0,
        offline: 0,
        unknown: 0,
        withIncidents: 0,
        noIncidents: 0,
        uptimeKnown: 0,
        lastStatusClock: 0,
      },
      jamf: {
        label: "Jamf School",
        icon: "🍎",
        total: 0,
        online: 0,
        offline: 0,
        unknown: 0,
        withIncidents: 0,
        noIncidents: 0,
        uptimeKnown: 0,
        lastStatusClock: 0,
      },
      switch: {
        label: "Switches",
        icon: "🔀",
        total: 0,
        online: 0,
        offline: 0,
        unknown: 0,
        withIncidents: 0,
        noIncidents: 0,
        uptimeKnown: 0,
        lastStatusClock: 0,
      },
      server: {
        label: "Servers",
        icon: "🖥️",
        total: 0,
        online: 0,
        offline: 0,
        unknown: 0,
        withIncidents: 0,
        noIncidents: 0,
        uptimeKnown: 0,
        lastStatusClock: 0,
      },
      wireless: {
        label: "Wireless",
        icon: "📶",
        total: 0,
        online: 0,
        offline: 0,
        unknown: 0,
        withIncidents: 0,
        noIncidents: 0,
        uptimeKnown: 0,
        lastStatusClock: 0,
      },
      firewall: {
        label: "Firewalls",
        icon: "🛡️",
        total: 0,
        online: 0,
        offline: 0,
        unknown: 0,
        withIncidents: 0,
        noIncidents: 0,
        uptimeKnown: 0,
        lastStatusClock: 0,
      },
      printer: {
        label: "Printers",
        icon: "🖨️",
        total: 0,
        online: 0,
        offline: 0,
        unknown: 0,
        withIncidents: 0,
        noIncidents: 0,
        uptimeKnown: 0,
        lastStatusClock: 0,
      },
      other: {
        label: "Other",
        icon: "🧩",
        total: 0,
        online: 0,
        offline: 0,
        unknown: 0,
        withIncidents: 0,
        noIncidents: 0,
        uptimeKnown: 0,
        lastStatusClock: 0,
      },
    };

    typedHosts.forEach((device) => {
      const bucket = seeded[device.type] || seeded.other;
      bucket.total += 1;
      if (device.state === "online") bucket.online += 1;
      else if (device.state === "offline") bucket.offline += 1;
      else bucket.unknown += 1;
      if (device.incidentCount > 0) bucket.withIncidents += 1;
      else bucket.noIncidents += 1;
      if (Number.isFinite(device.uptimeSeconds) && device.uptimeSeconds > 0)
        bucket.uptimeKnown += 1;
      bucket.lastStatusClock = Math.max(
        bucket.lastStatusClock,
        Number(device.statusUpdatedClock || 0),
      );
    });

    return Object.entries(seeded).map(([key, value]) => ({ key, ...value }));
  }, [typedHosts]);

  const activeIncidents = summary?.problems?.total ?? incidents.length;
  const onlineDevices = summary?.hosts?.online ?? 0;
  const totalDevices = summary?.hosts?.total ?? typedHosts.length;
  const impactedEntities = useMemo(
    () => typedHosts.filter((entity) => entity.incidentCount > 0).length,
    [typedHosts],
  );

  const serviceTotal = externalStatuses.length;
  const serviceDown = externalStatuses.filter((s) => !isServiceUp(s)).length;
  const serviceUp = Math.max(serviceTotal - serviceDown, 0);
  const serviceAvailability =
    serviceTotal > 0 ? Math.round((serviceUp / serviceTotal) * 100) : 0;

  const navItems = [
    {
      key: "dashboard",
      label: "Dashboard",
      page: "dashboard",
      iconClass: "ri-dashboard-3-line",
    },
    {
      key: "incidents",
      label: `Incidents ${activeIncidents > 0 ? `(${activeIncidents})` : ""}`,
      page: "incidents",
      iconClass: "ri-alert-line",
    },
    {
      key: "entities",
      label: "Entities",
      page: "entities",
      iconClass: "ri-stack-line",
    },
    {
      key: "services",
      label: "Services",
      page: "services",
      iconClass: "ri-links-line",
    },
  ];

  return (
    <div className="dashboard-frame min-h-screen text-slate-100">
      <aside
        className={`system-rail ${sidebarExpanded ? "system-rail-expanded" : ""}`}
        aria-label="Primary navigation"
        onMouseEnter={handleSidebarEnter}
        onMouseLeave={handleSidebarLeave}
      >
        <nav className="rail-nav" aria-label="Main navigation">
          {navItems.map((item) => (
            <button
              key={item.key}
              type="button"
              className={`rail-item ${route.page === item.page ? "rail-item-active" : ""}`}
              onClick={() => setRoute({ page: item.page })}
              aria-label={item.label}
            >
              <span className="rail-icon" aria-hidden>
                <i className={item.iconClass} />
              </span>
              <span className="rail-label">{item.label}</span>
            </button>
          ))}
        </nav>

        <div className="rail-bottom">
          <button
            type="button"
            className="rail-item rail-logout"
            onClick={handleLogout}
            aria-label="Logout"
          >
            <span className="rail-icon" aria-hidden>
              <i className="ri-logout-box-r-line" />
            </span>
            <span className="rail-label">
              {loggingOut ? "Logging out..." : "Logout"}
            </span>
          </button>
        </div>
      </aside>

      <div className="dashboard-stage">
        <div className="mx-auto flex min-h-screen w-full max-w-full flex-col px-4 pb-8 pt-6 sm:px-6 lg:px-8">
          <header className="panel-surface operational-header px-5 py-5 sm:px-6 sm:py-6">
            <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
              <div>
                <p className="text-xs uppercase tracking-[0.26em] text-slate-400">
                  Production
                </p>
                <h1 className="mt-2 font-['Space_Grotesk'] text-2xl font-semibold text-white">
                  Endpoint Monitoring Console
                </h1>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:w-[34rem]">
                <button
                  className="ops-kpi"
                  onClick={() =>
                    setRoute({
                      page: "incidents",
                      incidentStatus: "active",
                      incidentSeverity: "all",
                      selectedIncident: "",
                    })
                  }
                  type="button"
                >
                  <span className="ops-kpi-label">active incidents</span>
                  <span className="ops-kpi-value text-rose-300">
                    {activeIncidents}
                  </span>
                </button>
                <button
                  className="ops-kpi"
                  onClick={() =>
                    setRoute({
                      page: "incidents",
                      incidentStatus: "active",
                      incidentSeverity: "high",
                      selectedIncident: "",
                    })
                  }
                  type="button"
                >
                  <span className="ops-kpi-label">high + disaster</span>
                  <span className="ops-kpi-value text-rose-200">
                    {incidentSeverityCounts.high +
                      incidentSeverityCounts.disaster}
                  </span>
                </button>
                <button
                  className="ops-kpi"
                  onClick={() =>
                    setRoute({
                      page: "entities",
                      deviceType: "all",
                      deviceState: "offline",
                      selectedDevice: "",
                      jamfGroup: "",
                      jamfShowHealthy: false,
                    })
                  }
                  type="button"
                >
                  <span className="ops-kpi-label">offline entities</span>
                  <span className="ops-kpi-value text-amber-200">
                    {summary?.hosts?.offline ?? 0}
                  </span>
                </button>
                <button
                  className="ops-kpi"
                  onClick={() =>
                    setRoute({
                      page: "entities",
                      deviceType: "all",
                      deviceState: "online",
                      selectedDevice: "",
                      jamfGroup: "",
                      jamfShowHealthy: false,
                    })
                  }
                  type="button"
                >
                  <span className="ops-kpi-label">online / total</span>
                  <span className="ops-kpi-value text-emerald-300">
                    {onlineDevices}/{totalDevices}
                  </span>
                </button>
              </div>
            </div>
          </header>

          <nav className="mt-4 flex flex-wrap gap-2">
            {navItems.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() =>
                  setRoute(
                    item.page === "dashboard"
                      ? { page: "dashboard" }
                      : item.page === "incidents"
                        ? {
                            page: "incidents",
                            incidentStatus: "active",
                            incidentSeverity: "all",
                            selectedIncident: "",
                          }
                        : item.page === "entities"
                          ? {
                              page: "entities",
                              deviceType: "all",
                              deviceState: "all",
                              selectedDevice: "",
                              jamfGroup: "",
                              jamfShowHealthy: false,
                            }
                          : { page: "services", selectedExternal: "" },
                  )
                }
                className={`ops-nav-chip ${route.page === item.page ? "ops-nav-chip-active" : ""}`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <main className="panel-surface mt-4 min-h-[34rem] flex-1 overflow-hidden px-4 py-4 sm:px-5 sm:py-5">
            {loading ? (
              <div className="flex h-80 flex-col items-center justify-center gap-4 text-center">
                <div className="h-14 w-14 rounded-full border border-cyan-300/30 border-t-cyan-200 animate-spin" />
                <div>
                  <p className="text-lg font-medium text-white">
                    syncing live data
                  </p>
                </div>
              </div>
            ) : (
              <>
                {route.page === "dashboard" && (
                  <div className="flex min-h-0 flex-1 gap-4">
                    <div className="flex-1">
                      <section className="space-y-5">
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
                          <div>
                            <p className="text-xs uppercase tracking-[0.2em] text-slate-500">
                              Dashboard
                            </p>
                            <h2 className="mt-1 font-['Space_Grotesk'] text-xl font-semibold text-white">
                              Operational priorities and fleet health
                            </h2>
                          </div>
                          <p className="text-xs text-slate-400">
                            Last updated{" "}
                            {lastUpdated
                              ? `${Math.max(1, Math.floor((Date.now() - lastUpdated.getTime()) / 1000))}s ago`
                              : "just now"}
                          </p>
                        </div>

                        <div className="grid gap-3 xl:grid-cols-12">
                          <div className="space-y-3 xl:col-span-7">
                            <p className="text-xs uppercase tracking-[0.2em] text-slate-500">
                              Priority Signals
                            </p>
                            <div className="grid gap-3 sm:grid-cols-2">
                              <button
                                className="ops-card"
                                onClick={() =>
                                  setRoute({
                                    page: "incidents",
                                    incidentStatus: "active",
                                    incidentSeverity: "all",
                                    selectedIncident: "",
                                  })
                                }
                                type="button"
                              >
                                <p className="text-sm font-medium text-slate-200">
                                  Active Incidents
                                </p>
                                <p className="mt-3 font-['Space_Grotesk'] text-3xl font-semibold text-rose-300">
                                  {activeIncidents}
                                </p>
                              </button>
                              <button
                                className="ops-card"
                                onClick={() =>
                                  setRoute({
                                    page: "incidents",
                                    incidentStatus: "active",
                                    incidentSeverity: "high",
                                    selectedIncident: "",
                                  })
                                }
                                type="button"
                              >
                                <p className="text-sm font-medium text-slate-200">
                                  High Severity
                                </p>
                                <p className="mt-3 font-['Space_Grotesk'] text-3xl font-semibold text-rose-200">
                                  {incidentSeverityCounts.high +
                                    incidentSeverityCounts.disaster}
                                </p>
                              </button>
                              <button
                                className="ops-card"
                                onClick={() =>
                                  setRoute({
                                    page: "entities",
                                    deviceType: "all",
                                    deviceState: "offline",
                                    selectedDevice: "",
                                    jamfGroup: "",
                                    jamfShowHealthy: false,
                                  })
                                }
                                type="button"
                              >
                                <p className="text-sm font-medium text-slate-200">
                                  Offline Entities
                                </p>
                                <p className="mt-3 font-['Space_Grotesk'] text-3xl font-semibold text-amber-200">
                                  {summary?.hosts?.offline ?? 0}
                                </p>
                              </button>
                              {/* Services card moved to a contextual "Service Context" band below Fleet Snapshot */}
                            </div>
                          </div>

                          <div className="space-y-3 xl:col-span-5">
                            <p className="text-xs uppercase tracking-[0.2em] text-slate-500">
                              Fleet Snapshot
                            </p>
                            <button
                              className="ops-card w-full"
                              onClick={() =>
                                setRoute({
                                  page: "entities",
                                  deviceType: "all",
                                  deviceState: "online",
                                  selectedDevice: "",
                                  jamfGroup: "",
                                  jamfShowHealthy: false,
                                })
                              }
                              type="button"
                            >
                              <p className="text-sm font-medium text-slate-200">
                                Online / Total
                              </p>
                              <p className="mt-3 font-['Space_Grotesk'] text-3xl font-semibold text-emerald-300">
                                {onlineDevices}/{totalDevices}
                              </p>
                              <p className="mt-2 text-xs text-slate-400">
                                Current entity availability across the monitored
                                estate.
                              </p>
                            </button>
                            <button
                              className="ops-card w-full"
                              onClick={() =>
                                setRoute({
                                  page: "entities",
                                  deviceType: "all",
                                  deviceState: "all",
                                  selectedDevice: "",
                                  jamfGroup: "",
                                  jamfShowHealthy: false,
                                })
                              }
                              type="button"
                            >
                              <p className="text-sm font-medium text-slate-200">
                                Affected Entities
                              </p>
                              <p className="mt-3 font-['Space_Grotesk'] text-3xl font-semibold text-white">
                                {impactedEntities}
                              </p>
                              <p className="mt-2 text-xs text-slate-400">
                                Entities currently linked to active incidents.
                              </p>
                            </button>
                          </div>
                        </div>

                        {/* Service Context: moved out of primary KPI block; clicking opens Services view */}
                        <div className="space-y-3">
                          <p className="text-xs uppercase tracking-[0.2em] text-slate-500">
                            Service Context
                          </p>
                          <button
                            type="button"
                            className="ops-card w-full text-left"
                            onClick={() =>
                              setRoute({
                                page: "services",
                                selectedExternal:
                                  externalStatuses.length > 0
                                    ? externalStatuses[0].url
                                    : "",
                              })
                            }
                          >
                            <div className="flex items-center justify-between">
                              <p className="text-sm font-medium text-slate-200">
                                Service impact
                              </p>
                              <span className="text-xs text-slate-400">
                                User-facing services status
                              </span>
                            </div>
                            <p className="mt-1 text-xs text-slate-400">
                              External signals and third‑party reports — click
                              to open Services
                            </p>

                            <div className="mt-3 flex items-end gap-2">
                              <span className="font-['Space_Grotesk'] text-3xl font-semibold text-white">
                                {serviceUp}/{serviceTotal}
                              </span>
                              <span className="pb-1 text-xs uppercase tracking-[0.18em] text-slate-400">
                                online now
                              </span>
                            </div>

                            <p className="mt-2 text-xs text-slate-400">
                              {serviceTotal > 0
                                ? `${serviceDown} down • ${serviceAvailability}% available`
                                : "No services configured"}
                            </p>

                            <p className="mt-1 text-xs text-slate-400">
                              {externalStatuses.length === 0
                                ? "No external checks configured"
                                : externalStatuses.filter((s) => !s.ok).length >
                                    0
                                  ? `${externalStatuses.filter((s) => !s.ok).length} external reports detected`
                                  : "No widespread third‑party outages"}
                            </p>
                          </button>
                        </div>

                        <div className="space-y-3">
                          <p className="text-xs uppercase tracking-[0.2em] text-slate-500">
                            Entity Categories
                          </p>
                          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                            {deviceTypeCards.map((card) => {
                              const worstState =
                                card.offline > 0
                                  ? "offline"
                                  : card.unknown > 0
                                    ? "unknown"
                                    : "ok";
                              const dotClass =
                                worstState === "offline"
                                  ? "status-dot-offline"
                                  : worstState === "unknown"
                                    ? "status-dot-unknown"
                                    : "status-dot-online";
                              return (
                                <button
                                  key={card.key}
                                  className="ops-card text-left"
                                  onClick={() =>
                                    setRoute({
                                      page: "entities",
                                      deviceType: card.key,
                                      deviceState: "all",
                                      selectedDevice: "",
                                      jamfGroup: "",
                                      jamfShowHealthy: false,
                                    })
                                  }
                                  type="button"
                                >
                                  <div className="flex items-center justify-between">
                                    <span className="text-sm font-medium text-slate-200">
                                      {card.label}
                                    </span>
                                    <span
                                      className={dotClass}
                                      aria-hidden="true"
                                    />
                                  </div>

                                  <div className="mt-3 flex items-end gap-2">
                                    <span className="font-['Space_Grotesk'] text-3xl font-semibold text-white">
                                      {card.online}/{card.total}
                                    </span>
                                    <span className="pb-1 text-xs uppercase tracking-[0.18em] text-slate-400">
                                      online now
                                    </span>
                                  </div>

                                  <p className="mt-2 text-xs text-slate-400">
                                    {card.offline} offline • {card.unknown}{" "}
                                    unknown
                                  </p>
                                  <p className="mt-1 text-xs text-slate-500">
                                    {card.withIncidents} with incidents •{" "}
                                    {card.noIncidents} none recorded
                                  </p>
                                  <p className="mt-1 text-xs text-slate-500">
                                    {card.uptimeKnown} with uptime • status
                                    updated{" "}
                                    {card.lastStatusClock
                                      ? `${timeAgo(card.lastStatusClock)} ago`
                                      : "none recorded"}
                                  </p>
                                  <p className="mt-1 text-xs text-slate-400">
                                    Click to inspect this device type
                                  </p>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </section>
                    </div>
                  </div>
                )}

                {route.page === "incidents" && (
                  <section className="flex h-[calc(100vh-17rem)] min-h-[30rem] flex-col gap-4">
                    <div className="rounded-2xl border border-white/10 bg-slate-950/40 px-3 py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs uppercase tracking-[0.2em] text-slate-500">
                          incidents
                        </span>
                        <div className="ml-2 flex flex-wrap gap-2">
                          {["all", "active"].map((status) => (
                            <button
                              key={status}
                              type="button"
                              className={`ops-filter-chip ${route.incidentStatus === status ? "ops-filter-chip-active" : ""}`}
                              onClick={() =>
                                setRoute({
                                  page: "incidents",
                                  incidentStatus: status,
                                  selectedIncident: "",
                                })
                              }
                            >
                              {status}
                            </button>
                          ))}
                        </div>
                        <div className="ml-3 flex flex-wrap gap-2">
                          {["all", ...SEVERITY_ORDER].map((severity) => (
                            <button
                              key={severity}
                              type="button"
                              className={`ops-filter-chip ${route.incidentSeverity === severity ? "ops-filter-chip-active" : ""}`}
                              onClick={() =>
                                setRoute({
                                  page: "incidents",
                                  incidentSeverity: severity,
                                  selectedIncident: "",
                                })
                              }
                            >
                              {severity}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div className="flex min-h-0 flex-1 gap-4">
                      <div className="ops-list-panel min-h-0 w-full lg:w-[65%]">
                        <div className="ops-list-scroll">
                          {filteredIncidents.map((incident) => (
                            <button
                              key={incident.id}
                              type="button"
                              onClick={() =>
                                setRoute({
                                  page: "incidents",
                                  selectedIncident: incident.id,
                                })
                              }
                              className={`ops-list-row ${route.selectedIncident === incident.id ? "ops-list-row-active" : ""}`}
                            >
                              <div className="flex items-center gap-3">
                                <span
                                  className={`status-dot ${severityDotClass(incident.severity)}`}
                                />
                                <span className="ops-row-title">
                                  {incident.name}
                                </span>
                              </div>
                              <span className="ops-row-meta">
                                {incident.severity}
                              </span>
                              <span className="ops-row-context">
                                {incident.summary}
                              </span>
                              <span className="ops-row-time">
                                {timeAgo(incident.clock)}
                              </span>
                            </button>
                          ))}
                          {filteredIncidents.length === 0 && (
                            <div className="ops-empty">
                              no incidents in current scope
                            </div>
                          )}
                        </div>
                      </div>

                      <aside className="ops-drawer hidden lg:block lg:w-[35%]">
                        {selectedIncident ? (
                          <div className="ops-drawer-scroll">
                            <div className="ops-drawer-head">
                              <div>
                                <p className="ops-drawer-kicker">incident</p>
                                <h2>{selectedIncident.name}</h2>
                              </div>
                              <button
                                className="ops-drawer-close"
                                onClick={() =>
                                  setRoute({
                                    page: "incidents",
                                    selectedIncident: "",
                                  })
                                }
                                type="button"
                              >
                                close
                              </button>
                            </div>
                            <section className="ops-drawer-section">
                              <h3>Overview</h3>
                              <p>State: active</p>
                              <p>
                                Last change: {timeAgo(selectedIncident.clock)}{" "}
                                ago
                              </p>
                              <p>Impact: {selectedIncident.hostName}</p>
                            </section>
                            <section className="ops-drawer-section">
                              <h3>Details</h3>
                              <p>Entity: {selectedIncident.hostName}</p>
                              <p>Severity: {selectedIncident.severity}</p>
                              <p>Source id: {selectedIncident.hostId}</p>
                            </section>
                            <section className="ops-drawer-section">
                              <h3>Errors / Alerts</h3>
                              <p>{selectedIncident.name}</p>
                              <p>
                                Acknowledged:{" "}
                                {selectedIncident.acknowledged ? "yes" : "no"}
                              </p>
                            </section>
                            <section className="ops-drawer-section">
                              <h3>Timeline</h3>
                              <p>
                                {timeAgo(selectedIncident.clock)} ago - alert
                                raised
                              </p>
                              <p>
                                {selectedIncident.acknowledged
                                  ? "acknowledged"
                                  : "awaiting acknowledgment"}
                              </p>
                            </section>
                          </div>
                        ) : (
                          <div className="ops-empty">
                            select an incident to inspect details
                          </div>
                        )}
                      </aside>
                    </div>
                  </section>
                )}

                {route.page === "services" && (
                  <section className="flex h-[calc(100vh-17rem)] min-h-[30rem] flex-col gap-4">
                    <div className="rounded-2xl border border-white/10 bg-slate-950/40 px-3 py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs uppercase tracking-[0.2em] text-slate-500">
                          services
                        </span>
                      </div>
                    </div>

                    <div className="flex min-h-0 flex-1 gap-4">
                      <div className="ops-list-panel min-h-0 w-full lg:w-[65%]">
                        <div className="ops-list-scroll">
                          {externalStatuses.map((s) => (
                            <button
                              key={s.url}
                              type="button"
                              onClick={() =>
                                setRoute({
                                  page: "services",
                                  selectedExternal: s.url,
                                })
                              }
                              className={`ops-list-row ${route.selectedExternal === s.url ? "ops-list-row-active" : ""}`}
                            >
                              <div className="flex items-center gap-3">
                                <span
                                  className={`status-dot ${isServiceUp(s) ? "status-dot-online" : "status-dot-offline"}`}
                                />
                                <span className="ops-row-title">
                                  {s.label || hostFromUrl(s.url)}
                                </span>
                              </div>
                              <span className="ops-row-meta">service</span>
                              <span className="ops-row-context">
                                {hostFromUrl(s.url)}
                                {s.code ? ` • HTTP ${s.code}` : ""}
                                {s.reason ? ` • ${s.reason}` : ""}
                              </span>
                              <span className="ops-row-time">
                                {s.checkedAt ? timeAgo(s.checkedAt) : "unknown"}
                              </span>
                            </button>
                          ))}
                          {externalStatuses.length === 0 && (
                            <div className="ops-empty">
                              no services configured
                            </div>
                          )}
                        </div>
                      </div>

                      <aside className="ops-drawer hidden lg:block lg:w-[35%]">
                        {route.selectedExternal ? (
                          <div className="ops-drawer-scroll">
                            <div className="ops-drawer-head">
                              <div>
                                <p className="ops-drawer-kicker">service</p>
                                <h2>
                                  {selectedService
                                    ? selectedService.label ||
                                      hostFromUrl(selectedService.url)
                                    : "Service"}
                                </h2>
                              </div>
                              <button
                                className="ops-drawer-close"
                                onClick={() =>
                                  setRoute({
                                    page: "services",
                                    selectedExternal: "",
                                  })
                                }
                                type="button"
                              >
                                close
                              </button>
                            </div>

                            {selectedService ? (
                              <>
                                <section className="ops-drawer-section">
                                  <h3>Overview</h3>
                                  <p>
                                    State:{" "}
                                    <span
                                      className={`status-dot ${isServiceUp(selectedService) ? "status-dot-online" : "status-dot-offline"}`}
                                    />{" "}
                                    {isServiceUp(selectedService)
                                      ? "Up"
                                      : "Down"}
                                  </p>
                                  <p>HTTP: {selectedService.code ?? "—"}</p>
                                  <p>
                                    Checked:{" "}
                                    {selectedService.checkedAt
                                      ? `${timeAgo(selectedService.checkedAt)} ago`
                                      : "unknown"}
                                  </p>
                                  <p>Reason: {selectedService.reason || "—"}</p>
                                  <p>
                                    URL:{" "}
                                    <a
                                      href={selectedService.url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                    >
                                      {selectedService.url}
                                    </a>
                                  </p>
                                </section>
                                <section className="ops-drawer-section">
                                  <h3>Details</h3>
                                  <p>Label: {selectedService.label || "—"}</p>
                                  <p>
                                    Host: {hostFromUrl(selectedService.url)}
                                  </p>
                                </section>
                              </>
                            ) : (
                              <div className="ops-empty">service not found</div>
                            )}
                          </div>
                        ) : (
                          <div className="ops-empty">
                            select a service to inspect details
                          </div>
                        )}
                      </aside>
                    </div>
                  </section>
                )}

                {route.page === "entities" && (
                  <section className="flex h-[calc(100vh-17rem)] min-h-[30rem] flex-col gap-4">
                    <div className="rounded-2xl border border-white/10 bg-slate-950/40 px-3 py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs uppercase tracking-[0.2em] text-slate-500">
                          entities
                        </span>
                        <div className="ml-2 flex flex-wrap gap-2">
                          {[
                            "all",
                            "camera",
                            "jamf",
                            "switch",
                            "server",
                            "wireless",
                            "printer",
                            "firewall",
                            "other",
                          ].map((type) => (
                            <button
                              key={type}
                              type="button"
                              className={`ops-filter-chip ${route.deviceType === type ? "ops-filter-chip-active" : ""}`}
                              onClick={() =>
                                setRoute({
                                  page: "entities",
                                  deviceType: type,
                                  selectedDevice: "",
                                  jamfGroup: "",
                                  jamfShowHealthy: false,
                                  group: "",
                                })
                              }
                            >
                              {type === "jamf" ? "Jamf School" : type}
                            </button>
                          ))}
                        </div>
                        {route.deviceType !== "jamf" ? (
                          <div className="ml-3 flex flex-wrap gap-2">
                            {["all", "online", "offline", "unknown"].map(
                              (state) => (
                                <button
                                  key={state}
                                  type="button"
                                  className={`ops-filter-chip ${route.deviceState === state ? "ops-filter-chip-active" : ""}`}
                                  onClick={() =>
                                    setRoute({
                                      page: "entities",
                                      deviceState: state,
                                      selectedDevice: "",
                                    })
                                  }
                                >
                                  {state}
                                </button>
                              ),
                            )}
                          </div>
                        ) : (
                          <p className="ml-3 text-xs text-slate-400">
                            Jamf groups exclude All Devices cards and prioritize
                            Offline, Late, and Unknown devices by default.
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex min-h-0 flex-1 gap-4">
                      <div className="min-h-0 w-full lg:w-[65%]">
                        {(() => {
                          if (route.deviceType === "jamf" && !route.jamfGroup) {
                            return (
                              <div className="ops-list-panel min-h-0 h-full w-full">
                                <div className="ops-list-scroll p-1">
                                  <div className="space-y-3 p-1">
                                    <article className="ops-card text-left">
                                      <div className="flex items-center justify-between">
                                        <p className="text-sm font-medium text-slate-100">
                                          Jamf School (All Devices)
                                        </p>
                                        <span
                                          className={`status-dot ${jamfGlobalSummary.worstState === "offline" ? "status-dot-offline" : jamfGlobalSummary.worstState === "late" ? "status-dot-warning" : "status-dot-online"}`}
                                        />
                                      </div>
                                      <div className="mt-3 flex items-end gap-2">
                                        <span className="font-['Space_Grotesk'] text-3xl font-semibold text-white">
                                          {jamfGlobalSummary.online}/
                                          {jamfGlobalSummary.total}
                                        </span>
                                        <span className="pb-1 text-xs uppercase tracking-[0.18em] text-slate-400">
                                          online now
                                        </span>
                                      </div>
                                      <p className="mt-2 text-xs text-slate-300">
                                        {jamfGlobalSummary.offline} offline •{" "}
                                        {jamfGlobalSummary.late} late •{" "}
                                        {jamfGlobalSummary.unknown} unknown
                                      </p>
                                      <p className="mt-1 text-xs text-slate-500">
                                        Global Jamf scope. Select a group below
                                        to investigate devices.
                                      </p>
                                    </article>

                                    <div className="grid gap-3 sm:grid-cols-2">
                                      {jamfGroupCards.map((group) => (
                                        <button
                                          key={group.groupName}
                                          className="ops-card text-left"
                                          type="button"
                                          onClick={() =>
                                            setRoute({
                                              page: "entities",
                                              deviceType: "jamf",
                                              jamfGroup: group.groupName,
                                              jamfShowHealthy: false,
                                              selectedDevice: "",
                                            })
                                          }
                                        >
                                          <div className="flex items-center justify-between">
                                            <p className="text-sm font-medium text-slate-100">
                                              {group.groupName}
                                            </p>
                                            <span
                                              className={`status-dot ${group.worstState === "offline" ? "status-dot-offline" : group.worstState === "late" ? "status-dot-warning" : "status-dot-online"}`}
                                            />
                                          </div>
                                          <div className="mt-3 flex items-end gap-2">
                                            <span className="font-['Space_Grotesk'] text-3xl font-semibold text-white">
                                              {group.online}/{group.total}
                                            </span>
                                            <span className="pb-1 text-xs uppercase tracking-[0.18em] text-slate-400">
                                              online now
                                            </span>
                                          </div>
                                          <p className="mt-2 text-xs text-slate-300">
                                            {group.offline} offline •{" "}
                                            {group.late} late • {group.unknown}{" "}
                                            unknown
                                          </p>
                                          <p className="mt-1 text-xs text-slate-500">
                                            Click to inspect this Jamf group
                                          </p>
                                        </button>
                                      ))}
                                      {jamfGroupCards.length === 0 && (
                                        <div className="ops-empty sm:col-span-2">
                                          no Jamf groups found
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                </div>
                              </div>
                            );
                          }

                          if (route.deviceType !== "jamf" && !route.group) {
                            return (
                              <div className="ops-list-panel min-h-0 h-full w-full">
                                <div className="ops-list-scroll p-1">
                                  <div className="space-y-3 p-1">
                                    <div className="grid gap-3 sm:grid-cols-2">
                                      {(typeGroups || []).map((group) => (
                                        <button
                                          key={group.groupName}
                                          className="ops-card text-left"
                                          type="button"
                                          onClick={() =>
                                            setRoute({
                                              page: "entities",
                                              deviceType: route.deviceType,
                                              group: group.groupName,
                                              selectedDevice: "",
                                            })
                                          }
                                        >
                                          <div className="flex items-center justify-between">
                                            <p className="text-sm font-medium text-slate-100">
                                              {group.groupName}
                                            </p>
                                            <span
                                              className={`status-dot ${group.worstState === "offline" ? "status-dot-offline" : group.worstState === "unknown" ? "status-dot-warning" : "status-dot-online"}`}
                                            />
                                          </div>
                                          <div className="mt-3 flex items-end gap-2">
                                            <span className="font-['Space_Grotesk'] text-3xl font-semibold text-white">
                                              {group.online}/{group.total}
                                            </span>
                                            <span className="pb-1 text-xs uppercase tracking-[0.18em] text-slate-400">
                                              online now
                                            </span>
                                          </div>
                                          <p className="mt-2 text-xs text-slate-300">
                                            {group.offline} offline •{" "}
                                            {group.unknown} unknown
                                          </p>
                                          <p className="mt-1 text-xs text-slate-500">
                                            Click to inspect this group
                                          </p>
                                        </button>
                                      ))}
                                      {typeGroups.length === 0 && (
                                        <div className="ops-empty sm:col-span-2">
                                          no groups found
                                        </div>
                                      )}
                                    </div>

                                    <div className="mt-4 rounded-2xl border border-white/10 bg-slate-950/35 px-2 py-2">
                                      <p className="px-2 py-1 text-xs uppercase tracking-[0.2em] text-slate-500">
                                        Devices
                                      </p>
                                      {(nonJamfDevicesInGroup || []).map(
                                        (device) => (
                                          <button
                                            key={device.hostid}
                                            type="button"
                                            onClick={() =>
                                              setRoute({
                                                page: "entities",
                                                selectedDevice: String(
                                                  device.hostid,
                                                ),
                                              })
                                            }
                                            className={`ops-list-row ${route.selectedDevice === String(device.hostid) ? "ops-list-row-active" : ""}`}
                                          >
                                            <div className="flex items-center gap-3">
                                              <span
                                                className={`status-dot ${stateDotClass(device.state)}`}
                                              />
                                              <span className="ops-row-title">
                                                {device.name || device.host}
                                              </span>
                                            </div>
                                            <span className="ops-row-meta">
                                              {device.type}
                                            </span>
                                            <span className="ops-row-context">
                                              {getPrimaryIp(device)} -{" "}
                                              {getPrimaryRole(device)} - uptime{" "}
                                              {formatUptime(
                                                device.uptimeSeconds,
                                              )}{" "}
                                              - {device.incidentCount} incidents
                                            </span>
                                            <span className="ops-row-time">
                                              {formatRecordedChange(
                                                device.lastChangeClock,
                                              )}
                                            </span>
                                          </button>
                                        ),
                                      )}
                                      {nonJamfDevicesInGroup.length === 0 && (
                                        <div className="ops-empty">
                                          no entities in current scope
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                </div>
                              </div>
                            );
                          }

                          return (
                            <div className="ops-list-panel min-h-0 h-full w-full">
                              <div className="ops-list-scroll">
                                {route.deviceType === "jamf" &&
                                  route.jamfGroup && (
                                    <div className="mb-3 rounded-2xl border border-white/10 bg-slate-950/45 px-3 py-3">
                                      <div className="flex flex-wrap items-center justify-between gap-3">
                                        <div>
                                          <p className="text-xs uppercase tracking-[0.2em] text-slate-500">
                                            Jamf group
                                          </p>
                                          <p className="mt-1 text-sm text-slate-200">
                                            {route.jamfGroup}
                                          </p>
                                          <p className="mt-1 text-xs text-slate-400">
                                            Default view prioritizes offline,
                                            late, and unknown devices.
                                          </p>
                                          <p className="mt-1 text-xs text-slate-400">
                                            Showing {jamfDevicesInGroup.length}/
                                            {jamfGroupDeviceTotals.total}{" "}
                                            devices
                                            {!route.jamfShowHealthy &&
                                            jamfGroupDeviceTotals.hiddenHealthy >
                                              0
                                              ? ` • ${jamfGroupDeviceTotals.hiddenHealthy} healthy hidden`
                                              : ""}
                                          </p>
                                        </div>
                                        <div className="flex gap-2">
                                          <button
                                            type="button"
                                            className="ops-filter-chip"
                                            onClick={() =>
                                              setRoute({
                                                page: "entities",
                                                deviceType: "jamf",
                                                jamfGroup: "",
                                                selectedDevice: "",
                                              })
                                            }
                                          >
                                            all Jamf groups
                                          </button>
                                          <button
                                            type="button"
                                            className={`ops-filter-chip ${route.jamfShowHealthy ? "ops-filter-chip-active" : ""}`}
                                            onClick={() =>
                                              setRoute({
                                                page: "entities",
                                                deviceType: "jamf",
                                                jamfShowHealthy:
                                                  !route.jamfShowHealthy,
                                                selectedDevice: "",
                                              })
                                            }
                                          >
                                            {route.jamfShowHealthy
                                              ? "hide healthy"
                                              : "show healthy"}
                                          </button>
                                        </div>
                                      </div>
                                    </div>
                                  )}

                                {route.deviceType !== "jamf" && route.group && (
                                  <div className="mb-3 rounded-2xl border border-white/10 bg-slate-950/45 px-3 py-3">
                                    <div className="flex flex-wrap items-center justify-between gap-3">
                                      <div>
                                        <p className="text-xs uppercase tracking-[0.2em] text-slate-500">
                                          Group
                                        </p>
                                        <p className="mt-1 text-sm text-slate-200">
                                          {route.group}
                                        </p>
                                        <p className="mt-1 text-xs text-slate-400">
                                          Showing {nonJamfDevicesInGroup.length}{" "}
                                          devices in this group.
                                        </p>
                                      </div>
                                      <button
                                        type="button"
                                        className="ops-filter-chip"
                                        onClick={() =>
                                          setRoute({
                                            page: "entities",
                                            group: "",
                                            selectedDevice: "",
                                          })
                                        }
                                      >
                                        all groups
                                      </button>
                                    </div>
                                  </div>
                                )}

                                {(route.deviceType === "jamf"
                                  ? jamfDevicesInGroup
                                  : nonJamfDevicesInGroup
                                ).map((device) => (
                                  <button
                                    key={device.hostid}
                                    type="button"
                                    onClick={() =>
                                      setRoute({
                                        page: "entities",
                                        selectedDevice: String(device.hostid),
                                      })
                                    }
                                    className={`ops-list-row ${route.selectedDevice === String(device.hostid) ? "ops-list-row-active" : ""}`}
                                  >
                                    {route.deviceType === "jamf" ? (
                                      <>
                                        <div className="flex items-center gap-3">
                                          <span
                                            className={`status-dot ${jamfStatusBadgeClass(jamfDeviceState(device))}`}
                                          />
                                          <span className="ops-row-title">
                                            {device.name || device.host}
                                          </span>
                                        </div>
                                        <span className="ops-row-meta">
                                          {jamfStatusLabel(
                                            jamfDeviceState(device),
                                          )}
                                        </span>
                                        <span className="ops-row-context">
                                          Last seen {formatJamfLastSeen(device)}
                                        </span>
                                        <span className="ops-row-time">
                                          {formatJamfLastSeen(device)}
                                        </span>
                                      </>
                                    ) : (
                                      <>
                                        <div className="flex items-center gap-3">
                                          <span
                                            className={`status-dot ${stateDotClass(device.state)}`}
                                          />
                                          <span className="ops-row-title">
                                            {device.name || device.host}
                                          </span>
                                        </div>
                                        <span className="ops-row-meta">
                                          {device.type}
                                        </span>
                                        <span className="ops-row-context">
                                          {getPrimaryIp(device)} -{" "}
                                          {getPrimaryRole(device)} - uptime{" "}
                                          {formatUptime(device.uptimeSeconds)} -{" "}
                                          {device.incidentCount} incidents
                                        </span>
                                        <span className="ops-row-time">
                                          {formatRecordedChange(
                                            device.lastChangeClock,
                                          )}
                                        </span>
                                      </>
                                    )}
                                  </button>
                                ))}

                                {(route.deviceType === "jamf"
                                  ? jamfDevicesInGroup.length
                                  : nonJamfDevicesInGroup.length) === 0 && (
                                  <div className="ops-empty">
                                    {route.deviceType === "jamf" &&
                                    route.jamfGroup
                                      ? "no devices in this Jamf view; try showing healthy devices"
                                      : "no entities in current scope"}
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })()}
                      </div>

                      <aside className="ops-drawer hidden lg:block lg:w-[35%]">
                        {selectedDevice ? (
                          <div className="ops-drawer-scroll">
                            <div className="ops-drawer-head">
                              <div>
                                <p className="ops-drawer-kicker">entity</p>
                                <h2>
                                  {selectedDevice.name || selectedDevice.host}
                                </h2>
                              </div>
                              <button
                                className="ops-drawer-close"
                                onClick={() =>
                                  setRoute({
                                    page: "entities",
                                    selectedDevice: "",
                                  })
                                }
                                type="button"
                              >
                                close
                              </button>
                            </div>
                            {selectedDevice.type === "jamf" ? (
                              <>
                                <section className="ops-drawer-section">
                                  <h3>Overview</h3>
                                  <p>
                                    Status:{" "}
                                    {jamfStatusLabel(
                                      jamfDeviceState(selectedDevice),
                                    )}
                                  </p>
                                  <p>
                                    Last seen:{" "}
                                    {jamfLastSeenAbsolute(selectedDevice)}
                                  </p>
                                  <p>
                                    Last seen age:{" "}
                                    {formatJamfLastSeen(selectedDevice)}
                                  </p>
                                  <p>
                                    Health state:{" "}
                                    {jamfHealthState(selectedDevice)}
                                  </p>
                                </section>
                                <section className="ops-drawer-section">
                                  <h3>Network</h3>
                                  <p>
                                    Last reported IP:{" "}
                                    {getPrimaryIp(selectedDevice) !== "no-ip"
                                      ? getPrimaryIp(selectedDevice)
                                      : "IP not reported by Jamf"}
                                  </p>
                                </section>
                                <section className="ops-drawer-section">
                                  <h3>Groups</h3>
                                  <p>
                                    {jamfGroupsForEntity(
                                      selectedDevice,
                                    ).all.join(", ")}
                                  </p>
                                </section>
                                <section className="ops-drawer-section">
                                  <h3>Incidents</h3>
                                  {selectedDeviceIncidents.length > 0 ? (
                                    <>
                                      {selectedDeviceIncidents.map(
                                        (incident) => (
                                          <p key={incident.id}>
                                            {incident.severity}: {incident.name}
                                          </p>
                                        ),
                                      )}
                                    </>
                                  ) : (
                                    <p>No active incidents</p>
                                  )}
                                </section>
                              </>
                            ) : (
                              <>
                                <section className="ops-drawer-section">
                                  <h3>Overview</h3>
                                  <p>State: {selectedDevice.state}</p>
                                  <p>
                                    Last change:{" "}
                                    {selectedDevice.lastChangeClock
                                      ? `${timeAgo(selectedDevice.lastChangeClock)} ago`
                                      : "none recorded"}
                                  </p>
                                  <p>
                                    Impact: {getEntityImpact(selectedDevice)}
                                  </p>
                                </section>
                                <section className="ops-drawer-section">
                                  <h3>Details</h3>
                                  <p>
                                    Name:{" "}
                                    {selectedDevice.name || selectedDevice.host}
                                  </p>
                                  <p>Type: {selectedDevice.entityType}</p>
                                  <p>Class: {selectedDevice.type}</p>
                                  <p>
                                    Status updated:{" "}
                                    {selectedDevice.statusUpdatedClock
                                      ? `${timeAgo(selectedDevice.statusUpdatedClock)} ago`
                                      : "none recorded"}
                                  </p>
                                  <p>
                                    Uptime:{" "}
                                    {formatUptime(selectedDevice.uptimeSeconds)}
                                  </p>
                                  <p>IP: {getPrimaryIp(selectedDevice)}</p>
                                  <p>Role: {getPrimaryRole(selectedDevice)}</p>
                                </section>
                                <section className="ops-drawer-section">
                                  <h3>Errors / Alerts</h3>
                                  <p>
                                    Related active incidents:{" "}
                                    {selectedDeviceIncidents.length}
                                  </p>
                                  <p>
                                    Highest severity:{" "}
                                    {selectedDevice.highestSeverity}
                                  </p>
                                </section>
                                <section className="ops-drawer-section">
                                  <h3>Timeline</h3>
                                  <p>Current state: {selectedDevice.state}</p>
                                  <p>
                                    Latest incident change:{" "}
                                    {selectedDevice.lastChangeClock
                                      ? `${timeAgo(selectedDevice.lastChangeClock)} ago`
                                      : "none recorded"}
                                  </p>
                                  <p>
                                    Monitoring status:{" "}
                                    {selectedDevice.status === "0"
                                      ? "enabled"
                                      : "disabled"}
                                  </p>
                                </section>
                              </>
                            )}
                          </div>
                        ) : (
                          <div className="ops-empty">
                            select an entity to inspect details
                          </div>
                        )}
                      </aside>
                    </div>
                  </section>
                )}
              </>
            )}
          </main>
        </div>
      </div>
    </div>
  );
}
