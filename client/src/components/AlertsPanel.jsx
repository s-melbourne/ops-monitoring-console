const SEVERITY = {
  0: { label: "Not classified", cls: "bg-slate-600" },
  1: { label: "Info", cls: "bg-blue-600" },
  2: { label: "Warning", cls: "bg-yellow-500 text-slate-900" },
  3: { label: "Average", cls: "bg-orange-500" },
  4: { label: "High", cls: "bg-red-500" },
  5: { label: "Disaster", cls: "bg-red-700 animate-pulse" },
};

function timeAgo(unixTimestamp) {
  const diff = Math.floor(Date.now() / 1000) - parseInt(unixTimestamp);
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

export default function AlertsPanel({ alerts, hosts }) {
  const hostMap = Object.fromEntries(
    hosts.map((h) => [h.hostid, h.name || h.host]),
  );

  if (alerts.length === 0) {
    return (
      <div className="flex h-72 flex-col items-center justify-center rounded-[28px] border border-emerald-400/20 bg-emerald-400/[0.06] text-center text-emerald-300">
        <span className="mb-4 text-5xl">✓</span>
        <p className="font-['Space_Grotesk'] text-2xl font-semibold text-white">
          No active problems
        </p>
        <p className="mt-2 text-sm text-emerald-100/80">
          All systems are currently reporting healthy status.
        </p>
      </div>
    );
  }

  return (
    <div className="pt-2">
      <div className="mb-5 flex items-end justify-between gap-4">
        <div>
          <p className="text-xs uppercase tracking-[0.28em] text-slate-500">
            Incident Queue
          </p>
          <h2 className="mt-2 font-['Space_Grotesk'] text-2xl font-semibold text-white">
            {alerts.length} active problem{alerts.length !== 1 ? "s" : ""}
          </h2>
        </div>
        <p className="text-sm text-slate-400">Sorted by newest event first</p>
      </div>

      <div className="space-y-3">
        {alerts.map((alert) => {
          const sev = SEVERITY[alert.severity] || SEVERITY["0"];
          return (
            <div
              key={alert.eventid}
              className="overflow-hidden rounded-[26px] border border-white/10 bg-white/[0.035]"
            >
              <div className="flex flex-col gap-4 p-5 lg:flex-row lg:items-start lg:justify-between">
                <div className="flex min-w-0 flex-1 items-start gap-4">
                  <span
                    className={`mt-1 inline-flex rounded-full px-3 py-1 text-xs font-bold whitespace-nowrap text-white ${sev.cls}`}
                  >
                    {sev.label}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="font-['Space_Grotesk'] text-lg font-semibold text-white">
                      {alert.name}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2 text-xs text-slate-400">
                      {hostMap[alert.objectid] && (
                        <span className="rounded-full border border-white/10 bg-slate-950/40 px-3 py-1 text-slate-300">
                          {hostMap[alert.objectid]}
                        </span>
                      )}
                      <span className="rounded-full border border-white/10 bg-slate-950/40 px-3 py-1 text-slate-300">
                        Event {alert.eventid}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="grid min-w-[11rem] gap-2 rounded-2xl border border-white/10 bg-slate-950/35 px-4 py-3 text-right text-xs text-slate-400">
                  <div>
                    <p className="uppercase tracking-[0.24em] text-slate-500">
                      Detected
                    </p>
                    <p className="mt-1 text-sm font-medium text-slate-100">
                      {timeAgo(alert.clock)}
                    </p>
                  </div>
                  <div>
                    <p className="uppercase tracking-[0.24em] text-slate-500">
                      Status
                    </p>
                    <p
                      className={`mt-1 text-sm font-medium ${alert.acknowledges > 0 ? "text-emerald-300" : "text-amber-200"}`}
                    >
                      {alert.acknowledges > 0
                        ? "Acknowledged"
                        : "Unacknowledged"}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
