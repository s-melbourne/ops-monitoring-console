import { useState } from "react";

function StatusBadge({ available }) {
  const map = {
    1: {
      label: "Online",
      cls: "border-emerald-400/30 bg-emerald-400/15 text-emerald-100",
      dot: "bg-emerald-300",
    },
    2: {
      label: "Offline",
      cls: "border-rose-400/30 bg-rose-400/15 text-rose-100",
      dot: "bg-rose-300",
    },
    0: {
      label: "Unknown",
      cls: "border-amber-300/30 bg-amber-300/15 text-amber-50",
      dot: "bg-amber-200",
    },
  };
  const s = map[available] || map["0"];
  return (
    <span
      className={`inline-flex items-center gap-2 rounded-full border px-2.5 py-1 text-[11px] font-medium ${s.cls}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${s.dot}`} />
      {s.label}
    </span>
  );
}

export default function DeviceGrid({ hosts, detailed = false }) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");

  const filtered = hosts.filter((h) => {
    const available = String(h.available ?? "0");
    const hostName = h.name || h.host || "Unnamed host";
    const matchSearch =
      hostName.toLowerCase().includes(search.toLowerCase()) ||
      h.interfaces?.[0]?.ip?.includes(search);
    const matchFilter =
      filter === "all" ||
      (filter === "online" && available === "1") ||
      (filter === "offline" && available === "2") ||
      (filter === "unknown" && available === "0");
    return matchSearch && matchFilter;
  });

  return (
    <div className="pt-2">
      <div className="mb-5 flex flex-wrap items-center gap-3 rounded-3xl border border-white/10 bg-white/[0.035] p-3">
        <input
          type="text"
          placeholder="Search devices..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="w-full rounded-2xl border border-white/10 bg-slate-950/50 px-4 py-3 text-sm text-slate-100 placeholder-slate-500 outline-none transition focus:border-cyan-300/40 focus:ring-2 focus:ring-cyan-300/10 sm:w-72"
        />
        {["all", "online", "offline", "unknown"].map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={`rounded-full px-4 py-2 text-sm font-medium capitalize transition-all ${
              filter === f
                ? "bg-cyan-300/15 text-white ring-1 ring-cyan-300/30"
                : "bg-slate-900/70 text-slate-400 ring-1 ring-white/5 hover:text-white"
            }`}
          >
            {f}
          </button>
        ))}
        <span className="ml-auto rounded-full bg-white/[0.04] px-4 py-2 text-sm text-slate-300">
          {filtered.length} devices visible
        </span>
      </div>

      <div
        className={`grid gap-4 ${detailed ? "grid-cols-1 xl:grid-cols-2" : "grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4"}`}
      >
        {filtered.map((host) => (
          <div
            key={host.hostid}
            className={`group relative overflow-hidden rounded-[26px] border p-4 transition duration-200 hover:-translate-y-1 ${
              String(host.available ?? "0") === "1"
                ? "border-emerald-400/20 bg-emerald-400/[0.045] hover:border-emerald-300/40"
                : String(host.available ?? "0") === "2"
                  ? "border-rose-400/20 bg-rose-400/[0.045] hover:border-rose-300/40"
                  : "border-amber-300/15 bg-white/[0.035] hover:border-amber-200/35"
            }`}
          >
            <div className="absolute inset-x-0 top-0 h-24 bg-gradient-to-br from-white/10 via-white/[0.03] to-transparent opacity-70" />
            <div className="relative flex items-start justify-between gap-3">
              <div className="space-y-2">
                <p className="max-w-[16rem] font-['Space_Grotesk'] text-lg font-semibold leading-tight text-white">
                  {host.name || host.host || "Unnamed host"}
                </p>
                <p className="text-xs uppercase tracking-[0.26em] text-slate-500">
                  Host ID {host.hostid}
                </p>
              </div>
              <StatusBadge available={String(host.available ?? "0")} />
            </div>

            <div className="relative mt-6 grid gap-3 rounded-2xl border border-white/8 bg-slate-950/35 p-3 text-sm text-slate-300">
              <div className="flex items-center justify-between gap-3">
                <span className="text-slate-500">Primary IP</span>
                <span className="font-medium text-slate-100">
                  {host.interfaces?.[0]?.ip || "Unavailable"}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-slate-500">Interface Type</span>
                <span className="font-medium text-slate-100">
                  {host.interfaces?.[0]?.type === "2" ? "SNMP" : "Agent"}
                </span>
              </div>
            </div>

            {detailed && host.groups?.length > 0 && (
              <div className="relative mt-4 flex flex-wrap gap-2">
                {host.groups.map((g) => (
                  <span
                    key={g.name}
                    className="rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 text-xs text-slate-200"
                  >
                    {g.name}
                  </span>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      {filtered.length === 0 && (
        <div className="rounded-3xl border border-dashed border-white/10 py-16 text-center text-slate-500">
          No devices matched the current search or availability filter.
        </div>
      )}
    </div>
  );
}
