import { CallError, Container, Header, KV, money, res, Table, type Ctx, type Page } from './common';

type ByTime = { ResultsByTime: { TimePeriod: { Start: string; End: string }; Total: { UnblendedCost?: { Amount: string } }; Groups: { Keys: string[]; Metrics: { UnblendedCost: { Amount: string } } }[]; Estimated: boolean }[] };
interface Budget {
  BudgetName: string;
  BudgetLimit: { Amount: string };
  TimeUnit: string;
  CalculatedSpend: { ActualSpend: { Amount: string }; ForecastedSpend: { Amount: string } };
}

const month = (iso: string) => new Date(iso).toLocaleString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });

export function Billing({ p }: { p: Page; ctx: Ctx }) {
  const groups = res<ByTime>(p, 'costs')?.ResultsByTime[0]?.Groups ?? [];
  const mtd = groups.reduce((t, g) => t + Number(g.Metrics.UnblendedCost.Amount), 0);
  const monthly = res<ByTime>(p, 'monthly')?.ResultsByTime ?? [];
  const forecast = res<{ Total: { Amount: string } }>(p, 'forecast');
  const budgets = res<{ Budgets: Budget[] }>(p, 'budgets')?.Budgets ?? [];
  const max = Math.max(1, ...monthly.map((m) => Number(m.Total.UnblendedCost?.Amount ?? 0)));
  const top = [...groups].sort((a, b) => Number(b.Metrics.UnblendedCost.Amount) - Number(a.Metrics.UnblendedCost.Amount));
  return (
    <div className="aws-page">
      <Header title="Billing and Cost Management home" />
      <div className="aws-grid">
        <Container title="Cost summary">
          <CallError p={p} k="costs" what="costs" />
          <KV items={[['Month-to-date cost', <strong key="m">{money(mtd)}</strong>], ['Total forecasted cost for current month', forecast ? money(mtd + Number(forecast.Total.Amount)) : '–']]} />
        </Container>
        <Container title="Cost breakdown (month to date)">
          <Table label="services" filter={false} items={top} rowKey={(g) => g.Keys[0]} empty="No costs yet this month" columns={[{ header: 'Service', cell: (g) => g.Keys[0] }, { header: 'Cost', cell: (g) => money(g.Metrics.UnblendedCost.Amount) }]} />
        </Container>
      </div>
      <Container title="Cost trend (last 6 months)">
        <CallError p={p} k="monthly" what="the cost trend" />
        <ul className="aws-trend" aria-label="Monthly costs">
          {monthly.map((m) => {
            const v = Number(m.Total.UnblendedCost?.Amount ?? 0);
            return (
              <li key={m.TimePeriod.Start}>
                <span className="aws-trend-bar" style={{ height: `${Math.max(2, (v / max) * 100)}%` }} title={money(v)} />
                <span className="num">{money(v)}</span>
                <span className="muted">
                  {month(m.TimePeriod.Start)}
                  {m.Estimated ? '*' : ''}
                </span>
              </li>
            );
          })}
        </ul>
        <p className="muted">* Month to date.</p>
      </Container>
      <Container title="Budgets" count={budgets.length}>
        <CallError p={p} k="budgets" what="budgets" />
        <Table
          label="budgets"
          filter={false}
          items={budgets}
          rowKey={(b) => b.BudgetName}
          empty="No budgets. Create one with aws budgets create-budget or Terraform."
          columns={[
            { header: 'Name', cell: (b) => b.BudgetName },
            { header: 'Budgeted amount', cell: (b) => money(b.BudgetLimit.Amount) },
            { header: 'Amount used', cell: (b) => money(b.CalculatedSpend.ActualSpend.Amount) },
            { header: 'Forecasted amount', cell: (b) => money(b.CalculatedSpend.ForecastedSpend.Amount) },
            { header: 'Current vs. budgeted', cell: (b) => `${((Number(b.CalculatedSpend.ActualSpend.Amount) / Number(b.BudgetLimit.Amount)) * 100).toFixed(2)}%` },
          ]}
        />
      </Container>
    </div>
  );
}
