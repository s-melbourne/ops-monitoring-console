export default function SummaryBar({ summary }) {
  const { hosts, problems } = summary;

  const stats = [
    {
      label: "Total Devices",
      value: hosts.total,
      accent: "from-slate-200/20 via-slate-200/10 to-transparent",
      valueColor: "text-white",
    },
    {
      label: "Online",
      value: hosts.online,
      accent: "from-emerald-400/30 via-emerald-300/10 to-transparent",
      valueColor: "text-emerald-300",
    },
    {
      label: "Offline",
      value: hosts.offline,
      accent: "from-rose-400/30 via-rose-300/10 to-transparent",
      valueColor: "text-rose-300",
    },
    {
      label: "Unknown",
      value: hosts.unknown,
      accent: "from-amber-300/30 via-amber-200/10 to-transparent",
      valueColor: "text-amber-200",
    },
    {
      label: "Active Problems",
      value: problems.total,
      accent:
        problems.total > 0
          ? "from-rose-500/30 via-rose-300/10 to-transparent"
          : "from-emerald-400/25 via-emerald-200/10 to-transparent",
      valueColor: problems.total > 0 ? "text-rose-300" : "text-emerald-300",
    },
    {
      label: "Disaster",
      value: problems.disaster,
      accent: "from-red-700/35 via-red-500/10 to-transparent",
      valueColor: "text-red-300",
    },
    {
      label: "High",
      value: problems.high,
      accent: "from-orange-500/35 via-orange-300/10 to-transparent",
      valueColor: "text-orange-200",
    },
    {
      label: "Warning",
      value: problems.warning,
      accent: "from-yellow-400/35 via-yellow-200/10 to-transparent",
      valueColor: "text-yellow-200",
    },
  ];

  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4 2xl:grid-cols-8">
      {stats.map((stat) => (
        <div
          key={stat.label}
          className="relative overflow-hidden rounded-3xl border border-white/10 bg-white/[0.035] px-4 py-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]"
        >
          <div
            className={`absolute inset-x-0 top-0 h-16 bg-gradient-to-r ${stat.accent}`}
          />
          <div className="relative">
            <p className="text-[0.68rem] uppercase tracking-[0.24em] text-slate-400">
              {stat.label}
            </p>
            <p
              className={`mt-3 font-['Space_Grotesk'] text-3xl font-bold ${stat.valueColor}`}
            >
              {stat.value}
            </p>
          </div>
        </div>
      ))}
    </div>
  );
}
