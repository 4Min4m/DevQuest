import { describe, expect, it } from 'vitest';
import { evaluateInfra } from '../../game/infraChecks';
import { cloud, q } from './testkit';

const TRUST = '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}';
const APP = 'import json\nimport os\n\ndef handler(event, context):\n    print("got", event)\n    if event.get("fail"):\n        raise ValueError("bad order")\n    return {"statusCode": 200, "body": json.dumps({"stage": os.environ.get("STAGE", "dev")})}\n';
const ROLE = 'arn:aws:iam::123456789012:role/fn';
const RAW = '--cli-binary-format raw-in-base64-out';

function withFunction(extra = '') {
  const t = cloud();
  t.vfs().writeFile('/home/student/trust.json', TRUST);
  t.vfs().writeFile('/home/student/app.py', APP);
  t.setup('aws iam create-role --role-name fn --assume-role-policy-document file://trust.json', 'zip -q fn.zip app.py');
  t.setup(`aws lambda create-function --function-name orders --runtime python3.12 --role ${ROLE} --handler app.handler --zip-file fileb://fn.zip ${extra}`);
  return t;
}
const err = (t: ReturnType<typeof cloud>, cmd: string) => t.run(cmd).err.trim();

describe('lambda: functions', () => {
  it('is Pending for a few seconds, then runs the handler with its environment', () => {
    const t = withFunction('--environment Variables={STAGE=prod}');
    expect(q(t, 'aws lambda get-function --function-name orders --query Configuration.[State,Runtime,Handler,Timeout,MemorySize] --output text')).toBe('Pending\tpython3.12\tapp.handler\t3\t128');
    expect(err(t, 'aws lambda invoke --function-name orders out.json')).toBe('An error occurred (ResourceConflictException) when calling the Invoke operation: The operation cannot be performed at this time. The function is currently in the following state: Pending');
    t.setup('aws lambda wait function-active-v2 --function-name orders');
    expect(q(t, `aws lambda invoke --function-name orders ${RAW} --payload '{"id": 1}' out.json --query StatusCode`)).toBe('200');
    expect(t.read('/home/student/out.json')).toBe('{"statusCode": 200, "body": "{\\"stage\\": \\"prod\\"}"}');
    expect(evaluateInfra({ type: 'awsResource', kind: 'lambdaFunction', where: { name: 'orders', state: 'Active' } }, t.state)).toBe(true);
  });

  it('needs raw-in-base64-out for a JSON payload (AWS CLI v2)', () => {
    const t = withFunction();
    t.setup('sleep 6');
    const r = t.run(`aws lambda invoke --function-name orders --payload '{"id": 1}' out.json`);
    expect(r.err).toBe('\nInvalid base64: "{"id": 1}"\n');
    expect(r.code).toBe(252);
  });

  it('reports handler errors, missing handlers and timeouts like Lambda', () => {
    const t = withFunction();
    t.setup('sleep 6');
    expect(q(t, `aws lambda invoke --function-name orders ${RAW} --payload '{"fail": true}' out.json --query FunctionError --output text`)).toBe('Unhandled');
    const body = JSON.parse(t.read('/home/student/out.json'));
    expect([body.errorType, body.errorMessage]).toEqual(['ValueError', 'bad order']);
    expect(body.stackTrace[0]).toBe('  File "/var/task/app.py", line 7, in handler\n    raise ValueError("bad order")\n');

    t.setup(`aws lambda create-function --function-name o4 --runtime python3.12 --role ${ROLE} --handler app.nothere --zip-file fileb://fn.zip`, 'sleep 6', 'aws lambda invoke --function-name o4 o.json');
    expect(JSON.parse(t.read('/home/student/o.json'))).toMatchObject({ errorType: 'Runtime.HandlerNotFound', errorMessage: "Handler 'nothere' missing on module 'app'" });

    t.vfs().writeFile('/home/student/slow.py', 'import time\ndef handler(e, c):\n    time.sleep(10)\n');
    t.setup('zip -q slow.zip slow.py', `aws lambda create-function --function-name slow --runtime python3.12 --role ${ROLE} --handler slow.handler --zip-file fileb://slow.zip --timeout 3`, 'sleep 6', 'aws lambda invoke --function-name slow o.json');
    expect(JSON.parse(t.read('/home/student/o.json'))).toMatchObject({ errorType: 'Sandbox.Timedout' });
    expect(JSON.parse(t.read('/home/student/o.json')).errorMessage).toMatch(/Error: Task timed out after 3\.00 seconds$/);
    expect(q(t, `aws cloudwatch get-metric-statistics --namespace AWS/Lambda --metric-name Errors --dimensions Name=FunctionName,Value=orders --start-time $(date -u -d "-1 hour" +%Y-%m-%dT%H:%M:%SZ) --end-time $(date -u -d "+1 hour" +%Y-%m-%dT%H:%M:%SZ) --period 3600 --statistics Sum --query "Datapoints[0].Sum"`)).toBe('1');
  });

  it('writes logs only when the role allows CloudWatch Logs', () => {
    const t = withFunction();
    t.setup('sleep 6', `aws lambda invoke --function-name orders ${RAW} --payload '{"id": 1}' out.json`);
    expect(q(t, 'aws logs describe-log-groups --query "length(logGroups)"')).toBe('0');
    t.setup('aws iam attach-role-policy --role-name fn --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole', `aws lambda invoke --function-name orders ${RAW} --payload '{"fail": true}' out.json`);
    const tail = q(t, 'aws logs tail /aws/lambda/orders');
    expect(tail).toMatch(/START RequestId: [0-9a-f-]{36} Version: \$LATEST/);
    expect(tail).toContain("got {'fail': True}");
    expect(tail).toContain('[ERROR] ValueError: bad order\nTraceback (most recent call last):\n  File "/var/task/app.py", line 7, in handler');
    expect(tail).toMatch(/REPORT RequestId: \S+\tDuration: [\d.]+ ms\tBilled Duration: \d+ ms\tMemory Size: 128 MB/);
    // --log-type Tail returns the last lines, base64-encoded.
    const log = q(t, `aws lambda invoke --function-name orders ${RAW} --payload '{}' --log-type Tail out.json --query LogResult --output text`);
    expect(atob(log)).toContain('got {}');
  });

  it('calls AWS with boto3 under the function role', () => {
    const t = withFunction();
    const id = q(t, 'aws ec2 run-instances --image-id ami-04b70fa74e45c3917 --instance-type t3.micro --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=web}]" --query "Instances[0].InstanceId" --output text');
    t.vfs().writeFile('/home/student/stop.py', 'import boto3\nfrom botocore.exceptions import ClientError\n\nec2 = boto3.client("ec2")\n\ndef handler(event, context):\n    try:\n        r = ec2.stop_instances(InstanceIds=[event["id"]])\n    except ClientError as e:\n        return {"error": e.response["Error"]["Code"]}\n    return {"state": r["StoppingInstances"][0]["CurrentState"]["Name"]}\n');
    t.setup('zip -q stop.zip stop.py', `aws lambda create-function --function-name stopper --runtime python3.12 --role ${ROLE} --handler stop.handler --zip-file fileb://stop.zip`, 'sleep 6');
    const invoke = () => {
      t.setup(`aws lambda invoke --function-name stopper ${RAW} --payload '{"id": "${id}"}' o.json`);
      return t.read('/home/student/o.json');
    };
    expect(invoke()).toBe('{"error": "UnauthorizedOperation"}');
    t.vfs().writeFile('/home/student/p.json', '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":"ec2:StopInstances","Resource":"*"}]}');
    t.setup('aws iam put-role-policy --role-name fn --policy-name stop --policy-document file://p.json');
    expect(invoke()).toBe('{"state": "stopping"}');
  });

  it('fails like Lambda on bad create requests', () => {
    const t = withFunction();
    expect(err(t, `aws lambda create-function --function-name orders --runtime python3.12 --role ${ROLE} --handler app.handler --zip-file fileb://fn.zip`)).toBe('An error occurred (ResourceConflictException) when calling the CreateFunction operation: Function already exist: orders');
    expect(err(t, 'aws lambda create-function --function-name o2 --runtime python3.12 --role arn:aws:iam::123456789012:role/nope --handler app.handler --zip-file fileb://fn.zip')).toBe('An error occurred (InvalidParameterValueException) when calling the CreateFunction operation: The role defined for the function cannot be assumed by Lambda.');
    expect(err(t, `aws lambda create-function --function-name o3 --runtime nodejs20.x --role ${ROLE} --handler app.handler --zip-file fileb://fn.zip`)).toContain('opsipelago: the nodejs20.x runtime is not simulated');
    expect(err(t, 'aws lambda invoke --function-name ghost o.json')).toBe('An error occurred (ResourceNotFoundException) when calling the Invoke operation: Function not found: arn:aws:lambda:us-east-1:123456789012:function:ghost');
    t.setup('aws lambda delete-function --function-name orders');
    expect(q(t, 'aws lambda list-functions --query "length(Functions)"')).toBe('0');
  });
});

describe('lambda: triggers', () => {
  it('runs from SNS only after add-permission', () => {
    const t = withFunction();
    t.setup('sleep 6', 'aws iam attach-role-policy --role-name fn --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole', 'aws sns create-topic --name ops');
    const topic = 'arn:aws:sns:us-east-1:123456789012:ops';
    t.setup(`aws sns subscribe --topic-arn ${topic} --protocol lambda --notification-endpoint arn:aws:lambda:us-east-1:123456789012:function:orders`, `aws sns publish --topic-arn ${topic} --message first`);
    const messages = () => q(t, 'aws logs filter-log-events --log-group-name /aws/lambda/orders --filter-pattern got --query "events[].message" --output text');
    expect(t.run('aws logs filter-log-events --log-group-name /aws/lambda/orders').code).toBe(254);
    t.setup(`aws lambda add-permission --function-name orders --statement-id sns --action lambda:InvokeFunction --principal sns.amazonaws.com --source-arn ${topic}`, `aws sns publish --topic-arn ${topic} --message second`);
    expect(messages()).toContain("'Message': 'second'");
    expect(messages()).not.toContain("'Message': 'first'");
    expect(JSON.parse(JSON.parse(q(t, 'aws lambda get-policy --function-name orders')).Policy).Statement[0]).toMatchObject({ Sid: 'sns', Principal: { Service: 'sns.amazonaws.com' }, Condition: { ArnLike: { 'AWS:SourceArn': topic } } });
  });

  it('runs on an EventBridge schedule', () => {
    const t = withFunction();
    t.setup('sleep 6', 'aws events put-rule --name tick --schedule-expression "rate(10 minutes)"', 'aws events put-targets --rule tick --targets Id=1,Arn=arn:aws:lambda:us-east-1:123456789012:function:orders', 'sleep 1200');
    // Without permission for events.amazonaws.com, the invocations fail.
    expect(t.state.aws!.events!.rules[0].failed).toBe(2);
    t.setup('aws lambda add-permission --function-name orders --statement-id ev --action lambda:InvokeFunction --principal events.amazonaws.com --source-arn arn:aws:events:us-east-1:123456789012:rule/tick', 'sleep 1200');
    expect(t.state.aws!.events!.rules[0].failed).toBe(2);
    expect(t.state.aws!.events!.rules[0].fired).toBe(4);
    expect(q(t, `aws cloudwatch get-metric-statistics --namespace AWS/Lambda --metric-name Invocations --dimensions Name=FunctionName,Value=orders --start-time $(date -u -d "-2 hours" +%Y-%m-%dT%H:%M:%SZ) --end-time $(date -u -d "+1 hour" +%Y-%m-%dT%H:%M:%SZ) --period 86400 --statistics Sum --query "Datapoints[0].Sum"`)).toBe('2');
  });
});
