/** The files kubeadm leaves on a node: static pod manifests, kubelet config and unit, kubeconfigs, PKI. */
import type { NodeSpec } from '../types';
import { K8S_VERSION } from '../cluster';

export const MANIFEST_DIR = '/etc/kubernetes/manifests';
export const KUBELET_CONFIG = '/var/lib/kubelet/config.yaml';
export const KUBELET_KUBECONFIG = '/etc/kubernetes/kubelet.conf';
export const KUBELET_UNIT = '/lib/systemd/system/kubelet.service';
export const ETCD_DATA = '/var/lib/etcd';

export const KUBELET_UNIT_TEXT = `[Unit]
Description=kubelet: The Kubernetes Node Agent
Documentation=https://kubernetes.io/docs/
Wants=network-online.target
After=network-online.target

[Service]
ExecStart=/usr/bin/kubelet --kubeconfig=${KUBELET_KUBECONFIG} --config=${KUBELET_CONFIG} --container-runtime-endpoint=unix:///var/run/containerd/containerd.sock --pod-infra-container-image=registry.k8s.io/pause:3.10
Restart=always
StartLimitInterval=0
RestartSec=10

[Install]
WantedBy=multi-user.target
`;

export const KUBELET_CONFIG_TEXT = `apiVersion: kubelet.config.k8s.io/v1beta1
kind: KubeletConfiguration
authentication:
  anonymous:
    enabled: false
  webhook:
    enabled: true
  x509:
    clientCAFile: /etc/kubernetes/pki/ca.crt
authorization:
  mode: Webhook
cgroupDriver: systemd
clusterDNS:
- 10.96.0.10
clusterDomain: cluster.local
containerRuntimeEndpoint: ""
healthzBindAddress: 127.0.0.1
healthzPort: 10248
rotateCertificates: true
staticPodPath: ${MANIFEST_DIR}
`;

export function kubeconfigText(cluster: string, server: string, user: string): string {
  return `apiVersion: v1
clusters:
- cluster:
    certificate-authority-data: LS0tLS1CRUdJTiBDRVJUSUZJQ0FURS0tLS0tCk1JSURCVENDQWUyZ0F3SUJBZ0lJ
    server: ${server}
  name: ${cluster}
contexts:
- context:
    cluster: ${cluster}
    user: ${user}
  name: ${user}@${cluster}
current-context: ${user}@${cluster}
kind: Config
preferences: {}
users:
- name: ${user}
  user:
    client-certificate-data: LS0tLS1CRUdJTiBDRVJUSUZJQ0FURS0tLS0tCk1JSURLVENDQWhHZ0F3SUJBZ0lJ
    client-key-data: LS0tLS1CRUdJTiBSU0EgUFJJVkFURSBLRVktLS0tLQpNSUlFb3dJQkFBS0NBUUVB
`;
}

const vol = (name: string, path: string, type: string) => `  - hostPath:
      path: ${path}
      type: ${type}
    name: ${name}`;
const mount = (name: string, path: string, ro = false) => `    - mountPath: ${path}
      name: ${name}${ro ? '\n      readOnly: true' : ''}`;

function staticPod(component: string, image: string, command: string[], mounts: string[], volumes: string[], cpu: string, probePort: number, probeScheme: string, extra = ''): string {
  return `apiVersion: v1
kind: Pod
metadata:
  labels:
    component: ${component}
    tier: control-plane
  name: ${component}
  namespace: kube-system
spec:
  containers:
  - command:
${command.map((c) => `    - ${c}`).join('\n')}
    image: ${image}
    imagePullPolicy: IfNotPresent
    livenessProbe:
      failureThreshold: 8
      httpGet:
        host: 127.0.0.1
        path: ${component === 'etcd' ? '/livez' : component === 'kube-apiserver' ? '/livez' : '/healthz'}
        port: ${probePort}
        scheme: ${probeScheme}
      initialDelaySeconds: 10
      periodSeconds: 10
      timeoutSeconds: 15
    name: ${component}
    resources:
      requests:
        cpu: ${cpu}
${extra}    volumeMounts:
${mounts.join('\n')}
  hostNetwork: true
  priority: 2000001000
  priorityClassName: system-node-critical
  securityContext:
    seccompProfile:
      type: RuntimeDefault
  volumes:
${volumes.join('\n')}
status: {}
`;
}

/** The four control-plane manifests kubeadm writes on the control-plane node. */
export function controlPlaneManifests(cp: NodeSpec): Record<string, string> {
  const ip = cp.ip;
  const ver = K8S_VERSION;
  return {
    'etcd.yaml': staticPod(
      'etcd',
      'registry.k8s.io/etcd:3.5.15-0',
      [
        'etcd',
        `--advertise-client-urls=https://${ip}:2379`,
        '--cert-file=/etc/kubernetes/pki/etcd/server.crt',
        '--client-cert-auth=true',
        `--data-dir=${ETCD_DATA}`,
        `--initial-advertise-peer-urls=https://${ip}:2380`,
        `--initial-cluster=${cp.name}=https://${ip}:2380`,
        '--key-file=/etc/kubernetes/pki/etcd/server.key',
        `--listen-client-urls=https://127.0.0.1:2379,https://${ip}:2379`,
        `--listen-peer-urls=https://${ip}:2380`,
        `--name=${cp.name}`,
        '--peer-cert-file=/etc/kubernetes/pki/etcd/peer.crt',
        '--peer-key-file=/etc/kubernetes/pki/etcd/peer.key',
        '--peer-trusted-ca-file=/etc/kubernetes/pki/etcd/ca.crt',
        '--trusted-ca-file=/etc/kubernetes/pki/etcd/ca.crt',
      ],
      [mount('etcd-data', ETCD_DATA), mount('etcd-certs', '/etc/kubernetes/pki/etcd')],
      [vol('etcd-certs', '/etc/kubernetes/pki/etcd', 'DirectoryOrCreate'), vol('etcd-data', ETCD_DATA, 'DirectoryOrCreate')],
      '100m',
      2381,
      'HTTP',
    ),
    'kube-apiserver.yaml': staticPod(
      'kube-apiserver',
      `registry.k8s.io/kube-apiserver:${ver}`,
      [
        'kube-apiserver',
        `--advertise-address=${ip}`,
        '--allow-privileged=true',
        '--authorization-mode=Node,RBAC',
        '--client-ca-file=/etc/kubernetes/pki/ca.crt',
        '--enable-admission-plugins=NodeRestriction',
        '--enable-bootstrap-token-auth=true',
        '--etcd-cafile=/etc/kubernetes/pki/etcd/ca.crt',
        '--etcd-certfile=/etc/kubernetes/pki/apiserver-etcd-client.crt',
        '--etcd-keyfile=/etc/kubernetes/pki/apiserver-etcd-client.key',
        '--etcd-servers=https://127.0.0.1:2379',
        '--kubelet-client-certificate=/etc/kubernetes/pki/apiserver-kubelet-client.crt',
        '--kubelet-client-key=/etc/kubernetes/pki/apiserver-kubelet-client.key',
        '--secure-port=6443',
        '--service-account-issuer=https://kubernetes.default.svc.cluster.local',
        '--service-account-key-file=/etc/kubernetes/pki/sa.pub',
        '--service-account-signing-key-file=/etc/kubernetes/pki/sa.key',
        '--service-cluster-ip-range=10.96.0.0/12',
        '--tls-cert-file=/etc/kubernetes/pki/apiserver.crt',
        '--tls-private-key-file=/etc/kubernetes/pki/apiserver.key',
      ],
      [mount('ca-certs', '/etc/ssl/certs', true), mount('k8s-certs', '/etc/kubernetes/pki', true)],
      [vol('ca-certs', '/etc/ssl/certs', 'DirectoryOrCreate'), vol('k8s-certs', '/etc/kubernetes/pki', 'DirectoryOrCreate')],
      '250m',
      6443,
      'HTTPS',
    ),
    'kube-controller-manager.yaml': staticPod(
      'kube-controller-manager',
      `registry.k8s.io/kube-controller-manager:${ver}`,
      [
        'kube-controller-manager',
        '--allocate-node-cidrs=true',
        '--authentication-kubeconfig=/etc/kubernetes/controller-manager.conf',
        '--authorization-kubeconfig=/etc/kubernetes/controller-manager.conf',
        '--bind-address=127.0.0.1',
        '--client-ca-file=/etc/kubernetes/pki/ca.crt',
        '--cluster-cidr=10.244.0.0/16',
        '--cluster-name=kubernetes',
        '--cluster-signing-cert-file=/etc/kubernetes/pki/ca.crt',
        '--cluster-signing-key-file=/etc/kubernetes/pki/ca.key',
        '--controllers=*,bootstrapsigner,tokencleaner',
        '--kubeconfig=/etc/kubernetes/controller-manager.conf',
        '--leader-elect=true',
        '--root-ca-file=/etc/kubernetes/pki/ca.crt',
        '--service-account-private-key-file=/etc/kubernetes/pki/sa.key',
        '--service-cluster-ip-range=10.96.0.0/12',
        '--use-service-account-credentials=true',
      ],
      [mount('k8s-certs', '/etc/kubernetes/pki', true), mount('kubeconfig', '/etc/kubernetes/controller-manager.conf', true)],
      [vol('k8s-certs', '/etc/kubernetes/pki', 'DirectoryOrCreate'), vol('kubeconfig', '/etc/kubernetes/controller-manager.conf', 'FileOrCreate')],
      '200m',
      10257,
      'HTTPS',
    ),
    'kube-scheduler.yaml': staticPod(
      'kube-scheduler',
      `registry.k8s.io/kube-scheduler:${ver}`,
      ['kube-scheduler', '--authentication-kubeconfig=/etc/kubernetes/scheduler.conf', '--authorization-kubeconfig=/etc/kubernetes/scheduler.conf', '--bind-address=127.0.0.1', '--kubeconfig=/etc/kubernetes/scheduler.conf', '--leader-elect=true'],
      [mount('kubeconfig', '/etc/kubernetes/scheduler.conf', true)],
      [vol('kubeconfig', '/etc/kubernetes/scheduler.conf', 'FileOrCreate')],
      '100m',
      10259,
      'HTTPS',
    ),
  };
}

/** PKI file names kubeadm creates (contents are simulated markers, not real keys). */
export const PKI_FILES = [
  'ca.crt', 'ca.key', 'apiserver.crt', 'apiserver.key', 'apiserver-kubelet-client.crt', 'apiserver-kubelet-client.key',
  'apiserver-etcd-client.crt', 'apiserver-etcd-client.key', 'front-proxy-ca.crt', 'front-proxy-ca.key', 'front-proxy-client.crt',
  'front-proxy-client.key', 'sa.key', 'sa.pub', 'etcd/ca.crt', 'etcd/ca.key', 'etcd/server.crt', 'etcd/server.key', 'etcd/peer.crt',
  'etcd/peer.key', 'etcd/healthcheck-client.crt', 'etcd/healthcheck-client.key',
];

export function pkiContent(cluster: string, file: string): string {
  const kind = file.endsWith('.key') ? 'PRIVATE KEY' : file.endsWith('.pub') ? 'PUBLIC KEY' : 'CERTIFICATE';
  return `-----BEGIN ${kind}-----\nopsipelago ${cluster} ${file}\n-----END ${kind}-----\n`;
}

/** Flags each control-plane binary accepts (beyond these, it fails with "unknown flag"). */
export const KNOWN_FLAGS: Record<string, string[]> = {
  etcd: ['advertise-client-urls', 'cert-file', 'client-cert-auth', 'data-dir', 'initial-advertise-peer-urls', 'initial-cluster', 'initial-cluster-state', 'initial-cluster-token', 'key-file', 'listen-client-urls', 'listen-metrics-urls', 'listen-peer-urls', 'name', 'peer-cert-file', 'peer-client-cert-auth', 'peer-key-file', 'peer-trusted-ca-file', 'snapshot-count', 'trusted-ca-file', 'experimental-initial-corrupt-check', 'experimental-watch-progress-notify-interval'],
  'kube-apiserver': ['advertise-address', 'allow-privileged', 'authorization-mode', 'client-ca-file', 'enable-admission-plugins', 'disable-admission-plugins', 'enable-bootstrap-token-auth', 'etcd-cafile', 'etcd-certfile', 'etcd-keyfile', 'etcd-servers', 'kubelet-client-certificate', 'kubelet-client-key', 'kubelet-preferred-address-types', 'proxy-client-cert-file', 'proxy-client-key-file', 'requestheader-allowed-names', 'requestheader-client-ca-file', 'requestheader-extra-headers-prefix', 'requestheader-group-headers', 'requestheader-username-headers', 'secure-port', 'service-account-issuer', 'service-account-key-file', 'service-account-signing-key-file', 'service-cluster-ip-range', 'service-node-port-range', 'tls-cert-file', 'tls-private-key-file', 'audit-log-path', 'audit-policy-file', 'audit-log-maxage', 'audit-log-maxbackup', 'audit-log-maxsize', 'encryption-provider-config', 'anonymous-auth', 'profiling', 'v'],
  'kube-controller-manager': ['allocate-node-cidrs', 'authentication-kubeconfig', 'authorization-kubeconfig', 'bind-address', 'client-ca-file', 'cluster-cidr', 'cluster-name', 'cluster-signing-cert-file', 'cluster-signing-key-file', 'controllers', 'kubeconfig', 'leader-elect', 'requestheader-client-ca-file', 'root-ca-file', 'service-account-private-key-file', 'service-cluster-ip-range', 'use-service-account-credentials', 'node-monitor-grace-period', 'terminated-pod-gc-threshold', 'profiling', 'v'],
  'kube-scheduler': ['authentication-kubeconfig', 'authorization-kubeconfig', 'bind-address', 'kubeconfig', 'leader-elect', 'config', 'profiling', 'v'],
};
