// Gera backend/app/Models/*.php a partir de backend/database/prisma/schema.prisma.
// Uso (na raiz de orvya-php): node scripts/tools/generate-models.mjs
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../..');
const schemaPath = path.join(root, 'backend/database/prisma/schema.prisma');
const outDir = path.join(root, 'backend/app/Models');
const schema = fs.readFileSync(schemaPath, 'utf8');

const enums = new Set([...schema.matchAll(/^enum\s+(\w+)\s*\{/gm)].map((m) => m[1]));
const NOT_TENANT_SCOPED = new Set(['ConversionOutbox', 'Session', 'AuditLog', 'PlatformInvoice', 'Subscription', 'WebhookEvent', 'ReconciliationItem', 'OutboundMessage', 'Holiday', 'StakeholderRole']);
const RESERVED = new Set(['abstract', 'and', 'array', 'as', 'break', 'callable', 'case', 'catch', 'class', 'clone', 'const', 'continue', 'declare', 'default', 'do', 'echo', 'else', 'empty', 'enum', 'eval', 'exit', 'extends', 'final', 'finally', 'fn', 'for', 'foreach', 'function', 'global', 'goto', 'if', 'implements', 'include', 'instanceof', 'insteadof', 'interface', 'isset', 'list', 'match', 'namespace', 'new', 'null', 'or', 'print', 'private', 'protected', 'public', 'readonly', 'require', 'return', 'static', 'string', 'switch', 'throw', 'trait', 'try', 'unset', 'use', 'var', 'while', 'xor', 'yield', 'int', 'float', 'bool', 'object', 'mixed', 'void', 'never', 'iterable', 'parent', 'self', 'true', 'false']);
const ELOQUENT_METHODS = new Set(['delete', 'save', 'update', 'push', 'fresh', 'refresh', 'replicate', 'is', 'isNot', 'getKey', 'load', 'touch', 'query', 'on', 'with', 'all', 'first', 'find', 'create', 'attributes', 'connection', 'table', 'relations', 'exists']);

const models = new Map();
for (const m of schema.matchAll(/^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm)) {
  const fields = [];
  let compositeId = null;
  for (const raw of m[2].split('\n')) {
    const line = raw.replace(/\/\/.*$/, '').trim();
    if (!line) continue;
    if (line.startsWith('@@id(')) {
      compositeId = [...(/\[([^\]]+)\]/.exec(line)?.[1] ?? '').matchAll(/\w+/g)].map((x) => x[0]);
      continue;
    }
    if (line.startsWith('@@')) continue;
    const f = /^(\w+)\s+(\w+)(\[\])?(\?)?\s*(.*)$/.exec(line);
    if (f) fields.push({ name: f[1], type: f[2], list: !!f[3], optional: !!f[4], attrs: f[5] });
  }
  models.set(m[1], { name: m[1], fields, compositeId });
}

const relationInfo = (attrs) => {
  const body = /@relation\(([^\n]*)\)/.exec(attrs)?.[1] ?? null;
  if (body === null) return { name: null, fields: null, references: null };
  const name = /(?:^|,\s*|name:\s*)"([^"]+)"/.exec(body)?.[1] ?? null;
  const list = (key) => {
    const v = new RegExp(`${key}:\\s*\\[([^\\]]*)\\]`).exec(body)?.[1];
    return v === undefined ? null : [...v.matchAll(/\w+/g)].map((x) => x[0]);
  };
  return { name, fields: list('fields'), references: list('references') };
};

/** Escolhe o par FK/PK que não é o tenantId nas chaves compostas. */
const pickPair = (fields, references) => {
  for (let i = 0; i < fields.length; i++) if (references[i] !== 'tenantId') return [fields[i], references[i]];
  return [fields[0], references[0]];
};

const warnings = [];
const scalarPhp = (f) => {
  if (f.list) return 'array';
  if (enums.has(f.type)) return 'string';
  return { String: 'string', Int: 'int', Float: 'float', Boolean: 'bool', DateTime: '\\Illuminate\\Support\\Carbon', Decimal: 'string', BigInt: 'string', Json: 'mixed', Bytes: 'string' }[f.type] ?? 'mixed';
};
const castOf = (f) => {
  if (f.list) return f.type === 'Int' ? "PgArray::class.':int'" : 'PgArray::class';
  switch (f.type) {
    case 'DateTime': return /@db\.Date\b/.test(f.attrs) ? "'date'" : "'datetime'";
    case 'Decimal': return 'DecimalValue::class';
    case 'BigInt': return 'BigIntString::class';
    case 'Json': return 'JsonValue::class';
    case 'Bytes': return 'Binary::class';
    case 'Boolean': return "'boolean'";
    case 'Int': return "'integer'";
    case 'Float': return "'float'";
    default: return null;
  }
};

fs.mkdirSync(outDir, { recursive: true });
for (const file of fs.readdirSync(outDir)) if (file.endsWith('.php')) fs.unlinkSync(path.join(outDir, file));

let tenantCount = 0;
for (const model of models.values()) {
  if (RESERVED.has(model.name.toLowerCase())) warnings.push(`nome de classe reservado: ${model.name}`);
  const scalars = model.fields.filter((f) => !models.has(f.type));
  const relations = model.fields.filter((f) => models.has(f.type));
  const idField = scalars.find((f) => /@id\b/.test(f.attrs));
  const hasField = (n) => scalars.some((f) => f.name === n);
  const tenantScoped = hasField('tenantId') && !NOT_TENANT_SCOPED.has(model.name);
  if (tenantScoped) tenantCount++;
  const created = hasField('createdAt');
  const updated = scalars.some((f) => f.name === 'updatedAt' && /@updatedAt\b/.test(f.attrs));

  const use = new Set(['App\\Core\\Database\\Model']);
  const casts = [];
  for (const f of scalars) {
    const c = castOf(f);
    if (!c) continue;
    casts.push(`        '${f.name}' => ${c},`);
    const m = /^(\w+)::class/.exec(c);
    if (m) use.add(`App\\Core\\Database\\Casts\\${m[1]}`);
  }

  const methods = [];
  for (const f of relations) {
    const info = relationInfo(f.attrs);
    let method = f.name;
    if (ELOQUENT_METHODS.has(method)) { warnings.push(`relação renomeada para evitar conflito: ${model.name}.${method} -> ${method}Rel`); method += 'Rel'; }
    if (info.fields && info.references) {
      const [fk, pk] = pickPair(info.fields, info.references);
      use.add('Illuminate\\Database\\Eloquent\\Relations\\BelongsTo');
      methods.push(`    public function ${method}(): BelongsTo\n    {\n        return $this->belongsTo(${f.type}::class, '${fk}', '${pk}');\n    }`);
      continue;
    }
    const target = models.get(f.type);
    const back = target.fields.find((b) => b.type === model.name && relationInfo(b.attrs).name === info.name && relationInfo(b.attrs).fields && !(f.type === model.name && b.name === f.name));
    if (!back) {
      const implicit = target.fields.find((b) => b.type === model.name && b.list && relationInfo(b.attrs).name === info.name);
      warnings.push(implicit ? `relação N:N implícita ignorada: ${model.name}.${f.name}` : `relação sem par: ${model.name}.${f.name}`);
      continue;
    }
    const backInfo = relationInfo(back.attrs);
    const [fk, pk] = pickPair(backInfo.fields, backInfo.references);
    const kind = f.list ? 'HasMany' : 'HasOne';
    use.add(`Illuminate\\Database\\Eloquent\\Relations\\${kind}`);
    methods.push(`    public function ${method}(): ${kind}\n    {\n        return $this->${f.list ? 'hasMany' : 'hasOne'}(${f.type}::class, '${fk}', '${pk}');\n    }`);
  }

  const props = scalars.map((f) => ` * @property ${scalarPhp(f)}${f.optional ? '|null' : ''} $${f.name}`);
  const lines = ['<?php', '', 'namespace App\\Models;', ''];
  for (const u of [...use].sort()) lines.push(`use ${u};`);
  lines.push('', '/**', ` * Tabela "${model.name}". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.`, ' *', ...props, ' */', `class ${model.name} extends Model`, '{', `    protected $table = '${model.name}';`);

  if (model.compositeId) {
    lines.push('', `    protected $primaryKey = '${model.compositeId[0]}';`, '', `    protected array $compositeKey = [${model.compositeId.map((c) => `'${c}'`).join(', ')}];`);
  } else if (idField && idField.name !== 'id') {
    lines.push('', `    protected $primaryKey = '${idField.name}';`);
  }
  if (idField && idField.type === 'Int') {
    lines.push('', "    protected $keyType = 'int';");
    if (/autoincrement\(\)/.test(idField.attrs)) lines.push('', '    public $incrementing = true;');
  }
  if (idField && /@default\(cuid\(\)\)/.test(idField.attrs)) lines.push('', "    protected static ?string $idStrategy = 'cuid';");
  if (tenantScoped) lines.push('', '    protected static bool $tenantScoped = true;');
  if (!created && !updated) lines.push('', '    public $timestamps = false;');
  else {
    lines.push('', `    const CREATED_AT = ${created ? "'createdAt'" : 'null'};`, '', `    const UPDATED_AT = ${updated ? "'updatedAt'" : 'null'};`);
  }
  if (casts.length) lines.push('', '    protected $casts = [', ...casts, '    ];');
  if (methods.length) lines.push('', methods.join('\n\n'));
  lines.push('}', '');
  fs.writeFileSync(path.join(outDir, `${model.name}.php`), lines.join('\n'));
}

console.log(JSON.stringify({ models: models.size, tenantScoped: tenantCount, warnings }, null, 1));
