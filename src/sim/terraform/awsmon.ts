/**
 * Monitoring and serverless resources on the mock account: SNS topics and subscriptions, CloudWatch
 * metric alarms and log groups, Lambda functions and permissions, EventBridge rules and targets
 * (the same code as `aws sns|cloudwatch|logs|lambda|events`), and the archive provider's
 * `archive_file` data source that zips Lambda code.
 */
import { writeZip, type ZipMember } from '../commands/linux/zip';
import * as al from '../aws/alarms';
import * as ev from '../aws/events';
import * as lam from '../aws/lambda';
import * as logs from '../aws/logs';
import * as sns from '../aws/sns';
import { cwOf } from '../aws/metrics';
import { Vfs } from '../vfs/vfs';
import { awsCall, ProviderError, TAGS, tagsOf } from './kit';
import type { Attrs, DataType, ProviderCtx, ResourceType } from './kit';

const strs = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
const num = (v: unknown): number | undefined => (v === undefined || v === null ? undefined : Number(v));
const str = (v: unknown): string | undefined => (v === undefined || v === null || v === '' ? undefined : String(v));
const map = (v: unknown): Record<string, string> => Object.fromEntries(Object.entries((v as Record<string, unknown>) ?? {}).map(([k, x]) => [k, String(x)]));

function path(p: ProviderCtx, f: string): string {
  return f.startsWith('/') ? f : `${p.dir}/${f.replace(/^\.\//, '')}`;
}

// ------------------------------------------------------------------ SNS

const topic: ResourceType = {
  label: 'SNS Topic',
  schema: { name: { type: 'string', optional: true, computed: true, forceNew: true }, display_name: { type: 'string', optional: true }, arn: { type: 'string', computed: true }, id: { type: 'string', computed: true }, owner: { type: 'string', computed: true }, ...TAGS },
  create(p, cfg) {
    const c = p.aws();
    const name = str(cfg.name) ?? `terraform-${String(p.seed).padStart(20, '0')}`;
    const t = awsCall('creating SNS Topic', 'SNS', 'CreateTopic', () => sns.createTopic(c, name, cfg.display_name ? { DisplayName: String(cfg.display_name) } : {}, tagsOf(p, cfg)));
    return { ...this.read(p, { id: t.arn })!, tags: cfg.tags ?? null };
  },
  read(p, prior) {
    const t = sns.snsOf(p.aws().aws).topics.find((x) => x.arn === prior.id);
    if (!t) return null;
    return { name: t.name, display_name: t.displayName ?? '', arn: t.arn, id: t.arn, owner: p.aws().aws.account, tags: prior.tags ?? null, tags_all: t.tags };
  },
  update(p, prior, cfg) {
    const t = sns.snsOf(p.aws().aws).topics.find((x) => x.arn === prior.id)!;
    t.displayName = str(cfg.display_name);
    t.tags = tagsOf(p, cfg);
    return { ...this.read(p, prior)!, tags: cfg.tags ?? null };
  },
  delete(p, prior) {
    awsCall(`deleting SNS Topic (${prior.id})`, 'SNS', 'DeleteTopic', () => sns.deleteTopic(p.aws(), String(prior.id)));
  },
};

const subscription: ResourceType = {
  label: 'SNS Topic Subscription',
  schema: { topic_arn: { type: 'string', required: true, forceNew: true }, protocol: { type: 'string', required: true, forceNew: true }, endpoint: { type: 'string', required: true, forceNew: true }, arn: { type: 'string', computed: true }, id: { type: 'string', computed: true }, pending_confirmation: { type: 'bool', computed: true }, owner_id: { type: 'string', computed: true } },
  create(p, cfg) {
    const c = p.aws();
    const s = awsCall('creating SNS Topic Subscription', 'SNS', 'Subscribe', () => sns.subscribe(c, String(cfg.topic_arn), String(cfg.protocol), str(cfg.endpoint)));
    return this.read(p, { id: s.arn, topic_arn: cfg.topic_arn })!;
  },
  read(p, prior) {
    for (const t of sns.snsOf(p.aws().aws).topics) {
      const s = t.subs.find((x) => x.arn === prior.id);
      if (s) return { topic_arn: t.arn, protocol: s.protocol, endpoint: s.endpoint, arn: s.arn, id: s.arn, pending_confirmation: !s.confirmed, owner_id: p.aws().aws.account };
    }
    return null;
  },
  delete(p, prior) {
    try {
      sns.unsubscribe(p.aws(), String(prior.id));
    } catch {
      /* already gone */
    }
  },
};

// ------------------------------------------------------------------ CloudWatch

const ALARM_ATTRS = ['alarm_name', 'comparison_operator', 'evaluation_periods', 'metric_name', 'namespace', 'period', 'statistic', 'threshold', 'alarm_description', 'alarm_actions', 'ok_actions', 'insufficient_data_actions', 'dimensions', 'treat_missing_data', 'datapoints_to_alarm', 'actions_enabled', 'unit'];

function putAlarm(p: ProviderCtx, cfg: Attrs) {
  const c = p.aws();
  return awsCall(`creating CloudWatch Metric Alarm (${cfg.alarm_name})`, 'CloudWatch', 'PutMetricAlarm', () =>
    al.putMetricAlarm(c, {
      name: String(cfg.alarm_name),
      description: str(cfg.alarm_description),
      ns: str(cfg.namespace),
      metric: str(cfg.metric_name),
      dims: map(cfg.dimensions),
      statistic: str(cfg.statistic),
      extendedStatistic: str(cfg.extended_statistic),
      period: num(cfg.period),
      evaluationPeriods: num(cfg.evaluation_periods),
      datapointsToAlarm: num(cfg.datapoints_to_alarm),
      threshold: num(cfg.threshold),
      comparison: str(cfg.comparison_operator),
      treatMissing: str(cfg.treat_missing_data) ?? 'missing',
      actionsEnabled: cfg.actions_enabled === undefined || cfg.actions_enabled === null ? true : cfg.actions_enabled === true,
      alarmActions: strs(cfg.alarm_actions),
      okActions: strs(cfg.ok_actions),
      insufficientActions: strs(cfg.insufficient_data_actions),
      unit: str(cfg.unit),
      tags: tagsOf(p, cfg),
    }),
  );
}

const alarm: ResourceType = {
  label: 'CloudWatch Metric Alarm',
  schema: {
    alarm_name: { type: 'string', required: true, forceNew: true },
    comparison_operator: { type: 'string', required: true },
    evaluation_periods: { type: 'number', required: true },
    metric_name: { type: 'string', optional: true },
    namespace: { type: 'string', optional: true },
    period: { type: 'number', optional: true },
    statistic: { type: 'string', optional: true },
    extended_statistic: { type: 'string', optional: true },
    threshold: { type: 'number', optional: true },
    alarm_description: { type: 'string', optional: true },
    alarm_actions: { type: 'set', optional: true },
    ok_actions: { type: 'set', optional: true },
    insufficient_data_actions: { type: 'set', optional: true },
    dimensions: { type: 'map', optional: true },
    treat_missing_data: { type: 'string', optional: true, default: 'missing' },
    datapoints_to_alarm: { type: 'number', optional: true, computed: true },
    actions_enabled: { type: 'bool', optional: true, default: true },
    unit: { type: 'string', optional: true },
    arn: { type: 'string', computed: true },
    id: { type: 'string', computed: true },
    ...TAGS,
  },
  create(p, cfg) {
    putAlarm(p, cfg);
    return { ...this.read(p, { id: cfg.alarm_name })!, tags: cfg.tags ?? null };
  },
  read(p, prior) {
    const c = p.aws();
    const a = cwOf(c.aws).alarms.find((x) => x.name === prior.id && x.region === c.region);
    if (!a) return null;
    const out: Attrs = {
      alarm_name: a.name,
      comparison_operator: a.comparison,
      evaluation_periods: a.evaluationPeriods,
      metric_name: a.metric,
      namespace: a.ns,
      period: a.period,
      statistic: a.statistic,
      threshold: a.threshold,
      alarm_description: a.description ?? null,
      alarm_actions: [...a.alarmActions].sort(),
      ok_actions: [...a.okActions].sort(),
      insufficient_data_actions: [...a.insufficientActions].sort(),
      dimensions: Object.keys(a.dims).length ? a.dims : null,
      treat_missing_data: a.treatMissing,
      datapoints_to_alarm: a.datapointsToAlarm,
      actions_enabled: a.actionsEnabled,
      unit: a.unit ?? null,
      arn: a.arn,
      id: a.name,
      tags: prior.tags ?? null,
      tags_all: a.tags,
    };
    void ALARM_ATTRS;
    return out;
  },
  update(p, prior, cfg) {
    putAlarm(p, cfg);
    return { ...this.read(p, prior)!, tags: cfg.tags ?? null };
  },
  delete(p, prior) {
    awsCall(`deleting CloudWatch Metric Alarm (${prior.id})`, 'CloudWatch', 'DeleteAlarms', () => al.deleteAlarms(p.aws(), [String(prior.id)]));
  },
};

const logGroup: ResourceType = {
  label: 'CloudWatch Logs Log Group',
  schema: { name: { type: 'string', optional: true, computed: true, forceNew: true }, retention_in_days: { type: 'number', optional: true, default: 0 }, arn: { type: 'string', computed: true }, id: { type: 'string', computed: true }, log_group_class: { type: 'string', optional: true, default: 'STANDARD' }, skip_destroy: { type: 'bool', optional: true, default: false }, ...TAGS },
  create(p, cfg) {
    const c = p.aws();
    const name = str(cfg.name) ?? `terraform-${String(p.seed).padStart(20, '0')}`;
    awsCall(`creating CloudWatch Logs Log Group (${name})`, 'CloudWatch Logs', 'CreateLogGroup', () => logs.createLogGroup(c, name, tagsOf(p, cfg)));
    if (num(cfg.retention_in_days)) awsCall(`setting CloudWatch Logs Log Group (${name}) retention policy`, 'CloudWatch Logs', 'PutRetentionPolicy', () => logs.putRetention(c, name, num(cfg.retention_in_days)!));
    return { ...this.read(p, { id: name })!, tags: cfg.tags ?? null, skip_destroy: cfg.skip_destroy ?? false };
  },
  read(p, prior) {
    const c = p.aws();
    const g = logs.findGroup(c.aws, c.region, String(prior.id));
    if (!g) return null;
    return { name: g.name, retention_in_days: g.retentionDays ?? 0, arn: logs.groupArn(g), id: g.name, log_group_class: 'STANDARD', skip_destroy: prior.skip_destroy ?? false, tags: prior.tags ?? null, tags_all: g.tags };
  },
  update(p, prior, cfg) {
    const c = p.aws();
    const days = num(cfg.retention_in_days) ?? 0;
    awsCall(`setting CloudWatch Logs Log Group (${prior.id}) retention policy`, 'CloudWatch Logs', 'PutRetentionPolicy', () => (days ? logs.putRetention(c, String(prior.id), days) : logs.deleteRetention(c, String(prior.id))));
    return { ...this.read(p, prior)!, tags: cfg.tags ?? null };
  },
  delete(p, prior) {
    if (prior.skip_destroy === true) return;
    awsCall(`deleting CloudWatch Logs Log Group (${prior.id})`, 'CloudWatch Logs', 'DeleteLogGroup', () => logs.deleteLogGroup(p.aws(), String(prior.id)));
  },
};

// ------------------------------------------------------------------ Lambda

function zipOf(p: ProviderCtx, cfg: Attrs): string {
  const f = str(cfg.filename);
  if (!f) throw new ProviderError('Missing required argument', 'one of `filename,image_uri,s3_bucket` must be specified');
  try {
    return new Vfs(p.state.fs, { name: 'root', groups: ['root'] }).readFile(path(p, f));
  } catch {
    throw new ProviderError(`reading ZIP file (${f}): open ${f}: no such file or directory`);
  }
}

function waitActive(p: ProviderCtx, f: lam.LambdaFn) {
  const c = p.aws();
  c.state.clock = Math.max(c.state.clock, f.readyAt, f.updatedAt ?? 0);
}

const lambdaFn: ResourceType = {
  label: 'Lambda Function',
  createSeconds: 6,
  schema: {
    function_name: { type: 'string', required: true, forceNew: true },
    role: { type: 'string', required: true },
    handler: { type: 'string', optional: true },
    runtime: { type: 'string', optional: true },
    filename: { type: 'string', optional: true },
    source_code_hash: { type: 'string', optional: true, computed: true },
    timeout: { type: 'number', optional: true, default: 3 },
    memory_size: { type: 'number', optional: true, default: 128 },
    description: { type: 'string', optional: true },
    environment: { type: 'list', optional: true, maxItems: 1, block: { variables: { type: 'map', optional: true } } },
    arn: { type: 'string', computed: true },
    invoke_arn: { type: 'string', computed: true },
    qualified_arn: { type: 'string', computed: true },
    version: { type: 'string', computed: true },
    last_modified: { type: 'string', computed: true },
    id: { type: 'string', computed: true },
    ...TAGS,
  },
  create(p, cfg) {
    const c = p.aws();
    const env = map((cfg.environment as Attrs[] | undefined)?.[0]?.variables);
    const f = awsCall(`creating Lambda Function (${cfg.function_name})`, 'Lambda', 'CreateFunction', () => lam.createFunction(c, { name: String(cfg.function_name), runtime: str(cfg.runtime), role: str(cfg.role), handler: str(cfg.handler), zip: zipOf(p, cfg), timeout: num(cfg.timeout), memory: num(cfg.memory_size), env, description: str(cfg.description), tags: tagsOf(p, cfg) }));
    waitActive(p, f);
    return { ...this.read(p, { id: f.name, filename: cfg.filename, environment: cfg.environment })!, tags: cfg.tags ?? null };
  },
  read(p, prior) {
    const c = p.aws();
    const f = lam.findFn(c.aws, c.region, String(prior.id));
    if (!f) return null;
    const conf = lam.configShape(f, c.state.clock);
    return {
      function_name: f.name,
      role: f.role,
      handler: f.handler,
      runtime: f.runtime,
      filename: prior.filename ?? null,
      source_code_hash: f.codeSha,
      timeout: f.timeout,
      memory_size: f.memory,
      description: f.description || null,
      environment: Object.keys(f.env).length ? [{ variables: f.env }] : (prior.environment ?? null),
      arn: f.arn,
      invoke_arn: `arn:aws:apigateway:${f.region}:lambda:path/2015-03-31/functions/${f.arn}/invocations`,
      qualified_arn: `${f.arn}:$LATEST`,
      version: '$LATEST',
      last_modified: conf.LastModified,
      id: f.name,
      tags: prior.tags ?? null,
      tags_all: f.tags,
    };
  },
  plan(p, cfg) {
    // The code hash changes when the zip changes (so an edited function is updated in place).
    try {
      return { source_code_hash: lam.zipHash(zipOf(p, cfg)) };
    } catch {
      return {};
    }
  },
  update(p, prior, cfg) {
    const c = p.aws();
    const name = String(prior.id);
    const env = map((cfg.environment as Attrs[] | undefined)?.[0]?.variables);
    let f = lam.findFn(c.aws, c.region, name)!;
    const zip = zipOf(p, cfg);
    awsCall(`updating Lambda Function (${name}) code`, 'Lambda', 'UpdateFunctionCode', () => lam.updateCode(c, name, zip));
    waitActive(p, f);
    f = awsCall(`updating Lambda Function (${name}) configuration`, 'Lambda', 'UpdateFunctionConfiguration', () => lam.updateConfig(c, name, { runtime: str(cfg.runtime), role: str(cfg.role), handler: str(cfg.handler), timeout: num(cfg.timeout) ?? 3, memory: num(cfg.memory_size) ?? 128, env, description: str(cfg.description) ?? '' }));
    waitActive(p, f);
    f.tags = tagsOf(p, cfg);
    return { ...this.read(p, { ...prior, filename: cfg.filename, environment: cfg.environment })!, tags: cfg.tags ?? null };
  },
  delete(p, prior) {
    awsCall(`deleting Lambda Function (${prior.id})`, 'Lambda', 'DeleteFunction', () => lam.deleteFunction(p.aws(), String(prior.id)));
  },
};

const permission: ResourceType = {
  label: 'Lambda Permission',
  schema: { statement_id: { type: 'string', optional: true, computed: true, forceNew: true }, action: { type: 'string', required: true, forceNew: true }, function_name: { type: 'string', required: true, forceNew: true }, principal: { type: 'string', required: true, forceNew: true }, source_arn: { type: 'string', optional: true, forceNew: true }, source_account: { type: 'string', optional: true, forceNew: true }, id: { type: 'string', computed: true } },
  create(p, cfg) {
    const c = p.aws();
    const sid = str(cfg.statement_id) ?? `terraform-${String(p.seed).padStart(20, '0')}`;
    awsCall(`adding Lambda Permission (${cfg.function_name}/${sid})`, 'Lambda', 'AddPermission', () => lam.addPermission(c, String(cfg.function_name), { sid, action: String(cfg.action), principal: String(cfg.principal), sourceArn: str(cfg.source_arn), sourceAccount: str(cfg.source_account) }));
    return { statement_id: sid, action: cfg.action, function_name: cfg.function_name, principal: cfg.principal, source_arn: cfg.source_arn ?? null, source_account: cfg.source_account ?? null, id: sid };
  },
  read(p, prior) {
    const c = p.aws();
    const f = lam.findFn(c.aws, c.region, String(prior.function_name));
    return f?.policy.some((x) => x.sid === prior.id) ? prior : null;
  },
  delete(p, prior) {
    try {
      lam.removePermission(p.aws(), String(prior.function_name), String(prior.id));
    } catch {
      /* gone with the function */
    }
  },
};

// ------------------------------------------------------------------ EventBridge

const rule: ResourceType = {
  label: 'EventBridge Rule',
  schema: { name: { type: 'string', optional: true, computed: true, forceNew: true }, schedule_expression: { type: 'string', optional: true }, event_pattern: { type: 'string', optional: true }, description: { type: 'string', optional: true }, state: { type: 'string', optional: true, default: 'ENABLED' }, arn: { type: 'string', computed: true }, id: { type: 'string', computed: true }, ...TAGS },
  create(p, cfg) {
    const c = p.aws();
    const name = str(cfg.name) ?? `terraform-${String(p.seed).padStart(20, '0')}`;
    const r = awsCall(`creating EventBridge Rule (${name})`, 'EventBridge', 'PutRule', () => ev.putRule(c, { name, schedule: str(cfg.schedule_expression), pattern: str(cfg.event_pattern), state: str(cfg.state), description: str(cfg.description), tags: tagsOf(p, cfg) }));
    return { ...this.read(p, { id: r.name })!, tags: cfg.tags ?? null };
  },
  read(p, prior) {
    const c = p.aws();
    const r = ev.eventsOf(c.aws).rules.find((x) => x.name === prior.id && x.region === c.region);
    if (!r) return null;
    return { name: r.name, schedule_expression: r.schedule ?? null, event_pattern: null, description: r.description ?? null, state: r.state, arn: r.arn, id: r.name, tags: prior.tags ?? null, tags_all: r.tags };
  },
  update(p, prior, cfg) {
    const c = p.aws();
    awsCall(`updating EventBridge Rule (${prior.id})`, 'EventBridge', 'PutRule', () => ev.putRule(c, { name: String(prior.id), schedule: str(cfg.schedule_expression), pattern: str(cfg.event_pattern), state: str(cfg.state), description: str(cfg.description) }));
    return { ...this.read(p, prior)!, tags: cfg.tags ?? null };
  },
  delete(p, prior) {
    awsCall(`deleting EventBridge Rule (${prior.id})`, 'EventBridge', 'DeleteRule', () => ev.deleteRule(p.aws(), String(prior.id)));
  },
};

const target: ResourceType = {
  label: 'EventBridge Target',
  schema: { rule: { type: 'string', required: true, forceNew: true }, arn: { type: 'string', required: true }, target_id: { type: 'string', optional: true, computed: true, forceNew: true }, input: { type: 'string', optional: true }, id: { type: 'string', computed: true } },
  create(p, cfg) {
    const c = p.aws();
    const id = str(cfg.target_id) ?? `terraform-${String(p.seed).padStart(20, '0')}`;
    const r = awsCall(`creating EventBridge Target (${cfg.rule}-${id})`, 'EventBridge', 'PutTargets', () => ev.putTargets(c, String(cfg.rule), [{ id, arn: String(cfg.arn), input: str(cfg.input) }]));
    if (r.FailedEntryCount) throw new ProviderError(`creating EventBridge Target (${cfg.rule}-${id}): ${(r.FailedEntries[0] as { ErrorMessage: string }).ErrorMessage}`);
    return { rule: cfg.rule, arn: cfg.arn, target_id: id, input: cfg.input ?? null, id: `${cfg.rule}-${id}` };
  },
  read(p, prior) {
    const c = p.aws();
    const r = ev.eventsOf(c.aws).rules.find((x) => x.name === prior.rule && x.region === c.region);
    const t = r?.targets.find((x) => x.id === prior.target_id);
    return t ? { ...prior, arn: t.arn, input: t.input ?? null } : null;
  },
  update(p, prior, cfg) {
    ev.putTargets(p.aws(), String(prior.rule), [{ id: String(prior.target_id), arn: String(cfg.arn), input: str(cfg.input) }]);
    return { ...prior, arn: cfg.arn, input: cfg.input ?? null };
  },
  delete(p, prior) {
    try {
      ev.removeTargets(p.aws(), String(prior.rule), [String(prior.target_id)]);
    } catch {
      /* rule gone */
    }
  },
};

export const AWS_MON: Record<string, ResourceType> = {
  aws_sns_topic: topic,
  aws_sns_topic_subscription: subscription,
  aws_cloudwatch_metric_alarm: alarm,
  aws_cloudwatch_log_group: logGroup,
  aws_lambda_function: lambdaFn,
  aws_lambda_permission: permission,
  aws_cloudwatch_event_rule: rule,
  aws_cloudwatch_event_target: target,
};

// ------------------------------------------------------------------ archive provider

export const ARCHIVE_DATA: Record<string, DataType> = {
  archive_file: {
    schema: { type: { type: 'string', required: true }, source_file: { type: 'string', optional: true }, source_dir: { type: 'string', optional: true }, output_path: { type: 'string', required: true }, output_base64sha256: { type: 'string', computed: true }, output_md5: { type: 'string', computed: true }, output_size: { type: 'number', computed: true }, id: { type: 'string', computed: true } },
    read(p, cfg) {
      if (cfg.type !== 'zip') throw new ProviderError('Invalid value for "type"', `opsipelago: archive type "${cfg.type}" is not simulated (zip)`);
      const v = new Vfs(p.state.fs, { name: 'root', groups: ['root'] }, () => p.state.clock);
      const members: ZipMember[] = [];
      const add = (abs: string, name: string) => {
        const n = v.lookup(abs);
        if (n.type === 'dir') {
          for (const child of Object.keys(n.children).sort()) add(`${abs}/${child}`, name ? `${name}/${child}` : child);
        } else if (n.type === 'file') members.push({ path: name, content: v.readFile(abs), mode: n.mode, mtime: 0 });
      };
      try {
        if (cfg.source_file) add(path(p, String(cfg.source_file)), String(cfg.source_file).split('/').pop()!);
        else if (cfg.source_dir) add(path(p, String(cfg.source_dir)).replace(/\/+$/, ''), '');
        else throw new ProviderError('Missing required argument', 'one of `source,source_content_filename,source_dir,source_file` must be specified');
      } catch (e) {
        if (e instanceof ProviderError) throw e;
        throw new ProviderError('Archive creation error', `error creating archive: error archiving file: could not archive missing file: ${cfg.source_file ?? cfg.source_dir}`);
      }
      const zip = writeZip(members);
      const out = path(p, String(cfg.output_path));
      v.mkdir(out.replace(/\/[^/]+$/, '') || '/', { parents: true });
      v.writeFile(out, zip);
      const sha = lam.zipHash(zip);
      return { type: 'zip', source_file: cfg.source_file ?? null, source_dir: cfg.source_dir ?? null, output_path: cfg.output_path, output_base64sha256: sha, output_md5: sha.slice(0, 32), output_size: Math.round(zip.length * 0.55), id: sha.slice(0, 40) };
    },
  },
};
