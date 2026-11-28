#!/usr/bin/env node
'use strict';

const fs = require('fs');
const { parseEnv, parseSchema, validate, formatExample, formatDocs } = require('./lib');

function parseArgs(argv) {
  const out = Object.create(null);
  const positional = [];
  out._ = positional;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') {
      for (let j = i + 1; j < argv.length; j++) positional.push(argv[j]);
      break;
    }
    if (a.startsWith('--')) {
      const equals = a.indexOf('=');
      if (equals !== -1) {
        const key = a.slice(2, equals);
        if (key !== '_' && key) out[key] = a.slice(equals + 1);
        continue;
      }
      const key = a.slice(2);
      if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
        if (key !== '_' && key) out[key] = argv[i + 1];
        i++;
      } else {
        if (key !== '_' && key) out[key] = true;
      }
    } else {
      positional.push(a);
    }
  }
  return out;
}

function readSchema(path) {
  const raw = fs.readFileSync(path, 'utf8').replace(/^\uFEFF/, '');
  return parseSchema(JSON.parse(raw));
}

function hasOption(args, key) {
  return Object.prototype.hasOwnProperty.call(args, key);
}

function loadEnv(args) {
  const specified = hasOption(args, 'env');
  const envPath = specified ? args.env : '.env';
  if (fs.existsSync(envPath)) {
    return parseEnv(fs.readFileSync(envPath, 'utf8'));
  }
  if (!specified) return { ...process.env };
  throw new Error(`env file not found: ${envPath}`);
}

function usage() {
  process.stdout.write(
    'Usage: envwarden <command> [options]\n\n' +
    'Commands:\n' +
    '  check     Validate environment against schema\n' +
    '  example   Print a .env.example\n' +
    '  docs      Print markdown documentation table\n\n' +
    'Options:\n' +
    '  --schema <file>  Schema file (default .env.schema.json)\n' +
    '  --env <file>     Env file (default .env)\n' +
    '  --json           Print validation result as JSON (check only)\n' +
    '  --strict         Fail if the environment contains variables not in the schema (check only)\n'
  );
}

function isTruthyOption(value) {
  return value === true || value === 'true' || value === '1';
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const cmd = args._[0];
  const schemaPath = hasOption(args, 'schema') ? args.schema : '.env.schema.json';
  if (!cmd || cmd === 'help' || args.help) {
    usage();
    process.exit(0);
  }
  let schema;
  try {
    schema = readSchema(schemaPath);
  } catch (e) {
    console.error(`error reading schema: ${e.message}`);
    process.exit(2);
  }
  if (cmd === 'example') {
    process.stdout.write(formatExample(schema));
    process.exit(0);
  }
  if (cmd === 'docs') {
    process.stdout.write(formatDocs(schema));
    process.exit(0);
  }
  if (cmd === 'check') {
    let env;
    try {
      env = loadEnv(args);
    } catch (e) {
      console.error(e.message);
      process.exit(2);
    }
    const result = validate(schema, env);
    const strict = isTruthyOption(args.strict);
    const schemaVars = (schema && schema.vars) || {};
    const unknown = Object.keys(env).filter((name) => !Object.prototype.hasOwnProperty.call(schemaVars, name));
    let finalResult = result;
    if (strict && unknown.length > 0) {
      finalResult = {
        ok: false,
        errors: result.errors.concat(unknown.map((name) => ({ name, reason: 'unknown' }))),
        resolved: result.resolved
      };
    }
    const json = isTruthyOption(args.json);
    if (json) {
      process.stdout.write(JSON.stringify(finalResult, null, 2) + '\n');
      process.exit(finalResult.ok ? 0 : 1);
    }
    if (finalResult.ok) {
      console.log('OK: all environment variables valid');
      process.exit(0);
    }
    console.error('Validation failed:');
    for (const e of finalResult.errors) console.error(`  ${e.name}: ${e.reason}`);
    process.exit(1);
  }
  console.error(`unknown command: ${cmd}`);
  usage();
  process.exit(2);
}

if (require.main === module) {
  main();
}

module.exports = { parseArgs, main, usage };
