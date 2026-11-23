/** Configure a host as part of a routed network: links, addresses, routes, forwarding, netplan file. */
import type { SimState } from '../state';
import { Vfs } from '../vfs/vfs';
import { netplanYaml } from './netplan';
import { parseCidr } from './routing';

export interface LinkSpec {
  name: string;
  /** Addresses in CIDR form ("10.0.1.10/24"). */
  addresses?: string[];
  /** Default true. */
  up?: boolean;
}

export interface RouteSpec {
  to: string;
  via?: string;
  dev: string;
}

const hex = (n: number) => (n & 255).toString(16).padStart(2, '0');

/**
 * Make `h` a routed host. `persist: false` leaves the netplan file without the routes (and links) that
 * are only configured at runtime — a lab can then ask to make them permanent.
 */
export function configureRouted(h: SimState, links: LinkSpec[], routes: RouteSpec[], opts: { forwarding?: boolean; netplan?: { links: LinkSpec[]; routes: RouteSpec[] } } = {}): void {
  const net = h.net!;
  net.interfaces = [{ name: 'lo', ip: '127.0.0.1', prefix: 8 }];
  net.links = [{ name: 'lo', up: true, mac: '00:00:00:00:00:00' }];
  links.forEach((l, i) => {
    const mac = `02:42:0a:${hex(h.hostname.length * 13)}:${hex(i + 1)}:${hex([...h.hostname].reduce((s, c) => s + c.charCodeAt(0), 0))}`;
    net.links!.push({ name: l.name, up: l.up !== false, mac });
    for (const a of l.addresses ?? []) {
      const c = parseCidr(a)!;
      net.interfaces.push({ name: l.name, ip: c.ip, prefix: c.prefix, mac });
    }
  });
  net.routes = routes.map((r) => ({ to: r.to, ...(r.via ? { via: r.via } : {}), dev: r.dev, proto: 'static' as const }));
  const vfs = new Vfs(h.fs, { name: 'root', groups: ['root'] }, () => h.clock);
  if (opts.forwarding !== undefined) {
    vfs.writeFile('/proc/sys/net/ipv4/ip_forward', opts.forwarding ? '1\n' : '0\n');
    vfs.writeFile('/proc/sys/net/ipv4/conf/all/forwarding', opts.forwarding ? '1\n' : '0\n');
  }
  // The boot configuration: what netplan will apply again.
  let persisted = net;
  if (opts.netplan) {
    const copy: SimState = { ...h, net: { ...net } };
    configureRouted(copy, opts.netplan.links, opts.netplan.routes);
    persisted = copy.net!;
  }
  vfs.mkdir('/etc/netplan', { parents: true });
  vfs.writeFile('/etc/netplan/50-cloud-init.yaml', netplanYaml(persisted));
  vfs.chmod('/etc/netplan/50-cloud-init.yaml', 0o600);
}
