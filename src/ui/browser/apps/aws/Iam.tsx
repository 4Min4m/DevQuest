import { useState } from 'react';
import { A, Alert, CallError, Container, date, errOf, Field, Header, KV, Menu, Modal, pretty, res, Table, Tabs, type Ctx, type Page } from './common';

interface Policy {
  PolicyName: string;
  Arn: string;
  AttachmentCount: number;
  Description?: string;
}
const awsManaged = (arn: string) => arn.startsWith('arn:aws:iam::aws:');
const signinUrl = (account: string) => `https://${account}.signin.aws.amazon.com/console`;

export function Iam({ p, ctx }: { p: Page; ctx: Ctx }) {
  switch (p.view) {
    case 'users':
      return p.id === 'create' ? <CreateUser p={p} ctx={ctx} /> : p.id ? <User p={p} ctx={ctx} /> : <Users p={p} ctx={ctx} />;
    case 'roles':
      return p.id === 'create' ? <CreateRole p={p} ctx={ctx} /> : p.id ? <Role p={p} ctx={ctx} /> : <Roles p={p} ctx={ctx} />;
    case 'policies':
      return p.id === 'create' ? <CreatePolicy p={p} ctx={ctx} /> : p.id ? <PolicyDetail p={p} ctx={ctx} /> : <Policies p={p} ctx={ctx} />;
    default:
      return <Dashboard p={p} ctx={ctx} />;
  }
}

function Dashboard({ p, ctx }: { p: Page; ctx: Ctx }) {
  const n = (k: string, list: string) => {
    const r = res<Record<string, unknown[]>>(p, k);
    return r ? String(r[list].length) : '–';
  };
  const id = res<{ Arn: string; Account: string }>(p, 'identity');
  return (
    <div className="aws-page">
      <Header title="IAM Dashboard" />
      <Container title="IAM resources">
        <div className="aws-resource-grid">
          <A to="/iam/users" ctx={ctx}>
            <span>Users</span>
            <strong>{n('users', 'Users')}</strong>
          </A>
          <A to="/iam/roles" ctx={ctx}>
            <span>Roles</span>
            <strong>{n('roles', 'Roles')}</strong>
          </A>
          <A to="/iam/policies" ctx={ctx}>
            <span>Customer managed policies</span>
            <strong>{n('policies', 'Policies')}</strong>
          </A>
        </div>
        <CallError p={p} k="users" what="users" />
      </Container>
      <Container title="AWS Account">
        <KV items={[['Account ID', id?.Account ?? p.account], ['Sign-in URL for IAM users in this account', <code key="u">{signinUrl(p.account)}</code>], ['You are signed in as', <code key="a">{id?.Arn ?? ''}</code>]]} />
      </Container>
    </div>
  );
}

/** The console deletes a user's login profile, access keys and policies before the user itself. */
function deleteUser(ctx: Ctx, name: string): boolean {
  const opts = { quiet: true };
  if (ctx.call('iam', 'get-login-profile', { 'user-name': name }, opts) && !ctx.call('iam', 'delete-login-profile', { 'user-name': name })) return false;
  for (const k of ctx.call<{ AccessKeyMetadata: { AccessKeyId: string }[] }>('iam', 'list-access-keys', { 'user-name': name })?.AccessKeyMetadata ?? []) if (!ctx.call('iam', 'delete-access-key', { 'user-name': name, 'access-key-id': k.AccessKeyId })) return false;
  for (const a of ctx.call<{ AttachedPolicies: { PolicyArn: string }[] }>('iam', 'list-attached-user-policies', { 'user-name': name })?.AttachedPolicies ?? []) if (!ctx.call('iam', 'detach-user-policy', { 'user-name': name, 'policy-arn': a.PolicyArn })) return false;
  for (const n of ctx.call<{ PolicyNames: string[] }>('iam', 'list-user-policies', { 'user-name': name })?.PolicyNames ?? []) if (!ctx.call('iam', 'delete-user-policy', { 'user-name': name, 'policy-name': n })) return false;
  return !!ctx.call('iam', 'delete-user', { 'user-name': name });
}

function Users({ p, ctx }: { p: Page; ctx: Ctx }) {
  const list = res<{ Users: { UserName: string; UserId: string; Arn: string; CreateDate: string }[] }>(p, 'users')?.Users ?? [];
  const info = (p.userInfo as Record<string, { console: boolean; keys: number }>) ?? {};
  const [selected, setSelected] = useState<string[]>([]);
  const [del, setDel] = useState(false);
  return (
    <div className="aws-page">
      <Header
        title="Users"
        count={list.length}
        description="An IAM user is an identity with long-term credentials that is used to interact with AWS in an account."
        actions={
          <>
            <button type="button" disabled={!selected.length} onClick={() => setDel(true)}>
              Delete
            </button>
            <button type="button" className="primary" onClick={() => ctx.navigate('/iam/users/create')}>
              Create user
            </button>
          </>
        }
      />
      <CallError p={p} k="users" what="users" />
      <Table
        label="users"
        items={list}
        rowKey={(u) => u.UserName}
        selection="multi"
        selected={selected}
        onSelect={setSelected}
        columns={[
          { header: 'User name', cell: (u) => <A to={`/iam/users/${u.UserName}`} ctx={ctx}>{u.UserName}</A>, text: (u) => u.UserName },
          { header: 'Console access', cell: (u) => (info[u.UserName]?.console ? 'Enabled' : 'Disabled') },
          { header: 'Access keys', cell: (u) => (info[u.UserName] ? `${info[u.UserName].keys} key${info[u.UserName].keys === 1 ? '' : 's'}` : '–') },
          { header: 'Creation time', cell: (u) => date(u.CreateDate) },
        ]}
      />
      {del && (
        <Modal
          title={`Delete ${selected.length === 1 ? selected[0] : `${selected.length} users`}?`}
          danger
          confirm="Delete"
          confirmText="confirm"
          onCancel={() => setDel(false)}
          onConfirm={() => {
            const done = selected.filter((u) => deleteUser(ctx, u));
            if (done.length) ctx.flash({ kind: 'success', text: `User${done.length > 1 ? 's' : ''} ${done.join(', ')} deleted.` });
            setDel(false);
            setSelected([]);
          }}
        >
          <p>The user's console password, access keys and attached policies are deleted with it. Applications using its access keys stop working.</p>
        </Modal>
      )}
    </div>
  );
}

function PolicyPicker({ policies, picked, setPicked, exclude = [] }: { policies: Policy[]; picked: string[]; setPicked: (a: string[]) => void; exclude?: string[] }) {
  return (
    <Table
      label="permissions policies"
      items={policies.filter((x) => !exclude.includes(x.Arn))}
      rowKey={(x) => x.Arn}
      selection="multi"
      selected={picked}
      onSelect={setPicked}
      filter="Search policies"
      columns={[
        { header: 'Policy name', cell: (x) => x.PolicyName, text: (x) => x.PolicyName },
        { header: 'Type', cell: (x) => (awsManaged(x.Arn) ? 'AWS managed' : 'Customer managed'), text: (x) => (awsManaged(x.Arn) ? 'AWS managed' : 'Customer managed') },
        { header: 'Attached entities', cell: (x) => x.AttachmentCount },
      ]}
    />
  );
}

function CreateUser({ p, ctx }: { p: Page; ctx: Ctx }) {
  const policies = res<{ Policies: Policy[] }>(p, 'policies')?.Policies ?? [];
  const [name, setName] = useState('');
  const [consoleAccess, setConsole] = useState(false);
  const [password, setPassword] = useState('');
  const [reset, setReset] = useState(true);
  const [picked, setPicked] = useState<string[]>([]);
  const [done, setDone] = useState<{ name: string; password?: string } | null>(null);
  if (done)
    return (
      <div className="aws-page narrow">
        <Header title="Retrieve password" />
        <Alert kind="success">User created successfully. You can view and download the user's password and email instructions for signing in to the AWS Management Console.</Alert>
        {done.password ? (
          <Container title="Console sign-in details">
            <KV items={[['Console sign-in URL', <code key="u">{signinUrl(p.account)}</code>], ['User name', done.name], ['Console password', <code key="p">{done.password}</code>]]} />
            <Alert kind="warning">This is the only time the password is shown here. {reset ? 'The user must create a new password at next sign-in.' : ''}</Alert>
            <button
              type="button"
              onClick={() => {
                const d = ctx.api('POST', '/api/download', { name: `${done.name}_credentials.csv`, content: `User name,Password,Console sign-in URL\n${done.name},${done.password},${signinUrl(p.account)}\n` });
                if (d.ok) ctx.flash({ kind: 'success', text: <>Saved <code>{(d.data as { path: string }).path}</code></> });
              }}
            >
              Download .csv file
            </button>
          </Container>
        ) : (
          <p>The user has no console access.</p>
        )}
        <button type="button" className="primary" onClick={() => ctx.navigate(`/iam/users/${done.name}`)}>
          Return to users list
        </button>
      </div>
    );
  const create = () => {
    if (!ctx.call('iam', 'create-user', { 'user-name': name })) return;
    if (consoleAccess && !ctx.call('iam', 'create-login-profile', { 'user-name': name, password, 'password-reset-required': reset ? 'true' : 'false' })) return ctx.navigate(`/iam/users/${name}`);
    for (const arn of picked) if (!ctx.call('iam', 'attach-user-policy', { 'user-name': name, 'policy-arn': arn })) return ctx.navigate(`/iam/users/${name}`);
    setDone({ name, password: consoleAccess ? password : undefined });
  };
  return (
    <div className="aws-page">
      <Header title="Create user" />
      <Container title="User details">
        <Field label="User name" description="The user name can have up to 64 characters. Valid characters: A-Z, a-z, 0-9, and + = , . @ _ - (hyphen)">
          <input value={name} onChange={(e) => setName(e.target.value.trim())} />
        </Field>
        <label className="aws-check">
          <input type="checkbox" checked={consoleAccess} onChange={(e) => setConsole(e.target.checked)} /> Provide user access to the AWS Management Console - <em>optional</em>
        </label>
        {consoleAccess && (
          <>
            <Field label="Custom password" description="Must be at least 8 characters long.">
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
            </Field>
            <label className="aws-check">
              <input type="checkbox" checked={reset} onChange={(e) => setReset(e.target.checked)} /> Users must create a new password at next sign-in - <em>Recommended</em>
            </label>
          </>
        )}
        {!consoleAccess && <Alert kind="info">If you are creating programmatic access through access keys for an application, create the user without console access, then create an access key on its Security credentials tab.</Alert>}
      </Container>
      <Container title="Set permissions: Attach policies directly">
        <CallError p={p} k="policies" what="policies" />
        <PolicyPicker policies={policies} picked={picked} setPicked={setPicked} />
      </Container>
      <div className="aws-actions end">
        <button type="button" className="link" onClick={() => ctx.navigate('/iam/users')}>
          Cancel
        </button>
        <button type="button" className="primary" disabled={!name || (consoleAccess && !password)} onClick={create}>
          Create user
        </button>
      </div>
    </div>
  );
}

function User({ p, ctx }: { p: Page; ctx: Ctx }) {
  const u = res<{ User: { UserName: string; Arn: string; CreateDate: string } }>(p, 'user')?.User;
  const attached = res<{ AttachedPolicies: { PolicyName: string; PolicyArn: string }[] }>(p, 'attached')?.AttachedPolicies ?? [];
  const inline = res<{ PolicyNames: string[] }>(p, 'inline')?.PolicyNames ?? [];
  const keys = res<{ AccessKeyMetadata: { AccessKeyId: string; Status: string; CreateDate: string }[] }>(p, 'keys')?.AccessKeyMetadata ?? [];
  const login = res<{ LoginProfile: { CreateDate: string; PasswordResetRequired: boolean } }>(p, 'login')?.LoginProfile;
  const loginDenied = errOf(p, 'login')?.code !== 'NoSuchEntity' ? errOf(p, 'login') : undefined;
  const policies = res<{ Policies: Policy[] }>(p, 'policies')?.Policies ?? [];
  const [tab, setTab] = useState(p.query.tab ?? 'permissions');
  const [adding, setAdding] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [removing, setRemoving] = useState<string[]>([]);
  const [manage, setManage] = useState(false);
  const [newKey, setNewKey] = useState<{ AccessKeyId: string; SecretAccessKey: string } | null>(null);
  const [pw, setPw] = useState('');
  const [pwReset, setPwReset] = useState(false);
  const [consoleOn, setConsoleOn] = useState(!!login);
  if (!u) return <CallError p={p} k="user" what="the user" />;
  const inlineDoc = res<{ PolicyDocument: string }>(p, 'inlineDoc');
  return (
    <div className="aws-page">
      <nav className="aws-crumbs" aria-label="Breadcrumbs">
        <A to="/iam/users" ctx={ctx}>
          Users
        </A>{' '}
        › {u.UserName}
      </nav>
      <Header title={u.UserName} />
      <Container title="Summary">
        <KV items={[['ARN', <code key="a">{u.Arn}</code>], ['Created', date(u.CreateDate)], ['Console access', login ? `Enabled${login.PasswordResetRequired ? ' (password reset required)' : ''}` : loginDenied ? '–' : 'Disabled'], ['Access key 1', keys[0] ? `${keys[0].AccessKeyId} - ${keys[0].Status}` : 'Create access key'], ['Access key 2', keys[1] ? `${keys[1].AccessKeyId} - ${keys[1].Status}` : '–']]} />
      </Container>
      <Tabs tabs={[['permissions', 'Permissions'], ['security', 'Security credentials']]} active={tab} onChange={setTab} />
      {tab === 'permissions' && (
        <>
          <Container
            title="Permissions policies"
            count={attached.length + inline.length}
            actions={
              <>
                <button type="button" disabled={!removing.length} onClick={() => {
                  const done = removing.filter((arn) => ctx.call('iam', 'detach-user-policy', { 'user-name': u.UserName, 'policy-arn': arn }));
                  if (done.length) ctx.flash({ kind: 'success', text: `Policy removed from ${u.UserName}.` });
                  setRemoving([]);
                }}>
                  Remove
                </button>
                <button type="button" className="primary" onClick={() => setAdding(!adding)}>
                  Add permissions
                </button>
              </>
            }
          >
            <CallError p={p} k="attached" what="permissions" />
            <Table
              label="attached policies"
              filter={false}
              items={[...attached.map((a) => ({ key: a.PolicyArn, name: a.PolicyName, type: awsManaged(a.PolicyArn) ? 'AWS managed' : 'Customer managed', how: 'Attached directly' })), ...inline.map((n) => ({ key: `inline:${n}`, name: n, type: 'Customer inline', how: 'Inline' }))]}
              rowKey={(x) => x.key}
              selection="multi"
              selected={removing}
              onSelect={(k) => setRemoving(k.filter((x) => !x.startsWith('inline:')))}
              empty="No policies attached"
              columns={[
                { header: 'Policy name', cell: (x) => (x.key.startsWith('inline:') ? <A to={`/iam/users/${u.UserName}?tab=permissions&inline=${encodeURIComponent(x.name)}`} ctx={ctx}>{x.name}</A> : <A to={`/iam/policies/${x.name}?arn=${encodeURIComponent(x.key)}`} ctx={ctx}>{x.name}</A>) },
                { header: 'Type', cell: (x) => x.type },
                { header: 'Attached via', cell: (x) => x.how },
              ]}
            />
            {inlineDoc && (
              <>
                <h3>{p.query.inline}</h3>
                <pre className="aws-code">{pretty(inlineDoc.PolicyDocument)}</pre>
              </>
            )}
          </Container>
          {adding && (
            <Container title="Add permissions: Attach policies directly">
              <PolicyPicker policies={policies} picked={picked} setPicked={setPicked} exclude={attached.map((a) => a.PolicyArn)} />
              <div className="aws-actions end">
                <button type="button" className="link" onClick={() => setAdding(false)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="primary"
                  disabled={!picked.length}
                  onClick={() => {
                    const done = picked.filter((arn) => ctx.call('iam', 'attach-user-policy', { 'user-name': u.UserName, 'policy-arn': arn }));
                    if (done.length) ctx.flash({ kind: 'success', text: `${done.length} policy added to ${u.UserName}.` });
                    setAdding(false);
                    setPicked([]);
                  }}
                >
                  Add permissions
                </button>
              </div>
            </Container>
          )}
        </>
      )}
      {tab === 'security' && (
        <>
          <Container title="Console sign-in" actions={<button type="button" onClick={() => { setManage(!manage); setConsoleOn(!!login); }}>{login ? 'Manage console access' : 'Enable console access'}</button>}>
            <CallError p={p} k="login" what="console access" />
            <KV items={[['Console sign-in link', <code key="l">{signinUrl(p.account)}</code>], ['Console password', login ? `Set ${date(login.CreateDate)}` : 'Not enabled']]} />
            {manage && (
              <div className="aws-subform">
                <fieldset className="aws-radios">
                  <legend>Console access</legend>
                  <label>
                    <input type="radio" checked={consoleOn} onChange={() => setConsoleOn(true)} /> Enable
                  </label>
                  <label>
                    <input type="radio" checked={!consoleOn} onChange={() => setConsoleOn(false)} /> Disable
                  </label>
                </fieldset>
                {consoleOn && (
                  <>
                    <Field label={login ? 'Set new password (leave empty to keep it)' : 'Custom password'}>
                      <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" />
                    </Field>
                    <label className="aws-check">
                      <input type="checkbox" checked={pwReset} onChange={(e) => setPwReset(e.target.checked)} /> User must create a new password at next sign-in
                    </label>
                  </>
                )}
                <div className="aws-actions end">
                  <button type="button" className="link" onClick={() => setManage(false)}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="primary"
                    onClick={() => {
                      const user = { 'user-name': u.UserName };
                      const ok = !consoleOn ? (login ? ctx.call('iam', 'delete-login-profile', user) : true) : login ? ctx.call('iam', 'update-login-profile', { ...user, ...(pw ? { password: pw } : {}), 'password-reset-required': pwReset ? 'true' : 'false' }) : ctx.call('iam', 'create-login-profile', { ...user, password: pw, 'password-reset-required': pwReset ? 'true' : 'false' });
                      if (ok) ctx.flash({ kind: 'success', text: consoleOn ? `Console access updated for ${u.UserName}.` : `Console access disabled for ${u.UserName}.` });
                      setManage(false);
                      setPw('');
                    }}
                  >
                    Apply
                  </button>
                </div>
              </div>
            )}
          </Container>
          <Container
            title="Access keys"
            count={keys.length}
            actions={
              <button
                type="button"
                disabled={keys.length >= 2}
                onClick={() => {
                  const r = ctx.call<{ AccessKey: { AccessKeyId: string; SecretAccessKey: string } }>('iam', 'create-access-key', { 'user-name': u.UserName });
                  if (r) setNewKey(r.AccessKey);
                }}
              >
                Create access key
              </button>
            }
          >
            <p className="muted">Use access keys to send programmatic calls to AWS from the AWS CLI or SDKs. You can have a maximum of two access keys (active or inactive) at a time. Prefer roles for workloads that run on AWS.</p>
            <CallError p={p} k="keys" what="access keys" />
            {keys.map((k) => (
              <div key={k.AccessKeyId} className="aws-keyrow">
                <KV items={[['Access key', <code key="k">{k.AccessKeyId}</code>], ['Status', k.Status], ['Created', date(k.CreateDate)]]} />
                <Menu
                  label="Actions"
                  items={[
                    [k.Status === 'Active' ? 'Deactivate' : 'Activate', () => { if (ctx.call('iam', 'update-access-key', { 'user-name': u.UserName, 'access-key-id': k.AccessKeyId, status: k.Status === 'Active' ? 'Inactive' : 'Active' })) ctx.flash({ kind: 'success', text: `Access key ${k.AccessKeyId} ${k.Status === 'Active' ? 'deactivated' : 'activated'}.` }); }],
                    ['Delete', () => { if (ctx.call('iam', 'delete-access-key', { 'user-name': u.UserName, 'access-key-id': k.AccessKeyId })) ctx.flash({ kind: 'success', text: `Access key ${k.AccessKeyId} deleted.` }); }, k.Status === 'Active'],
                  ]}
                />
              </div>
            ))}
          </Container>
        </>
      )}
      {newKey && (
        <Modal title="Retrieve access keys" confirm="Done" onCancel={() => setNewKey(null)} onConfirm={() => setNewKey(null)}>
          <Alert kind="warning">This is the only time that the secret access key can be viewed or downloaded. You cannot recover it later. However, you can create a new access key any time.</Alert>
          <KV items={[['Access key', <code key="i">{newKey.AccessKeyId}</code>], ['Secret access key', <code key="s">{newKey.SecretAccessKey}</code>]]} />
          <button
            type="button"
            onClick={() => {
              const d = ctx.api('POST', '/api/download', { name: `${u.UserName}_accessKeys.csv`, content: `Access key ID,Secret access key\n${newKey.AccessKeyId},${newKey.SecretAccessKey}\n` });
              if (d.ok) ctx.flash({ kind: 'success', text: <>Saved <code>{(d.data as { path: string }).path}</code></> });
            }}
          >
            Download .csv file
          </button>
        </Modal>
      )}
    </div>
  );
}

function Roles({ p, ctx }: { p: Page; ctx: Ctx }) {
  const list = res<{ Roles: { RoleName: string; Arn: string; CreateDate: string; Description?: string; AssumeRolePolicyDocument: { Statement: { Principal?: { AWS?: string | string[]; Service?: string | string[] } }[] } }[] }>(p, 'roles')?.Roles ?? [];
  const trusted = (r: (typeof list)[number]) =>
    r.AssumeRolePolicyDocument.Statement.flatMap((s) => [s.Principal?.AWS ?? [], s.Principal?.Service ?? []].flat())
      .map((x) => (x.endsWith(':root') ? `Account: ${x.split(':')[4]}` : x.includes(':user/') ? `IAM user: ${x.split('/').pop()}` : x.endsWith('.amazonaws.com') ? `AWS Service: ${x.split('.')[0]}` : x))
      .join(', ');
  return (
    <div className="aws-page">
      <Header
        title="Roles"
        count={list.length}
        description="An IAM role is an identity you can create that has specific permissions with credentials that are valid for short durations. Roles can be assumed by entities that you trust."
        actions={
          <button type="button" className="primary" onClick={() => ctx.navigate('/iam/roles/create')}>
            Create role
          </button>
        }
      />
      <CallError p={p} k="roles" what="roles" />
      <Table label="roles" items={list} rowKey={(r) => r.RoleName} columns={[{ header: 'Role name', cell: (r) => <A to={`/iam/roles/${r.RoleName}`} ctx={ctx}>{r.RoleName}</A>, text: (r) => r.RoleName }, { header: 'Trusted entities', cell: trusted }, { header: 'Description', cell: (r) => r.Description ?? '–' }, { header: 'Creation time', cell: (r) => date(r.CreateDate) }]} />
    </div>
  );
}

function trustTemplate(account: string) {
  return JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Principal: { AWS: `arn:aws:iam::${account}:root` }, Action: 'sts:AssumeRole' }] }, null, 2);
}

function CreateRole({ p, ctx }: { p: Page; ctx: Ctx }) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [trust, setTrust] = useState(trustTemplate(p.account));
  return (
    <div className="aws-page narrow">
      <Header title="Create role" description="Custom trust policy: who may assume the role. Attach permissions on the role's page once it exists." />
      <Container title="Role details">
        <Field label="Role name">
          <input value={name} onChange={(e) => setName(e.target.value.trim())} />
        </Field>
        <Field label="Description">
          <input value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <Field label="Trust policy">
          <textarea className="mono" rows={12} value={trust} onChange={(e) => setTrust(e.target.value)} spellCheck={false} />
        </Field>
      </Container>
      <div className="aws-actions end">
        <button type="button" className="link" onClick={() => ctx.navigate('/iam/roles')}>
          Cancel
        </button>
        <button
          type="button"
          className="primary"
          disabled={!name}
          onClick={() => {
            if (!ctx.call('iam', 'create-role', { 'role-name': name, 'assume-role-policy-document': trust, ...(description ? { description } : {}) })) return;
            ctx.flash({ kind: 'success', text: `Role ${name} created.` });
            ctx.navigate(`/iam/roles/${name}`);
          }}
        >
          Create role
        </button>
      </div>
    </div>
  );
}

function Role({ p, ctx }: { p: Page; ctx: Ctx }) {
  const r = res<{ Role: { RoleName: string; Arn: string; CreateDate: string; Description?: string; MaxSessionDuration: number; AssumeRolePolicyDocument: unknown } }>(p, 'role')?.Role;
  const attached = res<{ AttachedPolicies: { PolicyName: string; PolicyArn: string }[] }>(p, 'attached')?.AttachedPolicies ?? [];
  const inline = res<{ PolicyNames: string[] }>(p, 'inline')?.PolicyNames ?? [];
  const policies = res<{ Policies: Policy[] }>(p, 'policies')?.Policies ?? [];
  const [tab, setTab] = useState(p.query.tab ?? 'permissions');
  const [picked, setPicked] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<string[]>([]);
  const [editTrust, setEditTrust] = useState(false);
  const [trust, setTrust] = useState(r ? pretty(r.AssumeRolePolicyDocument) : '');
  if (!r) return <CallError p={p} k="role" what="the role" />;
  return (
    <div className="aws-page">
      <nav className="aws-crumbs" aria-label="Breadcrumbs">
        <A to="/iam/roles" ctx={ctx}>
          Roles
        </A>{' '}
        › {r.RoleName}
      </nav>
      <Header title={r.RoleName} />
      <Container title="Summary">
        <KV items={[['ARN', <code key="a">{r.Arn}</code>], ['Created', date(r.CreateDate)], ['Description', r.Description ?? ''], ['Maximum session duration', `${r.MaxSessionDuration / 3600} hour${r.MaxSessionDuration === 3600 ? '' : 's'}`], ['Link to switch roles in console', <code key="l">{`https://signin.aws.amazon.com/switchrole?roleName=${r.RoleName}&account=${p.account}`}</code>]]} />
      </Container>
      <Tabs tabs={[['permissions', 'Permissions'], ['trust', 'Trust relationships']]} active={tab} onChange={setTab} />
      {tab === 'permissions' && (
        <Container
          title="Permissions policies"
          count={attached.length + inline.length}
          actions={
            <>
              <button type="button" disabled={!removing.length} onClick={() => {
                const done = removing.filter((arn) => ctx.call('iam', 'detach-role-policy', { 'role-name': r.RoleName, 'policy-arn': arn }));
                if (done.length) ctx.flash({ kind: 'success', text: `Policy removed from ${r.RoleName}.` });
                setRemoving([]);
              }}>
                Remove
              </button>
              <button type="button" className="primary" onClick={() => setAdding(!adding)}>
                Add permissions
              </button>
            </>
          }
        >
          <Table label="attached policies" filter={false} items={[...attached.map((a) => ({ key: a.PolicyArn, name: a.PolicyName, type: awsManaged(a.PolicyArn) ? 'AWS managed' : 'Customer managed' })), ...inline.map((n) => ({ key: `inline:${n}`, name: n, type: 'Customer inline' }))]} rowKey={(x) => x.key} selection="multi" selected={removing} onSelect={(k) => setRemoving(k.filter((x) => !x.startsWith('inline:')))} empty="No policies attached" columns={[{ header: 'Policy name', cell: (x) => x.name }, { header: 'Type', cell: (x) => x.type }]} />
          {adding && (
            <>
              <PolicyPicker policies={policies} picked={picked} setPicked={setPicked} exclude={attached.map((a) => a.PolicyArn)} />
              <div className="aws-actions end">
                <button type="button" className="link" onClick={() => setAdding(false)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="primary"
                  disabled={!picked.length}
                  onClick={() => {
                    const done = picked.filter((arn) => ctx.call('iam', 'attach-role-policy', { 'role-name': r.RoleName, 'policy-arn': arn }));
                    if (done.length) ctx.flash({ kind: 'success', text: `Policy was successfully attached to role.` });
                    setAdding(false);
                    setPicked([]);
                  }}
                >
                  Add permissions
                </button>
              </div>
            </>
          )}
        </Container>
      )}
      {tab === 'trust' && (
        <Container title="Trusted entities" actions={<button type="button" onClick={() => setEditTrust(!editTrust)}>Edit trust policy</button>}>
          {editTrust ? (
            <>
              <textarea aria-label="Trust policy" className="mono wide" rows={14} value={trust} onChange={(e) => setTrust(e.target.value)} spellCheck={false} />
              <div className="aws-actions end">
                <button type="button" className="link" onClick={() => setEditTrust(false)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="primary"
                  onClick={() => {
                    if (ctx.call('iam', 'update-assume-role-policy', { 'role-name': r.RoleName, 'policy-document': trust })) {
                      ctx.flash({ kind: 'success', text: 'Trust policy updated.' });
                      setEditTrust(false);
                    }
                  }}
                >
                  Update policy
                </button>
              </div>
            </>
          ) : (
            <pre className="aws-code">{pretty(r.AssumeRolePolicyDocument)}</pre>
          )}
        </Container>
      )}
    </div>
  );
}

function Policies({ p, ctx }: { p: Page; ctx: Ctx }) {
  const list = res<{ Policies: Policy[] }>(p, 'policies')?.Policies ?? [];
  const [type, setType] = useState('all');
  const shown = list.filter((x) => type === 'all' || (type === 'aws') === awsManaged(x.Arn));
  return (
    <div className="aws-page">
      <Header
        title="Policies"
        count={list.length}
        description="A policy is an object in AWS that defines permissions."
        actions={
          <button type="button" className="primary" onClick={() => ctx.navigate('/iam/policies/create')}>
            Create policy
          </button>
        }
      />
      <CallError p={p} k="policies" what="policies" />
      <label className="aws-inline">
        Filter by Type{' '}
        <select value={type} onChange={(e) => setType(e.target.value)}>
          <option value="all">All types</option>
          <option value="aws">AWS managed</option>
          <option value="customer">Customer managed</option>
        </select>
      </label>
      <Table label="policies" items={shown} rowKey={(x) => x.Arn} filter="Search" columns={[{ header: 'Policy name', cell: (x) => <A to={`/iam/policies/${x.PolicyName}?arn=${encodeURIComponent(x.Arn)}`} ctx={ctx}>{x.PolicyName}</A>, text: (x) => x.PolicyName }, { header: 'Type', cell: (x) => (awsManaged(x.Arn) ? 'AWS managed' : 'Customer managed') }, { header: 'Used as', cell: (x) => (x.AttachmentCount ? 'Permissions policy' : 'None') }, { header: 'Description', cell: (x) => x.Description ?? '–' }]} />
    </div>
  );
}

function CreatePolicy({ ctx }: { p: Page; ctx: Ctx }) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [doc, setDoc] = useState(JSON.stringify({ Version: '2012-10-17', Statement: [{ Sid: 'Statement1', Effect: 'Allow', Action: [], Resource: [] }] }, null, 2));
  return (
    <div className="aws-page narrow">
      <Header title="Create policy" description="Add permissions by writing the policy in JSON." />
      <Container title="Policy editor">
        <textarea aria-label="Policy editor" className="mono wide" rows={16} value={doc} onChange={(e) => setDoc(e.target.value)} spellCheck={false} />
      </Container>
      <Container title="Policy details">
        <Field label="Policy name">
          <input value={name} onChange={(e) => setName(e.target.value.trim())} />
        </Field>
        <Field label="Description - optional">
          <input value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
      </Container>
      <div className="aws-actions end">
        <button type="button" className="link" onClick={() => ctx.navigate('/iam/policies')}>
          Cancel
        </button>
        <button
          type="button"
          className="primary"
          disabled={!name}
          onClick={() => {
            const r = ctx.call<{ Policy: { Arn: string } }>('iam', 'create-policy', { 'policy-name': name, 'policy-document': doc, ...(description ? { description } : {}) });
            if (!r) return;
            ctx.flash({ kind: 'success', text: `Policy ${name} created.` });
            ctx.navigate(`/iam/policies/${name}?arn=${encodeURIComponent(r.Policy.Arn)}`);
          }}
        >
          Create policy
        </button>
      </div>
    </div>
  );
}

function PolicyDetail({ p, ctx }: { p: Page; ctx: Ctx }) {
  const pol = res<{ Policy: Policy & { CreateDate: string } }>(p, 'policy')?.Policy;
  const version = res<{ PolicyVersion: { Document: unknown; VersionId: string } }>(p, 'version')?.PolicyVersion;
  const [del, setDel] = useState(false);
  if (!pol) return <CallError p={p} k="policy" what="the policy" />;
  return (
    <div className="aws-page">
      <nav className="aws-crumbs" aria-label="Breadcrumbs">
        <A to="/iam/policies" ctx={ctx}>
          Policies
        </A>{' '}
        › {pol.PolicyName}
      </nav>
      <Header title={pol.PolicyName} actions={!awsManaged(pol.Arn) && <button type="button" onClick={() => setDel(true)}>Delete</button>} />
      <Container title="Policy details">
        <KV items={[['Type', awsManaged(pol.Arn) ? 'AWS managed' : 'Customer managed'], ['ARN', <code key="a">{pol.Arn}</code>], ['Description', pol.Description ?? ''], ['Attached entities', String(pol.AttachmentCount)]]} />
      </Container>
      <Container title="Permissions defined in this policy">
        <CallError p={p} k="version" />
        {version && <pre className="aws-code">{pretty(version.Document)}</pre>}
      </Container>
      {del && (
        <Modal
          title={`Delete ${pol.PolicyName}?`}
          danger
          confirm="Delete"
          confirmText={pol.PolicyName}
          onCancel={() => setDel(false)}
          onConfirm={() => {
            setDel(false);
            if (ctx.call('iam', 'delete-policy', { 'policy-arn': pol.Arn })) {
              ctx.flash({ kind: 'success', text: `Policy ${pol.PolicyName} deleted.` });
              ctx.navigate('/iam/policies');
            }
          }}
        >
          <p>A policy that is attached to users or roles cannot be deleted: detach it first.</p>
        </Modal>
      )}
    </div>
  );
}
