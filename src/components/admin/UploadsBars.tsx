"use client";

import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useT } from "@/components/I18nProvider";

/** The bars themselves: recharts, loaded only where a chart shows (see `UploadsChart`). */
export default function UploadsBars({ data }: { data: { bucket: string; uploads: number }[] }) {
  const t = useT();
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data} margin={{ top: 8, right: 4, bottom: 0, left: -20 }} barCategoryGap={2}>
        <CartesianGrid vertical={false} stroke="var(--color-line)" />
        <XAxis dataKey="bucket" tickLine={false} axisLine={false} tick={{ fill: "var(--color-ink-muted)", fontSize: 11 }} minTickGap={16} />
        <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fill: "var(--color-ink-muted)", fontSize: 11 }} />
        <Tooltip
          cursor={{ fill: "var(--color-line)" }}
          contentStyle={{ background: "var(--color-surface)", border: "1px solid var(--color-line-2)", borderRadius: 12, fontSize: 12 }}
          labelStyle={{ color: "var(--color-ink-muted)" }}
          itemStyle={{ color: "var(--color-ink)" }}
          formatter={(value) => [value, t("admin.uploadsSeries")]}
        />
        <Bar dataKey="uploads" fill="var(--color-ink)" radius={[3, 3, 0, 0]} maxBarSize={28} />
      </BarChart>
    </ResponsiveContainer>
  );
}
