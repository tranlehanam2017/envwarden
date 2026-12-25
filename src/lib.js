'use strict';

const TYPES = new Set([
  'string', 'number', 'integer', 'boolean', 'port', 'url', 'email', 'path', 'enum'
]);

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function safeSet(obj, key, value) {
  if (key === '__proto__') {
    Object.defineProperty(obj, key, {
      value,
      writable: true,
      enumerable: true,
      configurable: true
    });
  } else {
    obj[key] = value;
  }
}

function toStr(v) {
  if (typeof v === 'string') return v;
  if (v === null) return 'null';
  if (v === undefined) return '';
  return String(v);
}

function isNumberString(s) {
  return /^[+-]?(\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(s);
}

function isIntegerString(s) {
  return /^[+-]?\d+$/.test(s);
}

function isValidUrl(s) {
  try {
    const u = new URL(s);
    return Boolean(u.protocol);
  } catch (e) {
    return false;
  }
}

function isValidEmail(s) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
}

function validateOne(def, rawValue) {
  let value = toStr(rawValue);
  if (def.trim) value = value.trim();

  let ok = true;
  switch (def.type) {
    case 'string':
      break;
    case 'number':
      if (!isNumberString(value) || !Number.isFinite(Number(value))) ok = false;
      break;
    case 'integer':
      if (!isIntegerString(value) || !Number.isFinite(Number(value))) ok = false;
      break;
    case 'boolean':
      if (value !== 'true' && value !== 'false') ok = false;
      break;
    case 'port':
      if (!isIntegerString(value)) ok = false;
      else {
        const n = Number(value);
        if (!Number.isFinite(n) || n < 0 || n > 65535) ok = false;
      }
      break;
    case 'url':
      if (!isValidUrl(value)) ok = false;
      break;
    case 'email':
      if (!isValidEmail(value)) ok = false;
      break;
    case 'path':
      break;
    case 'enum': {
      const vals = Array.isArray(def.values) ? def.values.map(String) : [];
      if (!vals.includes(value)) ok = false;
      break;
    }
    default:
      ok = false;
  }

  if (ok && def.pattern !== undefined) {
    let re = null;
    if (def.pattern instanceof RegExp) {
      re = def.pattern;
    } else if (typeof def.pattern === 'string') {
      try {
        re = new RegExp(def.pattern);
      } catch (e) {
        ok = false;
      }
    } else {
      ok = false;
    }
    if (re) {
      re.lastIndex = 0;
      if (!re.test(value)) ok = false;
    }
  }

  if (ok && (def.min !== undefined || def.max !== undefined)) {
    const n = Number(value);
    if (Number.isFinite(n)) {
      if (def.min !== undefined && n < def.min) ok = false;
      if (def.max !== undefined && n > def.max) ok = false;
    } else if (def.type === 'number' || def.type === 'integer' || def.type === 'port') {
      ok = false;
    }
  }

  if (ok && (def.minLength !== undefined || def.maxLength !== undefined)) {
    if (def.minLength !== undefined && value.length < def.minLength) ok = false;
    if (def.maxLength !== undefined && value.length > def.maxLength) ok = false;
  }

  return { ok, value, reason: ok ? '' : 'invalid' };
}

function parseEnv(input) {
  if (input == null) return {};
  const text = String(input).replace(/^\uFEFF/, '');
  const result = {};
  const n = text.length;
  let i = 0;

  while (i < n) {
    while (
      i < n &&
      (text[i] === ' ' || text[i] === '\t' || text[i] === '\n' ||
        text[i] === '\r' || text[i] === '\f' || text[i] === '\v')
    ) {
      i++;
    }
    if (i >= n) break;

    if (text[i] === '#') {
      while (i < n && text[i] !== '\n' && text[i] !== '\r') i++;
      continue;
    }

    let eq = -1;
    let j = i;
    while (j < n && text[j] !== '\n' && text[j] !== '\r') {
      if (text[j] === '=' && eq === -1) eq = j;
      j++;
    }
    if (eq === -1) {
      while (i < n && text[i] !== '\n' && text[i] !== '\r') i++;
      continue;
    }

    let name = text.slice(i, eq).trim();
    const exportMatch = name.match(/^export\s+/);
    if (exportMatch) name = name.slice(exportMatch[0].length).trim();

    const valueStart = eq + 1;
    let k = valueStart;
    while (k < n && (text[k] === ' ' || text[k] === '\t')) k++;

    if (!name) {
      while (k < n && text[k] !== '\n' && text[k] !== '\r') k++;
      i = k;
      continue;
    }

    let value = '';
    if (k < n && (text[k] === '"' || text[k] === "'")) {
      const quote = text[k];
      k++;
      while (k < n && text[k] !== quote) {
        if (quote === '"' && text[k] === '\\' && k + 1 < n) {
          const next = text[k + 1];
          if (next === '"' || next === '\\') {
            value += next;
            k += 2;
            continue;
          }
        }
        value += text[k];
        k++;
      }
      if (k < n) k++;
      while (k < n && text[k] !== '\n' && text[k] !== '\r') k++;
    } else {
      let eol = valueStart;
      while (eol < n && text[eol] !== '\n' && text[eol] !== '\r') eol++;
      const segment = text.slice(valueStart, eol);
      let commentIndex = -1;
      for (let t = 0; t < segment.length; t++) {
        if (segment[t] === '#' && t > 0 && /\s/.test(segment[t - 1])) {
          commentIndex = t;
          break;
        }
      }
      if (commentIndex !== -1) value = segment.slice(0, commentIndex).trim();
      else value = segment.trim();
      k = eol;
    }

    safeSet(result, name, value);
    i = k;
  }

  return result;
}

function parseSchema(input) {
  if (!isPlainObject(input)) throw new Error('schema must be an object');
  if (!isPlainObject(input.vars)) throw new Error('schema must have a vars object');

  const vars = {};
  for (const [name, def] of Object.entries(input.vars)) {
    if (!isPlainObject(def)) throw new Error(`variable ${name} must be an object`);
    if (typeof def.type !== 'string' || !TYPES.has(def.type)) {
      throw new Error(`unknown type: ${def.type}`);
    }

    const norm = { type: def.type };

    if (def.required === undefined) {
      norm.required = false;
    } else if (typeof def.required !== 'boolean') {
      throw new Error('required must be a boolean');
    } else {
      norm.required = def.required;
    }

    if (def.description !== undefined) {
      if (typeof def.description !== 'string') throw new Error('description must be a string');
      norm.description = def.description;
    }

    if (def.values !== undefined) {
      if (!Array.isArray(def.values)) throw new Error('values must be an array');
      norm.values = def.values.slice();
    } else if (def.type === 'enum') {
      throw new Error('enum requires a non-empty values array');
    }
    if (def.type === 'enum') {
      if (!Array.isArray(norm.values) || norm.values.length === 0) {
        throw new Error('enum requires a non-empty values array');
      }
    }

    if (def.pattern !== undefined) {
      if (def.pattern instanceof RegExp) {
        norm.pattern = new RegExp(def.pattern.source, def.pattern.flags);
      } else if (typeof def.pattern === 'string') {
        norm.pattern = new RegExp(def.pattern);
      } else {
        throw new Error('pattern must be a string or RegExp');
      }
    }

    if (def.trim === undefined) {
      norm.trim = false;
    } else if (typeof def.trim !== 'boolean') {
      throw new Error('trim must be a boolean');
    } else {
      norm.trim = def.trim;
    }

    if (def.min !== undefined) {
      if (typeof def.min !== 'number' || !Number.isFinite(def.min)) throw new Error('min must be a number');
      norm.min = def.min;
    }
    if (def.max !== undefined) {
      if (typeof def.max !== 'number' || !Number.isFinite(def.max)) throw new Error('max must be a number');
      norm.max = def.max;
    }
    if (def.minLength !== undefined) {
      if (typeof def.minLength !== 'number' || !Number.isFinite(def.minLength) || !Number.isInteger(def.minLength) || def.minLength < 0) throw new Error('minLength must be a non-negative integer');
      norm.minLength = def.minLength;
    }
    if (def.maxLength !== undefined) {
      if (typeof def.maxLength !== 'number' || !Number.isFinite(def.maxLength) || !Number.isInteger(def.maxLength) || def.maxLength < 0) throw new Error('maxLength must be a non-negative integer');
      norm.maxLength = def.maxLength;
    }

    if (norm.min !== undefined && norm.max !== undefined && norm.min > norm.max) {
      throw new Error('min must not exceed max');
    }
    if (norm.minLength !== undefined && norm.maxLength !== undefined && norm.minLength > norm.maxLength) {
      throw new Error('minLength must not exceed maxLength');
    }

    if (def.default !== undefined) {
      const r = validateOne(norm, def.default);
      if (!r.ok) throw new Error('invalid default');
      norm.default = r.value;
    }

    safeSet(vars, name, norm);
  }

  return { vars };
}

function validate(schema, env) {
  const vars = (schema && isPlainObject(schema.vars)) ? schema.vars : {};
  let source = env;
  if (!isPlainObject(source)) source = {};

  const errors = [];
  const resolved = {};
  for (const [name, def] of Object.entries(vars)) {
    const has = Object.prototype.hasOwnProperty.call(source, name);
    const raw = has ? source[name] : undefined;
    if (raw === undefined) {
      if (def.default !== undefined) {
        safeSet(resolved, name, def.default);
        continue;
      }
      if (def.required) errors.push({ name, reason: 'missing' });
      continue;
    }
    const r = validateOne(def, raw);
    if (r.ok) safeSet(resolved, name, r.value);
    else errors.push({ name, reason: r.reason || 'invalid' });
  }
  return { ok: errors.length === 0, errors, resolved };
}

function escapeMarkdownCell(value) {
  return String(value).replace(/\r\n|\r|\n/g, ' ').replace(/\|/g, '\\|');
}

function formatEnvValue(value) {
  const s = String(value).replace(/\r\n|\r|\n/g, ' ');
  const needsQuotes =
    /^\s/.test(s) ||
    /\s$/.test(s) ||
    /\s#/.test(s) ||
    /^['"]/.test(s);
  if (!needsQuotes) return s;
  const hasDouble = s.indexOf('"') !== -1;
  const hasSingle = s.indexOf("'") !== -1;
  if (!hasDouble) {
    return '"' + s.replace(/\\/g, '\\\\') + '"';
  }
  if (!hasSingle) {
    return "'" + s + "'";
  }
  return '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
}

function formatExample(schema) {
  const vars = (schema && isPlainObject(schema.vars)) ? schema.vars : {};
  const lines = [];
  for (const [name, def] of Object.entries(vars)) {
    const safeName = String(name).replace(/\r\n|\r|\n/g, ' ');
    if (def.description) lines.push(`# ${String(def.description).replace(/\r\n|\r|\n/g, ' ')}`);
    const val = def.default !== undefined ? def.default : '';
    const safeVal = formatEnvValue(val);
    lines.push(`${safeName}=${safeVal}`);
  }
  return lines.join('\n') + (lines.length ? '\n' : '');
}

function formatDocs(schema) {
  const vars = (schema && isPlainObject(schema.vars)) ? schema.vars : {};
  const lines = ['| Variable | Type | Required | Default |', '| --- | --- | --- | --- |'];
  for (const [name, def] of Object.entries(vars)) {
    const required = def.required ? 'yes' : 'no';
    const val = def.default !== undefined ? def.default : '';
    lines.push(`| ${escapeMarkdownCell(name)} | ${escapeMarkdownCell(def.type)} | ${escapeMarkdownCell(required)} | ${escapeMarkdownCell(val)} |`);
  }
  return lines.join('\n') + '\n';
}

module.exports = { parseEnv, parseSchema, validate, formatExample, formatDocs, formatEnvValue };
