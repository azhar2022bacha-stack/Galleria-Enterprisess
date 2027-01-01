import fs from 'fs';
import path from 'path';
import { randomBytes, randomUUID, scrypt, timingSafeEqual } from 'crypto';
import { dbQuery } from '@/lib/db';
import { validatePasswordComplexity } from '@/lib/passwordValidation';

import { validateAdminPermissions, type AdminPermission } from '@/lib/adminPermissions';

const DATA_FILE = path.join(process.cwd(), 'src', 'data', 'admin_accounts.json');
const PASSWORD_BYTES = 64;

export class AdminAccountStorageError extends Error {
  constructor() { super('Administrator accounts are temporarily unavailable. Please try again.'); }
}

export class AdminCredentialsChangedError extends Error {
  constructor() { super('The account changed while saving. Reload the administrator and try again.'); }
}

const ACCOUNT_COLUMNS = 'id, email, is_root, status, password_hash, password_salt, created_at, last_login, permissions, session_version, display_name';

export interface AdminAccountRecord {
  id: string;
  email: string;
  isRoot: boolean;
  status: 'Active' | 'Suspended';
  passwordHash: string;
  passwordSalt: string;
  createdAt: string;
  lastLogin?: string;
  permissions: AdminPermission[];
  displayName: string;
  sessionVersion: number;
}

export interface PublicAdminAccount {
  id: string;
  email: string;
  role: 'admin·root' | 'Admin';
  isRoot: boolean;
  status: 'Active' | 'Suspended';
  createdAt: string;
  lastLogin?: string;
  permissions: AdminPermission[];
  displayName: string;
}

type DbAdminRow = {
  id: string;
  email: string;
  is_root: boolean;
  status: 'Active' | 'Suspended';
  password_hash: string;
  password_salt: string;
  created_at: string | Date;
  last_login: string | Date | null;
  permissions: AdminPermission[];
  session_version: number;
  display_name: string;
};

function toIso(value: string | Date | null | undefined): string | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

function fromDb(row: DbAdminRow): AdminAccountRecord {
  return {
    id: row.id,
    email: normalizeEmail(row.email),
    isRoot: Boolean(row.is_root),
    status: row.status,
    passwordHash: row.password_hash,
    passwordSalt: row.password_salt,
    createdAt: toIso(row.created_at) || new Date().toISOString(),
    lastLogin: toIso(row.last_login),
    permissions: validateAdminPermissions(row.permissions ?? []),
    sessionVersion: row.session_version ?? 0,
    displayName: row.display_name || '',
  };
}

function readFileAccounts(): AdminAccountRecord[] {
  try {
    if (!fs.existsSync(DATA_FILE)) return [];
    const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    return Array.isArray(parsed) ? parsed.filter((row) => row && row.id && row.email && row.passwordHash && row.passwordSalt).map(row => ({ ...row, permissions: validateAdminPermissions(row.permissions ?? []), sessionVersion: row.sessionVersion ?? 0, displayName: row.displayName || '' })) : [];
  } catch {
    return [];
  }
}

// The JSON file is a best-effort backup, never an alternate credential source.
// A backup write failure must not turn a committed database save into a failed save.
function writeFileAccounts(accounts: AdminAccountRecord[]): void {
  const tempFile = `${DATA_FILE}.${randomUUID()}.tmp`;
  try {
    fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
    fs.writeFileSync(tempFile, JSON.stringify(accounts, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tempFile, DATA_FILE);
  } catch {
    console.warn('Administrator database save succeeded, but the local backup could not be refreshed.');
    try { fs.unlinkSync(tempFile); } catch { /* No temporary file to remove. */ }
  }
}

async function readAccountsFromPrimaryStore(): Promise<AdminAccountRecord[]> {
  const result = await dbQuery<DbAdminRow>(
    `SELECT id, email, is_root, status, password_hash, password_salt, created_at, last_login, permissions, session_version, display_name
     FROM admin_accounts ORDER BY is_root DESC, created_at ASC`
  );
  if (!result) throw new AdminAccountStorageError();

  let accounts = result.rows.map(fromDb);
  const diskAccounts = readFileAccounts();
  if (accounts.length === 0 && diskAccounts.length > 0) {
    for (const diskAccount of diskAccounts) {
      const inserted = await dbQuery(
        `INSERT INTO admin_accounts (id, email, role, is_root, status, password_hash, password_salt, created_at, last_login, permissions, session_version, display_name)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12) ON CONFLICT DO NOTHING`,
        [diskAccount.id, diskAccount.email, diskAccount.isRoot ? 'admin·root' : 'Admin', diskAccount.isRoot, diskAccount.status, diskAccount.passwordHash, diskAccount.passwordSalt, diskAccount.createdAt, diskAccount.lastLogin || null, JSON.stringify(diskAccount.permissions ?? []), diskAccount.sessionVersion ?? 0, diskAccount.displayName || '']
      );
      if (!inserted) throw new AdminAccountStorageError();
    }
    const migrated = await dbQuery<DbAdminRow>(
      `SELECT id, email, is_root, status, password_hash, password_salt, created_at, last_login, permissions, session_version, display_name
       FROM admin_accounts ORDER BY is_root DESC, created_at ASC`
    );
    if (!migrated) throw new AdminAccountStorageError();
    accounts = migrated.rows.map(fromDb);
  }
  if (accounts.length === 0 && diskAccounts.length > 0) throw new AdminAccountStorageError();
  accounts.sort((left, right) => Number(right.isRoot) - Number(left.isRoot) || left.createdAt.localeCompare(right.createdAt));
  if (JSON.stringify(accounts) !== JSON.stringify(diskAccounts)) writeFileAccounts(accounts);
  return accounts;
}

async function makePasswordHash(password: string, salt: string): Promise<string> {
  const hash = await new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, PASSWORD_BYTES, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (error, derivedKey) => {
      if (error) reject(error);
      else resolve(derivedKey);
    });
  });
  return hash.toString('hex');
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function ensureComplexPassword(password: string): void {
  if (password.length > 256) throw new Error('Password must be 256 characters or fewer.');
  const result = validatePasswordComplexity(password);
  if (!result.isValid) throw new Error(result.errors[0]);
}

async function insertAccount(input: {
  email: string;
  password: string;
  isRoot: boolean;
  permissions?: AdminPermission[];
  displayName?: string;
}): Promise<AdminAccountRecord> {
  const email = normalizeEmail(input.email);
  if (email.length > 255) throw new Error('Email address must be 255 characters or fewer.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Enter a valid email address.');
  ensureComplexPassword(input.password);
  const salt = randomBytes(16).toString('hex');
  const record: AdminAccountRecord = {
    id: randomUUID(),
    email,
    isRoot: input.isRoot,
    status: 'Active',
    passwordHash: await makePasswordHash(input.password, salt),
    passwordSalt: salt,
    createdAt: new Date().toISOString(),
    permissions: input.permissions ?? [],
    sessionVersion: 0,
    displayName: (input.displayName || '').trim().slice(0, 120),
  };

  const inserted = await dbQuery(
    `INSERT INTO admin_accounts (id, email, role, is_root, status, password_hash, password_salt, created_at, permissions, session_version, display_name)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11) RETURNING id`,
    [record.id, record.email, record.isRoot ? 'admin·root' : 'Admin', record.isRoot, record.status, record.passwordHash, record.passwordSalt, record.createdAt, JSON.stringify(record.permissions), record.sessionVersion, record.displayName]
  );
  if (!inserted || !(inserted.rowCount || 0)) throw new AdminAccountStorageError();
  const saved = await confirmSavedPassword(record.id, input.password);
  const accounts = readFileAccounts().filter(account => account.id !== saved.id);
  accounts.push(saved);
  writeFileAccounts(accounts);
  return saved;
}

/** Seed the first root account from environment configuration when set. */
export async function getAdminAccounts(): Promise<AdminAccountRecord[]> {
  let accounts = await readAccountsFromPrimaryStore();
  if (!accounts.some((account) => account.isRoot) && process.env.ADMIN_ROOT_PASSWORD) {
    try {
      await insertAccount({
        email: process.env.ADMIN_ROOT_EMAIL || 'admin@buyxoco.com',
        password: process.env.ADMIN_ROOT_PASSWORD,
        isRoot: true,
      });
    } catch (error) {
      // Another server may have initialized the root account at the same time.
      console.warn('Unable to initialize the root admin account:', error instanceof Error ? error.message : error);
    }
    accounts = await readAccountsFromPrimaryStore();
  }
  return accounts;
}

export async function getAdminAccountByEmail(email: string): Promise<AdminAccountRecord | null> {
  const normalized = normalizeEmail(email);
  const find = () => dbQuery<DbAdminRow>(
    `SELECT ${ACCOUNT_COLUMNS} FROM admin_accounts WHERE LOWER(BTRIM(email)) = $1 LIMIT 2`, [normalized],
  );
  let result = await find();
  if (!result) throw new AdminAccountStorageError();
  if (!result.rows.length) {
    // Preserve first-time bootstrap/import, but never authenticate a disk-only row.
    await getAdminAccounts();
    result = await find();
    if (!result) throw new AdminAccountStorageError();
  }
  if (result.rows.length > 1) throw new Error('More than one administrator uses this email. Contact the owner.');
  return result.rows[0] ? fromDb(result.rows[0]) : null;
}

export async function getAdminAccountById(id: string): Promise<AdminAccountRecord | null> {
  const result = await dbQuery<DbAdminRow>(`SELECT ${ACCOUNT_COLUMNS} FROM admin_accounts WHERE id = $1`, [id]);
  // Session checks fail closed during outages, including the default database configuration.
  return result?.rows[0] ? fromDb(result.rows[0]) : null;
}

export function toPublicAdminAccount(account: AdminAccountRecord): PublicAdminAccount {
  return {
    id: account.id,
    email: account.email,
    role: account.isRoot ? 'admin·root' : 'Admin',
    isRoot: account.isRoot,
    status: account.status,
    createdAt: account.createdAt,
    lastLogin: account.lastLogin,
    permissions: account.permissions ?? [],
    displayName: account.displayName || '',
  };
}

export async function verifyAdminPassword(account: AdminAccountRecord, password: string): Promise<boolean> {
  if (!password || password.length > 256) return false;
  const computed = Buffer.from(await makePasswordHash(password, account.passwordSalt), 'hex');
  const expected = Buffer.from(account.passwordHash, 'hex');
  return computed.length === expected.length && timingSafeEqual(computed, expected);
}

async function confirmSavedPassword(id: string, password: string): Promise<AdminAccountRecord> {
  const result = await dbQuery<DbAdminRow>(`SELECT ${ACCOUNT_COLUMNS} FROM admin_accounts WHERE id = $1`, [id]);
  if (!result) throw new AdminAccountStorageError();
  const saved = result.rows[0] ? fromDb(result.rows[0]) : null;
  if (!saved || !(await verifyAdminPassword(saved, password))) throw new AdminCredentialsChangedError();
  return saved;
}

async function updateAccount(id: string, patch: Partial<AdminAccountRecord>): Promise<boolean> {
  const result = await dbQuery(
    `UPDATE admin_accounts SET
      password_hash = COALESCE($2, password_hash), password_salt = COALESCE($3, password_salt),
      status = COALESCE($4, status), last_login = COALESCE($5, last_login),
      permissions = COALESCE($6::jsonb, permissions), display_name = COALESCE($7, display_name),
      session_version = session_version + CASE WHEN $8 THEN 1 ELSE 0 END
      WHERE id = $1 RETURNING session_version`,
    [id, patch.passwordHash ?? null, patch.passwordSalt ?? null, patch.status ?? null,
      patch.lastLogin ?? null, patch.permissions ? JSON.stringify(patch.permissions) : null,
      patch.displayName ?? null, Boolean(patch.passwordHash || patch.status)],
  );
  if (!result) throw new AdminAccountStorageError();
  if (result?.rows[0]) patch.sessionVersion = Number(result.rows[0].session_version);

  if (!(result.rowCount || 0)) return false;
  const accounts = readFileAccounts();
  const index = accounts.findIndex(account => account.id === id);
  if (index >= 0) {
    accounts[index] = { ...accounts[index], ...patch };
    writeFileAccounts(accounts);
  }
  return true;
}

export async function updateAdminPassword(id: string, newPassword: string): Promise<boolean> {
  ensureComplexPassword(newPassword);
  const salt = randomBytes(16).toString('hex');
  const passwordHash = await makePasswordHash(newPassword, salt);
  const updated = await updateAccount(id, { passwordHash, passwordSalt: salt });
  if (updated) await confirmSavedPassword(id, newPassword);
  return updated;
}

// Issue a session only if the credential version verified by login is still current.
export async function completeAdminSignIn(account: AdminAccountRecord): Promise<AdminAccountRecord | null> {
  const result = await dbQuery<DbAdminRow>(
    `UPDATE admin_accounts SET last_login = CURRENT_TIMESTAMP
     WHERE id = $1 AND status = 'Active' AND session_version = $2
       AND password_hash = $3 AND password_salt = $4 RETURNING ${ACCOUNT_COLUMNS}`,
    [account.id, account.sessionVersion, account.passwordHash, account.passwordSalt],
  );
  if (!result) throw new AdminAccountStorageError();
  return result.rows[0] ? fromDb(result.rows[0]) : null;
}

export async function createAdminAccount(email: string, password: string, permissions: unknown = [], displayName = ''): Promise<AdminAccountRecord> {
  const normalized = normalizeEmail(email);
  if (normalized.length > 255) throw new Error('Email address must be 255 characters or fewer.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) throw new Error('Enter a valid email address.');
  if ((await getAdminAccounts()).some((account) => account.email === normalized)) {
    throw new Error('An admin account with this email already exists.');
  }
  return insertAccount({ email: normalized, password, isRoot: false, permissions: validateAdminPermissions(permissions), displayName });
}

export async function setAdminPermissions(id: string, permissions: unknown, displayName: string): Promise<boolean> {
  const account = await getAdminAccountById(id);
  if (!account || account.isRoot) return false;
  return updateAccount(id, { permissions: validateAdminPermissions(permissions), displayName: displayName.trim().slice(0, 120) });
}

export async function setAdminStatus(id: string, status: 'Active' | 'Suspended'): Promise<boolean> {
  const account = await getAdminAccountById(id);
  if (!account || account.isRoot) return false;
  return updateAccount(id, { status });
}

export async function removeAdminAccount(id: string): Promise<boolean> {
  const account = await getAdminAccountById(id);
  if (!account || account.isRoot) return false;
  const result = await dbQuery(`DELETE FROM admin_accounts WHERE id = $1 AND is_root = FALSE RETURNING id`, [id]);
  if (!result) throw new AdminAccountStorageError();
  if (!(result.rowCount || 0)) return false;
  writeFileAccounts(readFileAccounts().filter(entry => entry.id !== id));
  return true;
}

export async function bootstrapRootAdmin(email: string, password: string): Promise<AdminAccountRecord> {
  const existingRoot = (await getAdminAccounts()).find((account) => account.isRoot);
  if (existingRoot) throw new Error('The main admin account is already set up. Please sign in.');
  const normalized = normalizeEmail(email);
  if (normalized.length > 255) throw new Error('Email address must be 255 characters or fewer.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) throw new Error('Enter a valid email address.');
  if ((await getAdminAccounts()).some((account) => account.email === normalized)) throw new Error('An account with this email already exists.');
  return insertAccount({ email: normalized, password, isRoot: true });
}
