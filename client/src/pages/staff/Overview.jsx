// Figures at the top of /admin (GET /reports/overview).
// - Super admin: company money for the period, the team, and a table of every branch.
// - Branch administrator: their own branch only; no company money.
// Figures the system cannot work out yet (money per branch, profit) are shown as "coming", with the
// ticket that brings them, never as a made-up number. When KAN-95 to KAN-99 ship, the API fills them in.
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/api.js';
import { Alert, Badge, Button, Select, Spinner, Table, formatPrice } from '../../components/ui';

const PERIODS = [
  { value: 'month', label: 'This month' },
  { value: 'lastMonth', label: 'Last month' },
  { value: 'year', label: 'This year' },
];

// Tiles round to whole dollars, and go compact above $100k so they never overflow ($1.2M, $480K).
// The exact amount (formatPrice) is in the tooltip.
const compactUsd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1 });
const tileUsd = (v) => (Math.abs(Number(v)) >= 100_000 ? compactUsd.format(Number(v)) : formatPrice(Math.round(Number(v))));

const dateLabel = (iso) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

// One headline figure: label, value, and a short line under it.
function StatTile({ label, value, title, note }) {
  return (
    <div className="border border-primary-900/10 bg-surface p-5">
      <p className="text-sm text-primary-600">{label}</p>
      <p className="mt-2 font-sans text-3xl font-semibold tabular-nums text-primary-900" title={title}>
        {value}
      </p>
      {note && <p className="mt-1 text-xs text-primary-500">{note}</p>}
    </div>
  );
}

// A figure that depends on a ticket not built yet.
function ComingTile({ item }) {
  return (
    <div className="border border-dashed border-primary-900/20 p-5">
      <p className="text-sm text-primary-600">{item.label}</p>
      <p className="mt-2 font-sans text-3xl font-semibold text-primary-300" aria-label="Not available yet">
        —
      </p>
      <p className="mt-1 text-xs text-primary-500">
        Needs: {item.needs} ({item.tickets.join(', ')})
      </p>
    </div>
  );
}

const pending = (ticket) => (
  <span className="text-primary-400" title={`Arrives with ${ticket}`}>
    —
  </span>
);

const branchColumns = [
  {
    key: 'name',
    header: 'Branch',
    render: (b) => (
      <span className="block">
        <span className="block font-medium text-primary-900">{b.name}</span>
        <span className="block text-xs text-primary-500">{b.city}</span>
      </span>
    ),
  },
  { key: 'administrators', header: 'Administrators', align: 'right', render: (b) => b.administrators },
  { key: 'agents', header: 'Agents', align: 'right', render: (b) => b.agents },
  { key: 'invitationsPending', header: 'Invitations pending', align: 'right', render: (b) => b.invitationsPending },
  { key: 'sales', header: 'Sales', align: 'right', render: (b) => (b.sales === null ? pending('KAN-95') : formatPrice(b.sales)) },
  {
    key: 'netProfit',
    header: 'Net profit',
    align: 'right',
    render: (b) => (b.netProfit === null ? pending('KAN-99') : formatPrice(b.netProfit)),
  },
  {
    key: 'active',
    header: 'Status',
    render: (b) => (b.active ? <Badge tone="success" icon="✓">Open</Badge> : <Badge tone="neutral" icon="–">Closed</Badge>),
  },
];

export default function Overview({ branchName }) {
  const [period, setPeriod] = useState('month');
  const [state, setState] = useState({ loading: true, error: null, data: null });

  const load = useCallback(() => {
    setState((s) => ({ ...s, loading: true, error: null }));
    api(`/reports/overview?period=${period}`)
      .then((data) => setState({ loading: false, error: null, data }))
      .catch((err) => setState({ loading: false, error: err.message, data: null }));
  }, [period]);
  useEffect(load, [load]);

  const d = state.data;
  const company = d?.scope === 'COMPANY';
  const coming = d ? Object.fromEntries(d.coming.map((c) => [c.key, c])) : {};

  return (
    <section aria-labelledby="overview-title" className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 id="overview-title" className="text-3xl">
            {company || !d ? 'Head office overview' : `${branchName} at a glance`}
          </h2>
          {d && (
            <p className="mt-1 text-sm text-primary-500">
              {dateLabel(d.period.from)} to {dateLabel(d.period.to)}, Beirut time
            </p>
          )}
        </div>
        <Select label="Period" value={period} onChange={(e) => setPeriod(e.target.value)} options={PERIODS} />
      </div>

      {state.loading && !d ? (
        <div className="flex justify-center py-10"><Spinner label="Loading the overview" /></div>
      ) : state.error ? (
        <Alert tone="danger" title="We could not load the figures" action={<Button size="sm" variant="secondary" onClick={load}>Try again</Button>}>
          {state.error}
        </Alert>
      ) : (
        <>
          <div>
            <h3 className="eyebrow font-sans text-primary-500">Money</h3>
            <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {company ? (
                <>
                  <StatTile label="Sales" value={tileUsd(d.money.sales)} title={formatPrice(d.money.sales)} note={`${d.money.paidBookings} paid bookings`} />
                  <StatTile label="Refunds" value={tileUsd(d.money.refunds)} title={formatPrice(d.money.refunds)} note="Completed refunds" />
                  <StatTile label="Revenue" value={tileUsd(d.money.revenue)} title={formatPrice(d.money.revenue)} note="Sales minus refunds" />
                </>
              ) : (
                <ComingTile item={{ ...coming.branchMoney, label: 'Your branch’s sales' }} />
              )}
              <ComingTile item={coming.grossProfit} />
              <ComingTile item={coming.netProfit} />
            </div>
          </div>

          <div>
            <h3 className="eyebrow font-sans text-primary-500">Team and trips</h3>
            <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {company && <StatTile label="Open branches" value={d.team.openBranches} note={`${d.team.superAdmins} super admin${d.team.superAdmins === 1 ? '' : 's'} at head office`} />}
              <StatTile label="Branch administrators" value={d.team.administrators} />
              <StatTile label="Travel agents" value={d.team.agents} note={d.team.invitationsPending ? `${d.team.invitationsPending} still to set a password` : 'Everyone has logged in'} />
              <StatTile label="Departures in the next 30 days" value={d.departuresNext30Days} note="Open departures, all branches" />
            </div>
          </div>

          {company && (
            <div>
              <h3 className="eyebrow font-sans text-primary-500">Branches</h3>
              <div className="mt-3">
                <Table columns={branchColumns} rows={d.branches} caption="Branches compared" empty="No branches yet. Open one on the Branches page." />
              </div>
              <p className="mt-2 text-xs text-primary-500">
                Sales and profit per branch fill in once bookings record their branch (KAN-95) and costs are entered (KAN-97, KAN-98).
              </p>
            </div>
          )}
        </>
      )}
    </section>
  );
}
