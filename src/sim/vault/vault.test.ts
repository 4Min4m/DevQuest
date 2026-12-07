import { describe, expect, it } from 'vitest';
import '../../game/packs/platform';
import { buildInitialState } from '../../game/initialState';
import { evaluatePlatform, PlatformCheck } from '../../game/platformChecks';
import { makeShell } from '../testing';
import { capabilitiesOf, parsePolicy } from './policy';

const ADDR = 'vault.internal:8200';
const dev = () => makeShell(buildInitialState({ vault: { servers: [{ addr: ADDR, dev: true, env: 'token' }] } }));
const check = (c: PlatformCheck, t: ReturnType<typeof makeShell>) => evaluatePlatform(c, t.state);

const APP_POLICY = `# The shop app reads its own secrets
path "secret/data/shop/*" {
  capabilities = ["read"]
}
path "secret/metadata/shop/*" {
  capabilities = ["list"]
}
`;

describe('policies', () => {
  it('parse, match globs and + segments, and pick the most specific rule', () => {
    expect(parsePolicy('path "a" { capabilities = ["read", "fly"] }')).toEqual({ error: 'failed to parse policy: path "a": invalid capability "fly"' });
    const pols = { app: APP_POLICY, deny: 'path "secret/data/shop/admin" { capabilities = ["deny"] }', team: 'path "secret/data/+/config" { capabilities = ["read", "update"] }' };
    expect(capabilitiesOf(pols, ['app'], 'secret/data/shop/db')).toEqual(['read']);
    expect(capabilitiesOf(pols, ['app'], 'secret/data/other/db')).toEqual(['deny']);
    expect(capabilitiesOf(pols, ['app', 'deny'], 'secret/data/shop/admin')).toEqual(['deny']);
    expect(capabilitiesOf(pols, ['team'], 'secret/data/billing/config')).toEqual(['read', 'update']);
    expect(capabilitiesOf(pols, ['root'], 'anything')).toEqual(['root']);
  });
});

describe('vault', () => {
  it('stores versioned KV secrets', () => {
    const t = dev();
    const put = t.run('vault kv put secret/shop/db username=shop password=s3cret');
    expect(put.out).toMatch(/^== Secret Path ==\nsecret\/data\/shop\/db\n\n======= Metadata =======\nKey                Value\n---                -----\ncreated_time       2026-\S+Z\ncustom_metadata    <nil>\ndeletion_time      n\/a\ndestroyed          false\nversion            1\n$/);
    const get = t.run('vault kv get secret/shop/db').out;
    expect(get).toContain('====== Data ======\nKey         Value\n---         -----\npassword    s3cret\nusername    shop\n');
    expect(t.run('vault kv get -field=password secret/shop/db').out).toBe('s3cret\n');
    // Piped (not a terminal), -field prints the bare value, as Vault does.
    expect(t.run('vault kv get -field=password secret/shop/db | wc -c').out.trim()).toBe('6');
    t.setup('vault kv put secret/shop/db username=shop password=rotated', 'vault kv put -mount=secret shop/api key=abc');
    expect(t.run('vault kv get -version=1 -field=password secret/shop/db').out).toBe('s3cret\n');
    expect(JSON.parse(t.run('vault kv get -format=json secret/shop/db').out).data.data).toEqual({ password: 'rotated', username: 'shop' });
    expect(t.run('vault kv list secret/shop').out).toBe('Keys\n----\napi\ndb\n');
    expect(t.run('vault kv delete secret/shop/db').out).toBe('Success! Data deleted (if it existed) at: secret/data/shop/db\n');
    expect(t.run('vault kv get secret/shop/db')).toMatchObject({ code: 2, out: expect.stringContaining('deletion_time      2026-') });
    t.setup('vault kv undelete -versions=2 secret/shop/db');
    expect(t.run('vault kv get -field=password secret/shop/db').out).toBe('rotated\n');
    t.setup('vault kv destroy -versions=1 secret/shop/db');
    expect(t.run('vault kv metadata get secret/shop/db').out).toMatch(/====== Version 1 ======\nKey              Value\n---              -----\ncreated_time     \S+\ndeletion_time    n\/a\ndestroyed        true\n/);
    expect(t.run('vault kv get secret/shop/nope')).toMatchObject({ code: 2, err: 'No value found at secret/data/shop/nope\n' });
    expect(t.run('vault kv get -field=nope secret/shop/api').err).toBe('Field "nope" not present in secret\n');
    t.setup("echo -n 'line from file' > note.txt", 'vault kv put secret/shop/note text=@note.txt');
    expect(t.run('vault kv get -field=text secret/shop/note').out).toBe('line from file\n');
    expect(check({ type: 'vaultSecret', server: ADDR, path: 'secret/shop/db', key: 'password', value: 'rotated', minVersions: 2 }, t)).toBe(true);
  });

  it('enables engines and auth methods, and lists them', () => {
    const t = dev();
    expect(t.run('vault secrets enable -path=team -version=2 kv').out).toBe('Success! Enabled the kv-v2 secrets engine at: team/\n');
    expect(t.run('vault secrets enable kv').out).toBe('Success! Enabled the kv secrets engine at: kv/\n');
    expect(t.run('vault secrets enable -path=team kv').err).toContain('* path is already in use at team/');
    expect(t.run('vault secrets list').out).toMatch(/^Path\s+Type\s+Accessor\s+Description\n----\s+----\s+--------\s+-----------\ncubbyhole\/\s+cubbyhole\s+cubbyhole_\w+\s+per-token private secret storage\n/);
    t.setup('vault kv put kv/old token=1');
    expect(t.run('vault kv get kv/old').out).toBe('Key      Value\n---      -----\ntoken    1\n');
    expect(t.run('vault auth enable approle').out).toBe('Success! Enabled approle auth method at: approle/\n');
    expect(t.run('vault auth list').out).toContain('approle/    approle');
  });

  it('enforces policies on tokens, with Vault\'s errors', () => {
    const t = dev();
    t.setup('vault kv put secret/shop/db password=s3cret', 'vault kv put secret/billing/db password=x');
    t.setup(`cat > shop-app.hcl <<'EOF'\n${APP_POLICY}EOF`);
    expect(t.run('vault policy write shop-app shop-app.hcl').out).toBe('Success! Uploaded policy: shop-app\n');
    expect(t.run('vault policy list').out).toBe('default\nroot\nshop-app\n');
    expect(t.run('vault policy read shop-app').out).toBe(APP_POLICY);
    const created = t.run('vault token create -policy=shop-app -ttl=1h');
    expect(created.out).toMatch(/^Key                  Value\n---                  -----\ntoken                hvs\.\w{24}\ntoken_accessor       \w{24}\ntoken_duration       1h\ntoken_renewable      true\ntoken_policies       \["default" "shop-app"\]\nidentity_policies    \[\]\npolicies             \["default" "shop-app"\]\n$/);
    const tok = /token\s+(hvs\.\w+)/.exec(created.out)![1];
    t.setup(`echo ${tok} > app-token`);
    expect(t.run(`VAULT_TOKEN=${tok} vault kv get -field=password secret/shop/db`).out).toBe('s3cret\n');
    const denied = t.run(`VAULT_TOKEN=${tok} vault kv get secret/billing/db`);
    expect(denied.code).toBe(2);
    expect(denied.err).toBe('Error reading secret/data/billing/db: Error making API request.\n\nURL: GET http://vault.internal:8200/v1/secret/data/billing/db\nCode: 403. Errors:\n\n* 1 error occurred:\n\t* permission denied\n\n');
    expect(t.run(`VAULT_TOKEN=${tok} vault kv put secret/shop/db password=hacked`).err).toContain('Code: 403');
    expect(t.run(`vault token capabilities ${tok} secret/data/shop/db`).out).toBe('read\n');
    expect(t.run(`VAULT_TOKEN=${tok} vault token lookup`).out).toMatch(/policies            \[default shop-app\]\n.*\nttl                 59m\d+s\n/s);
    expect(check({ type: 'vaultCan', server: ADDR, tokenFile: '/home/student/app-token', path: 'secret/data/shop/db', capability: 'read' }, t)).toBe(true);
    expect(check({ type: 'vaultCan', server: ADDR, tokenFile: '/home/student/app-token', path: 'secret/data/billing/db', capability: 'read', allowed: false }, t)).toBe(true);
    // A token with a TTL expires as simulated time passes.
    t.setup('sleep 3601');
    expect(t.run(`VAULT_TOKEN=${tok} vault kv get secret/shop/db`).err).toContain('* permission denied');
    t.setup("echo 'path \"x\" { capabilities = [\"fly\"] }' > bad.hcl");
    expect(t.run('vault policy write bad bad.hcl').err).toContain('* failed to parse policy: path "x": invalid capability "fly"');
  });

  it('logs in with tokens, userpass and AppRole', () => {
    const t = dev();
    t.setup('vault policy write ci - <<\'EOF\'\npath "secret/data/ci/*" { capabilities = ["read"] }\nEOF', 'vault auth enable approle', 'vault write auth/approle/role/shop-ci token_policies=ci token_ttl=20m secret_id_ttl=24h');
    expect(t.run('vault read auth/approle/role/shop-ci').out).toContain('token_policies    [ci]\ntoken_ttl         20m\n');
    const roleId = /role_id\s+(\S+)/.exec(t.run('vault read auth/approle/role/shop-ci/role-id').out)![1];
    expect(roleId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-/);
    const sid = t.run('vault write -f auth/approle/role/shop-ci/secret-id').out;
    expect(sid).toMatch(/^Key                   Value\n---                   -----\nsecret_id             \S+\nsecret_id_accessor    \S+\nsecret_id_num_uses    0\nsecret_id_ttl         24h\n$/);
    const secretId = /secret_id\s+(\S+)/.exec(sid)![1];
    const login = t.run(`vault write auth/approle/login role_id=${roleId} secret_id=${secretId}`).out;
    expect(login).toContain('token_duration          20m\n');
    expect(login).toContain('token_meta_role_name    shop-ci\n');
    expect(t.run(`vault write auth/approle/login role_id=${roleId} secret_id=wrong`).err).toContain('* invalid secret id');
    expect(t.run(`vault write -field=token auth/approle/login role_id=${roleId} secret_id=${secretId}`).out).toMatch(/^hvs\.\w{24}\n$/);
    expect(check({ type: 'vaultAppRole', server: ADDR, role: 'shop-ci', policies: ['ci'] }, t)).toBe(true);
    t.setup('vault auth enable userpass', 'vault write auth/userpass/users/ada password=pw policies=ci');
    t.setup('unset VAULT_TOKEN');
    const up = t.run('vault login -method=userpass username=ada password=pw');
    expect(up.out).toMatch(/^Success! You are now authenticated\./);
    expect(t.read('/home/student/.vault-token')).toMatch(/^hvs\./);
    expect(t.run('vault token lookup').out).toContain('display_name        userpass-ada');
    expect(t.run('vault login -method=userpass username=ada password=no').err).toContain('* invalid username or password');
  });

  it('starts sealed; init, unseal with a quorum of keys, seal; status exit codes', () => {
    const t = makeShell(buildInitialState({ vault: { servers: [{ addr: ADDR, initialized: false, env: true }] } }));
    expect(t.run('vault status').out).toMatch(/Initialized\s+false/);
    const init = t.run('vault operator init -key-shares=3 -key-threshold=2').out;
    expect(init).toMatch(/^Unseal Key 1: \S{43}=\nUnseal Key 2: \S+\nUnseal Key 3: \S+\n\nInitial Root Token: hvs\.\w{24}\n\nVault initialized with 3 key shares and a key threshold of 2\./);
    const keys = [...init.matchAll(/Unseal Key \d: (\S+)/g)].map((m) => m[1]);
    const root = /Initial Root Token: (\S+)/.exec(init)![1];
    const st = t.run('vault status');
    expect(st.code).toBe(2);
    expect(st.out).toContain('Sealed             true\nTotal Shares       3\nThreshold          2\nUnseal Progress    0/2\n');
    expect(t.run(`VAULT_TOKEN=${root} vault kv list secret`).err).toContain('* Vault is sealed');
    expect(t.run(`vault operator unseal ${keys[0]}`).out).toContain('Unseal Progress    1/2');
    expect(t.run('vault operator unseal not-a-key').err).toContain('* Unseal failed, invalid key');
    expect(t.run(`vault operator unseal ${keys[2]}`).out).toContain('Sealed          false');
    expect(t.run('vault status').code).toBe(0);
    expect(check({ type: 'vaultStatus', server: ADDR, sealed: false }, t)).toBe(true);
    expect(check({ type: 'vaultStatus', server: ADDR, initialized: true, shares: 3, threshold: 2 }, t)).toBe(true);
    expect(check({ type: 'vaultStatus', server: ADDR, initialized: true, shares: 5, threshold: 3 }, t)).toBe(false);
    expect(t.run('vault operator seal').err).toContain('* permission denied');
    expect(t.run(`vault login ${root}`).out).toContain('token_duration       ∞');
    expect(t.run('vault operator seal').out).toBe('Success! Vault is sealed.\n');
    expect(t.run('vault operator unseal').err).toContain('cannot prompt');
  });

  it('explains connection problems and works over curl', () => {
    const t = dev();
    t.setup('unset VAULT_ADDR');
    expect(t.run('vault status')).toMatchObject({ code: 1, err: 'Error checking seal status: Get "https://127.0.0.1:8200/v1/sys/seal-status": dial tcp 127.0.0.1:8200: connect: connection refused\n' });
    expect(t.run('VAULT_ADDR=https://vault.internal:8200 vault status').err).toContain('http: server gave HTTP response to HTTPS client');
    expect(t.run('VAULT_ADDR=http://vault.nowhere:8200 vault status').err).toContain('dial tcp: lookup vault.nowhere on 127.0.0.53:53: no such host');
    t.setup('export VAULT_ADDR=http://vault.internal:8200', 'vault kv put secret/shop/db password=s3cret');
    expect(JSON.parse(t.run('curl -s -H "X-Vault-Token: $VAULT_TOKEN" $VAULT_ADDR/v1/secret/data/shop/db').out).data.data.password).toBe('s3cret');
    expect(t.run('curl -s $VAULT_ADDR/v1/secret/data/shop/db').out).toBe('{"errors":["permission denied"]}\n');
    expect(JSON.parse(t.run('curl -s $VAULT_ADDR/v1/sys/health').out).sealed).toBe(false);
    t.setup(`curl -s -X POST -H "X-Vault-Token: $VAULT_TOKEN" -d '{"data":{"password":"v2"}}' $VAULT_ADDR/v1/secret/data/shop/db`);
    expect(t.run('vault kv get -field=password secret/shop/db').out).toBe('v2\n');
    expect(t.run('vault server -dev').err).toContain('runs in the foreground');
    expect(t.run('vault version').out).toMatch(/^Vault v1\.18\.1 /);
  });

  it('writes the unseal keys file for an ops-run server', () => {
    const t = makeShell(buildInitialState({ vault: { servers: [{ addr: ADDR, sealed: true, env: true, keysFile: '/home/student/vault-keys.txt' }] } }));
    const text = t.read('/home/student/vault-keys.txt');
    expect(text.match(/Unseal Key \d/g)).toHaveLength(5);
    t.setup(...[...text.matchAll(/Unseal Key \d: (\S+)/g)].slice(0, 3).map((m) => `vault operator unseal ${m[1]} > /dev/null`));
    expect(t.run('vault status').code).toBe(0);
  });

  it('checks versions (deleted, destroyed) and userpass logins', () => {
    const t = dev();
    t.run('vault kv put secret/smtp password=one');
    t.run('vault kv put secret/smtp password=two');
    const v1 = (x: Partial<Extract<PlatformCheck, { type: 'vaultSecret' }>>) => check({ type: 'vaultSecret', server: ADDR, path: 'secret/smtp', ...x }, t);
    expect(v1({ version: 1, destroyed: true })).toBe(false);
    expect(v1({ version: 1, deleted: false, destroyed: false, key: 'password' })).toBe(true);
    t.run('vault kv delete secret/smtp');
    expect(v1({ key: 'password' })).toBe(false);
    expect(v1({ version: 2, deleted: true })).toBe(true);
    t.run('vault kv undelete -versions=2 secret/smtp');
    expect(v1({ key: 'password', value: 'two', minVersions: 2 })).toBe(true);
    t.run('vault kv destroy -versions=1 secret/smtp');
    expect(v1({ version: 1, destroyed: true })).toBe(true);
    expect(v1({ key: 'password', value: 'two' })).toBe(true);

    const user = (x: Partial<Extract<PlatformCheck, { type: 'vaultUser' }>>) => check({ type: 'vaultUser', server: ADDR, user: 'sam', ...x }, t);
    expect(user({})).toBe(false);
    expect(user({ exists: false })).toBe(true);
    t.run('vault auth enable userpass');
    t.run('vault write auth/userpass/users/sam password=pw token_policies=support');
    expect(user({ policies: ['support'], password: 'pw' })).toBe(true);
    expect(user({ password: 'other' })).toBe(false);
    expect(user({ exists: false })).toBe(false);
    t.run('vault delete auth/userpass/users/sam');
    expect(user({ exists: false })).toBe(true);
  });
});
