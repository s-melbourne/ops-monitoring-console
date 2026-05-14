const DEVICE_TYPES = [
  {
    key: "camera",
    label: "Cameras",
    accent: "from-sky-400/30 via-sky-300/10 to-transparent",
    ring: "border-sky-300/20",
    icon: CameraIcon,
    matches: [/camera/, /cctv/, /\bcam\b/],
  },
  {
    key: "switch",
    label: "Switches",
    accent: "from-cyan-400/30 via-cyan-300/10 to-transparent",
    ring: "border-cyan-300/20",
    icon: SwitchIcon,
    matches: [/switch/, /edge-sw/, /core-sw/, /\bsw\d/, /\bsw\b/],
  },
  {
    key: "server",
    label: "Servers",
    accent: "from-violet-400/30 via-violet-300/10 to-transparent",
    ring: "border-violet-300/20",
    icon: ServerIcon,
    matches: [
      /server/,
      /zabbix/,
      /vmh/,
      /dhcp/,
      /dc/,
      /sql/,
      /web/,
      /app/,
      /ilo/,
      /idrac/,
      /esx/,
      /esxi/,
    ],
  },
  {
    key: "wireless",
    label: "Wireless",
    accent: "from-emerald-400/30 via-emerald-300/10 to-transparent",
    ring: "border-emerald-300/20",
    icon: WirelessIcon,
    matches: [/wireless/, /wifi/, /\bap\b/, /ruckus/, /aruba/, /wap/],
  },
  {
    key: "printer",
    label: "Printers",
    accent: "from-amber-400/30 via-amber-300/10 to-transparent",
    ring: "border-amber-300/20",
    icon: PrinterIcon,
    matches: [/printer/, /xerox/, /ricoh/, /canon/, /hp-/],
  },
  {
    key: "firewall",
    label: "Firewalls",
    accent: "from-rose-400/30 via-rose-300/10 to-transparent",
    ring: "border-rose-300/20",
    icon: ShieldIcon,
    matches: [/firewall/, /fortigate/, /palo/, /sonicwall/, /asa/, /\bfw\b/],
  },
  {
    key: "other",
    label: "Other Devices",
    accent: "from-slate-200/20 via-slate-200/10 to-transparent",
    ring: "border-white/10",
    icon: DevicesIcon,
    matches: [],
  },
];

function classifyHost(host) {
  const name = `${host.name || host.host || ""}`.toLowerCase();

  for (const deviceType of DEVICE_TYPES) {
    if (deviceType.key === "other") continue;
    if (deviceType.matches.some((pattern) => pattern.test(name))) {
      return deviceType.key;
    }
  }

  return "other";
}

function buildDeviceSummary(hosts) {
  const seeded = Object.fromEntries(
    DEVICE_TYPES.map((deviceType) => [
      deviceType.key,
      {
        ...deviceType,
        total: 0,
        online: 0,
        offline: 0,
        unknown: 0,
        examples: [],
      },
    ]),
  );

  hosts.forEach((host) => {
    const typeKey = classifyHost(host);
    const bucket = seeded[typeKey];
    const availability = String(host.available ?? "0");
    const hostName = host.name || host.host || "Unnamed host";

    bucket.total += 1;
    if (availability === "1") bucket.online += 1;
    else if (availability === "2") bucket.offline += 1;
    else bucket.unknown += 1;

    if (bucket.examples.length < 3) {
      bucket.examples.push(hostName);
    }
  });

  return DEVICE_TYPES.map((deviceType) => seeded[deviceType.key]).filter(
    (item) => item.total > 0,
  );
}

function statTone(item) {
  if (item.offline > 0) {
    return "text-rose-200";
  }

  if (item.unknown > 0) {
    return "text-amber-100";
  }

  return "text-emerald-200";
}

export default function DashboardOverview({ hosts }) {
  const groups = buildDeviceSummary(hosts);

  return (
    <section className="space-y-5">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="text-xs uppercase tracking-[0.28em] text-slate-500">
            Fleet Snapshot
          </p>
          <h2 className="mt-2 font-['Space_Grotesk'] text-2xl font-semibold text-white">
            Device types and live availability
          </h2>
        </div>
        <p className="max-w-2xl text-sm text-slate-400">
          Type groups are inferred from host names so cameras, switches,
          servers, and other estate assets are easier to read at a glance.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
        {groups.map((item) => {
          const Icon = item.icon;
          const progress =
            item.total > 0 ? Math.round((item.online / item.total) * 100) : 0;

          return (
            <article
              key={item.key}
              className={`relative overflow-hidden rounded-[28px] border bg-white/[0.035] p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.03)] ${item.ring}`}
            >
              <div
                className={`absolute inset-x-0 top-0 h-20 bg-gradient-to-r ${item.accent}`}
              />

              <div className="relative space-y-5">
                <div className="flex items-start justify-between gap-4">
                  <div className="space-y-2">
                    <p className="text-xs uppercase tracking-[0.26em] text-slate-500">
                      {item.label}
                    </p>
                    <div className="flex items-end gap-2">
                      <span
                        className={`font-['Space_Grotesk'] text-3xl font-bold ${statTone(item)}`}
                      >
                        {item.online}/{item.total}
                      </span>
                      <span className="pb-1 text-sm text-slate-400">
                        online
                      </span>
                    </div>
                  </div>

                  <div className="rounded-2xl border border-white/10 bg-slate-950/35 p-3 text-slate-100">
                    <Icon />
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="h-2 overflow-hidden rounded-full bg-slate-900/70">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-cyan-300 via-emerald-300 to-emerald-400"
                      style={{ width: `${progress}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-xs text-slate-400">
                    <span>{progress}% available</span>
                    <span>
                      {item.offline} offline, {item.unknown} unknown
                    </span>
                  </div>
                </div>

                <div className="rounded-2xl border border-white/10 bg-slate-950/30 p-3">
                  <p className="text-[11px] uppercase tracking-[0.22em] text-slate-500">
                    Examples
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {item.examples.map((example) => (
                      <span
                        key={example}
                        className="rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 text-xs text-slate-200"
                      >
                        {example}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

function CameraIcon() {
  return (
    <svg
      width="26"
      height="26"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <rect
        x="3"
        y="7"
        width="12"
        height="10"
        rx="2"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <path
        d="M15 10.5L21 8v8l-6-2.5"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <circle cx="9" cy="12" r="2.5" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  );
}

function SwitchIcon() {
  return (
    <svg
      width="26"
      height="26"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <rect
        x="3"
        y="6"
        width="18"
        height="12"
        rx="2"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <path
        d="M7 10h2M11 10h2M15 10h2M7 14h10"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function ServerIcon() {
  return (
    <svg
      width="26"
      height="26"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <rect
        x="4"
        y="4"
        width="16"
        height="6"
        rx="2"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <rect
        x="4"
        y="14"
        width="16"
        height="6"
        rx="2"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <path
        d="M8 7h.01M8 17h.01M12 7h4M12 17h4"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function WirelessIcon() {
  return (
    <svg
      width="26"
      height="26"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M4.5 9.5a12 12 0 0 1 15 0M7.5 12.5a7.5 7.5 0 0 1 9 0M10.5 15.5a3 3 0 0 1 3 0"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <circle cx="12" cy="18" r="1.4" fill="currentColor" />
    </svg>
  );
}

function PrinterIcon() {
  return (
    <svg
      width="26"
      height="26"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <path d="M7 8V4h10v4" stroke="currentColor" strokeWidth="1.8" />
      <rect
        x="4"
        y="8"
        width="16"
        height="8"
        rx="2"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <path d="M7 13h10v7H7z" stroke="currentColor" strokeWidth="1.8" />
      <path
        d="M16 11h.01"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

function ShieldIcon() {
  return (
    <svg
      width="26"
      height="26"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M12 3l7 3v5c0 4.5-3 7.5-7 10-4-2.5-7-5.5-7-10V6l7-3z"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path
        d="M9.5 12l1.8 1.8L15 10"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function DevicesIcon() {
  return (
    <svg
      width="26"
      height="26"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <rect
        x="3"
        y="5"
        width="10"
        height="7"
        rx="1.8"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <rect
        x="11"
        y="14"
        width="10"
        height="6"
        rx="1.8"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <path
        d="M8 12v3m0 0h8m-8 0H5"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
