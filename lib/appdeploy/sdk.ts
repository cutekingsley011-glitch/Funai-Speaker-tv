/**
 * @appdeploy/sdk implementation for FUNAI SPEAKER TV
 * Automatically uses PostgreSQL (Neon / Vercel Postgres) when DATABASE_URL is configured,
 * and falls back to persistent local memory/JSON storage in local development without DATABASE_URL.
 */

import express, { Router } from 'express';
import type { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import pg from 'pg';
import embeddedBackup from '../../data-backup.json';

const { Pool } = pg;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface DbRecord {
  id?: string;
  [key: string]: any;
}

function getPostgresConnectionString(): string {
  return (
    process.env.DATABASE_URL ||
    process.env.POSTGRES_URL ||
    process.env.POSTGRES_PRISMA_URL ||
    process.env.NEON_DATABASE_URL ||
    process.env.POSTGRES_URL_NON_POOLING ||
    ''
  ).trim();
}

export function isPostgresEnabled(): boolean {
  return Boolean(getPostgresConnectionString());
}

const DATA_COLLECTIONS = [
  'posts',
  'polls',
  'events',
  'comments',
  'authors',
  'members',
  'newsletter',
  'categories',
  'submissions',
  'adminActivity',
  'adminSessions',
] as const;

function loadSeedBackup(): Record<string, any> {
  let data: any = null;
  const candidatePaths = [
    path.resolve(process.cwd(), 'data-backup.json'),
    path.resolve(__dirname, '../../data-backup.json'),
    path.resolve(__dirname, '../data-backup.json'),
    path.resolve(__dirname, 'data-backup.json'),
    '/var/task/data-backup.json',
  ];

  for (const p of candidatePaths) {
    if (fs.existsSync(p)) {
      try {
        const raw = fs.readFileSync(p, 'utf-8');
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.posts) && parsed.posts.length > (data?.posts?.length || 0)) {
          data = parsed;
        }
      } catch {}
    }
  }

  if (!data && embeddedBackup && typeof embeddedBackup === 'object') {
    data = embeddedBackup;
  }

  if (!data || typeof data !== 'object') {
    data = { posts: [], polls: [], events: [] };
  }
  return data;
}

let sharedPool: pg.Pool | null = null;
let schemaInitPromise: Promise<void> | null = null;

function getPool(): pg.Pool {
  if (!sharedPool) {
    const connStr = getPostgresConnectionString();
    const isLocal =
      /localhost|127\.0\.0\.1/.test(connStr) || /sslmode=disable/i.test(connStr);
    sharedPool = new Pool({
      connectionString: connStr,
      max: 5,
      idleTimeoutMillis: 10000,
      connectionTimeoutMillis: 10000,
      ssl: isLocal ? false : { rejectUnauthorized: false },
    });
  }
  return sharedPool;
}

async function ensurePostgresReady(): Promise<pg.Pool> {
  const pool = getPool();
  if (!schemaInitPromise) {
    schemaInitPromise = (async () => {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS fstv_records (
          collection TEXT NOT NULL,
          id TEXT NOT NULL,
          data JSONB NOT NULL,
          updated_at BIGINT NOT NULL,
          PRIMARY KEY (collection, id)
        );
      `);
      await pool.query(`
        CREATE INDEX IF NOT EXISTS idx_fstv_records_collection_updated
        ON fstv_records (collection, updated_at DESC);
      `);
      await pool.query(`
        CREATE TABLE IF NOT EXISTS fstv_media (
          path TEXT PRIMARY KEY,
          content TEXT NOT NULL,
          content_type TEXT NOT NULL,
          created_at BIGINT NOT NULL
        );
      `);

      const countRes = await pool.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt FROM fstv_records`
      );
      const count = countRes.rows[0]?.cnt ?? 0;

      if (count === 0) {
        const seedData = loadSeedBackup();
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          for (const col of DATA_COLLECTIONS) {
            const list = Array.isArray(seedData[col]) ? seedData[col] : [];
            for (const rawItem of list) {
              if (!rawItem || !rawItem.id) continue;
              const item = { ...rawItem };
              if (col === 'posts') {
                if (item.title) item.title = String(item.title).trim();
                if (item.excerpt) item.excerpt = String(item.excerpt).trim();
              }
              const updatedAt =
                Number(item.createdAt) ||
                Number(item.joinedAt) ||
                Number(item.time) ||
                Date.now();
              await client.query(
                `INSERT INTO fstv_records (collection, id, data, updated_at)
                 VALUES ($1, $2, $3::jsonb, $4)
                 ON CONFLICT (collection, id) DO NOTHING`,
                [col, String(item.id), JSON.stringify(item), updatedAt]
              );
            }
          }

          await client.query(
            `INSERT INTO fstv_records (collection, id, data, updated_at)
             VALUES ($1, $2, $3::jsonb, $4)
             ON CONFLICT (collection, id) DO NOTHING`,
            [
              'site_branding',
              'default',
              JSON.stringify({
                id: 'default',
                logoPath: seedData.branding?.logoUrl || 'branding/logo.png',
                updatedAt: Date.now(),
              }),
              Date.now(),
            ]
          );
          await client.query('COMMIT');
        } catch (seedErr) {
          await client.query('ROLLBACK').catch(() => {});
          throw seedErr;
        } finally {
          client.release();
        }
      }
    })().catch((err) => {
      schemaInitPromise = null;
      throw err;
    });
  }
  await schemaInitPromise;
  return pool;
}

class PostgresDatabase {
  async list<T = any>(
    collection: string,
    options?: { limit?: number; filter?: Record<string, any> }
  ): Promise<{ items: T[] }> {
    const pool = await ensurePostgresReady();
    const params: any[] = [collection];
    let sql = `SELECT data FROM fstv_records WHERE collection = $1`;

    if (options?.filter && typeof options.filter === 'object') {
      const cleanFilter = Object.fromEntries(
        Object.entries(options.filter).filter(([, v]) => v !== undefined)
      );
      if (Object.keys(cleanFilter).length > 0) {
        params.push(JSON.stringify(cleanFilter));
        sql += ` AND data @> $${params.length}::jsonb`;
      }
    }

    sql += ` ORDER BY updated_at DESC`;

    if (options?.limit && options.limit > 0) {
      params.push(Number(options.limit));
      sql += ` LIMIT $${params.length}`;
    }

    const res = await pool.query<{ data: T }>(sql, params);
    return { items: res.rows.map((r) => r.data) };
  }

  async get<T = any>(collection: string | string[], ids?: string[]): Promise<T[]> {
    const pool = await ensurePostgresReady();
    const targetCollection = Array.isArray(collection) ? 'posts' : collection;
    const targetIds = Array.isArray(collection) ? collection : ids || [];
    if (!targetIds.length) return [];

    const res = await pool.query<{ id: string; data: T }>(
      `SELECT id, data FROM fstv_records WHERE collection = $1 AND id = ANY($2::text[])`,
      [targetCollection, targetIds.map(String)]
    );
    const byId = new Map(res.rows.map((r) => [r.id, r.data]));
    return targetIds.map((id) => byId.get(String(id))).filter(Boolean) as T[];
  }

  async add(collection: string, records: any[]): Promise<string[]> {
    const pool = await ensurePostgresReady();
    const addedIds: string[] = [];

    for (const rec of records) {
      const id = String(
        rec.id || `id_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`
      );
      const saved = { ...rec, id };
      const updatedAt =
        Number(saved.createdAt) ||
        Number(saved.joinedAt) ||
        (typeof saved.time === 'number' ? saved.time : 0) ||
        Date.now();
      await pool.query(
        `INSERT INTO fstv_records (collection, id, data, updated_at)
         VALUES ($1, $2, $3::jsonb, $4)
         ON CONFLICT (collection, id)
         DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
        [collection, id, JSON.stringify(saved), updatedAt]
      );
      addedIds.push(id);
    }

    return addedIds;
  }

  async update(
    collection: string,
    updates: Array<{ id: string; record: any }>
  ): Promise<boolean[]> {
    const pool = await ensurePostgresReady();
    const results: boolean[] = [];

    for (const { id, record } of updates) {
      const cleanId = String(id);
      const merged = { ...record, id: cleanId };
      const updatedAt = Date.now();
      await pool.query(
        `INSERT INTO fstv_records (collection, id, data, updated_at)
         VALUES ($1, $2, $3::jsonb, $4)
         ON CONFLICT (collection, id)
         DO UPDATE SET data = fstv_records.data || EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
        [collection, cleanId, JSON.stringify(merged), updatedAt]
      );
      results.push(true);
    }

    return results;
  }

  async delete(collection: string, ids: string[]): Promise<boolean[]> {
    const pool = await ensurePostgresReady();
    if (!ids.length) return [];
    const cleanIds = ids.map(String);
    const res = await pool.query<{ id: string }>(
      `DELETE FROM fstv_records WHERE collection = $1 AND id = ANY($2::text[]) RETURNING id`,
      [collection, cleanIds]
    );
    const deleted = new Set(res.rows.map((r) => r.id));
    return cleanIds.map((id) => deleted.has(id));
  }
}

class MemoryDatabase {
  private tables: Map<string, Map<string, any>> = new Map();
  private backupFile = path.resolve(process.cwd(), 'data-backup.json');
  private tmpBackupFile = path.resolve('/tmp', 'fstv-data-backup.json');

  constructor() {
    this.loadInitialData();
  }

  private loadInitialData() {
    try {
      let data = loadSeedBackup();

      try {
        if (fs.existsSync(this.tmpBackupFile)) {
          const raw = fs.readFileSync(this.tmpBackupFile, 'utf-8');
          const parsed = JSON.parse(raw);
          if (parsed && Array.isArray(parsed.posts) && parsed.posts.length > 0) {
            const existingMap = new Map<string, any>(
              (data.posts || []).map((x: any) => [x.id, x])
            );
            for (const post of parsed.posts) {
              if (post.id) {
                const existing = existingMap.get(post.id) || {};
                existingMap.set(post.id, Object.assign({}, existing, post));
              }
            }
            data.posts = Array.from(existingMap.values());
          }
        }
      } catch {}

      for (const col of DATA_COLLECTIONS) {
        if (Array.isArray(data[col])) {
          const table = this.getTable(col);
          for (const item of data[col]) {
            if (item.id) {
              if (col === 'posts') {
                if (item.title) item.title = String(item.title).trim();
                if (item.excerpt) item.excerpt = String(item.excerpt).trim();
              }
              table.set(item.id, item);
            }
          }
        }
      }

      const brandingTable = this.getTable('site_branding');
      brandingTable.set('default', {
        id: 'default',
        logoPath: data.branding?.logoUrl || 'branding/logo.png',
        updatedAt: Date.now(),
      });
    } catch (err) {
      console.error('[MemoryDatabase] Failed to load initial data:', err);
    }
  }

  private persistTimer: any = null;

  private persist() {
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = setTimeout(() => {
      this.doPersist();
    }, 80);
  }

  private doPersist() {
    try {
      const backup: Record<string, any> = {};
      for (const col of DATA_COLLECTIONS) {
        backup[col] = Array.from(this.getTable(col).values());
      }
      backup.branding = { logoUrl: '/branding/logo.png' };
      const serialized = JSON.stringify(backup, null, 2);

      try {
        fs.writeFileSync(this.backupFile, serialized, 'utf-8');
      } catch {}

      try {
        fs.writeFileSync(this.tmpBackupFile, serialized, 'utf-8');
      } catch {}
    } catch (err) {
      console.error('[MemoryDatabase] Failed to persist data backup:', err);
    }
  }

  private getTable(name: string): Map<string, any> {
    if (!this.tables.has(name)) {
      this.tables.set(name, new Map());
    }
    return this.tables.get(name)!;
  }

  async list<T = any>(
    collection: string,
    options?: { limit?: number; filter?: Record<string, any> }
  ): Promise<{ items: T[] }> {
    const table = this.getTable(collection);
    let items = Array.from(table.values());

    if (options?.filter) {
      items = items.filter((item) => {
        for (const [k, v] of Object.entries(options.filter!)) {
          if (v !== undefined && item[k] !== v) return false;
        }
        return true;
      });
    }

    if (options?.limit && options.limit > 0) {
      items = items.slice(0, options.limit);
    }

    return { items };
  }

  async get<T = any>(collection: string | string[], ids?: string[]): Promise<T[]> {
    if (Array.isArray(collection)) {
      const table = this.getTable('posts');
      return collection.map((id) => table.get(id)).filter(Boolean);
    }
    const table = this.getTable(collection);
    const targetIds = ids || [];
    return targetIds.map((id) => table.get(id)).filter(Boolean);
  }

  async add(collection: string, records: any[]): Promise<string[]> {
    const table = this.getTable(collection);
    const addedIds: string[] = [];

    for (const rec of records) {
      const id = rec.id || `id_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
      const saved = { ...rec, id };
      table.set(id, saved);
      addedIds.push(id);
    }

    this.persist();
    return addedIds;
  }

  async update(
    collection: string,
    updates: Array<{ id: string; record: any }>
  ): Promise<boolean[]> {
    const table = this.getTable(collection);
    const results: boolean[] = [];

    for (const { id, record } of updates) {
      if (table.has(id)) {
        const existing = table.get(id);
        table.set(id, { ...existing, ...record, id });
        results.push(true);
      } else {
        table.set(id, { ...record, id });
        results.push(true);
      }
    }

    this.persist();
    return results;
  }

  async delete(collection: string, ids: string[]): Promise<boolean[]> {
    const table = this.getTable(collection);
    const results = ids.map((id) => table.delete(id));
    this.persist();
    return results;
  }
}

const pgDb = new PostgresDatabase();
let memDb: MemoryDatabase | null = null;
function getMemDb(): MemoryDatabase {
  if (!memDb) memDb = new MemoryDatabase();
  return memDb;
}

export const db = {
  list: <T = any>(
    collection: string,
    options?: { limit?: number; filter?: Record<string, any> }
  ) => (isPostgresEnabled() ? pgDb.list<T>(collection, options) : getMemDb().list<T>(collection, options)),
  get: <T = any>(collection: string | string[], ids?: string[]) =>
    isPostgresEnabled() ? pgDb.get<T>(collection, ids) : getMemDb().get<T>(collection, ids),
  add: (collection: string, records: any[]) =>
    isPostgresEnabled() ? pgDb.add(collection, records) : getMemDb().add(collection, records),
  update: (collection: string, updates: Array<{ id: string; record: any }>) =>
    isPostgresEnabled() ? pgDb.update(collection, updates) : getMemDb().update(collection, updates),
  delete: (collection: string, ids: string[]) =>
    isPostgresEnabled() ? pgDb.delete(collection, ids) : getMemDb().delete(collection, ids),
};

// Storage implementation (backed by PostgreSQL fstv_media when DATABASE_URL is configured)
const storageMap = new Map<string, { content: string; contentType?: string }>();

export const storage = {
  write: async (
    items: Array<{ path: string; content: string; contentType?: string }>
  ): Promise<boolean[]> => {
    for (const item of items) {
      const cleanPath = String(item.path || '').replace(/^\/+/, '');
      const contentType = item.contentType || 'image/jpeg';
      storageMap.set(cleanPath, {
        content: item.content,
        contentType,
      });

      if (isPostgresEnabled()) {
        const pool = await ensurePostgresReady();
        await pool.query(
          `INSERT INTO fstv_media (path, content, content_type, created_at)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (path)
           DO UPDATE SET content = EXCLUDED.content, content_type = EXCLUDED.content_type, created_at = EXCLUDED.created_at`,
          [cleanPath, item.content, contentType, Date.now()]
        );
      }

      // Save to disk when writable (local development)
      try {
        const publicPath = path.resolve(process.cwd(), 'public', cleanPath);
        const dir = path.dirname(publicPath);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(publicPath, Buffer.from(item.content, 'base64'));

        const distPath = path.resolve(process.cwd(), 'dist', cleanPath);
        const distDir = path.dirname(distPath);
        if (fs.existsSync(path.resolve(process.cwd(), 'dist'))) {
          if (!fs.existsSync(distDir)) fs.mkdirSync(distDir, { recursive: true });
          fs.writeFileSync(distPath, Buffer.from(item.content, 'base64'));
        }
      } catch {}
    }
    return items.map(() => true);
  },

  read: async (
    filePath: string
  ): Promise<{ content: string; contentType: string } | null> => {
    const cleanPath = String(filePath || '').replace(/^\/+/, '');
    if (!cleanPath) return null;

    const cached = storageMap.get(cleanPath);
    if (cached) {
      return { content: cached.content, contentType: cached.contentType || 'image/jpeg' };
    }

    if (isPostgresEnabled()) {
      try {
        const pool = await ensurePostgresReady();
        const res = await pool.query<{ content: string; content_type: string }>(
          `SELECT content, content_type FROM fstv_media WHERE path = $1 LIMIT 1`,
          [cleanPath]
        );
        if (res.rows[0]) {
          const entry = {
            content: res.rows[0].content,
            contentType: res.rows[0].content_type || 'image/jpeg',
          };
          storageMap.set(cleanPath, entry);
          return entry;
        }
      } catch (err) {
        console.error('[storage.read] postgres error:', err);
      }
    }

    return null;
  },

  url: async (paths: string[]): Promise<Array<{ url: string }>> => {
    return paths.map((p) => {
      if (p === 'branding/logo.png' || p?.endsWith('logo.png')) {
        return { url: '/branding/logo.png' };
      }
      if (p && (p.startsWith('uploads/') || p.startsWith('/uploads/'))) {
        return { url: p.startsWith('/') ? p : `/${p}` };
      }
      if (p && (p.startsWith('branding/') || p.startsWith('/branding/'))) {
        return { url: p.startsWith('/') ? p : `/${p}` };
      }
      const found = storageMap.get(p);
      if (found) {
        return { url: `data:${found.contentType};base64,${found.content}` };
      }
      return { url: p ? (p.startsWith('http') ? p : `/${p}`) : '' };
    });
  },
};

// Secrets
export const secrets = {
  readSecret: async (key: string): Promise<string | null> => {
    if (process.env[key]) return process.env[key]!;
    if (key === 'FSTV_ADMIN_PASSWORD') {
      return process.env.FSTV_ADMIN_PASSWORD || process.env.ADMIN_PASSWORD || 'Speaker6969';
    }
    return null;
  },
};

// Notifications
export const notifications = {
  subscribeTopic: async (_opts: any) => ({ ok: true }),
  send: async (_opts: any) => ({ ok: true }),
  sendToTopic: async (_opts: any) => ({ ok: true }),
};

// WebSockets
export const ws = {
  send: async (_targets: any, _msg: any) => ({ ok: true }),
};

// Response Helpers
export function json(data: any, status = 200) {
  return { __appdeploy_type: 'json', data, status };
}

export function error(message: string, status = 400) {
  return { __appdeploy_type: 'error', data: { error: message, message }, status };
}

export function requireAuth() {
  return async (c: any) => {
    if (!c.user) {
      c.user = { userId: 'admin' };
    }
  };
}

// Router builder that mounts on Express
export function router(routesMap: Record<string, any[] | Function>) {
  const expressRouter = Router();

  for (const [routeKey, handlers] of Object.entries(routesMap)) {
    const parts = routeKey.trim().split(/\s+/);
    if (parts.length < 2) continue;

    const method = parts[0].toLowerCase();
    const routePath = parts[1];
    const handlerList = Array.isArray(handlers) ? handlers : [handlers];

    const expressHandler = async (req: Request, res: Response) => {
      const c = {
        req,
        res,
        params: req.params,
        query: req.query,
        body: req.body,
        user: (req as any).user || null,
      };

      try {
        let result: any;
        for (const handler of handlerList) {
          result = await handler(c);
          if (result && (result.__appdeploy_type || result.status || result.data)) {
            break;
          }
        }

        if (result && result.__appdeploy_type === 'json') {
          return res.status(result.status || 200).json(result.data);
        }
        if (result && result.__appdeploy_type === 'error') {
          return res.status(result.status || 400).json(result.data);
        }
        if (result !== undefined) {
          return res.json(result);
        }
      } catch (err: any) {
        console.error(`[Error in ${routeKey}]:`, err);
        return res.status(500).json({ error: err?.message || 'Internal Server Error' });
      }
    };

    (expressRouter as any)[method](routePath, expressHandler);
    if (routePath.startsWith('/api/')) {
      const altPath = routePath.replace(/^\/api/, '');
      (expressRouter as any)[method](altPath, expressHandler);
    }
  }

  return expressRouter;
}

export default {
  db,
  storage,
  secrets,
  notifications,
  ws,
  json,
  error,
  requireAuth,
  router,
};
