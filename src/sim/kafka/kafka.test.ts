import { describe, expect, it } from 'vitest';
import '../../game/packs/platform';
import { buildInitialState } from '../../game/initialState';
import { evaluatePlatform } from '../../game/platformChecks';
import { makeShell } from '../testing';
import { murmur2 } from './cluster';

const BS = '--bootstrap-server kafka1:9092';

function world(extra: Record<string, unknown> = {}) {
  const t = makeShell(
    buildInitialState({
      machines: [
        { hostname: 'kafka1', ip: '10.0.4.11' },
        { hostname: 'kafka2', ip: '10.0.4.12' },
        { hostname: 'kafka3', ip: '10.0.4.13' },
      ],
      kafka: {
        brokers: ['kafka1', 'kafka2', 'kafka3'],
        topics: [{ name: 'payments', partitions: 3, replication: 3, config: { 'min.insync.replicas': '2' }, keyed: true, messages: ['c1:paid 10', 'c2:paid 20', 'c1:refund 5', 'c3:paid 7'] }],
        groups: [{ name: 'billing', topic: 'payments', at: 'start' }],
      },
      ...extra,
    }),
  );
  t.setup('ssh ubuntu@kafka2 true 2>/dev/null; true', 'ssh ubuntu@kafka3 true 2>/dev/null; true');
  return t;
}

describe('kafka', () => {
  it('hashes keys like Kafka (murmur2)', () => {
    // Values from Kafka's own Utils.murmur2 test vectors.
    expect(murmur2('21')).toBe(-973932308);
    expect(murmur2('foobar')).toBe(-790332482);
    expect(murmur2('a-little-bit-long-string')).toBe(-985981536);
  });

  it('creates, lists, describes and alters topics', () => {
    const t = world();
    expect(t.run(`kafka-topics.sh ${BS} --create --topic orders --partitions 6 --replication-factor 3 --config min.insync.replicas=2`).out).toBe('Created topic orders.\n');
    expect(t.run(`kafka-topics.sh ${BS} --list`).out).toBe('orders\npayments\n');
    const d = t.run("ssh ubuntu@kafka1 /opt/kafka/bin/kafka-topics.sh --bootstrap-server localhost:9092 --describe --topic orders").out;
    expect(d).toMatch(/^Topic: orders\tTopicId: [\w-]{22}\tPartitionCount: 6\tReplicationFactor: 3\tConfigs: min\.insync\.replicas=2\n\tTopic: orders\tPartition: 0\tLeader: \d\tReplicas: \d,\d,\d\tIsr: \d,\d,\d\n/);
    expect(t.run(`kafka-topics.sh ${BS} --create --topic orders --partitions 1 --replication-factor 1`).err).toMatch(/^Error while executing topic command : Topic 'orders' already exists\.\n.*TopicExistsException/);
    expect(t.run(`kafka-topics.sh ${BS} --create --topic big --partitions 1 --replication-factor 4`).err).toContain('Replication factor: 4 larger than available brokers: 3.');
    expect(t.run(`kafka-topics.sh ${BS} --alter --topic orders --partitions 3`).err).toContain('Topic currently has 6 partitions, which is higher than the requested 3.');
    t.setup(`kafka-topics.sh ${BS} --alter --topic orders --partitions 8`);
    expect(evaluatePlatform({ type: 'kafkaTopic', topic: 'orders', partitions: 8, replication: 3, config: { 'min.insync.replicas': '2' } }, t.state)).toBe(true);
    t.setup(`kafka-topics.sh ${BS} --delete --topic orders`);
    expect(t.run(`kafka-topics.sh ${BS} --describe --topic orders`).err).toBe("Error while executing topic command : Topic 'orders' does not exist as expected\n");
    expect(t.run('kafka-topics.sh --list').err).toContain('Missing required argument "[bootstrap-server]"');
  });

  it('produces with keys to stable partitions and consumes with groups', () => {
    const t = world();
    t.setup(`kafka-topics.sh ${BS} --create --topic orders --partitions 3 --replication-factor 2`);
    t.setup(`printf 'alice:order 1\\nbob:order 2\\nalice:order 3\\n' | kafka-console-producer.sh ${BS} --topic orders --property parse.key=true --property key.separator=:`);
    const r = t.run(`kafka-console-consumer.sh ${BS} --topic orders --from-beginning --property print.key=true --property print.partition=true`);
    const lines = r.out.trim().split('\n');
    expect(lines).toHaveLength(3);
    const part = (k: string) => lines.filter((l) => l.includes(`\t${k}\t`)).map((l) => l.split('\t')[0]);
    expect(new Set(part('alice')).size).toBe(1); // same key, same partition
    expect(r.err).toBe('Processed a total of 3 messages\n');
    // Without --from-beginning a new consumer starts at the end.
    expect(t.run(`kafka-console-consumer.sh ${BS} --topic orders`).out).toBe('');
    // A group commits what it read; the next run continues from there.
    expect(t.run(`kafka-console-consumer.sh ${BS} --topic orders --group audit --from-beginning --max-messages 2`).out.split('\n').filter(Boolean)).toHaveLength(2);
    expect(t.run(`kafka-console-consumer.sh ${BS} --topic orders --group audit`).out.split('\n').filter(Boolean)).toHaveLength(1);
    expect(evaluatePlatform({ type: 'kafkaGroup', group: 'audit', topic: 'orders', lag: 0 }, t.state)).toBe(true);
    expect(t.run(`echo hi | kafka-console-producer.sh ${BS} --topic nope`).err).toContain('UNKNOWN_TOPIC_OR_PARTITION');
    expect(t.run(`echo nokey | kafka-console-producer.sh ${BS} --topic orders --property parse.key=true --property key.separator=:`).err).toContain('No key separator found');
  });

  it('describes consumer group lag and resets offsets', () => {
    const t = world();
    const d = t.run(`kafka-consumer-groups.sh ${BS} --describe --group billing`).out;
    expect(d).toMatch(/^\nConsumer group 'billing' has no active members\.\n\nGROUP\s+TOPIC\s+PARTITION\s+CURRENT-OFFSET\s+LOG-END-OFFSET\s+LAG\s+CONSUMER-ID\s+HOST\s+CLIENT-ID\nbilling\s+payments\s+0\s+0\s+\d+\s+\d+\s+-\s+-\s+-\n/);
    expect(evaluatePlatform({ type: 'kafkaGroup', group: 'billing', topic: 'payments', lag: 4 }, t.state)).toBe(true);
    const dry = t.run(`kafka-consumer-groups.sh ${BS} --group billing --topic payments --reset-offsets --to-latest`);
    expect(dry.err).toContain('No action will be performed as the --execute option is missing');
    expect(dry.out).toMatch(/GROUP\s+TOPIC\s+PARTITION\s+NEW-OFFSET\n/);
    expect(evaluatePlatform({ type: 'kafkaGroup', group: 'billing', topic: 'payments', lag: 4 }, t.state)).toBe(true);
    t.setup(`kafka-consumer-groups.sh ${BS} --group billing --topic payments --reset-offsets --to-latest --execute`);
    expect(evaluatePlatform({ type: 'kafkaGroup', group: 'billing', topic: 'payments', lag: 0 }, t.state)).toBe(true);
    t.setup(`kafka-consumer-groups.sh ${BS} --group billing --topic payments --reset-offsets --shift-by -1 --execute`);
    expect(t.run(`kafka-consumer-groups.sh ${BS} --list`).out).toBe('billing\n');
  });

  it('keeps working without one broker, refuses writes below min.insync.replicas', () => {
    const t = world();
    expect(evaluatePlatform({ type: 'kafkaHealthy' }, t.state)).toBe(true);
    t.setup('ssh ubuntu@kafka3 sudo systemctl stop kafka');
    expect(evaluatePlatform({ type: 'kafkaHealthy' }, t.state)).toBe(false);
    const under = t.run(`kafka-topics.sh ${BS} --describe --under-replicated-partitions`).out;
    expect(under.trim().split('\n')).toHaveLength(3);
    expect(under).toMatch(/Isr: [12],[12]\n/);
    // ISR 2 >= min.insync.replicas 2: writes still succeed.
    t.setup(`echo c9:paid 1 | kafka-console-producer.sh ${BS} --topic payments --property parse.key=true --property key.separator=:`);
    t.setup('ssh ubuntu@kafka2 sudo systemctl stop kafka');
    const r = t.run(`echo c9:paid 2 | kafka-console-producer.sh ${BS} --topic payments --property parse.key=true --property key.separator=:`);
    expect(r.err).toContain('NotEnoughReplicasException: Messages are rejected since there are fewer in-sync replicas than required.');
    t.setup('ssh ubuntu@kafka1 sudo systemctl stop kafka');
    expect(t.run(`kafka-topics.sh ${BS} --list`).err).toMatch(/WARN \[AdminClient clientId=adminclient-1\] Connection to node -1 \(kafka1\/10\.0\.4\.11:9092\) could not be established\. Node may not be available\..*\nError while executing topic command : Timed out waiting for a node assignment\. Call: listTopics\n/);
  });

  it('a broker with the wrong node.id refuses to start', () => {
    const t = world();
    t.setup('ssh ubuntu@kafka3 sudo systemctl stop kafka', 'ssh ubuntu@kafka3 "sudo sed -i s/node.id=3/node.id=2/ /opt/kafka/config/kraft/server.properties"');
    t.run('ssh ubuntu@kafka3 sudo systemctl start kafka');
    expect(t.run('ssh ubuntu@kafka3 systemctl is-active kafka').out).toBe('failed\n');
    expect(t.run('ssh ubuntu@kafka3 sudo journalctl -u kafka --no-pager').out).toContain("Stored node id 3 doesn't match previous node id 2");
    t.setup('ssh ubuntu@kafka3 "sudo sed -i s/node.id=2/node.id=3/ /opt/kafka/config/kraft/server.properties"', 'ssh ubuntu@kafka3 sudo systemctl start kafka');
    expect(evaluatePlatform({ type: 'kafkaHealthy' }, t.state)).toBe(true);
  });

  it('applies retention and topic configs', () => {
    const t = world();
    expect(t.run(`kafka-configs.sh ${BS} --entity-type topics --entity-name payments --alter --add-config retention.ms=60000`).out).toBe('Completed updating config for topic payments.\n');
    expect(t.run(`kafka-configs.sh ${BS} --entity-type topics --entity-name payments --describe`).out).toContain('  retention.ms=60000 sensitive=false');
    t.setup('sleep 600');
    expect(t.run(`kafka-console-consumer.sh ${BS} --topic payments --from-beginning`).err).toBe('Processed a total of 0 messages\n');
    expect(t.run(`kafka-configs.sh ${BS} --entity-type topics --entity-name payments --alter --add-config retention.days=1`).err).toContain('Unknown topic config name: retention.days');
  });
});
