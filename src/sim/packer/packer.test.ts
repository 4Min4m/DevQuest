import { describe, expect, it } from 'vitest';
import '../../game/packs/cloud';
import { buildInitialState } from '../../game/initialState';
import { runCheck } from '../../game/validators';
import { makeShell } from '../testing';
import { WEB_PKR } from './fixtures';

const DIR = '/home/student/images';
const world = (pkr = WEB_PKR) => makeShell(buildInitialState({ aws: {}, cwd: DIR, files: { [`${DIR}/web.pkr.hcl`]: pkr } }));
const check = (t: ReturnType<typeof makeShell>, c: Parameters<typeof runCheck>[0]) => runCheck(c, { state: t.state, outputs: [] }).passed;

describe('packer', () => {
  it('needs init, validates, and builds an AMI from a provisioned instance', () => {
    const t = world();
    expect(t.run('packer version').out).toBe('Packer v1.11.2\n');
    expect(t.run('packer build .').err).toContain('Error: Missing plugins\n\nThe following plugins are required, but not installed:\n\ngithub.com/hashicorp/amazon >= 1.3\n\nDid you run packer init for this project ?');
    expect(t.run('packer init .').out).toMatch(/^Installed plugin github\.com\/hashicorp\/amazon v1\.3\.3 in "\/home\/student\/\.config\/packer\/plugins\//);
    expect(t.run('packer init .').out).toBe('');
    expect(t.run('packer validate .').out).toBe('The configuration is valid.\n');
    const r = t.run('packer build -var app_version=1.4.2 .');
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/^amazon-ebs\.web: output will be in this color\.\n\n==> amazon-ebs\.web: Prevalidating any provided VPC information\n==> amazon-ebs\.web: Prevalidating AMI Name: shop-web-20261103090\d{3}\n    amazon-ebs\.web: Found Image ID: ami-04b70fa74e45c3917\n/);
    expect(r.out).toContain('==> amazon-ebs.web: Provisioning with shell script: /tmp/packer-shell');
    expect(r.out).toContain('    amazon-ebs.web: Setting up nginx');
    expect(r.out).toContain('    amazon-ebs.web: Adding tag: "version": "1.4.2"');
    expect(r.out).toMatch(/Build 'amazon-ebs\.web' finished after 4 minutes \d+ seconds\.\n\n==> Wait completed after 4 minutes \d+ seconds\n\n==> Builds finished\. The artifacts of successful builds are:\n--> amazon-ebs\.web: AMIs were created:\nus-east-1: ami-[0-9a-f]{17}\n\n$/);
    const ami = /us-east-1: (ami-\w+)/.exec(r.out)![1];
    expect(JSON.parse(t.read(`${DIR}/manifest.json`)).builds[0].artifact_id).toBe(`us-east-1:${ami}`);
    // The builder instance is gone; the image lists under --owners self.
    expect(JSON.parse(t.run('aws ec2 describe-instances --query "Reservations[].Instances[].State.Name"').out)).toEqual(['terminated']);
    expect(JSON.parse(t.run('aws ec2 describe-images --owners self --query "Images[].[ImageId,Name]"').out)[0][0]).toBe(ami);
    expect(check(t, { type: 'awsImage', namePrefix: 'shop-web-', packages: ['nginx'], tags: { version: '1.4.2' }, file: { path: '/etc/shop-version', contains: '1.4.2' } })).toBe(true);
  });

  it('boots instances from the image with everything baked in', () => {
    const t = world();
    t.setup('packer init .', 'packer build .');
    const ami = JSON.parse(t.read(`${DIR}/manifest.json`)).builds[0].artifact_id.split(':')[1];
    t.setup(`aws ec2 run-instances --image-id ${ami} --instance-type t3.micro --tag-specifications 'ResourceType=instance,Tags=[{Key=Name,Value=web-1}]'`);
    const id = JSON.parse(t.run('aws ec2 describe-instances --filters Name=tag:Name,Values=web-1 --query "Reservations[0].Instances[0].InstanceId"').out);
    const m = t.state.machines![id];
    expect(m.packages?.nginx).toBeTruthy();
    expect(m.systemd?.units['nginx.service']?.active).toBe('active');
    expect(check(t, { type: 'awsImage', runningAs: 'web-1' })).toBe(true);
  });

  it('refuses a duplicate AMI name and reports provisioning failures', () => {
    const fixed = WEB_PKR.replace('"shop-web-${local.timestamp}"', '"shop-web"');
    const t = world(fixed);
    t.setup('packer init .', 'packer build .');
    const again = t.run('packer build .');
    expect(again.code).toBe(1);
    expect(again.out).toMatch(/Error: AMI Name: 'shop-web' is used by an existing AMI: ami-\w+/);
    expect(again.out).toContain('==> Builds finished but no artifacts were created.');
    const noSudo = world(WEB_PKR.replace('"sudo apt-get install -y nginx"', '"apt-get install -y nginx"'));
    noSudo.setup('packer init .');
    const r = noSudo.run('packer build .');
    expect(r.code).toBe(1);
    expect(r.out).toContain('amazon-ebs.web: E: Could not open lock file /var/lib/dpkg/lock-frontend - open (13: Permission denied)');
    expect(r.out).toContain("Build 'amazon-ebs.web' errored after");
    expect(r.out).toContain('--> amazon-ebs.web: Script exited with non-zero exit status: 100. Allowed exit codes are: [0]');
    expect(check(noSudo, { type: 'awsImage', namePrefix: 'shop-web' })).toBe(false);
  });

  it('reports template errors like Packer', () => {
    const t = world(WEB_PKR.replace('instance_type = "t3.micro"', 'instance_typ = "t3.micro"'));
    const v = t.run('packer validate .');
    expect(v.code).toBe(1);
    expect(v.err).toContain('Error: Unsupported argument\n\n  on web.pkr.hcl line 21, in source "amazon-ebs" "web":\n  21:   instance_typ = "t3.micro"\n\nAn argument named "instance_typ" is not expected here.');
    const u = world(WEB_PKR.replace('-var', ''));
    expect(u.run('packer validate -var nope=1 .').err).toContain('Error: Undefined -var variable');
    const fmt = world(WEB_PKR.replace('  instance_type = "t3.micro"', 'instance_type="t3.micro"'));
    expect(fmt.run('packer fmt -check .')).toMatchObject({ code: 3, out: 'web.pkr.hcl\n' });
    fmt.setup('packer fmt .');
    expect(fmt.run('packer fmt -check .').code).toBe(0);
  });
});
