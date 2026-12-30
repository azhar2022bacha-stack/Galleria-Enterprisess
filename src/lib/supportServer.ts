import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import { dbQuery, isDbConnected } from '@/lib/db';
import { createSellerNotificationServer, removeSupportMessageNotification } from '@/lib/sellerNotificationsServer';
import { emitSupportEvent } from '@/lib/supportEvents';
import type { QueryResultRow } from 'pg';

export type SupportRole = 'seller' | 'admin';

export interface SupportAttachment {
  url: string;
  name: string;
  type: string;
}

export interface SupportMessage {
  id: string;
  role: SupportRole;
  text: string;
  at: string;
  edited?: boolean;
  deleted?: boolean;
  pinned?: boolean;
  hiddenFor?: string[];
  read?: boolean;
  delivered?: boolean;
  attachment?: SupportAttachment;
  reply?: string;
  replyTo?: string;
}

export interface SupportConversation {
  id: string;
  email: string;
  name: string;
  status: 'open' | 'closed';
  presence?: Record<string, number>;
  messages: SupportMessage[];
  pendingRemovals?: { id: string; quoteIds: string[] }[];
  updatedAt?: string;
}

const CHATS_FILE = path.join(process.cwd(), 'src', 'data', 'support_chats.json');
const PROFILES_FILE = path.join(process.cwd(), 'src', 'data', 'support_profiles.json');
const SELLERS_FILE = path.join(process.cwd(), 'src', 'data', 'sellers.json');

const LOCK_KEY = '__galleriaSupportWriteQueue__';
const MIGRATION_KEY = '__galleriaSupportDbMigratedV2__';

async function requireSupportDbQuery<T extends QueryResultRow = any>(sql: string, params?: any[]) {
  const result = await dbQuery<T>(sql, params);
  if (!result) throw new Error('Support database query failed.');
  return result;
}

function markSupportDbNeedsMigration(): void {
  const g = globalThis as typeof globalThis & { [MIGRATION_KEY]?: Promise<void> | boolean };
  g[MIGRATION_KEY] = false;
}

function getGlobalQueue(): Promise<unknown> {
  const g = globalThis as typeof globalThis & { [LOCK_KEY]?: Promise<unknown> };
  if (!g[LOCK_KEY]) g[LOCK_KEY] = Promise.resolve();
  return g[LOCK_KEY];
}

function setGlobalQueue(next: Promise<unknown>): void {
  const g = globalThis as typeof globalThis & { [LOCK_KEY]?: Promise<unknown> };
  g[LOCK_KEY] = next;
}

export async function withSupportLock<T>(task: () => Promise<T>): Promise<T> {
  const prev = getGlobalQueue();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.catch(() => undefined).then(() => current);
  setGlobalQueue(chained);
  await prev.catch(() => undefined);
  try {
    return await task();
  } finally {
    release();
  }
}

export function normalizeEmail(value: string): string {
  return String(value || '').trim().toLowerCase();
}

function toIso(value: unknown, fallback?: string): string {
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value.toISOString() : (fallback || new Date().toISOString());
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
  }
  return fallback || new Date().toISOString();
}

function normalizeMessage(raw: any): SupportMessage | null {
  if (!raw || typeof raw !== 'object') return null;
  const role: SupportRole = raw.role === 'admin' ? 'admin' : 'seller';
  const msg: SupportMessage = {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : randomUUID(),
    role,
    text: typeof raw.text === 'string' ? raw.text : '',
    at: toIso(raw.at),
  };
  if (typeof raw.replyTo === 'string') msg.replyTo = raw.replyTo;
  if (raw.edited) msg.edited = true;
  if (raw.deleted) msg.deleted = true;
  if (raw.pinned) msg.pinned = true;
  if (Array.isArray(raw.hiddenFor) && raw.hiddenFor.length > 0) {
    msg.hiddenFor = Array.from(new Set(raw.hiddenFor.filter((r: unknown) => typeof r === 'string')));
  }
  if (raw.read) msg.read = true;
  if (raw.delivered) msg.delivered = true;
  if (raw.attachment && typeof raw.attachment === 'object' && typeof raw.attachment.url === 'string') {
    msg.attachment = {
      url: raw.attachment.url,
      name: typeof raw.attachment.name === 'string' ? raw.attachment.name : 'attachment',
      type: typeof raw.attachment.type === 'string' ? raw.attachment.type : 'application/octet-stream',
    };
  }
  if (typeof raw.reply === 'string' && raw.reply) msg.reply = raw.reply;
  return msg;
}

export function conversationActivityTime(chat: SupportConversation): number {
  const lastMsg = chat.messages.at(-1);
  if (lastMsg?.at) {
    const t = Date.parse(lastMsg.at);
    if (Number.isFinite(t)) return t;
  }
  if (chat.updatedAt) {
    const t = Date.parse(chat.updatedAt);
    if (Number.isFinite(t)) return t;
  }
  return 0;
}

export function sortConversations<T extends SupportConversation>(chats: T[]): T[] {
  return [...chats].sort((a, b) => {
    const diff = conversationActivityTime(b) - conversationActivityTime(a);
    if (diff !== 0) return diff;
    return a.email.localeCompare(b.email);
  });
}

function normalizeConversation(raw: any): SupportConversation | null {
  if (!raw || typeof raw !== 'object') return null;
  const email = normalizeEmail(raw.email || '');
  if (!email) return null;
  const messages = Array.isArray(raw.messages)
    ? raw.messages
        .map(normalizeMessage)
        .filter((m: SupportMessage | null): m is SupportMessage => Boolean(m))
        .sort((a: SupportMessage, b: SupportMessage) => Date.parse(a.at) - Date.parse(b.at))
    : [];
  const lastAt = messages.at(-1)?.at;
  const updatedAt = raw.updatedAt ? toIso(raw.updatedAt, lastAt) : lastAt;
  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : randomUUID(),
    email,
    name: String(raw.name || email).trim().slice(0, 120) || email,
    status: raw.status === 'closed' ? 'closed' : 'open',
    presence: raw.presence && typeof raw.presence === 'object' ? { ...raw.presence } : {},
    messages,
    ...(Array.isArray(raw.pendingRemovals) && raw.pendingRemovals.length ? { pendingRemovals: raw.pendingRemovals } : {}),
    ...(updatedAt ? { updatedAt } : {}),
  };
}

function readDiskChats(strict = false): SupportConversation[] {
  try {
    if (!fs.existsSync(CHATS_FILE)) return [];
    const content = fs.readFileSync(CHATS_FILE, 'utf8').replace(/^\uFEFF/, '').trim();
    if (!content) return [];
    const parsed = JSON.parse(content);
    if (!Array.isArray(parsed)) return [];
    return sortConversations(
      parsed
        .map(normalizeConversation)
        .filter((c: SupportConversation | null): c is SupportConversation => Boolean(c))
    );
  } catch (err) {
    if (strict) throw err;
    console.error('Failed to read support_chats.json:', err);
    return [];
  }
}

function writeDiskChats(chats: SupportConversation[]): void {
  const dir = path.dirname(CHATS_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const tempFile = `${CHATS_FILE}.${randomUUID()}.tmp`;
  fs.writeFileSync(tempFile, JSON.stringify(chats), 'utf8');
  fs.renameSync(tempFile, CHATS_FILE);
}

function readDiskProfiles(): Record<string, string> {
  try {
    if (!fs.existsSync(PROFILES_FILE)) return {};
    const content = fs.readFileSync(PROFILES_FILE, 'utf8').replace(/^\uFEFF/, '').trim();
    if (!content) return {};
    const parsed = JSON.parse(content);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch (err) {
    console.error('Failed to read support_profiles.json:', err);
    return {};
  }
}

function writeDiskProfiles(profiles: Record<string, string>): void {
  const dir = path.dirname(PROFILES_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const tempFile = `${PROFILES_FILE}.${randomUUID()}.tmp`;
  fs.writeFileSync(tempFile, JSON.stringify(profiles), 'utf8');
  fs.renameSync(tempFile, PROFILES_FILE);
}

async function getSellerDirectoryMap(): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  try {
    if (fs.existsSync(SELLERS_FILE)) {
      const content = fs.readFileSync(SELLERS_FILE, 'utf8').replace(/^\uFEFF/, '').trim();
      if (content) {
        const parsed = JSON.parse(content);
        const rows = Array.isArray(parsed) ? parsed : [parsed];
        for (const row of rows) {
          const email = normalizeEmail(row?.email || '');
          const label = String(row?.shopName || row?.fullName || '').trim();
          if (email && label) map.set(email, label.slice(0, 120));
        }
      }
    }
  } catch {
    // Ignore disk seller read fallback errors
  }

  try {
    const dbOnline = await isDbConnected();
    if (dbOnline) {
      const res = await dbQuery<{ email: string; shop_name: string | null; full_name: string | null }>(
        'SELECT email, shop_name, full_name FROM sellers'
      );
      if (res?.rows) {
        for (const row of res.rows) {
          const email = normalizeEmail(row.email);
          const label = String(row.shop_name || row.full_name || '').trim();
          if (email && label) map.set(email, label.slice(0, 120));
        }
      }
    }
  } catch {
    // Keep file-based map if DB query fails
  }
  return map;
}

async function ensureDbMigrated(): Promise<boolean> {
  const dbOnline = await isDbConnected();
  if (!dbOnline) return false;

  const g = globalThis as typeof globalThis & { [MIGRATION_KEY]?: Promise<void> | boolean };
  if (g[MIGRATION_KEY] === true) return true;
  if (g[MIGRATION_KEY] instanceof Promise) {
    try {
      await g[MIGRATION_KEY];
      return true;
    } catch {
      return false;
    }
  }

  const runMigration = (async () => {
    // Merge the legacy JSON store even when PostgreSQL already contains some
    // conversations. A partially populated database must not hide older chats.
    // Every insert is idempotent so concurrent app instances can safely repair it.
    const diskChats = readDiskChats();
    // The JSON file is also the write-through backup. On a restart, skip rows
    // already in PostgreSQL before serializing or uploading any attachments.
    const existing = new Map<string, Set<string>>();
    if (diskChats.length) {
      const known = await requireSupportDbQuery<{ email: string; id: string | null }>(
        `SELECT LOWER(c.seller_email) AS email, m.id FROM support_conversations c
         LEFT JOIN support_messages m ON m.conversation_id = c.id
         WHERE LOWER(c.seller_email) = ANY($1::text[])`, [diskChats.map(c => c.email)]
      );
      for (const row of known.rows) {
        if (!existing.has(row.email)) existing.set(row.email, new Set());
        if (row.id) existing.get(row.email)!.add(row.id);
      }
    }
    for (const chat of diskChats) {
      for (const removal of chat.pendingRemovals || []) {
        await purgeDatabaseMessage(chat.email, removal.id, removal.quoteIds);
        removeSupportMessageNotification(chat.email, removal.id);
      }
      const known = existing.get(chat.email);
      const missing = known ? chat.messages.filter(m => !known.has(m.id)) : chat.messages;
      if (known && !missing.length) continue;
      await requireSupportDbQuery(
        `INSERT INTO support_conversations (id, seller_email, seller_name, status, presence, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)
         ON CONFLICT (seller_email) DO NOTHING`,
        [
          chat.id,
          chat.email,
          chat.name,
          chat.status,
          JSON.stringify(chat.presence || {}),
          chat.messages[0]?.at || chat.updatedAt || new Date().toISOString(),
          chat.updatedAt || chat.messages.at(-1)?.at || new Date().toISOString(),
        ]
      );
      const convRow = await requireSupportDbQuery<{ id: string }>(
        'SELECT id FROM support_conversations WHERE LOWER(seller_email) = LOWER($1) LIMIT 1',
        [chat.email]
      );
      const convId = convRow.rows[0]?.id;
      if (!convId) throw new Error(`Support conversation could not be restored for ${chat.email}.`);

      const maxBatchRows = 100;
      const maxBatchBytes = 8 * 1024 * 1024;
      let batch: Array<{ message: SupportMessage; attachmentJson: string | null }> = [];
      let batchBytes = 0;
      const flushMessageBatch = async () => {
        if (batch.length === 0) return;
        const params: any[] = [];
        const rows = batch.map(({ message: msg, attachmentJson }) => {
          const start = params.length + 1;
          params.push(
            msg.id,
            convId,
            msg.role,
            msg.text || '',
            attachmentJson,
            msg.reply || null,
            Boolean(msg.edited),
            Boolean(msg.deleted),
            Boolean(msg.pinned),
            JSON.stringify(msg.hiddenFor || []),
            Boolean(msg.read),
            Boolean(msg.delivered),
            toIso(msg.at),
            msg.replyTo || null
          );
          return `($${start}, $${start + 1}, $${start + 2}, $${start + 3}, $${start + 4}::jsonb, $${start + 5}, $${start + 6}, $${start + 7}, $${start + 8}, $${start + 9}::jsonb, $${start + 10}, $${start + 11}, $${start + 12}, $${start + 13})`;
        });
        await requireSupportDbQuery(
          `INSERT INTO support_messages (id, conversation_id, role, text, attachment, reply, edited, deleted, pinned, hidden_for, read, delivered, created_at, reply_to)
           VALUES ${rows.join(', ')}
           ON CONFLICT (id) DO NOTHING`,
          params
        );
        batch = [];
        batchBytes = 0;
      };

      for (const msg of missing) {
        const attachmentJson = msg.attachment ? JSON.stringify(msg.attachment) : null;
        const rowBytes = Buffer.byteLength(msg.id) + Buffer.byteLength(msg.text || '') +
          Buffer.byteLength(attachmentJson || '') + Buffer.byteLength(msg.reply || '') + 256;
        if (batch.length > 0 && (batch.length >= maxBatchRows || batchBytes + rowBytes > maxBatchBytes)) {
          await flushMessageBatch();
        }
        batch.push({ message: msg, attachmentJson });
        batchBytes += rowBytes;
        if (batch.length >= maxBatchRows || batchBytes >= maxBatchBytes) await flushMessageBatch();
      }
      await flushMessageBatch();
    }

    const diskProfiles = readDiskProfiles();
    for (const [key, photo] of Object.entries(diskProfiles)) {
      if (!photo) continue;
      await requireSupportDbQuery(
        `INSERT INTO support_profiles (profile_key, photo) VALUES ($1, $2) ON CONFLICT (profile_key) DO NOTHING`,
        [key, photo]
      );
    }
    g[MIGRATION_KEY] = true;
  })();

  g[MIGRATION_KEY] = runMigration;
  try {
    await runMigration;
    return true;
  } catch (err) {
    console.error('Support DB migration failed, using file fallback:', err);
    g[MIGRATION_KEY] = false;
    return false;
  }
}

async function readChatsFromStore(filterEmail?: string): Promise<SupportConversation[]> {
  const sellerNames = await getSellerDirectoryMap();
  const normalizedTarget = filterEmail ? normalizeEmail(filterEmail) : '';
  const dbReady = await ensureDbMigrated();

  let chats: SupportConversation[] | null = null;
  if (dbReady) {
    const convResult = normalizedTarget
      ? await dbQuery<{
          id: string;
          seller_email: string;
          seller_name: string;
          status: string;
          presence: Record<string, number> | null;
          updated_at: Date | string;
        }>(
          'SELECT id, seller_email, seller_name, status, presence, updated_at FROM support_conversations WHERE LOWER(seller_email) = $1',
          [normalizedTarget]
        )
      : await dbQuery<{
          id: string;
          seller_email: string;
          seller_name: string;
          status: string;
          presence: Record<string, number> | null;
          updated_at: Date | string;
        }>('SELECT id, seller_email, seller_name, status, presence, updated_at FROM support_conversations ORDER BY updated_at DESC');

    if (convResult) {
      let messagesLoaded = true;
      const convIds = convResult.rows.map((r) => r.id);
      const msgsByConv = new Map<string, SupportMessage[]>();
      if (convIds.length > 0) {
        const msgResult = await dbQuery<{
          id: string;
          conversation_id: string;
          role: string;
          text: string;
          attachment: SupportAttachment | null;
          reply: string | null;
          reply_to: string | null;
          edited: boolean;
          deleted: boolean;
          pinned: boolean;
          hidden_for: string[] | null;
          read: boolean;
          delivered: boolean;
          created_at: Date | string;
        }>(
          `SELECT id, conversation_id, role, text, attachment, reply, reply_to, edited, deleted, pinned, hidden_for, read, delivered, created_at
           FROM support_messages
           WHERE conversation_id = ANY($1::varchar[])
           ORDER BY created_at ASC, id ASC`,
          [convIds]
        );
        if (msgResult) {
          for (const row of msgResult.rows) {
            const msg: SupportMessage = {
              id: row.id,
              role: row.role === 'admin' ? 'admin' : 'seller',
              text: row.text || '',
              at: toIso(row.created_at),
              ...(row.edited ? { edited: true } : {}),
              ...(row.deleted ? { deleted: true } : {}),
              ...(row.pinned ? { pinned: true } : {}),
              ...(Array.isArray(row.hidden_for) && row.hidden_for.length ? { hiddenFor: row.hidden_for } : {}),
              ...(row.read ? { read: true } : {}),
              ...(row.delivered ? { delivered: true } : {}),
              ...(row.attachment ? { attachment: row.attachment } : {}),
              ...(row.reply_to ? { replyTo: row.reply_to } : {}),
              ...(row.reply ? { reply: row.reply } : {}),
            };
            const list = msgsByConv.get(row.conversation_id) || [];
            list.push(msg);
            msgsByConv.set(row.conversation_id, list);
          }
        } else {
          // Do not present conversations with missing message history as a
          // successful empty inbox. Fall back to the local backup for this read.
          messagesLoaded = false;
        }
      }

      if (messagesLoaded) {
        chats = convResult.rows.map((row) => {
          const email = normalizeEmail(row.seller_email);
          const enrichedName = sellerNames.get(email);
          const storedName = String(row.seller_name || '').trim();
          const displayName = storedName && storedName.toLowerCase() !== email ? storedName : (enrichedName || storedName || email);
          const messages = msgsByConv.get(row.id) || [];
          return {
            id: row.id,
            email,
            name: displayName,
            status: row.status === 'closed' ? 'closed' : 'open',
            presence: row.presence || {},
            messages,
            updatedAt: toIso(row.updated_at, messages.at(-1)?.at),
          };
        });
      }
    }
  }

  if (chats === null) {
    const disk = readDiskChats().map(({ pendingRemovals, ...chat }) => chat);
    chats = normalizedTarget ? disk.filter((c) => c.email === normalizedTarget) : disk;
  }

  // Enrich seller names if needed
  chats = chats.map((chat) => {
    const enriched = sellerNames.get(chat.email);
    const hasGenericName = !chat.name || chat.name.toLowerCase() === chat.email;
    return hasGenericName && enriched ? { ...chat, name: enriched } : chat;
  });

  return sortConversations(chats);
}

type InboxRow = SupportConversation & { unreadCount: number };

function preview(chat: SupportConversation): InboxRow {
  const visible = chat.messages.filter(message => !message.hiddenFor?.includes('admin'));
  const last = visible.at(-1);
  return {
    ...chat,
    messages: last ? [{
      id: last.id, role: last.role, at: last.at, deleted: last.deleted, read: last.read,
      text: last.deleted ? '' : (last.text || 'Attachment').slice(0, 200),
    }] : [],
    unreadCount: visible.filter(m => m.role === 'seller' && !m.deleted && !m.read).length,
  };
}

// The list never needs full histories, attachment data or inline profile photos.
export async function getAdminSupportList() {
  const profiles: Record<string, string> = {};
  const photoUrl = (key: string, version: number) =>
    '/api/support?role=admin&photo=' + encodeURIComponent(key) + '&v=' + version;
  if (await ensureDbMigrated()) {
    const result = await dbQuery<{
      id: string; seller_email: string; seller_name: string; status: string;
      presence: Record<string, number>; updated_at: Date; unread: number;
      message_id: string | null; role: SupportRole; snippet: string; deleted: boolean;
      read: boolean; created_at: Date;
    }>(`SELECT c.id, c.seller_email, c.seller_name, c.status, c.presence, c.updated_at,
              last_msg.*, counts.unread
       FROM support_conversations c
       LEFT JOIN LATERAL (
         SELECT m.id AS message_id, m.role, LEFT(m.text, 200) AS snippet, m.deleted, m.read, m.created_at
         FROM support_messages m
         WHERE m.conversation_id = c.id AND NOT (m.hidden_for ? 'admin')
         ORDER BY m.created_at DESC, m.id DESC LIMIT 1
       ) last_msg ON true
       CROSS JOIN LATERAL (
         SELECT COUNT(*)::int AS unread FROM support_messages m
         WHERE m.conversation_id = c.id AND m.role = 'seller' AND NOT m.read
           AND NOT m.deleted AND NOT (m.hidden_for ? 'admin')
       ) counts`);
    if (result) {
      const photos = await dbQuery<{ profile_key: string; updated_at: Date }>(
        'SELECT profile_key, updated_at FROM support_profiles'
      );
      for (const row of photos?.rows || []) {
        profiles[row.profile_key] = photoUrl(row.profile_key, row.updated_at.getTime());
      }
      const chats = result.rows.map((row): InboxRow => ({
        id: row.id, email: normalizeEmail(row.seller_email), name: row.seller_name || row.seller_email,
        status: row.status === 'closed' ? 'closed' : 'open', presence: row.presence,
        updatedAt: toIso(row.updated_at), unreadCount: row.unread,
        messages: row.message_id ? [{
          id: row.message_id, role: row.role, at: toIso(row.created_at), read: row.read,
          deleted: row.deleted, text: row.deleted ? '' : row.snippet || 'Attachment',
        }] : [],
      }));
      return { chats: sortConversations(chats), profiles };
    }
  }
  if (fs.existsSync(PROFILES_FILE)) {
    const version = fs.statSync(PROFILES_FILE).mtimeMs;
    for (const key of Object.keys(readDiskProfiles())) profiles[key] = photoUrl(key, version);
  }
  return { chats: readDiskChats().map(preview), profiles };
}

export async function getSupportSummary(role: SupportRole, email?: string) {
  const incomingRole = role === 'admin' ? 'seller' : 'admin';
  if (await ensureDbMigrated()) {
    const rows = await dbQuery<{ id: string; read: boolean }>(
      `SELECT m.id, m.read FROM support_messages m
       JOIN support_conversations c ON c.id = m.conversation_id
       WHERE m.role = $1 AND NOT m.deleted AND NOT (m.hidden_for ? $2)
         AND ($3::text IS NULL OR LOWER(c.seller_email) = $3)`, [incomingRole, role, email || null]
    );
    if (rows) return {
      unreadCount: rows.rows.filter(m => !m.read).length,
      unreadIds: rows.rows.filter(m => !m.read).map(m => m.id),
      incomingIds: rows.rows.map(m => m.id),
    };
  }
  const incoming = readDiskChats().filter(c => !email || c.email === email)
    .flatMap(c => c.messages.filter(m => m.role === incomingRole && !m.deleted && !m.hiddenFor?.includes(role)));
  const unreadIds = incoming.filter(m => !m.read).map(m => m.id);
  return { unreadCount: unreadIds.length, unreadIds, incomingIds: incoming.map(m => m.id) };
}

export async function readProfilesFromStore(keys?: string[]): Promise<Record<string, string>> {
  const dbReady = await ensureDbMigrated();
  if (dbReady) {
    const res = await dbQuery<{ profile_key: string; photo: string }>('SELECT profile_key, photo FROM support_profiles WHERE ($1::text[] IS NULL OR profile_key = ANY($1))', [keys || null]);
    if (res) {
      const result: Record<string, string> = {};
      for (const row of res.rows) {
        if (row.profile_key && row.photo) result[row.profile_key] = row.photo;
      }
      return result;
    }
  }
  const disk = readDiskProfiles();
  return keys ? Object.fromEntries(keys.filter(k => disk[k]).map(k => [k, disk[k]])) : disk;
}

export async function getSupportInbox(filterEmail?: string): Promise<{
  chats: SupportConversation[];
  profiles: Record<string, string>;
}> {
  const [chats, profiles] = await Promise.all([
    readChatsFromStore(filterEmail),
    readProfilesFromStore(filterEmail ? ['admin', filterEmail] : undefined),
  ]);
  return { chats, profiles };
}

export async function updateSupportProfile(key: string, photo: string | null): Promise<void> {
  await withSupportLock(async () => {
    if (photo) {
      if (typeof photo !== 'string' || !/^data:image\/(png|jpeg|webp);base64,/.test(photo) || photo.length > 2800000) {
        throw new Error('Choose a valid image smaller than 2 MB.');
      }
    }
    const dbReady = await ensureDbMigrated();
    if (dbReady) {
      if (photo) {
        await requireSupportDbQuery(
          `INSERT INTO support_profiles (profile_key, photo, updated_at)
           VALUES ($1, $2, CURRENT_TIMESTAMP)
           ON CONFLICT (profile_key) DO UPDATE SET photo = EXCLUDED.photo, updated_at = CURRENT_TIMESTAMP`,
          [key, photo]
        );
      } else {
        await requireSupportDbQuery('DELETE FROM support_profiles WHERE profile_key = $1', [key]);
      }
    }

    const diskProfiles = readDiskProfiles();
    if (photo) diskProfiles[key] = photo;
    else delete diskProfiles[key];
    writeDiskProfiles(diskProfiles);
    if (!dbReady) markSupportDbNeedsMigration();

    emitSupportEvent({ type: 'profiles-updated', email: key, reason: 'profile' });
  });
}

async function persistConversationToStores(chat: SupportConversation, newMessage?: SupportMessage, updatedMessage?: SupportMessage): Promise<void> {
  const dbReady = await ensureDbMigrated();
  if (dbReady) {
    const persistedConversation = await requireSupportDbQuery<{ id: string }>(
      `INSERT INTO support_conversations (id, seller_email, seller_name, status, presence, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)
       ON CONFLICT (seller_email) DO UPDATE SET
         seller_name = EXCLUDED.seller_name,
         status = EXCLUDED.status,
         presence = EXCLUDED.presence,
         updated_at = EXCLUDED.updated_at
       RETURNING id`,
      [
        chat.id,
        chat.email,
        chat.name,
        chat.status,
        JSON.stringify(chat.presence || {}),
        chat.messages[0]?.at || chat.updatedAt || new Date().toISOString(),
        chat.updatedAt || new Date().toISOString(),
      ]
    );
    const persistedConversationId = persistedConversation.rows[0]?.id;
    if (!persistedConversationId) throw new Error('Support conversation could not be saved.');

    if (newMessage) {
      await requireSupportDbQuery(
        `INSERT INTO support_messages (id, conversation_id, role, text, attachment, reply, edited, deleted, pinned, hidden_for, read, delivered, created_at, reply_to)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, $10::jsonb, $11, $12, $13, $14)
         ON CONFLICT (id) DO NOTHING`,
        [
          newMessage.id,
          persistedConversationId,
          newMessage.role,
          newMessage.text || '',
          newMessage.attachment ? JSON.stringify(newMessage.attachment) : null,
          newMessage.reply || null,
          Boolean(newMessage.edited),
          Boolean(newMessage.deleted),
          Boolean(newMessage.pinned),
          JSON.stringify(newMessage.hiddenFor || []),
          Boolean(newMessage.read),
          Boolean(newMessage.delivered),
          newMessage.at,
          newMessage.replyTo || null,
        ]
      );
    } else if (updatedMessage) {
      await requireSupportDbQuery(
        `UPDATE support_messages
         SET text = $2, attachment = $3::jsonb, edited = $4, deleted = $5, pinned = $6, hidden_for = $7::jsonb, read = $8, delivered = $9
         WHERE id = $1 AND conversation_id = $10`,
        [
          updatedMessage.id,
          updatedMessage.text || '',
          updatedMessage.attachment ? JSON.stringify(updatedMessage.attachment) : null,
          Boolean(updatedMessage.edited),
          Boolean(updatedMessage.deleted),
          Boolean(updatedMessage.pinned),
          JSON.stringify(updatedMessage.hiddenFor || []),
          Boolean(updatedMessage.read),
          Boolean(updatedMessage.delivered),
          persistedConversationId,
        ]
      );
    } else {
      // Only advance receipts for the messages seen by this request. A message
      // arriving concurrently must not be marked read before it is displayed.
      for (const read of [false, true]) {
        const ids = chat.messages.filter(m => m.delivered && Boolean(m.read) === read).map(m => m.id);
        if (!ids.length) continue;
        await requireSupportDbQuery(
          `UPDATE support_messages SET delivered = true, read = read OR $2
           WHERE conversation_id = $1 AND id = ANY($3::varchar[]) AND (NOT delivered OR ($2 AND NOT read))`,
          [persistedConversationId, read, ids]
        );
      }
    }
  }

  // Keep JSON backup in sync atomically
  const diskChats = readDiskChats();
  const idx = diskChats.findIndex((c) => c.email === chat.email);
  if (idx >= 0) {
    const pendingRemovals = diskChats[idx].pendingRemovals;
    diskChats[idx] = !dbReady && pendingRemovals?.length ? { ...chat, pendingRemovals } : chat;
  }
  else diskChats.push(chat);
  writeDiskChats(sortConversations(diskChats));
  if (!dbReady) markSupportDbNeedsMigration();
}

async function purgeDatabaseMessage(email: string, id: string, quoteIds: string[]) {
  await requireSupportDbQuery(
    `WITH target AS (SELECT id FROM support_conversations WHERE LOWER(seller_email) = $1),
       cleared AS (UPDATE support_messages SET reply = NULL, reply_to = NULL
         WHERE conversation_id IN (SELECT id FROM target) AND id <> $2 AND (id = ANY($3::varchar[]) OR reply_to = $2))
       DELETE FROM support_messages WHERE conversation_id IN (SELECT id FROM target) AND id = $2`,
    [email, id, quoteIds]
  );
}

async function removeMessage(chat: SupportConversation, id: string) {
  const target = chat.messages.find(message => message.id === id);
  if (!target) return;
  const dbReady = await ensureDbMigrated();
  // Older replies contain a text excerpt without the original message ID.
  const excerpt = target.text.slice(0, 500);
  const quoteIds = chat.messages.filter(message => message.replyTo === id ||
    (!message.replyTo && excerpt && message.reply === excerpt && message.at >= target.at)).map(message => message.id);
  const quoted = new Set(quoteIds);
  const removeFrom = (thread: SupportConversation) => {
    thread.messages = thread.messages.filter(message => message.id !== id);
    for (const message of thread.messages) {
      if (message.replyTo === id || quoted.has(message.id)) {
        delete message.reply;
        delete message.replyTo;
      }
    }
  };
  removeFrom(chat);
  const disk = readDiskChats(true);
  let backup = disk.find(thread => thread.email === chat.email);
  if (!backup) { backup = { ...chat }; disk.push(backup); }
  removeFrom(backup);
  // Commit the content-free removal record with the file change. A restart or a
  // database outage can then replay the same deletion without restoring content.
  backup.pendingRemovals = [...(backup.pendingRemovals || []), { id, quoteIds }];
  writeDiskChats(disk);
  try {
    removeSupportMessageNotification(chat.email, id);
    if (dbReady) await purgeDatabaseMessage(chat.email, id, quoteIds);
    else markSupportDbNeedsMigration();
  } catch (error) {
    markSupportDbNeedsMigration();
    throw error;
  }
}

export async function handleSupportAction(params: {
  action: string;
  email: string;
  role: SupportRole;
  name?: string;
  text?: string;
  attachment?: SupportAttachment | null;
  reply?: string;
  messageId?: string;
  conversationId?: string;
  replyTo?: string;
}): Promise<{ chat: SupportConversation | null }> {
  const email = normalizeEmail(params.email);
  const role = params.role;
  const action = String(params.action || '');

  if (action === 'deleteForMe' || (action === 'delete' && role !== 'admin')) {
    throw new Error('Only support admins can delete messages for everyone.');
  }
  return await withSupportLock(async () => {
    const sellerNames = await getSellerDirectoryMap();
    const existingList = await readChatsFromStore(email);
    let chat = existingList[0] || null;

    if (action === 'delete') {
      if (!params.messageId) throw new Error('Choose a message to delete.');
      if (chat) {
        await removeMessage(chat, params.messageId);
        emitSupportEvent({ type: 'chat-updated', email, reason: 'delete' });
      }
      return { chat };
    }
    if (['archiveChat', 'restoreChat', 'deleteChat'].includes(action)) {
      if (role !== 'admin') throw new Error('Only admins can manage support conversations.');
      if (!params.conversationId) throw new Error('A conversation reference is required.');
      if (!chat || chat.id !== params.conversationId) {
        if (action === 'deleteChat' && !chat) return { chat: null };
        throw new Error('This conversation has changed. Refresh and try again.');
      }
      if (action === 'deleteChat') {
        if (!await ensureDbMigrated()) throw new Error('Support storage is unavailable. Please retry.');
        const backup = readDiskChats(true);
        writeDiskChats(backup.filter(item => item.email !== email));
        try {
          await requireSupportDbQuery('DELETE FROM support_conversations WHERE id = $1 AND seller_email = $2', [chat.id, email]);
        } catch (error) {
          writeDiskChats(backup);
          throw error;
        }
        emitSupportEvent({ type: 'chat-updated', email, reason: action });
        return { chat: null };
      }
      chat.presence = { ...chat.presence, adminArchived: action === 'archiveChat' ? Date.now() : 0 };
      await persistConversationToStores(chat);
      emitSupportEvent({ type: 'chat-updated', email, reason: action });
      return { chat };
    }
    const preferredName = (() => {
      const provided = String(params.name || '').trim().slice(0, 120);
      const fromDirectory = sellerNames.get(email);
      if (role === 'seller' && provided && provided.toLowerCase() !== email) return provided;
      if (chat?.name && chat.name.toLowerCase() !== email) return chat.name;
      if (fromDirectory) return fromDirectory;
      return provided || email;
    })();

    // Heartbeat / presence / read on a conversation that hasn't started yet: don't create an empty phantom chat!
    if (!chat && ['heartbeat', 'presence', 'read'].includes(action)) {
      return { chat: null };
    }

    if (!chat) {
      chat = {
        id: randomUUID(),
        email,
        name: preferredName,
        status: 'open',
        presence: {},
        messages: [],
        updatedAt: new Date().toISOString(),
      };
    } else if (preferredName && preferredName !== chat.name && chat.name.toLowerCase() === email) {
      chat.name = preferredName;
    }

    const now = Date.now();
    let newMessage: SupportMessage | undefined;
    let updatedMessage: SupportMessage | undefined;
    let sellerNotification: Parameters<typeof createSellerNotificationServer>[0] | undefined;
    let shouldPersist = true;
    let shouldEmit = true;

    if (action === 'heartbeat') {
      const prevPresence = chat.presence?.[role] || 0;
      const wasOffline = now - prevPresence >= 30_000;
      chat.presence = { ...(chat.presence || {}), [role]: now };
      let readStateChanged = false;
      chat.messages.forEach((m) => {
        if (m.role !== role && (!m.read || !m.delivered)) {
          m.delivered = true;
          m.read = true;
          readStateChanged = true;
        }
      });
      // Persist presence / read status; only emit SSE if read state changed or online state transitioned
      shouldPersist = readStateChanged || now - prevPresence >= 10_000;
      shouldEmit = readStateChanged || wasOffline;
    } else if (action === 'presence') {
      const prevPresence = chat.presence?.[role] || 0;
      const wasOffline = now - prevPresence >= 30_000;
      chat.presence = { ...(chat.presence || {}), [role]: now };
      let deliveredChanged = false;
      chat.messages.forEach((m) => {
        if (m.role !== role && !m.delivered) {
          m.delivered = true;
          deliveredChanged = true;
        }
      });
      shouldPersist = deliveredChanged || now - prevPresence >= 10_000;
      shouldEmit = deliveredChanged || wasOffline;
    } else if (action === 'read') {
      let readChanged = false;
      chat.messages.forEach((m) => {
        if (m.role !== role && (!m.read || !m.delivered)) {
          m.read = true;
          m.delivered = true;
          readChanged = true;
        }
      });
      shouldPersist = readChanged;
      shouldEmit = readChanged;
    } else if (action === 'send') {
      const text = String(params.text || '').trim().slice(0, 4000);
      const attachment = params.attachment || undefined;
      if (
        attachment &&
        (!/^data:(image\/(png|jpeg|webp)|audio\/(webm|ogg|mp4))([;,])/.test(attachment.url) ||
          attachment.url.length > 7000000)
      ) {
        throw new Error('Unsupported attachment or file too large.');
      }
      if (!text && !attachment) throw new Error('Enter a message or attach a file.');

      const otherRole = role === 'admin' ? 'seller' : 'admin';
      const createdAt = new Date().toISOString();
      const quoted = params.replyTo ? chat.messages.find(message => message.id === params.replyTo && !message.deleted) :
        chat.messages.find(message => !message.deleted && message.text && message.text.slice(0, 500) === params.reply?.slice(0, 500));
      const message: SupportMessage = {
        id: randomUUID(),
        role,
        text,
        at: createdAt,
        delivered: now - (chat.presence?.[otherRole] || 0) < 20000,
        ...(attachment ? { attachment } : {}),
        ...(quoted ? { replyTo: quoted.id, reply: quoted.text.slice(0, 500) || 'Attachment' } : {}),
      };
      chat.messages.push(message);
      chat.status = 'open';
      chat.presence = { ...(chat.presence || {}), [role]: now };
      chat.updatedAt = createdAt;
      newMessage = message;

      if (role === 'admin') {
        sellerNotification = {
          sellerEmail: email,
          category: 'Support',
          title: 'A new message from Galleria Enterprises, Inc. Support',
          message: [
            { text: 'Galleria Enterprises, Inc. Support sent you a message: ' },
            { text: text || 'An attachment was added to your support conversation.', emphasis: 'blue' },
            { text: ' Open your Support conversation to reply.' },
          ],
          tone: 'info',
          href: '/seller/dashboard?tab=support',
          dedupeKey: `support-message:${message.id}`,
        };
      }
    } else if (action === 'pin') {
      const m = chat.messages.find((msg) => msg.id === params.messageId);
      if (!m || m.deleted) throw new Error('Message not found.');
      m.pinned = !m.pinned;
      updatedMessage = m;
    } else if (action === 'edit') {
      const m = chat.messages.find(msg => msg.id === params.messageId);
      if (!m || m.role !== role || m.deleted) throw new Error('You can only change your own messages.');
      const text = String(params.text || '').trim().slice(0, 4000);
      if (!text) throw new Error('Message cannot be empty.');
      m.text = text;
      m.edited = true;
      updatedMessage = m;
    } else if (action === 'status' && role === 'admin') {
      chat.status = chat.status === 'closed' ? 'open' : 'closed';
      chat.updatedAt = new Date().toISOString();
      if (chat.status === 'closed') {
        sellerNotification = {
          sellerEmail: email,
          category: 'Support',
          title: 'Your support case has been resolved',
          message: [
            { text: 'Your support conversation has been marked as ' },
            { text: 'resolved', emphasis: 'blue' },
            { text: '. You can contact us again if you still need help.' },
          ],
          tone: 'success',
          href: '/seller/dashboard?tab=support',
          dedupeKey: `support-closed:${chat.id}:${Date.now()}`,
        };
      }
    } else {
      throw new Error('Unsupported action.');
    }

    if (shouldPersist) {
      await persistConversationToStores(chat, newMessage, updatedMessage);
    }
    if (shouldEmit) {
      emitSupportEvent({ type: 'chat-updated', email, reason: action });
    }
    if (sellerNotification) {
      const notification = sellerNotification;
      try {
        createSellerNotificationServer(notification);
      } catch (notificationError) {
        console.error('Unable to create support notification:', notificationError);
      }
    }

    return { chat };
  });
}
