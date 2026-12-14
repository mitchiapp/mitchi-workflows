import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const load = (path) => JSON.parse(readFileSync(new URL('../' + path, import.meta.url), 'utf8'));
const n8nRead = load('n8n/workspace-check.json');
const n8nDraft = load('n8n/approved-draft.json');
const makeRead = load('make/workspace-check.blueprint.json');
const makeDraft = load('make/approved-draft.blueprint.json');
const api = 'https://publisher.mitchi.app/v1';

const fixture = {
  n8nApproval: { approved: true, channelId: 'channel_fixture', operationId: 'workflow_reference_01',
    caption: 'Example "quote" and line break.\nAnother line with a slash \\' },
  channel: { id: 'channel_fixture', name: 'Synthetic Bluesky', provider: 'bluesky',
    state: 'connected', projectKey: 'workspace_fixture', remoteAccountId: 'provider_fixture' },
  capabilities: { revision: 'capability_fixture', verifiedAt: '2030-01-15T10:00:00Z',
    features: [{ feature: 'text', available: true, requiredScopes: [] }] },
  draft: { id: 'post_fixture', state: 'draft', revision: 3 },
  validation: { postId: 'post_fixture', revision: 3, valid: true,
    issues: [], validationToken: 'synthetic-validation-token' },
};

const isHttp = ({ type }) => type === 'n8n-nodes-base.httpRequest';
const step = (workflow, name) => workflow.nodes.find((node) => node.name === name);

function runCode(workflow, name, data, upstream = {}, edit = (source) => source) {
  const source = edit(step(workflow, name).parameters.jsCode);
  const input = { first: () => ({ json: data }) };
  const selectNode = (name) => ({ first: () => ({ json: upstream[name] }) });
  return new Function('$input', '$', source)(input, selectNode);
}

function n8nExpression(expression, json, upstream = {}) {
  assert(expression.startsWith('={{ ') && expression.endsWith(' }}'));
  const selectNode = (name) => ({ first: () => ({ json: upstream[name] }) });
  return new Function('$json', '$', 'return (' + expression.slice(4, -3) + ');')(json, selectNode);
}

test('n8n imports inactive, uses built-in nodes and requires a platform credential', () => {
  for (const workflow of [n8nRead, n8nDraft]) {
    assert.equal(workflow.active, false);
    assert.equal(workflow.nodes[0].type, 'n8n-nodes-base.manualTrigger');
    assert.equal(workflow.settings.saveManualExecutions, false);
    assert.equal(workflow.settings.saveDataErrorExecution, 'none');
    assert.equal(workflow.settings.saveDataSuccessExecution, 'none');
    assert.deepEqual(workflow.pinData, {});
    assert.equal(new Set(workflow.nodes.map(({ id }) => id)).size, workflow.nodes.length);
    assert.equal(Object.keys(workflow.connections).length, workflow.nodes.length - 1);
    for (const [index, node] of workflow.nodes.entries()) {
      assert.match(node.type, /^n8n-nodes-base\.(manualTrigger|httpRequest|code)$/);
      if (index + 1 < workflow.nodes.length) {
        assert.deepEqual(workflow.connections[node.name].main,
          [[{ node: workflow.nodes[index + 1].name, type: 'main', index: 0 }]]);
      }
      assert.equal(node.credentials, undefined);
      assert.equal(node.continueOnFail, undefined);
      if (isHttp(node)) {
        assert.equal(node.parameters.authentication, 'genericCredentialType');
        assert.equal(node.parameters.genericAuthType, 'httpBearerAuth');
        assert.equal(node.parameters.options.redirect.redirect.followRedirects, false);
        assert(node.parameters.url.includes(api));
        assert(!node.parameters.headerParameters.parameters.some(({ name }) => /^authorization$/i.test(name)));
      }
    }
  }
});

test('n8n workspace check only reads a channel sample', () => {
  const [read] = n8nRead.nodes.filter(isHttp);
  assert.equal(n8nRead.nodes.filter(isHttp).length, 1);
  assert.equal(read.parameters.method, 'GET');
  assert.equal(read.parameters.url, api + '/channels?limit=10');
  const [{ json }] = runCode(n8nRead, 'Channel Sample', { items: [fixture.channel], nextCursor: 'synthetic-cursor' });
  assert.deepEqual(json, { channels: [{ id: 'channel_fixture', name: 'Synthetic Bluesky',
    provider: 'bluesky', state: 'connected' }], hasMore: true });
});

test('n8n draft gate stops on its default inputs, bad IDs, or a disconnected target', () => {
  assert.deepEqual(runCode(n8nDraft, 'Approve Draft Input', {}), []);
  const runApproval = (input) => runCode(n8nDraft, 'Approve Draft Input', {}, {},
    (source) => source.replace(/const input = \{[\s\S]*?\n\};/, 'const input = ' + JSON.stringify(input) + ';'));
  assert.deepEqual(runApproval({ ...fixture.n8nApproval, approved: 'true' }), []);
  for (const input of [
    { channelId: '../posts' }, { operationId: 'too_short' }, { caption: '   ' },
  ]) {
    assert.throws(() => runApproval({ ...fixture.n8nApproval, ...input }), /Set a channel ID/);
  }
  assert.deepEqual(runApproval(fixture.n8nApproval), [{ json: fixture.n8nApproval }]);
  const upstream = { 'Approve Draft Input': fixture.n8nApproval };
  assert.throws(() => runCode(n8nDraft, 'Check Destination', { ...fixture.channel, state: 'disabled' }, upstream),
    /connected Bluesky/);
  assert.deepEqual(runCode(n8nDraft, 'Check Destination', fixture.channel, upstream), [{ json: fixture.n8nApproval }]);
  assert.throws(() => runCode(n8nDraft, 'Prepare Draft', { ...fixture.capabilities, features: [] }, upstream),
    /Text posting is unavailable/);
});

test('n8n builds the draft and exact-revision validation requests and omits the token from output', () => {
  assert.deepEqual(n8nDraft.nodes.filter(isHttp).map(({ parameters: { method } }) => method),
    ['GET', 'GET', 'POST', 'POST']);
  const upstream = { 'Approve Draft Input': fixture.n8nApproval, 'Check Draft Receipt': fixture.draft };
  const [{ json: prepared }] = runCode(n8nDraft, 'Prepare Draft', fixture.capabilities, upstream);
  const save = step(n8nDraft, 'Save Unpublished Draft').parameters;
  const validate = step(n8nDraft, 'Validate Draft Revision').parameters;
  assert.equal(save.url, api + '/posts');
  assert.deepEqual(n8nExpression(save.jsonBody, prepared), {
    title: 'Workflow draft',
    sharedContent: { segments: [{ text: fixture.n8nApproval.caption, media: [] }] },
    targets: [{ channelId: fixture.channel.id, settings: { provider: 'bluesky' } }],
  });
  assert.equal(n8nExpression(validate.url, fixture.draft), api + '/posts/post_fixture/validate');
  assert.deepEqual(n8nExpression(validate.jsonBody, fixture.draft), { expectedRevision: 3 });
  for (const [node, intent] of [[save, 'create'], [validate, 'validate']]) {
    const header = node.headerParameters.parameters.find(({ name }) => name === 'Idempotency-Key');
    assert.equal(n8nExpression(header.value, prepared, upstream), fixture.n8nApproval.operationId + '-' + intent);
  }
  assert.throws(() => runCode(n8nDraft, 'Check Draft Receipt', { ...fixture.draft, state: 'archived' }), /Invalid/);
  assert.throws(() => runCode(n8nDraft, 'Draft Validation Summary', { ...fixture.validation, revision: 4 }, upstream), /Invalid/);
  assert.deepEqual(runCode(n8nDraft, 'Draft Validation Summary', fixture.validation, upstream),
    [{ json: { postId: 'post_fixture', revision: 3, valid: true, issues: [] } }]);
});

test('Make blueprints have no schedule, secret, connector dependency or redirect', () => {
  for (const blueprint of [makeRead, makeDraft]) {
    assert.equal(blueprint.scheduling, undefined);
    assert.equal(blueprint.metadata.instant, false);
    assert.equal(blueprint.metadata.scenario.confidential, true);
    assert.equal(blueprint.metadata.scenario.dlq, false);
    assert.deepEqual(blueprint.flow.map(({ id }) => id), blueprint.flow.map((_, i) => i + 1));
    for (const module of blueprint.flow) {
      assert.match(module.module, /^(http:MakeRequest|util:SetVariables)$/);
      if (module.module === 'http:MakeRequest') {
        assert.equal(module.version, 4);
        assert.deepEqual(module.parameters, { authenticationType: 'apiKey', tlsType: '' });
        assert.equal(module.mapper.allowRedirects, false);
        assert.equal(module.mapper.requestCompressedContent, false);
        assert.equal(module.mapper.stopOnHttpError, true);
        assert(module.mapper.url.startsWith(api + '/'));
        assert(!module.mapper.headers.some(({ name }) => /^authorization$/i.test(name)));
      }
    }
  }
  assert.equal(makeRead.flow.length, 1);
  assert.equal(makeRead.flow[0].mapper.method, 'get');
  assert.equal(makeRead.flow[0].mapper.url, api + '/channels?limit=10');
});

test('Make draft writes follow the explicit input gate, connected destination and text filters', () => {
  const [input, destination, caps, create, validate, summary] = makeDraft.flow;
  assert.equal(input.mapper.variables.find(({ name }) => name === 'approved').value, 'no');
  assert(input.mapper.variables.filter(({ name }) => name !== 'approved').every(({ value }) => value === ''));
  assert.deepEqual(makeDraft.flow.filter(({ module }) => module === 'http:MakeRequest').map(({ mapper }) => mapper.method),
    ['get', 'get', 'post', 'post']);
  assert.equal(destination.filter.conditions.length, 1, 'approval conditions must use a single AND group');
  const [conditions] = destination.filter.conditions;
  assert.deepEqual(conditions[0], { a: '{{1.approved}}', o: 'text:equal', b: 'yes' });
  assert(conditions.some(({ a }) => a.includes('/^[A-Za-z0-9_-]{16,112}$/')));
  assert(conditions.some(({ a }) => a === '{{trim(1.caption)}}'));
  assert.deepEqual(caps.filter.conditions, [[
    { a: '{{2.data.id}}', o: 'text:equal', b: '{{1.channelId}}' },
    { a: '{{2.data.provider}}', o: 'text:equal', b: 'bluesky' },
    { a: '{{2.data.state}}', o: 'text:equal', b: 'connected' },
  ]]);
  assert.deepEqual(create.filter.conditions, [[{ a: '{{toString(first(map(3.data.features; available; feature; text)))}}',
    o: 'text:equal', b: 'true' }]]);
  assert.equal(create.mapper.url, api + '/posts');
  assert.equal(validate.mapper.url, api + '/posts/{{encodeURL(4.data.id)}}/validate');
  const { caption, channelId } = fixture.n8nApproval;
  const escapeJsonString = (value) => JSON.stringify(value).slice(1, -1);
  const payload = JSON.parse(create.mapper.jsonStringBodyContent
    .replace('{{escapeJSON(1.caption)}}', () => escapeJsonString(caption))
    .replace('{{escapeJSON(1.channelId)}}', () => escapeJsonString(channelId)));
  assert.deepEqual(payload, {
    title: 'Workflow draft',
    sharedContent: { segments: [{ text: caption, media: [] }] },
    targets: [{ channelId, settings: { provider: 'bluesky' } }],
  });
  assert.deepEqual(JSON.parse(validate.mapper.jsonStringBodyContent.replace('{{4.data.revision}}', '3')), { expectedRevision: 3 });
  for (const [module, intent] of [[create, 'create'], [validate, 'validate']]) {
    assert.deepEqual(module.mapper.headers.find(({ name }) => name === 'Idempotency-Key'),
      { name: 'Idempotency-Key', value: '{{1.operationId}}-' + intent });
  }
  assert.deepEqual(summary.filter.conditions, [[
    { a: '{{5.data.postId}}', o: 'text:equal', b: '{{4.data.id}}' },
    { a: '{{5.data.revision}}', o: 'text:equal', b: '{{4.data.revision}}' },
  ]]);
  assert(!JSON.stringify(summary).includes('validationToken'));
});

test('templates exclude stored credentials and publication routes', () => {
  for (const template of [n8nRead, n8nDraft, makeRead, makeDraft]) {
    assert.doesNotMatch(JSON.stringify(template),
      /mtr_[A-Za-z0-9_-]{54}|__IMTCONN__|"credentials":|"instanceId":|"webhookId":|\/submit|\/cancel|"(?:PUT|PATCH|DELETE)"/i);
  }
});
