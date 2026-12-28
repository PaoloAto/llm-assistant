import { DatabaseSync } from 'node:sqlite'
import { existsSync, lstatSync, mkdirSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'

export const version = 6
export const initial = `
CREATE TABLE settings (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 provider TEXT NOT NULL CHECK(provider='mock'),
 enterToSend INTEGER NOT NULL CHECK(enterToSend IN (0,1)),
 createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
) STRICT;
CREATE TABLE conversations (
 id TEXT PRIMARY KEY, requestId TEXT UNIQUE NOT NULL,
 title TEXT NOT NULL, provider TEXT NOT NULL CHECK(provider='mock'),
 status TEXT NOT NULL, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
) STRICT;
CREATE INDEX recent ON conversations(updatedAt DESC,id);
CREATE TABLE turns (
 id TEXT PRIMARY KEY, requestId TEXT NOT NULL UNIQUE,
 provider TEXT NOT NULL CHECK(provider='mock'),
 conversationId TEXT NOT NULL REFERENCES conversations(id),
 status TEXT NOT NULL, startedAt TEXT NOT NULL, endedAt TEXT, reason TEXT,
 UNIQUE(id,conversationId)
) STRICT;
CREATE UNIQUE INDEX active ON turns(conversationId) WHERE status='running';
CREATE INDEX attempts ON turns(conversationId,startedAt);
CREATE TABLE messages (
 id TEXT PRIMARY KEY, conversationId TEXT NOT NULL, turnId TEXT NOT NULL,
 role TEXT NOT NULL CHECK(role IN ('user','assistant')), content TEXT NOT NULL,
 sequence INTEGER NOT NULL CHECK(sequence>0), state TEXT NOT NULL, createdAt TEXT NOT NULL,
 FOREIGN KEY(turnId,conversationId) REFERENCES turns(id,conversationId),
 UNIQUE(turnId,role), UNIQUE(conversationId,sequence)
) STRICT;
PRAGMA user_version=1;
`

export const personalize = `
ALTER TABLE settings ADD COLUMN theme TEXT NOT NULL DEFAULT 'dark' CHECK(theme IN ('dark','light','system'));
ALTER TABLE settings ADD COLUMN reducedMotion INTEGER NOT NULL DEFAULT 0 CHECK(reducedMotion IN (0,1));
ALTER TABLE settings ADD COLUMN sidebarCollapsed INTEGER NOT NULL DEFAULT 0 CHECK(sidebarCollapsed IN (0,1));
PRAGMA user_version=2;
`

export const projects = `
CREATE TABLE projects (
 id TEXT PRIMARY KEY, path TEXT NOT NULL, identity TEXT NOT NULL UNIQUE,
 metadata TEXT NOT NULL, favorite INTEGER NOT NULL CHECK(favorite IN (0,1)),
 archived INTEGER NOT NULL CHECK(archived IN (0,1)),
 createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, lastOpenedAt TEXT
) STRICT;
ALTER TABLE conversations ADD COLUMN projectId TEXT REFERENCES projects(id) ON DELETE SET NULL;
CREATE INDEX projectHistory ON conversations(projectId,updatedAt DESC);
ALTER TABLE settings ADD COLUMN activeProjectId TEXT REFERENCES projects(id) ON DELETE SET NULL;
ALTER TABLE settings ADD COLUMN revision INTEGER NOT NULL DEFAULT 0 CHECK(revision>=0);
PRAGMA user_version=3;
`

export const vault = `CREATE TABLE vault(singleton INTEGER PRIMARY KEY CHECK(singleton=1), registration TEXT NOT NULL) STRICT;
CREATE TABLE managed_notes(folder TEXT NOT NULL,name TEXT NOT NULL,PRIMARY KEY(folder,name)) STRICT;
PRAGMA user_version=4;`

export const skills = `
CREATE TABLE recipes(id TEXT PRIMARY KEY,builtin INTEGER NOT NULL CHECK(builtin IN (0,1)),favorite INTEGER NOT NULL DEFAULT 0 CHECK(favorite IN (0,1)),archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1))) STRICT;
CREATE TABLE editions(id TEXT NOT NULL REFERENCES recipes(id), version INTEGER NOT NULL CHECK(version>0), spec TEXT NOT NULL, PRIMARY KEY(id,version)) STRICT;
CREATE TABLE rehearsals(runId TEXT PRIMARY KEY,requestId TEXT UNIQUE NOT NULL,id TEXT NOT NULL,version INTEGER NOT NULL,summary TEXT NOT NULL,FOREIGN KEY(id,version) REFERENCES editions(id,version)) STRICT;
PRAGMA user_version=5;`

export const workSchema = `
CREATE TABLE work(
 id TEXT PRIMARY KEY, scope TEXT NOT NULL, milestone TEXT, doc TEXT NOT NULL, UNIQUE(scope,id),
 FOREIGN KEY(scope,milestone) REFERENCES work(scope,id)
) STRICT;
CREATE INDEX membership ON work(scope,milestone);
CREATE TABLE edges(
 scope TEXT NOT NULL, item TEXT NOT NULL, blocker TEXT NOT NULL CHECK(item<>blocker), PRIMARY KEY(scope,item,blocker),
 FOREIGN KEY(scope,item) REFERENCES work(scope,id), FOREIGN KEY(scope,blocker) REFERENCES work(scope,id)
) STRICT;
CREATE TABLE activity(
 seq INTEGER PRIMARY KEY, scope TEXT NOT NULL, item TEXT NOT NULL, request TEXT UNIQUE NOT NULL,
 at TEXT NOT NULL, label TEXT NOT NULL, proof TEXT, decision TEXT,
 FOREIGN KEY(scope,item) REFERENCES work(scope,id)
) STRICT;
CREATE INDEX timeline ON activity(scope,seq);
CREATE INDEX item_events ON activity(scope,item,seq);
PRAGMA user_version=6;`
function definition(db: DatabaseSync) {
  return JSON.stringify(
    db.prepare('SELECT type,name,sql FROM sqlite_schema WHERE sql IS NOT NULL ORDER BY name').all(),
  )
}
export function migrate(db: DatabaseSync) {
  const current = db.prepare('PRAGMA user_version').get()?.user_version
  if (current === 0 && definition(db) === '[]') {
    db.exec(initial)
    const now = new Date().toISOString()
    db.prepare("INSERT INTO settings VALUES(1,'mock',1,?,?)").run(now, now)
  } else if (
    current !== 1 &&
    current !== 2 &&
    current !== 3 &&
    current !== 4 &&
    current !== 5 &&
    current !== version
  )
    throw Error('Unsupported storage')
  const reference = new DatabaseSync(':memory:')
  try {
    reference.exec(initial)
    // Store owns the transaction through full row and history validation.
    if (current === 0 || current === 1) {
      if (definition(db) !== definition(reference)) throw Error('Invalid legacy storage')
      db.exec(personalize)
    }
    reference.exec(personalize)
    if (current === 0 || current === 1 || current === 2) {
      if (definition(db) !== definition(reference)) throw Error('Invalid legacy storage')
      db.exec(projects)
    }
    reference.exec(projects)
    if (current !== 4 && current !== 5 && current !== version) {
      if (definition(db) !== definition(reference)) throw Error('Invalid legacy storage')
      db.exec(vault)
    }
    reference.exec(vault)
    if (current !== 5 && current !== version) {
      if (definition(db) !== definition(reference)) throw Error('Invalid legacy storage')
      db.exec(skills)
    }
    reference.exec(skills)
    if (current !== version) {
      if (definition(db) !== definition(reference)) throw Error('Invalid legacy storage')
      db.exec(workSchema)
    }
    reference.exec(workSchema)
    if (
      definition(db) !== definition(reference) ||
      db.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok' ||
      db.prepare('PRAGMA foreign_key_check').get()
    )
      throw Error('Invalid storage')
  } finally {
    reference.close()
  }
  return current !== version
}

function inside(parent: string, child: string) {
  const path = relative(parent, child)
  return path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path)
}

// The caller supplies the base only in isolated tests. Never accept a filename from the browser.
export function storage(
  base = process.platform === 'win32'
    ? process.env.LOCALAPPDATA
    : process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'),
) {
  if (!base || !isAbsolute(base) || base.startsWith('\\\\')) throw Error('Invalid data root')
  const dir = resolve(base, 'JARVIS')
  const repo = realpathSync(process.cwd())
  if (inside(repo, dir)) throw Error('Storage inside checkout')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (lstatSync(dir).isSymbolicLink() || inside(repo, realpathSync(dir))) throw Error('Unsafe directory')
  const file = join(dir, 'application.sqlite')
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    const info = lstatSync(file + suffix, { throwIfNoEntry: false })
    if (info && (!info.isFile() || info.nlink !== 1)) throw Error('Unsafe database')
  }
  if (existsSync(file) && lstatSync(file).size === 0) throw Error('Empty database file')
  return file
}
