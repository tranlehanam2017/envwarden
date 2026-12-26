const test = require('node:test');
const assert = require('node:assert/strict');
const { parseEnv, parseSchema, validate, formatExample, formatDocs } = require('../src/lib');
const { parseArgs } = require('../src/cli');

test('parseEnv handles comments, quotes and blanks', () => {
  const env = parseEnv('FOO=bar\n# comment\nBAZ="qux"\nEMPTY=\n\n  SPACED = value  ');
  assert.deepEqual(env, { FOO: 'bar', BAZ: 'qux', EMPTY: '', SPACED: 'value' });
});

test('parseEnv supports export prefix and inline comments', () => {
  const env = parseEnv('export FOO=bar # comment\nBAZ="qux # not comment"\nLIT=\'a b\' # c\nUNQUOTED=value with spaces # trailing');
  assert.equal(env.FOO, 'bar');
  assert.equal(env.BAZ, 'qux # not comment');
  assert.equal(env.LIT, 'a b');
  assert.equal(env.UNQUOTED, 'value with spaces');
});

test('parseEnv handles quoted values with trailing inline comments', () => {
  const env = parseEnv("SINGLE='a b' # trailing\nDOUBLE=\"quoted # value\"\nBARE=plain # note");
  assert.equal(env.SINGLE, 'a b');
  assert.equal(env.DOUBLE, 'quoted # value');
  assert.equal(env.BARE, 'plain');
});

test('validate reports missing required variable', () => {
  const schema = parseSchema({ vars: { PORT: { type: 'port', required: true } } });
  const result = validate(schema, {});
  assert.equal(result.ok, false);
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].name, 'PORT');
  assert.equal(result.errors[0].reason, 'missing');
});

test('validate applies defaults', () => {
  const schema = parseSchema({ vars: { PORT: { type: 'port', default: 3000 } } });
  const result = validate(schema, {});
  assert.equal(result.ok, true);
  assert.equal(result.resolved.PORT, '3000');
});

test('validate rejects invalid types', () => {
  const schema = parseSchema({
    vars: {
      P: { type: 'port', required: true },
      E: { type: 'email', required: true },
      U: { type: 'url', required: true },
      N: { type: 'enum', values: ['a', 'b'], required: true }
    }
  });
  const result = validate(schema, { P: '99999', E: 'nope', U: 'not url', N: 'c' });
  assert.equal(result.ok, false);
  assert.equal(result.errors.length, 4);
});

test('validate accepts good values', () => {
  const schema = parseSchema({ vars: { P: { type: 'port', required: true }, E: { type: 'email', required: true } } });
  const result = validate(schema, { P: '8080', E: 'a@b.com' });
  assert.equal(result.ok, true);
  assert.equal(result.resolved.P, '8080');
  assert.equal(result.resolved.E, 'a@b.com');
});

test('parseSchema rejects bad input', () => {
  assert.throws(() => parseSchema({}), /vars/);
  assert.throws(() => parseSchema({ vars: { X: { type: 'foo' } } }), /unknown type/);
  assert.throws(() => parseSchema({ vars: { X: { type: 'enum', values: [] } } }), /enum/);
  assert.throws(() => parseSchema({ vars: { X: { type: 'string', min: 'x' } } }), /min must be/);
});

test('validate rejects constraint violations', () => {
  const schema = parseSchema({ vars: { X: { type: 'string', pattern: '^a+$' }, Y: { type: 'number', min: 5, max: 10 } } });
  const r = validate(schema, { X: 'bbb', Y: '3' });
  assert.equal(r.ok, false);
  assert.equal(r.errors.length, 2);
});

test('validate RegExp constraints are stateless', () => {
  const schema = parseSchema({ vars: { X: { type: 'string', pattern: /^a+$/g } } });
  assert.equal(validate(schema, { X: 'aaa' }).ok, true);
  assert.equal(validate(schema, { X: 'aaa' }).ok, true);
});

test('formatExample includes defaults and descriptions', () => {
  const schema = parseSchema({ vars: { PORT: { type: 'port', default: 3000, description: 'listen port' } } });
  const out = formatExample(schema);
  assert.match(out, /PORT=3000/);
  assert.match(out, /listen port/);
});

test('formatDocs emits markdown table', () => {
  const schema = parseSchema({ vars: { PORT: { type: 'port', default: 3000 } } });
  assert.match(formatDocs(schema), /\| PORT \|/);
});

test('parseSchema rejects invalid defaults', () => {
  assert.throws(() => parseSchema({ vars: { X: { type: 'number', default: 'abc' } } }), /invalid default/);
  assert.throws(() => parseSchema({ vars: { X: { type: 'port', default: 70000 } } }), /invalid default/);
  assert.throws(() => parseSchema({ vars: { X: { type: 'enum', values: ['a'], default: 'b' } } }), /invalid default/);
  assert.throws(() => parseSchema({ vars: { X: { type: 'string', minLength: 3, default: 'ab' } } }), /invalid default/);
});

test('parseEnv strips a leading BOM', () => {
  assert.deepEqual(parseEnv('\uFEFFFOO=bar\nBAZ="qux"'), { FOO: 'bar', BAZ: 'qux' });
});

test('formatExample trims trimmed defaults', () => {
  const schema = parseSchema({ vars: { X: { type: 'string', trim: true, default: '  hi  ' } } });
  assert.match(formatExample(schema), /X=hi\n/);
});

test('formatDocs trims trimmed defaults', () => {
  const schema = parseSchema({ vars: { X: { type: 'string', trim: true, default: '  hi  ' } } });
  assert.match(formatDocs(schema), /\| X \| string \| no \| hi \|/);
});

test('validate coerces non-string env values to strings', () => {
  const schema = parseSchema({ vars: { N: { type: 'number', required: true, minLength: 1 }, B: { type: 'boolean', default: false } } });
  const result = validate(schema, { N: 0 });
  assert.equal(result.ok, true);
  assert.equal(result.resolved.N, '0');
  assert.equal(result.resolved.B, 'false');
});

test('validate treats non-object env input as empty', () => {
  const schema = parseSchema({ vars: { PORT: { type: 'port', required: true } } });
  const result = validate(schema, []);
  assert.equal(result.ok, false);
  assert.equal(result.errors[0].reason, 'missing');
});

test('validate rejects non-finite number strings', () => {
  const schema = parseSchema({ vars: { N: { type: 'number', required: true } } });
  const result = validate(schema, { N: '1e400' });
  assert.equal(result.ok, false);
});

test('parseSchema rejects inverted ranges', () => {
  assert.throws(() => parseSchema({ vars: { X: { type: 'number', min: 5, max: 3 } } }), /min must not exceed max/);
  assert.throws(() => parseSchema({ vars: { X: { type: 'string', minLength: 5, maxLength: 3 } } }), /minLength must not exceed maxLength/);
});

test('parseEnv handles lone CR line endings', () => {
  const env = parseEnv('FOO=bar\rBAZ="qux"\r');
  assert.deepEqual(env, { FOO: 'bar', BAZ: 'qux' });
});

test('parseEnv preserves hash-prefixed unquoted values', () => {
  const env = parseEnv('FOO=#bar\nBAZ=value # note');
  assert.equal(env.FOO, '#bar');
  assert.equal(env.BAZ, 'value');
});

test('parseArgs handles empty option values', () => {
  const args = parseArgs(['--env', '', '--foo=']);
  assert.equal(args.env, '');
  assert.equal(args.foo, '');
});

test('parseArgs supports the -- terminator', () => {
  const args = parseArgs(['check', '--', '--schema', 'x']);
  assert.deepEqual(args._, ['check', '--schema', 'x']);
});

test('parseArgs protects the positional arguments array', () => {
  const args = parseArgs(['--_', 'value', 'pos']);
  assert.deepEqual(args._, ['pos']);
});

test('formatDocs escapes markdown table delimiters and newlines', () => {
  const schema = parseSchema({ vars: { 'A|B': { type: 'string', default: 'x|y\nz', description: 'd' } } });
  const out = formatDocs(schema);
  assert.ok(out.includes('A\\|B'));
  assert.ok(out.includes('x\\|y z'));
});

test('formatExample sanitizes newlines in descriptions', () => {
  const schema = parseSchema({ vars: { X: { type: 'string', description: 'line1\nline2' } } });
  assert.ok(formatExample(schema).includes('# line1 line2'));
});

test('formatExample round-trips values containing newlines', () => {
  const schema = parseSchema({ vars: { X: { type: 'string', default: 'line1\nline2' } } });
  const out = formatExample(schema);
  assert.equal(parseEnv(out).X, 'line1\nline2');
});
