import { useId } from 'react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { lkr } from '../lib/format';

export type RevenuePoint = { month: string; revenue: number };

const axisCurrency = new Intl.NumberFormat('en-LK', { notation: 'compact', maximumFractionDigits: 1 });

function TrendTooltip({ active, label, payload }: {
  active?: boolean;
  label?: string | number;
  payload?: readonly { value?: unknown }[];
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="chart-tooltip">
      <p>{label}</p>
      <p>Revenue · <strong>{lkr(String(Math.round(Number(payload[0]?.value) * 100)))}</strong></p>
    </div>
  );
}

export default function RevenueTrend({ trend }: { trend: RevenuePoint[] }) {
  const gradient = `revenue-fill-${useId().replace(/:/g, '')}`;
  return (
    <div className="revenue-chart" aria-label="Monthly revenue chart">
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <AreaChart data={trend} margin={{ top: 12, right: 10, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--chart-line)" stopOpacity={0.32} />
              <stop offset="100%" stopColor="var(--chart-line)" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="var(--border)" vertical={false} strokeDasharray="4 4" />
          <XAxis dataKey="month" axisLine={false} tickLine={false} tickMargin={11}
            tick={{ fill: 'var(--muted)', fontSize: 12 }} />
          <YAxis axisLine={false} tickLine={false} tickMargin={7} width={42} tickCount={5} domain={[0, 'auto']}
            tickFormatter={(value: number) => axisCurrency.format(value)}
            tick={{ fill: 'var(--muted)', fontSize: 12 }} />
          <Tooltip content={TrendTooltip} cursor={{ stroke: 'var(--chart-line)', strokeOpacity: 0.35, strokeDasharray: '3 3' }} />
          <Area dataKey="revenue" type="monotone" stroke="var(--chart-line)" strokeWidth={2.5}
            fill={`url(#${gradient})`} isAnimationActive={false}
            dot={{ r: 3.5, fill: 'var(--chart-line)', stroke: 'var(--surface)', strokeWidth: 2 }}
            activeDot={{ r: 5.5, fill: 'var(--chart-line)', stroke: 'var(--surface)', strokeWidth: 2 }} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
