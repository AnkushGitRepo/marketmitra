#!/usr/bin/env node
// One-off cleanup for #677: merges holdings held twice for one user and symbol, then creates the unique index that stops
// it happening again. Needs MONGODB_URI and MONGODB_DB in the environment; it reads no .env file.
//
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/dedupe-holdings.mjs                          dry run: counts only, writes nothing
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/dedupe-holdings.mjs --apply                  back up, merge, verify, create the index
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/dedupe-holdings.mjs --apply --identical=sum|keep-one      what to do with rows that are exactly alike
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/dedupe-holdings.mjs --restore=FILE [--apply] put the rows back (dry run without --apply)
//
// Prints counts and record ids only: never a user id, a symbol or an amount. The backup file does hold them.
// Runbook: docs/runbooks/677-duplicate-holdings.md

import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { BSON, MongoClient, ObjectId } from 'mongodb';

// The app's TypeScript imports without extensions and through `@/`, which Node does not resolve by itself.
const SRC = new URL('../src/', import.meta.url);
registerHooks({
  resolve(specifier, context, nextResolve) {
    const alias = specifier.startsWith('@/');
    const ours = alias || (specifier.startsWith('.') && context.parentURL?.startsWith(SRC.href));
    if (!ours) return nextResolve(specifier, context);
    const target = alias ? new URL(specifier.slice(2), SRC).href : specifier;
    return nextResolve(target.endsWith('.ts') ? target : `${target}.ts`, context);
  },
});
const { duplicateGroups, isIdentical, planGroup, symbolKey } = await import('../src/lib/portfolio/dedupeHoldings.ts');

const INDEX = 'user_symbol_unique';
const COLLECTIONS = ['holdings', 'holdingLots', 'holdingPurchaseDates'];
const DOUBLE_SUBMIT_MS = 10 * 60 * 1000;
const SAMPLES = 10;

class Refused extends Error {}

const say = (line) => process.stdout.write(`${line}\n`);

const sortKeys = (v) =>
  Array.isArray(v) ? v.map(sortKeys) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])])) : v;
/** A state as one comparable string, whatever order its documents and keys come in. */
const fingerprint = (state) =>
  JSON.stringify(COLLECTIONS.map((name) => (state[name] ?? []).map((d) => JSON.stringify(sortKeys(BSON.EJSON.serialize(d)))).sort()));

/** Everything stored for one group of holding ids, plus any other row of the same user and symbol. */
async function readState(db, { userId, symbols, ids }, session) {
  const holdingIds = ids.map((id) => id.toString());
  const holdings = await db.collection('holdings').find({ userId, $or: [{ _id: { $in: ids } }, { symbol: { $in: symbols } }] }, { session }).toArray();
  const related = (name) => db.collection(name).find({ userId, holdingId: { $in: holdingIds } }, { session }).toArray();
  return { holdings, holdingLots: await related('holdingLots'), holdingPurchaseDates: await related('holdingPurchaseDates') };
}

/** Puts `replacement` where `expected` is, in one transaction. Nothing is written when the data is not as expected. */
async function swap(client, db, scope, expected, replacement) {
  const session = client.startSession();
  try {
    return await session.withTransaction(
      async () => {
        const current = fingerprint(await readState(db, scope, session));
        if (current === fingerprint(replacement)) return 'already';
        if (current !== fingerprint(expected)) return 'changed';
        const holdingIds = scope.ids.map((id) => id.toString());
        await db.collection('holdings').deleteMany({ userId: scope.userId, _id: { $in: scope.ids } }, { session });
        await db.collection('holdingLots').deleteMany({ userId: scope.userId, holdingId: { $in: holdingIds } }, { session });
        await db.collection('holdingPurchaseDates').deleteMany({ userId: scope.userId, holdingId: { $in: holdingIds } }, { session });
        for (const name of COLLECTIONS) {
          if (replacement[name].length > 0) await db.collection(name).insertMany(replacement[name].map((d) => ({ ...d })), { session });
        }
        if (fingerprint(await readState(db, scope, session)) !== fingerprint(replacement)) throw new Error('verification failed');
        return 'done';
      },
      { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } }
    );
  } finally {
    await session.endSession();
  }
}

/** Every holding with its lots and purchase date, in the shape the planner takes. */
async function loadRows(db) {
  const byHolding = async (name) => new Map((await db.collection(name).find({}).toArray()).map((d) => [`${d.userId}\n${d.holdingId}`, d]));
  const lots = await byHolding('holdingLots');
  const dates = await byHolding('holdingPurchaseDates');
  return (await db.collection('holdings').find({}).toArray()).map((doc) => {
    const id = doc._id.toString();
    return {
      id,
      doc,
      userId: doc.userId,
      symbol: doc.symbol,
      quantity: doc.quantity,
      avgPrice: doc.avgPrice,
      createdAt: doc.createdAt,
      lots: lots.get(`${doc.userId}\n${id}`)?.lots ?? [],
      purchaseDate: dates.get(`${doc.userId}\n${id}`)?.purchaseDate ?? null,
    };
  });
}

/** The documents a merged group becomes. */
function mergedState(group, plan, before, now) {
  const keeper = group[0].doc;
  const own = { userId: keeper.userId, holdingId: keeper._id.toString() };
  const idFor = (name) => before[name].find((d) => d.holdingId === own.holdingId)?._id ?? new ObjectId();
  return {
    holdings: [{ ...keeper, symbol: plan.symbol, quantity: plan.quantity, avgPrice: plan.avgPrice, updatedAt: now }],
    holdingLots: plan.lots.length > 0 ? [{ _id: idFor('holdingLots'), ...own, lots: plan.lots, updatedAt: now }] : [],
    holdingPurchaseDates: plan.purchaseDate ? [{ _id: idFor('holdingPurchaseDates'), ...own, purchaseDate: plan.purchaseDate, updatedAt: now }] : [],
  };
}

const scopeOf = (group) => ({
  userId: group[0].userId,
  symbols: [...new Set([...group.map((r) => r.symbol), symbolKey(group[0].symbol)])],
  ids: group.map((r) => r.doc._id),
});

async function report(db, rows, planned) {
  const groups = planned.map((p) => p.group);
  const identical = groups.filter(isIdentical);
  const close = identical.filter((g) => g.at(-1).createdAt - g[0].createdAt <= DOUBLE_SUBMIT_MS);
  const skipped = planned.filter((p) => p.plan.kind === 'skip');
  let repeatedAlerts = 0;
  for (const group of groups) {
    const alerts = await db.collection('alerts').find({ userId: group[0].userId, symbol: symbolKey(group[0].symbol), source: 'auto_guardrail' }).toArray();
    repeatedAlerts += alerts.length - new Set(alerts.map((a) => a.type)).size;
  }
  const indexed = (await db.collection('holdings').indexes()).some((i) => i.name === INDEX);

  say(`holdings: ${rows.length}`);
  say(`symbols held more than once: ${groups.length}, extra rows: ${groups.reduce((n, g) => n + g.length - 1, 0)}`);
  say(`  rows exactly alike: ${identical.length} (of which created within 10 minutes of each other: ${close.length})`);
  say(`  with saved lots or a purchase date: ${groups.filter((g) => g.some((r) => r.lots.length > 0 || r.purchaseDate)).length}`);
  for (const reason of ['identical_rows', 'bad_amounts', 'lots_unclear']) {
    say(`  left as they are, ${reason}: ${skipped.filter((p) => p.plan.reason === reason).length}`);
  }
  say(`repeated default alerts on those symbols (not changed): ${repeatedAlerts}`);
  say(`symbols not stored in capitals: ${rows.filter((r) => r.symbol !== symbolKey(r.symbol)).length}`);
  say(`unique index ${INDEX}: ${indexed ? 'present' : 'absent'}`);
  for (const { group, plan } of planned.slice(0, SAMPLES)) {
    const action = plan.kind === 'merge' ? `keep ${plan.keeperId}, remove ${plan.removeIds.join(' ')}` : `left (${plan.reason}): ${group.map((r) => r.id).join(' ')}`;
    say(`  ${action}`);
  }
}

function writeBackup(dir, groups) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, `677-holdings-${new Date().toISOString().replace(/[:.]/g, '')}.json`);
  const file = openSync(path, 'wx', 0o600);
  try {
    writeFileSync(file, BSON.EJSON.stringify({ script: '677', groups }, { relaxed: false }));
    fsyncSync(file);
  } finally {
    closeSync(file);
  }
  if (readBackup(path).length !== groups.length) throw new Refused(`the backup ${path} did not read back whole`);
  return path;
}

function readBackup(path) {
  const data = BSON.EJSON.parse(readFileSync(path, 'utf8'));
  if (data.script !== '677') throw new Refused(`${path} is not a backup made by this script`);
  return data.groups;
}

async function createIndex(db) {
  const repeated = await db
    .collection('holdings')
    .aggregate([{ $group: { _id: { userId: '$userId', symbol: '$symbol' }, rows: { $sum: 1 } } }, { $match: { rows: { $gt: 1 } } }], { allowDiskUse: true })
    .toArray();
  if (repeated.length > 0) {
    say(`unique index NOT created: ${repeated.length} symbols are still held more than once`);
    process.exitCode = 1;
    return;
  }
  await db.collection('holdings').createIndex({ userId: 1, symbol: 1 }, { name: INDEX, unique: true });
  say(`unique index ${INDEX}: in place`);
}

async function dedupe(client, db, { apply, identical, backupDir }) {
  const rows = await loadRows(db);
  const planned = duplicateGroups(rows).map((group) => ({ group, plan: planGroup(group, identical) }));
  await report(db, rows, planned);
  if (!apply) return say('dry run: nothing was changed');
  if (planned.some((p) => p.plan.reason === 'identical_rows')) {
    throw new Refused('some rows are exactly alike. Choose --identical=sum (two purchases) or --identical=keep-one (added twice by mistake)');
  }

  const now = new Date();
  const changes = [];
  for (const { group, plan } of planned.filter((p) => p.plan.kind === 'merge')) {
    const scope = scopeOf(group);
    const before = await readState(db, scope);
    changes.push({ scope, before, after: mergedState(group, plan, before, now) });
  }
  if (changes.length > 0) {
    say(`backup written: ${writeBackup(backupDir, changes)}`);
    const results = [];
    for (const change of changes) results.push(await swap(client, db, change.scope, change.before, change.after));
    const count = (r) => results.filter((x) => x === r).length;
    say(`merged: ${count('done')}, changed while running and left (run again): ${count('changed')}`);
  }
  const left = duplicateGroups(await loadRows(db)).length;
  say(`symbols still held more than once: ${left}`);
  await createIndex(db);
}

async function restore(client, db, path, apply) {
  const groups = readBackup(path);
  const states = [];
  for (const group of groups) {
    const current = fingerprint(await readState(db, group.scope));
    states.push(current === fingerprint(group.after) ? 'ready' : current === fingerprint(group.before) ? 'already' : 'changed');
  }
  const count = (s) => states.filter((x) => x === s).length;
  say(`groups in backup: ${groups.length}, can be restored: ${count('ready')}, already as before: ${count('already')}, changed since (left): ${count('changed')}`);
  if (!apply) return say('dry run: nothing was changed');
  if (count('ready') === 0) return say('restored: 0');
  // The old rows repeat a symbol, which the index forbids.
  if ((await db.collection('holdings').indexes()).some((i) => i.name === INDEX)) {
    await db.collection('holdings').dropIndex(INDEX);
    say(`unique index ${INDEX}: dropped`);
  }
  let restored = 0;
  for (const [i, group] of groups.entries()) {
    if (states[i] === 'ready' && (await swap(client, db, group.scope, group.after, group.before)) === 'done') restored++;
  }
  say(`restored: ${restored}`);
}

async function main() {
  const { values } = parseArgs({
    options: { apply: { type: 'boolean', default: false }, identical: { type: 'string' }, restore: { type: 'string' }, 'backup-dir': { type: 'string' } },
  });
  if (values.identical && !['sum', 'keep-one'].includes(values.identical)) throw new Refused('--identical is sum or keep-one');
  for (const name of ['MONGODB_URI', 'MONGODB_DB']) if (!process.env[name]) throw new Refused(`${name} is not set`);

  const client = new MongoClient(process.env.MONGODB_URI);
  try {
    const db = client.db(process.env.MONGODB_DB);
    const hello = await db.admin().command({ hello: 1 });
    say(`database: ${process.env.MONGODB_DB} on ${client.options.srvHost ?? client.options.hosts.join(',')}  mode: ${values.apply ? 'APPLY' : 'dry run'}`);
    // Counting nothing in a wrongly named database would look like a clean one.
    if (!(await db.listCollections({ name: 'holdings' }).hasNext())) throw new Refused('this database has no holdings collection');
    if (values.apply && !hello.setName && hello.msg !== 'isdbgrid') throw new Refused('this server has no transactions (not a replica set)');
    if (values.restore) await restore(client, db, values.restore, values.apply);
    else await dedupe(client, db, { apply: values.apply, identical: values.identical, backupDir: values['backup-dir'] ?? join(homedir(), 'marketmitra-backups') });
  } finally {
    await client.close();
  }
}

try {
  await main();
} catch (error) {
  if (!(error instanceof Refused)) throw error;
  process.stderr.write(`REFUSED, nothing was changed: ${error.message}\n`);
  process.exitCode = 1;
}
