import { DatabaseSync, backup } from 'node:sqlite';
import { cpSync, mkdirSync, existsSync, lstatSync, readdirSync, readFileSync, readlinkSync, renameSync, chmodSync, writeFileSync, rmSync, rmdirSync, unlinkSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';

// One-time migration only. Stop the UI server first; omit --apply to preview.
const { values } = parseArgs({ options: {
  database: { type: 'string' }, source: { type: 'string' }, destination: { type: 'string' },
  'backup-dir': { type: 'string' }, apply: { type: 'boolean', default: false },
} });
if (!values.database || !values.source || !values.destination) throw new Error('Required: --database PATH --source OLD_ROOT --destination NEW_ROOT [--apply]');
const database = resolve(values.database), source = resolve(values.source), destination = resolve(values.destination);
const db = new DatabaseSync(database, { readOnly: !values.apply });
try {
  const projects = db.prepare('SELECT id, workspace_path FROM projects ORDER BY id').all();
  const plan = projects.flatMap(project => {
    const stored = project.workspace_path;
    const path = isAbsolute(stored) ? relative(source, stored) : stored;
    const parts = path.split(sep);
    if (!path || isAbsolute(path) || parts.some(part => !part || part === '.' || part === '..') || parts.length > 2 || (parts.length === 2 && parts[1] !== 'working')) throw new Error(`Unsupported project path: ${stored}`);
    const folder = parts[0], from = resolve(source, path), to = join(destination, folder);
    if (stored === folder) return [];
    return [{ id: Number(project.id), stored, folder, from, to, flatten: from === join(to, 'working') }];
  });
  console.log(JSON.stringify({ plan, unchangedProjects: projects.length - plan.length }, null, 2));
  if (values.apply && plan.length) await migrate(plan);
} finally { db.close(); }

async function migrate(plan) {
  const destinations = new Set();
  for (const entry of plan) {
    if (destinations.has(entry.to)) throw new Error(`Duplicate destination: ${entry.to}`);
    destinations.add(entry.to);
    if (!lstatSync(entry.from).isDirectory() || lstatSync(entry.from).isSymbolicLink()) throw new Error(`Expected a real project directory: ${entry.from}`);
    if (entry.flatten) {
      if (lstatSync(entry.to).isSymbolicLink() || readdirSync(entry.to).some(name => name !== 'working' && name !== '.DS_Store')) throw new Error(`Project parent contains other files or is a symlink: ${entry.to}`);
    } else if (entry.from !== entry.to && existsSync(entry.to)) throw new Error(`Destination already exists: ${entry.to}`);
  }
  const backupDirectory = resolve(values['backup-dir'] || join(dirname(database), 'backups', `workspace-migration-${Date.now()}`));
  if (existsSync(backupDirectory)) throw new Error(`Backup directory already exists: ${backupDirectory}`);
  const completed = [];
  let committed = false;
  db.exec('BEGIN IMMEDIATE');
  try {
    if (db.prepare("SELECT 1 FROM jobs WHERE status IN ('queued', 'running') LIMIT 1").get()) throw new Error('Finish or cancel queued/running executions before migration.');
    if (db.prepare("SELECT 1 FROM assistant_messages WHERE json_extract(metadata, '$.pending') = 1 OR json_extract(metadata, '$.queued') = 1 LIMIT 1").get()) throw new Error('Finish pending conversations before migration.');
    const before = counts(db);
    mkdirSync(backupDirectory, { recursive: true, mode: 0o700 });
    const backupPath = join(backupDirectory, 'webuse.db');
    const reader = new DatabaseSync(database, { readOnly: true });
    try { await backup(reader, backupPath); } finally { reader.close(); }
    chmodSync(backupPath, 0o600);
    // Include Git history, credentials, binary files and symlinks in the private backup.
    for (const entry of plan) {
      entry.manifest = tree(entry.from);
      copyVerified(entry.from, join(backupDirectory, 'projects', String(entry.id)), entry.manifest);
      if (entry.flatten && existsSync(join(entry.to, '.DS_Store'))) {
        const metadata = join(entry.to, '.DS_Store');
        if (!lstatSync(metadata).isFile() || lstatSync(metadata).isSymbolicLink()) throw new Error(`Expected a regular Finder metadata file: ${metadata}`);
        const saved = join(backupDirectory, 'finder-metadata', String(entry.id));
        mkdirSync(dirname(saved), { recursive: true, mode: 0o700 });
        cpSync(metadata, saved, { preserveTimestamps: true });
        if (!readFileSync(metadata).equals(readFileSync(saved))) throw new Error(`Metadata backup failed: ${metadata}`);
        entry.finderMetadata = true;
      }
    }
    writeFileSync(join(backupDirectory, 'migration.json'), JSON.stringify({ database, plan, status: 'prepared', counts: before }, null, 2), { mode: 0o600 });
    for (const entry of plan) {
      if (JSON.stringify(tree(entry.from)) !== JSON.stringify(entry.manifest)) throw new Error(`Project changed during migration: ${entry.from}`);
      if (entry.flatten) {
        entry.temporary = join(dirname(entry.to), `.migrating-${randomUUID()}`);
        renameSync(entry.to, entry.temporary);
        completed.push(entry);
        renameSync(join(entry.temporary, 'working'), entry.to);
      } else if (entry.from !== entry.to) {
        entry.temporary = join(destination, `.migrating-${randomUUID()}`);
        completed.push(entry);
        copyVerified(entry.from, entry.temporary, entry.manifest);
        renameSync(entry.temporary, entry.to);
        entry.copied = true;
      }
      const changed = db.prepare('UPDATE projects SET workspace_path = ? WHERE id = ? AND workspace_path = ?').run(entry.folder, entry.id, entry.stored);
      if (changed.changes !== 1) throw new Error(`Project ${entry.id} changed during migration.`);
      db.prepare("UPDATE jobs SET metadata = json_set(COALESCE(metadata, '{}'), '$.workspacePath', ?) WHERE project_id = ?").run(entry.folder, entry.id);
      for (const state of db.prepare('SELECT a.session_id, a.entries FROM assistant_state a JOIN assistant_sessions s ON s.id = a.session_id WHERE s.project_id = ?').all(entry.id)) {
        const entries = JSON.parse(state.entries);
        for (const item of entries) if (item.type === 'session') item.cwd = entry.folder;
        db.prepare('UPDATE assistant_state SET entries = ? WHERE session_id = ?').run(JSON.stringify(entries), state.session_id);
      }
    }
    if (JSON.stringify(counts(db)) !== JSON.stringify(before)) throw new Error('Record counts changed during migration.');
    if (db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('Foreign key verification failed.');
    db.exec('COMMIT');
    committed = true;
    for (const entry of completed) if (entry.flatten) {
      if (entry.finderMetadata) unlinkSync(join(entry.temporary, '.DS_Store'));
      rmdirSync(entry.temporary);
    }
    writeFileSync(join(backupDirectory, 'migration.json'), JSON.stringify({ database, plan, status: 'committed', counts: before }, null, 2), { mode: 0o600 });
    console.log(JSON.stringify({ migrated: plan.length, backupPath, counts: before }, null, 2));
  } catch (error) {
    if (!committed) {
      db.exec('ROLLBACK');
      for (const entry of completed.reverse()) {
        if (entry.flatten) {
          if (existsSync(entry.to)) renameSync(entry.to, join(entry.temporary, 'working'));
          renameSync(entry.temporary, entry.to);
        } else {
          if (entry.copied) rmSync(entry.to, { recursive: true });
          if (existsSync(entry.temporary)) rmSync(entry.temporary, { recursive: true });
        }
      }
    }
    throw error;
  }
}
function copyVerified(from, to, manifest) {
  mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
  cpSync(from, to, { recursive: true, dereference: false, verbatimSymlinks: true, preserveTimestamps: true, force: false, errorOnExist: true });
  if (JSON.stringify(tree(to)) !== JSON.stringify(manifest) || JSON.stringify(tree(from)) !== JSON.stringify(manifest)) throw new Error(`Project changed or verification failed: ${from}`);
}
function counts(db) {
  return Object.fromEntries(['projects', 'assistant_sessions', 'assistant_messages', 'assistant_state', 'jobs', 'logs', 'data_items'].map(table => [table, db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n]));
}
function tree(root) {
  const result = [];
  function visit(path) {
    const full = join(root, path), stat = lstatSync(full), mode = stat.mode & 0o777;
    if (stat.isSymbolicLink()) result.push({ path, kind: 'link', target: readlinkSync(full), mode });
    else if (stat.isDirectory()) {
      result.push({ path, kind: 'directory', mode });
      for (const name of readdirSync(full).sort()) visit(path ? `${path}/${name}` : name);
    } else if (stat.isFile()) result.push({ path, kind: 'file', hash: createHash('sha256').update(readFileSync(full)).digest('hex'), mode });
    else throw new Error(`Unsupported filesystem entry: ${full}`);
  }
  visit(''); return result;
}
