/** HashiCorp Vault's data, plain JSON inside SimState (one entry per server address). */

export interface KvVersion {
  data: Record<string, string>;
  created: number;
  deleted?: number;
  destroyed?: boolean;
}

export interface KvEntry {
  versions: KvVersion[];
}

export interface Mount {
  type: string;
  /** KV engine version (1 or 2). */
  version?: number;
  description: string;
  accessor: string;
}

export interface Token {
  id: string;
  accessor: string;
  policies: string[];
  displayName: string;
  created: number;
  /** Seconds; 0 = never expires (root tokens). */
  ttl: number;
  revoked?: boolean;
  meta?: Record<string, string>;
}

export interface AppRole {
  roleId: string;
  policies: string[];
  tokenTtl: number;
  secretIdTtl: number;
  secretIds: { id: string; accessor: string; created: number }[];
}

export interface VaultServer {
  /** Serves HTTPS (VAULT_ADDR must use https://). */
  tls?: boolean;
  version: string;
  initialized: boolean;
  sealed: boolean;
  shares: number;
  threshold: number;
  unsealKeys: string[];
  /** Keys given since the last seal. */
  progress: string[];
  mounts: Record<string, Mount>;
  auth: Record<string, Mount>;
  kv: Record<string, Record<string, KvEntry>>;
  /** Policy name → HCL text. */
  policies: Record<string, string>;
  tokens: Record<string, Token>;
  approles: Record<string, AppRole>;
  users: Record<string, { password: string; policies: string[] }>;
  seq: number;
}

export interface VaultState {
  /** By "host:port". */
  servers: Record<string, VaultServer>;
}
