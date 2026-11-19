/** Kafka on a machine: the /opt/kafka tarball layout, a kafka user, a systemd unit, KRaft config and meta.properties. */
import { appStart } from '../systemd/hooks';
import { Systemd } from '../systemd/manager';
import type { SimState } from '../state';
import { addUser } from '../users/db';
import { Vfs } from '../vfs/vfs';
import { KAFKA_VERSION } from './cluster';

export const SERVER_PROPERTIES = '/opt/kafka/config/kraft/server.properties';
export const META = '/var/lib/kafka/meta.properties';
const EXE = '/opt/kafka/bin/kafka-server-start.sh';

const SCRIPTS = ['kafka-topics.sh', 'kafka-console-producer.sh', 'kafka-console-consumer.sh', 'kafka-consumer-groups.sh', 'kafka-configs.sh'];

export function serverProperties(nodeId: number, host: string, voters: string): string {
  return `# Licensed to the Apache Software Foundation (ASF) under one or more
# contributor license agreements.

############################# Server Basics #############################

# The role of this server. Setting this puts us in KRaft mode
process.roles=broker,controller

# The node id associated with this instance's roles
node.id=${nodeId}

# The connect string for the controller quorum
controller.quorum.voters=${voters}

############################# Socket Server Settings #############################

listeners=PLAINTEXT://:9092,CONTROLLER://:9093
inter.broker.listener.name=PLAINTEXT
advertised.listeners=PLAINTEXT://${host}:9092
controller.listener.names=CONTROLLER

############################# Log Basics #############################

log.dirs=/var/lib/kafka
num.partitions=1

############################# Log Retention Policy #############################

log.retention.hours=168
`;
}

function nodeIdOf(text: string | null): number | null {
  const m = text ? /^\s*node\.id\s*=\s*(\d+)\s*$/m.exec(text) : null;
  return m ? Number(m[1]) : null;
}

const rootVfs = (s: SimState) => new Vfs(s.fs, { name: 'root', groups: ['root'] }, () => s.clock);

function read(s: SimState, p: string): string | null {
  try {
    return rootVfs(s).readFile(p);
  } catch {
    return null;
  }
}

/** Install and start a broker with this node id on machine `m`. */
export function installBroker(m: SimState, nodeId: number, voters: string, clusterId: string): void {
  const v = rootVfs(m);
  if (!m.users.some((u) => u.name === 'kafka')) addUser(m, { name: 'kafka', system: true, home: '/opt/kafka', shell: '/usr/sbin/nologin' });
  const put = (p: string, c: string, mode = 0o644) => {
    v.mkdir(p.replace(/\/[^/]+$/, ''), { parents: true });
    v.writeFile(p, c);
    v.chmod(p, mode);
  };
  for (const s of SCRIPTS) put(`/opt/kafka/bin/${s}`, `#!/bin/bash\n# Apache Kafka ${KAFKA_VERSION}\n${s} "$@"\n`, 0o755);
  put(EXE, `#!/bin/bash\n# Apache Kafka ${KAFKA_VERSION}: starts a broker with the given server.properties\n`, 0o755);
  put(SERVER_PROPERTIES, serverProperties(nodeId, m.hostname, voters));
  put(META, `#\n#${new Date(m.clock).toUTCString()}\ncluster.id=${clusterId}\nnode.id=${nodeId}\nversion=1\n`);
  v.chown('/var/lib/kafka', 'kafka', 'kafka');
  put('/etc/systemd/system/kafka.service', `[Unit]\nDescription=Apache Kafka (KRaft)\nAfter=network-online.target\n\n[Service]\nUser=kafka\nExecStart=${EXE} ${SERVER_PROPERTIES}\nRestart=on-failure\n\n[Install]\nWantedBy=multi-user.target\n`);
  if (!m.systemd) return;
  m.systemd.binaries[EXE] = { name: 'java', app: 'kafka', listen: 9092, startLog: ['[KafkaRaftServer nodeId=' + nodeId + '] Kafka Server started (kafka.server.KafkaRaftServer)'] };
  const sd = new Systemd(m);
  sd.daemonReload();
  const u = sd.load('kafka.service');
  if (u) u.runtime.enabled = true;
  sd.start('kafka.service');
}

// A broker refuses to start when its configured node.id differs from the one stored in its log directory.
appStart.kafka = (state) => {
  const configured = nodeIdOf(read(state, SERVER_PROPERTIES));
  const stored = nodeIdOf(read(state, META));
  if (configured === null) return { error: ['ERROR Exiting Kafka due to fatal exception (kafka.Kafka$)', 'org.apache.kafka.common.config.ConfigException: Missing required configuration "node.id" which has no default value.'] };
  if (stored !== null && stored !== configured) {
    return {
      error: [
        'ERROR Exiting Kafka due to fatal exception (kafka.Kafka$)',
        `java.lang.RuntimeException: Stored node id ${stored} doesn't match previous node id ${configured} in ${META}. If you moved your data, make sure your configured node id matches. If you intend to create a new node, you should remove all data in your data directories.`,
      ],
    };
  }
  return { ports: [9092, 9093] };
};
