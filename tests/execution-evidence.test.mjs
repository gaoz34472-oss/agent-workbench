import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { executeEvidence, executionContext, validateExecution } from '../lib/execution-evidence.mjs';

const hash = (text) => createHash('sha256').update(text).digest('hex');
const tool = (type, fields) => ({ id: 'tool-1', type, title: 'Test evidence', ...fields });

test('normalizes file IDs, bounds excerpts and keeps the input hash separate', async () => {
  const content = 'first\nmatch one\nmiss\nmatch two\n' + '汉'.repeat(12_001);
  const { inputFiles, executionTools } = validateExecution({
    inputFiles: [{ id: 'custom', name: 'notes.md', content }],
    executionTools: [tool('file', { fileId: 'file-1' })]
  });
  assert.equal(inputFiles[0].id, 'file-1');
  assert.equal(inputFiles[0].sha256, hash(content));
  const record = await executeEvidence(executionTools[0], { inputFiles });
  assert.equal(record.id, 'X-tool-1');
  assert.equal(record.status, 'passed');
  assert.ok(record.output.length <= 12_000);
  assert.equal(record.sha256, hash(record.output));
  assert.equal(record.sources[0].sha256, hash(content));
  const match = await executeEvidence(tool('file', { fileId: 'file-1', query: 'match' }), { inputFiles });
  assert.equal(match.output, '2: match one\n4: match two');
  assert.match(executionContext([record, match]), /Retrieved content does not establish truth/i);
});

test('enforces UTF-8 upload limits and supported extensions', () => {
  const verifyFiles = (inputFiles) => validateExecution({ inputFiles });
  assert.throws(() => verifyFiles([{ name: 'word.doc', content: 'hello' }]), /extension/i);
  assert.throws(() => verifyFiles([{ name: 'notes.txt', content: '汉'.repeat(35_000) }]), /100/);
  assert.throws(() => verifyFiles(Array.from({ length: 3 }, () => ({ name: 'notes.txt', content: 'a'.repeat(90_000) }))), /250/);
});

test('rejects unpaired UTF-16 surrogates before computing upload provenance', () => {
  const validate = (content) => validateExecution({ inputFiles: [{ name: 'notes.txt', content }] }).inputFiles[0];
  assert.throws(() => validate('\uD800'), /UTF-8/i);
  assert.throws(() => validate('\uDC00'), /UTF-8/i);
  assert.equal(validate('𐐷').bytes, 4);
  assert.equal(validate('𐐷').sha256, hash('𐐷'));
  assert.equal(validate('\uFFFD').sha256, hash('\uFFFD'));
});

test('evaluates arithmetic with precedence and finite values only', async () => {
  const calculate = (expression) => executeEvidence(tool('calculate', { expression }));
  assert.equal((await calculate('-(2 + 1) ** 2 + 2 ** 3 ** 2 / 32 + 9 % 2')).output, '8');
  for (const expression of ['1 / 0', 'process.exit()', '2 +', '0xFF', '1e999']) {
    const result = await calculate(expression);
    assert.equal(result.status, 'failed', expression);
    assert.equal(result.sha256, hash(result.output));
  }
});

test('asserts own JSON keys and preserves failures alongside successful checks', async () => {
  const checks = [
    { path: 'items.0.value', op: 'equals', expected: 2 },
    { path: 'items.0.notes', op: 'contains', expected: 'verified' },
    { path: 'items.1', op: 'exists' }
  ];
  const testTool = tool('assert', { target: 'artifact', checks });
  const record = await executeEvidence(testTool, { artifact: '{"items":[{"value":2,"notes":"verified"}]}' });
  assert.equal(record.status, 'failed');
  assert.deepEqual(record.checks.map(({ passed }) => passed), [true, true, false]);
  for (const path of ['constructor.name', 'items.__proto__', 'items.prototype']) {
    assert.throws(() => validateExecution({ executionTools: [tool('assert', { target: 'artifact', checks: [{ path, op: 'exists' }] })] }), /path/i);
  }
});

test('assertions reject unsafe numbers instead of comparing rounded JSON values', async () => {
  const execute = (op, expected, artifact) => executeEvidence(tool('assert', {
    target: 'artifact', checks: [{ path: 'amount', op, expected }]
  }), { artifact });
  for (const op of ['equals', 'contains']) {
    const badTool = tool('assert', { target: 'artifact', checks: [{ path: 'amount', op, expected: 9007199254740992 }] });
    assert.throws(() => validateExecution({ executionTools: [badTool] }), /safe integer/i);
    const artifact = op === 'equals' ? '{"amount":9007199254740993}' : '{"amount":[9007199254740993]}';
    assert.equal((await execute(op, 9007199254740992, artifact)).status, 'failed');
    const rejectedActual = await execute(op, 2.5, artifact);
    assert.equal(rejectedActual.checks[0].passed, false);
    assert.match(rejectedActual.checks[0].reason, /safe integer/i);
    const ordinary = op === 'equals' ? '{"amount":2.5}' : '{"amount":[2.5]}';
    assert.equal((await execute(op, 2.5, ordinary)).status, 'passed');
  }
  const mixed = await execute('contains', 7, '{"amount":[7,9007199254740993]}');
  assert.equal(mixed.status, 'passed');
});

test('model context preserves assertion target, mismatch, missing path and omitted actual', async () => {
  const assertTool = tool('assert', { target: 'artifact', checks: [{ path: 'amount', op: 'equals', expected: 'expected' }] });
  const evidence = async (artifact) => JSON.parse(executionContext([await executeEvidence(assertTool, { artifact })]).split('\n')[1]);
  const mismatch = await evidence('{"amount":"different"}');
  assert.equal(mismatch.target, 'artifact');
  assert.deepEqual(mismatch.checks[0], { path: 'amount', op: 'equals', expected: 'expected', found: true, actual: 'different', passed: false });
  const missing = (await evidence('{}')).checks[0];
  assert.equal(missing.found, false);
  assert.equal(Object.hasOwn(missing, 'actual'), false);
  const object = (await evidence('{"amount":{"value":1}}')).checks[0];
  assert.equal(object.found, true);
  assert.equal(object.actualOmitted, true);
  const long = (await evidence({ amount: 'a'.repeat(1000) })).checks[0];
  assert.equal(long.actualTruncated, true);
  assert.ok(long.actual.length < 1000);
});

test('bounds whole model context while retaining identities, inputs and structured checks', async () => {
  const input = '汉'.repeat(12_000);
  const fixture = validateExecution({ inputFiles: [{ name: 'notes.txt', content: input }] });
  const reads = await Promise.all(Array.from({ length: 6 }, (_, index) => executeEvidence({
    ...tool('file', { fileId: 'file-1' }), id: `tool-${index + 1}`
  }, fixture)));
  const path = '\u0007'.repeat(300);
  const checks = Array.from({ length: 20 }, () => ({ path, op: 'equals', expected: '\u0007'.repeat(2000) }));
  const assertions = await Promise.all(Array.from({ length: 6 }, (_, index) => executeEvidence({
    ...tool('assert', { target: 'artifact', checks }), id: `tool-${index + 7}`
  }, { artifact: { [path]: '\u0007'.repeat(2000) } })));
  const context = executionContext([...reads, ...assertions]);
  assert.ok(context.length <= 48_000, context.length);
  const [notice, ...lines] = context.split('\n');
  assert.match(notice, /truncated/i);
  const records = lines.map((line) => JSON.parse(line));
  assert.deepEqual(records.map(({ id }) => id), [...reads, ...assertions].map(({ id }) => id));
  assert.deepEqual(records.map(({ status }) => status), [...reads, ...assertions].map(({ status }) => status));
  assert.equal(records[0].input.fileId, 'file-1');
  assert.equal(records[0].outputTruncated, true);
  assert.equal(records[11].input.target, 'artifact');
  assert.equal(records[11].checks.length, 20);
  assert.equal(records[11].checks[19].found, true);
  assert.equal(records[11].checks[19].actualTruncated, true);
  assert.equal(reads[0].output.length, 12_000);
  assert.equal(assertions[0].checks[0].actual.length, 2000);
  const assertionOnly = executionContext([...assertions, ...assertions]);
  assert.ok(assertionOnly.length <= 48_000, assertionOnly.length);
  assert.equal(assertionOnly.split('\n').slice(1).flatMap((line) => JSON.parse(line).checks).length, 240);
});

test('blocks nonpublic URLs and mixed DNS answers before requesting a resource', async () => {
  const request = () => assert.fail('blocked destination must not be requested');
  request.lookup = async () => [{ address: '8.8.8.8', family: 4 }, { address: '169.254.169.254', family: 4 }];
  for (const url of ['http://example.org', 'https://user:pass@example.org', 'https://127.1', 'https://100.64.0.1', 'https://168.63.129.16', 'https://192.0.2.1', 'https://198.18.0.1', 'https://[::1]', 'https://[::ffff:7f00:1]', 'https://[2001:db8::1]', 'https://[2002:7f00:1::1]', 'https://example.org']) {
    const result = await executeEvidence(tool('fetch', { url }), { request });
    assert.equal(result.status, 'failed', url);
    assert.match(result.output, /HTTPS|credentials|public/i, url);
  }
});

test('uses a pinned DNS answer per redirect and hashes raw source bytes', async () => {
  const body = Buffer.concat([Buffer.from('hello'), Buffer.from([0xff])]);
  const hosts = [];
  const request = async (url, { lookup }) => {
    const address = await new Promise((resolve, reject) => lookup(url.hostname, {}, (error, value) => error ? reject(error) : resolve(value)));
    hosts.push([url.hostname, address]);
    if (url.hostname === 'first.example') return { statusCode: 302, headers: { location: 'https://second.example/path' } };
    return { statusCode: 200, headers: { 'content-type': 'text/plain' }, body };
  };
  request.lookup = async (hostname) => [{ address: hostname === 'first.example' ? '8.8.8.8' : '1.1.1.1', family: 4 }];
  const result = await executeEvidence(tool('fetch', { url: 'https://first.example' }), { request });
  assert.equal(result.status, 'passed');
  assert.deepEqual(hosts, [['first.example', '8.8.8.8'], ['second.example', '1.1.1.1']]);
  assert.equal(result.sources[0].url, 'https://second.example/path');
  assert.equal(result.sources[0].sha256, hash(body));
  assert.notEqual(result.sources[0].sha256, result.sha256);
});

test('rejects oversized responses, private redirects and redirect loops', async () => {
  for (const [response, message, count] of [
    [{ statusCode: 200, body: Buffer.alloc(512 * 1024 + 1) }, /512/, 1],
    [{ statusCode: 302, headers: { location: 'https://127.0.0.1/' } }, /public/i, 1],
    [{ statusCode: 302, headers: { location: '/next' } }, /redirect/i, 4]
  ]) {
    let calls = 0;
    const request = async () => { calls++; return response; };
    request.lookup = async () => [{ address: '8.8.8.8', family: 4 }];
    const result = await executeEvidence(tool('fetch', { url: 'https://example.org' }), { request });
    assert.equal(result.status, 'failed');
    assert.match(result.output, message);
    assert.equal(calls, count);
  }
});

test('cancels a suspended DNS lookup promptly', async () => {
  const controller = new AbortController();
  const request = () => assert.fail('cancelled lookup must not make a request');
  request.lookup = () => new Promise(() => {});
  const pending = executeEvidence(tool('fetch', { url: 'https://example.org' }), { request, signal: controller.signal });
  controller.abort();
  const result = await pending;
  assert.equal(result.status, 'failed');
  assert.match(result.output, /abort/i);
});

test('Crossref search limits structured retrieval to five bibliographic results', async () => {
  const request = async (url) => {
    assert.equal(url.hostname, 'api.crossref.org');
    assert.equal(url.searchParams.get('query.bibliographic'), 'example term');
    assert.equal(url.searchParams.get('rows'), '5');
    const items = Array.from({ length: 7 }, (_, index) => ({ title: [`Work ${index + 1}`], DOI: `10.1234/${index + 1}`, URL: `https://doi.org/10.1234/${index + 1}`, issued: { 'date-parts': [[2025, 1, 2]] } }));
    return { statusCode: 200, body: JSON.stringify({ message: { items } }) };
  };
  request.lookup = async () => [{ address: '1.1.1.1', family: 4 }];
  const result = await executeEvidence(tool('search', { query: 'example term' }), { request });
  assert.equal(result.status, 'passed');
  assert.match(result.output, /Crossref bibliographic/);
  assert.match(result.output, /Work 5.*10\.1234\/5.*2025-01-02/);
  assert.doesNotMatch(result.output, /Work 6/);
});

test('public HTML extraction exposes readable main content with raw source provenance',async()=>{
  const body='<html><head><title>Title</title><style>hidden style</style></head><body><nav>nav clutter</nav><main><h1>Actual title</h1><script>doNotRun()</script><p>40 &times; 18 = 720 &amp; verified</p></main></body></html>';
  const request=async()=>({statusCode:200,headers:{'content-type':'text/html'},body});request.lookup=async()=>[{address:'8.8.8.8',family:4}];
  const result=await executeEvidence(tool('fetch',{url:'https://example.org'}),{request});
  assert.equal(result.status,'passed');assert.match(result.output,/Actual title/);assert.match(result.output,/40 × 18 = 720 & verified/);assert.doesNotMatch(result.output,/doNotRun|nav clutter|<html/);assert.equal(result.sources[0].sha256,hash(body));
});
