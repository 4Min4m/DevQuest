import { useState } from 'react';
import { LinePlot } from '../../../views/LinePlot';
import { A, CallError, Container, date, Header, KV, Menu, res, Status, Table, Tabs, type Ctx, type Page } from './common';

interface Alarm {
  AlarmName: string;
  AlarmArn: string;
  AlarmDescription?: string;
  StateValue: string;
  StateReason: string;
  StateUpdatedTimestamp: string;
  MetricName: string;
  Namespace: string;
  Statistic: string;
  Period: number;
  EvaluationPeriods: number;
  DatapointsToAlarm?: number;
  Threshold: number;
  ComparisonOperator: string;
  TreatMissingData?: string;
  ActionsEnabled: boolean;
  AlarmActions: string[];
  OKActions: string[];
  Dimensions: { Name: string; Value: string }[];
}

const SYMBOL: Record<string, string> = { GreaterThanThreshold: '>', GreaterThanOrEqualToThreshold: '>=', LessThanThreshold: '<', LessThanOrEqualToThreshold: '<=' };
const conditions = (a: Alarm) => `${a.MetricName} ${SYMBOL[a.ComparisonOperator] ?? a.ComparisonOperator} ${a.Threshold} for ${a.DatapointsToAlarm ?? a.EvaluationPeriods} datapoints within ${Math.round((a.Period * a.EvaluationPeriods) / 60)} minutes`;

export function CloudWatch({ p, ctx }: { p: Page; ctx: Ctx }) {
  const alarms = res<{ MetricAlarms: Alarm[] }>(p, 'alarms')?.MetricAlarms ?? [];
  const [selected, setSelected] = useState<string[]>([]);
  if (p.id) return <AlarmDetail p={p} ctx={ctx} a={alarms[0]} />;
  const count = (s: string) => alarms.filter((a) => a.StateValue === s).length;
  const toggle = (enable: boolean) => {
    if (ctx.call('cloudwatch', enable ? 'enable-alarm-actions' : 'disable-alarm-actions', { 'alarm-names': selected })) ctx.flash({ kind: 'success', text: `Actions ${enable ? 'enabled' : 'disabled'} for ${selected.join(', ')}` });
  };
  return (
    <div className="aws-page">
      <Header
        title="Alarms"
        count={alarms.length}
        description={`In alarm ${count('ALARM')} · Insufficient data ${count('INSUFFICIENT_DATA')} · OK ${count('OK')}`}
        actions={
          <>
            <button type="button" aria-label="Refresh" onClick={() => ctx.navigate('/cloudwatch/alarms')}>
              ⟳
            </button>
            <Menu
              label="Actions"
              disabled={!selected.length}
              items={[
                ['Enable actions', () => toggle(true)],
                ['Disable actions', () => toggle(false)],
                [
                  'Delete',
                  () => {
                    if (ctx.call('cloudwatch', 'delete-alarms', { 'alarm-names': selected })) ctx.flash({ kind: 'success', text: `Successfully deleted ${selected.join(', ')}` });
                    setSelected([]);
                  },
                ],
              ]}
            />
          </>
        }
      />
      <p className="muted">Creating alarms in the console is not simulated: use aws cloudwatch put-metric-alarm or Terraform.</p>
      <CallError p={p} k="alarms" what="alarms" />
      <Table
        label="alarms"
        items={alarms}
        rowKey={(a) => a.AlarmName}
        selection="multi"
        selected={selected}
        onSelect={setSelected}
        filter="Search"
        columns={[
          { header: 'Name', cell: (a) => <A to={`/cloudwatch/alarms/${encodeURIComponent(a.AlarmName)}`} ctx={ctx}>{a.AlarmName}</A>, text: (a) => a.AlarmName },
          { header: 'State', cell: (a) => <Status value={a.StateValue} label={a.StateValue === 'ALARM' ? 'In alarm' : a.StateValue === 'INSUFFICIENT_DATA' ? 'Insufficient data' : 'OK'} />, text: (a) => a.StateValue },
          { header: 'Last state update (UTC)', cell: (a) => date(a.StateUpdatedTimestamp) },
          { header: 'Conditions', cell: conditions },
          { header: 'Actions', cell: (a) => (a.ActionsEnabled ? (a.AlarmActions.length ? 'Actions enabled' : 'No actions') : 'Actions disabled') },
        ]}
      />
    </div>
  );
}

function AlarmDetail({ p, ctx, a }: { p: Page; ctx: Ctx; a?: Alarm }) {
  const [tab, setTab] = useState('details');
  if (!a) return <CallError p={p} k="alarms" what="the alarm" />;
  const points = res<{ Datapoints: Record<string, number | string>[] }>(p, 'datapoints')?.Datapoints ?? [];
  const history = res<{ AlarmHistoryItems: { Timestamp: string; HistoryItemType: string; HistorySummary: string }[] }>(p, 'history')?.AlarmHistoryItems ?? [];
  const hours = Number(p.hours ?? 3);
  const end = Math.floor(p.now / 1000);
  const series = points.map((d) => [Math.floor(new Date(String(d.Timestamp)).getTime() / 1000), Number(d[a.Statistic])] as [number, number]).sort((x, y) => x[0] - y[0]);
  const data = { series: [{ label: a.MetricName, points: series }, { label: `Threshold ${a.Threshold}`, points: [[end - hours * 3600, a.Threshold], [end, a.Threshold]] as [number, number][] }], hidden: 0 };
  return (
    <div className="aws-page">
      <nav className="aws-crumbs" aria-label="Breadcrumbs">
        <A to="/cloudwatch/alarms" ctx={ctx}>
          Alarms
        </A>{' '}
        › {a.AlarmName}
      </nav>
      <Header title={a.AlarmName} actions={<button type="button" aria-label="Refresh" onClick={() => ctx.navigate(`/cloudwatch/alarms/${encodeURIComponent(a.AlarmName)}?hours=${hours}`)}>⟳</button>} />
      <Container
        title={a.MetricName}
        actions={
          <div className="aws-seg" role="group" aria-label="Time range">
            {[1, 3, 12, 24].map((h) => (
              <button key={h} type="button" className={h === hours ? 'active' : ''} onClick={() => ctx.navigate(`/cloudwatch/alarms/${encodeURIComponent(a.AlarmName)}?hours=${h}`)}>
                {h}h
              </button>
            ))}
          </div>
        }
      >
        <CallError p={p} k="datapoints" what="metric data" />
        <LinePlot data={data} end={end} range={hours * 3600} label={`${a.MetricName} for ${a.AlarmName}`} />
        <p className="muted">{conditions(a)}</p>
      </Container>
      <Tabs tabs={[['details', 'Details'], ['actions', 'Actions'], ['history', 'History']]} active={tab} onChange={setTab} />
      {tab === 'details' && (
        <Container title="Details">
          <KV
            items={[
              ['Name', a.AlarmName],
              ['State', <Status key="s" value={a.StateValue} label={a.StateValue === 'ALARM' ? 'In alarm' : a.StateValue === 'INSUFFICIENT_DATA' ? 'Insufficient data' : 'OK'} />],
              ['Reason', a.StateReason],
              ['Description', a.AlarmDescription ?? ''],
              ['Threshold', `${a.MetricName} ${SYMBOL[a.ComparisonOperator]} ${a.Threshold} for ${a.DatapointsToAlarm ?? a.EvaluationPeriods} datapoints within ${Math.round((a.Period * a.EvaluationPeriods) / 60)} minutes`],
              ['Namespace', a.Namespace],
              ['Metric name', a.MetricName],
              ['Dimensions', a.Dimensions.map((d) => `${d.Name} = ${d.Value}`).join(', ')],
              ['Statistic', a.Statistic],
              ['Period', `${a.Period / 60} minute${a.Period === 60 ? '' : 's'}`],
              ['Missing data treatment', a.TreatMissingData ?? 'missing'],
              ['ARN', <code key="a">{a.AlarmArn}</code>],
            ]}
          />
        </Container>
      )}
      {tab === 'actions' && (
        <Container title="Actions">
          <KV items={[['Actions', a.ActionsEnabled ? 'Enabled' : 'Disabled'], ['In alarm', a.AlarmActions.join(', ') || 'None'], ['OK', a.OKActions.join(', ') || 'None']]} />
        </Container>
      )}
      {tab === 'history' && (
        <Container title="History" count={history.length}>
          <Table label="history" filter={false} items={history} rowKey={(h) => h.Timestamp + h.HistorySummary} columns={[{ header: 'Date', cell: (h) => date(h.Timestamp) }, { header: 'Type', cell: (h) => h.HistoryItemType }, { header: 'Description', cell: (h) => h.HistorySummary }]} />
        </Container>
      )}
    </div>
  );
}
