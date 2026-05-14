import { useMemo } from "react";

const NODE_W = 120;
const NODE_H = 50;
const COLS = 6;
const H_GAP = 40;
const V_GAP = 60;

export default function NetworkMap({ hosts }) {
  const groups = useMemo(() => {
    const map = {};
    hosts.forEach((h) => {
      const group = h.groups?.[0]?.name || "Ungrouped";
      if (!map[group]) map[group] = [];
      map[group].push(h);
    });
    return map;
  }, [hosts]);

  let yOffset = 40;
  const sections = [];

  Object.entries(groups).forEach(([groupName, groupHosts]) => {
    const rows = Math.ceil(groupHosts.length / COLS);
    const sectionH = rows * (NODE_H + V_GAP) + 50;

    sections.push({ groupName, groupHosts, yOffset, sectionH });
    yOffset += sectionH + 20;
  });

  const totalH = yOffset + 40;
  const totalW = COLS * (NODE_W + H_GAP) + 40;

  return (
    <div className="soft-scrollbar pt-2 overflow-auto">
      <div className="mb-5 flex items-end justify-between gap-4">
        <div>
          <p className="text-xs uppercase tracking-[0.28em] text-slate-500">
            Topology View
          </p>
          <h2 className="mt-2 font-['Space_Grotesk'] text-2xl font-semibold text-white">
            Grouped network layout
          </h2>
        </div>
        <p className="text-sm text-slate-400">
          Devices grouped by their primary Zabbix host group
        </p>
      </div>

      <div className="rounded-[28px] border border-white/10 bg-white/[0.035] p-4">
        <svg width={totalW} height={totalH} className="min-w-full">
          {sections.map(({ groupName, groupHosts, yOffset, sectionH }) => (
            <g key={groupName}>
              <text
                x={20}
                y={yOffset + 16}
                fill="#cbd5e1"
                fontSize="13"
                fontWeight="bold"
              >
                {groupName}
              </text>
              <rect
                x={10}
                y={yOffset + 22}
                width={totalW - 20}
                height={sectionH - 30}
                rx={18}
                fill="#0f1a2b"
                stroke="#2f425c"
                strokeWidth={1}
              />
              {groupHosts.map((host, i) => {
                const col = i % COLS;
                const row = Math.floor(i / COLS);
                const x = 30 + col * (NODE_W + H_GAP);
                const y = yOffset + 40 + row * (NODE_H + V_GAP);
                const hostName = host.name || host.host || "Unnamed host";
                const color =
                  String(host.available) === "1"
                    ? "#34d399"
                    : String(host.available) === "2"
                      ? "#fb7185"
                      : "#fbbf24";

                return (
                  <g key={host.hostid}>
                    <rect
                      x={x}
                      y={y}
                      width={NODE_W}
                      height={NODE_H}
                      rx={8}
                      fill="#08111e"
                      stroke={color}
                      strokeWidth={2}
                    />
                    <circle cx={x + 10} cy={y + 12} r={5} fill={color} />
                    <text
                      x={x + 20}
                      y={y + 16}
                      fill="#f1f5f9"
                      fontSize="11"
                      fontWeight="600"
                    >
                      {hostName.length > 14
                        ? hostName.slice(0, 12) + "…"
                        : hostName}
                    </text>
                    {host.interfaces?.[0]?.ip && (
                      <text x={x + 8} y={y + 34} fill="#94a3b8" fontSize="10">
                        {host.interfaces[0].ip}
                      </text>
                    )}
                  </g>
                );
              })}
            </g>
          ))}
        </svg>
      </div>
    </div>
  );
}
