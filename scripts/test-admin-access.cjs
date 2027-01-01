// Uses an isolated schema and empty disk backup directory. Never targets live data.
// ADMIN_ACCESS_TEST_DATABASE_URL must reference localhost.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const ts = require('typescript');
const { Client } = require('pg');
const { spawnSync } = require('node:child_process');
const root = process.cwd();
const url = new URL(process.env.ADMIN_ACCESS_TEST_DATABASE_URL);
assert.ok(['localhost', '127.0.0.1'].includes(url.hostname), 'Local test database required');
const schema = 'access_' + randomUUID().replaceAll('-', '');
const client = new Client({ connectionString: url.toString() });
url.searchParams.set('options', '-c search_path=' + schema);
process.env.DATABASE_URL = url.toString();
process.env.ADMIN_SESSION_SECRET = randomUUID();
delete process.env.ADMIN_ROOT_PASSWORD;
delete process.env.DATABASE_SSL;
require.extensions['.ts'] = (mod, file) => {
  const source = fs.readFileSync(file, 'utf8').replaceAll("from '@/", "from '" + path.join(root, 'src').replaceAll('\\', '/') + '/');
  mod._compile(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText, file);
};

async function run() {
  await client.connect();
  await client.query('CREATE SCHEMA ' + schema);
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'admin-access-test-'));
  process.chdir(temp);
  const db = require(path.join(root, 'src/lib/db.ts'));
  try {
    // Upgrade an existing account table with no permission columns.
    await client.query(`CREATE TABLE ${schema}.admin_accounts (
      id VARCHAR(100) PRIMARY KEY, email VARCHAR(255) UNIQUE NOT NULL,
      role VARCHAR(20) NOT NULL DEFAULT 'Admin', is_root BOOLEAN NOT NULL DEFAULT FALSE,
      status VARCHAR(20) NOT NULL DEFAULT 'Active', password_hash VARCHAR(255) NOT NULL,
      password_salt VARCHAR(255) NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), last_login TIMESTAMPTZ)`);
    await client.query(`INSERT INTO ${schema}.admin_accounts(id,email,password_hash,password_salt) VALUES ('legacy','legacy@example.test','hash','salt')`);
    assert.ok(await db.initDb());
    const pool = db.getPool();
    assert.equal((await pool.query('SELECT current_schema() AS name')).rows[0].name, schema);
    const accounts = require(path.join(root, 'src/lib/adminAccountsServer.ts'));
    const sessions = require(path.join(root, 'src/lib/adminSession.ts'));
    const policy = require(path.join(root, 'src/lib/adminPermissions.ts'));
    const route = require(path.join(root, 'src/app/api/admin/accounts/route.ts'));
    const login = require(path.join(root, 'src/app/api/admin/auth/login/route.ts'));
    const session = require(path.join(root, 'src/app/api/admin/auth/session/route.ts'));
    const support = require(path.join(root, 'src/app/api/support/route.ts'));
    const withdrawals = require(path.join(root, 'src/app/api/admin/withdrawals/route.ts'));
    const password = 'Local-Only-Test-Password9!';
    const owner = await accounts.bootstrapRootAdmin('owner@example.test', password);
    const ownerCookie = 'admin_session=' + sessions.createAdminSessionToken(owner);
    const request = (pathname, method = 'GET', cookie = ownerCookie, body) => new Request('http://localhost' + pathname, {
      method, headers: { cookie, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const call = (method, body, cookie = ownerCookie) => route[method](request('/api/admin/accounts', method, cookie, body));
    const denied = response => assert.ok([401, 403].includes(response.status));
    const legacy = await accounts.getAdminAccountById('legacy');
    assert.deepEqual(legacy.permissions, []);
    assert.equal(legacy.sessionVersion, 0);
    assert.equal(policy.canAccessAdminSection(legacy, 'support'), false);
    console.log('Existing-table migration preserves accounts and defaults to no delegated privileges.');

    const create = await call('POST', { email: 'HELP@example.test', password, confirmPassword: password, displayName: 'Support Team', permissions: ['support', 'consign_product_queries'] });
    assert.equal(create.status, 201);
    const created = (await create.json()).account;
    assert.deepEqual(created.permissions, ['support', 'consign_product_queries']);
    assert.equal(created.email, 'help@example.test');
    assert.equal(created.displayName, 'Support Team');
    assert.equal(created.passwordHash, undefined);
    assert.equal(created.passwordSalt, undefined);
    const stored = await accounts.getAdminAccountById(created.id);
    assert.notEqual(stored.passwordHash, password);
    assert.ok(await accounts.verifyAdminPassword(stored, password));
    assert.equal((await call('POST', { email: 'HELP@example.test', password, confirmPassword: password })).status, 400);
    assert.equal((await call('POST', { email: 'bad@example.test', password, confirmPassword: password, permissions: ['admin_access'] })).status, 400);
    assert.equal((await call('POST', { email: 'weak@example.test', password: 'weak', confirmPassword: 'weak' })).status, 400);

    const signedIn = await login.POST(request('/api/admin/auth/login', 'POST', '', { email: created.email, password }));
    assert.equal(signedIn.status, 200);
    const cookie = signedIn.headers.get('set-cookie').split(';')[0];
    assert.ok(signedIn.headers.get('set-cookie').includes('HttpOnly'));
    assert.ok((await signedIn.json()).account.lastLogin, 'Login response includes the committed login timestamp');
    assert.deepEqual((await (await session.GET(request('/api/admin/auth/session', 'GET', cookie))).json()).account.permissions, created.permissions);
    assert.equal((await support.GET(request('/api/support?role=admin&view=inbox', 'GET', cookie))).status, 200);
    denied(await withdrawals.GET(request('/api/admin/withdrawals', 'GET', cookie)));
    denied(await call('GET', undefined, cookie));
    denied(await call('POST', { email: 'hacker@example.test', password, confirmPassword: password, isRoot: true }, cookie));
    denied(await call('PATCH', { id: created.id, action: 'permissions', permissions: policy.ADMIN_PERMISSIONS.map(item => item.id) }, cookie));
    denied(await call('PATCH', { id: owner.id, action: 'reset-password', newPassword: password, confirmPassword: password }, cookie));
    denied(await call('DELETE', { id: owner.id }, cookie));
    assert.equal(await sessions.getRequestAdmin(request('/api/admin/new-unmapped-route', 'GET', cookie)), null);
    assert.equal(await sessions.getRequestAdmin(request('/api/admin/update-amount', 'POST', cookie)), null);
    assert.ok(await sessions.getRequestAdmin(request('/api/seller/products?email=seller@example.test', 'GET', cookie)));
    assert.equal(await sessions.getRequestAdmin(request('/api/seller/products', 'POST', cookie)), null);
    assert.ok(await sessions.getRequestAdmin(request('/api/admin/owners?view=merchants', 'GET', cookie)));
    assert.equal(await sessions.getRequestAdmin(request('/api/admin/owners', 'GET', cookie)), null);
    console.log('Sign-in, selected sections, shared read dependencies and privilege-escalation checks passed.');

    assert.equal((await call('PATCH', { id: created.id, action: 'permissions', permissions: ['withdrawals'], displayName: 'Finance' })).status, 200);
    denied(await support.GET(request('/api/support?role=admin', 'GET', cookie)));
    assert.ok(await sessions.getRequestAdmin(request('/api/admin/withdrawals', 'GET', cookie)));
    assert.equal((await accounts.getAdminAccountById(created.id)).displayName, 'Finance');
    assert.equal((await call('PATCH', { id: owner.id, action: 'permissions', permissions: [] })).status, 400);
    assert.equal((await call('PATCH', { id: owner.id, status: 'Suspended' })).status, 400);
    assert.equal((await call('DELETE', { id: owner.id })).status, 400);
    const rootAccount = await accounts.getAdminAccountById(owner.id);
    for (const item of policy.ADMIN_PERMISSIONS) assert.ok(policy.canAccessAdminSection(rootAccount, item.id));

    const wallet = require(path.join(root, 'src/app/api/admin/wallet-adjustments/route.ts'));
    assert.equal((await wallet.POST(request('/api/admin/wallet-adjustments', 'POST', cookie, {
      sellerEmail: 'seller@example.test', amount: 100, eventType: 'manual-adjustment',
    }))).status, 403, 'Withdrawal permission must not grant manual balance changes');

    assert.equal((await call('PATCH', { id: created.id, status: 'Suspended' })).status, 200);
    assert.equal(await sessions.getRequestAdmin(request('/api/admin/auth/session', 'GET', cookie)), null);
    assert.equal((await login.POST(request('/api/admin/auth/login', 'POST', '', { email: created.email, password }))).status, 403);
    assert.equal((await call('PATCH', { id: created.id, status: 'Active' })).status, 200);
    assert.equal(await sessions.getRequestAdmin(request('/api/admin/auth/session', 'GET', cookie)), null, 'Reactivation must not revive old sessions');
    const renewed = 'admin_session=' + sessions.createAdminSessionToken(await accounts.getAdminAccountById(created.id));
    const newPassword = 'New-Local-Test-Password9!';
    assert.equal((await call('PATCH', { id: created.id, action: 'reset-password', newPassword, confirmPassword: newPassword })).status, 200);
    assert.equal(await sessions.getRequestAdmin(request('/api/admin/auth/session', 'GET', renewed)), null);
    const reset = await accounts.getAdminAccountById(created.id);
    assert.equal(await accounts.verifyAdminPassword(reset, password), false);
    assert.ok(await accounts.verifyAdminPassword(reset, newPassword));
    const resetCookie = 'admin_session=' + sessions.createAdminSessionToken(reset);
    assert.equal((await call('PATCH', { action: 'change-password', currentPassword: newPassword, newPassword: password, confirmPassword: password }, resetCookie)).status, 200);
    assert.equal(await sessions.getRequestAdmin(request('/api/admin/auth/session', 'GET', resetCookie)), null);
    console.log('Live permission changes, protected owner, suspension, reactivation and password session revocation passed.');

    // Exact password handling, independent account edits and a fresh worker process.
    const specialPassword = '  Exact-Space-Ünicode9!  ';
    const multi = await accounts.createAdminAccount(' MixedCase@example.test ', specialPassword, ['support']);
    assert.equal((await login.POST(request('/api/admin/auth/login', 'POST', '', { email: ' MIXEDCASE@EXAMPLE.TEST ', password: specialPassword }))).status, 200);
    assert.equal((await login.POST(request('/api/admin/auth/login', 'POST', '', { email: multi.email, password: specialPassword.trim() }))).status, 401, 'Passwords must not be silently trimmed');
    const stale = await accounts.getAdminAccountById(multi.id);
    await Promise.all([
      accounts.setAdminPermissions(multi.id, ['consign_product_queries'], 'Updated team'),
      accounts.updateAdminPassword(multi.id, 'Fresh-Worker-Password9!'),
    ]);
    assert.equal(await accounts.completeAdminSignIn(stale), null, 'A reset during sign-in cannot issue an already-invalid session');
    const latest = await accounts.getAdminAccountById(multi.id);
    assert.deepEqual(latest.permissions, ['consign_product_queries']);

    // A stale/corrupt backup must not change the primary credential lookup.
    fs.writeFileSync('src/data/admin_accounts.json', '{corrupt-backup');
    const workerSource = `
      const fs = require(${JSON.stringify(require.resolve('node:fs'))});
      const ts = require(${JSON.stringify(require.resolve('typescript'))});
      const sourceRoot = ${JSON.stringify(root.replaceAll('\\', '/'))};
      require.extensions['.ts'] = (mod, file) => {
        const source = fs.readFileSync(file, 'utf8').replaceAll("from '@/", "from '" + sourceRoot + '/src/');
        mod._compile(ts.transpileModule(source, {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,file);
      };
      (async()=>{
        const login = require(sourceRoot+'/src/app/api/admin/auth/login/route.ts');
        const session = require(sourceRoot+'/src/app/api/admin/auth/session/route.ts');
        const credentials = JSON.parse(fs.readFileSync(0,'utf8'));
        const response = await login.POST(new Request('http://localhost/api/admin/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(credentials)}));
        if(response.status!==200)throw Error('Fresh-worker login failed: '+response.status);
        const cookie = response.headers.get('set-cookie').split(';')[0];
        const current = await session.GET(new Request('http://localhost/api/admin/auth/session',{headers:{cookie}}));
        if(current.status!==200)throw Error('Fresh-worker session failed');
        const data = await current.json();
        if(JSON.stringify(data.account.permissions)!=='["consign_product_queries"]')throw Error('Permissions changed');
        console.log('Fresh worker accepted saved credentials and retained assigned permissions.');
      })().catch(error=>{console.error(error.message);process.exitCode=1}).finally(async()=>{await require(sourceRoot+'/src/lib/db.ts').getPool().end()});
    `;
    const worker = spawnSync(process.execPath, ['-e', workerSource], {
      cwd: temp, env: process.env, input: JSON.stringify({ email: multi.email, password: 'Fresh-Worker-Password9!' }), encoding: 'utf8', timeout: 30_000,
    });
    assert.equal(worker.status, 0, worker.stderr || worker.stdout);
    console.log(worker.stdout.trim());

    // An optional backup write failure cannot turn committed credentials into a failed save.
    const rename = fs.renameSync;
    fs.renameSync = () => { throw new Error('Simulated backup volume failure'); };
    const backupFailure = await accounts.createAdminAccount('backup-test@example.test', password, ['support']);
    assert.ok(await accounts.updateAdminPassword(backupFailure.id, 'Backup-Test-Reset9!'));
    fs.renameSync = rename;
    assert.equal((await login.POST(request('/api/admin/auth/login', 'POST', '', { email: backupFailure.email, password: 'Backup-Test-Reset9!' }))).status, 200);
    console.log('Exact passwords, email normalization, concurrent edits, stale sessions and backup failures passed.');

    // The default PostgreSQL connection must not fall back to a different password
    // record just because DATABASE_URL was omitted from the environment.
    const configuredUrl = process.env.DATABASE_URL;
    const liveQuery = db.dbQuery;
    await accounts.getAdminAccounts(); // Populate the backup before simulating an outage.
    delete process.env.DATABASE_URL;
    db.dbQuery = async () => null;
    let rejectedReset = false;
    try { await accounts.updateAdminPassword(created.id, 'Unsaved-Reset-Password9!'); }
    catch { rejectedReset = true; }
    db.dbQuery = liveQuery;
    process.env.DATABASE_URL = configuredUrl;
    assert.ok(rejectedReset, 'A database outage must not report a disk-only password reset as saved');

    for (const omitUrl of [false, true]) {
      if (omitUrl) delete process.env.DATABASE_URL;
      db.dbQuery = async () => null;
      assert.equal((await login.POST(request('/api/admin/auth/login', 'POST', '', { email: created.email, password }))).status, 503, 'Storage outages must not be reported as invalid credentials');
      await assert.rejects(accounts.createAdminAccount('outage@example.test', password), accounts.AdminAccountStorageError);
      assert.equal(await accounts.getAdminAccountById(created.id), null);
      db.dbQuery = liveQuery;
      process.env.DATABASE_URL = configuredUrl;
    }
    assert.equal((await login.POST(request('/api/admin/auth/login', 'POST', '', { email: created.email, password }))).status, 200, 'Committed password still works after recovery');
    assert.equal((await login.POST(request('/api/admin/auth/login', 'POST', '', { email: created.email, password: 'Unsaved-Reset-Password9!' }))).status, 401);

    const query = db.dbQuery;
    db.dbQuery = async () => null;
    assert.equal(await sessions.getRequestAdmin(request('/api/admin/auth/session')), null, 'Database outage cannot authorize stale disk accounts');
    assert.equal(await accounts.setAdminPermissions(created.id, ['support'], ''), false);
    db.dbQuery = query;
    assert.equal((await accounts.getAdminAccountById(created.id)).permissions.includes('support'), false);
    const audit = JSON.stringify((await pool.query('SELECT * FROM admin_audit_log')).rows);
    assert.ok(audit.includes('Updated administrator permissions'));
    assert.ok(audit.includes('Reset administrator password'));
    assert.ok(!audit.includes(password) && !audit.includes(newPassword));
    assert.equal((await call('DELETE', { id: created.id })).status, 200);
    assert.equal(await accounts.getAdminAccountById(created.id), null);
    console.log('Fail-closed outage behavior, deletion and password-free server audit records passed.');
  } finally {
    await db.getPool().end();
    process.chdir(root);
    fs.rmSync(temp, { recursive: true, force: true });
    await client.query('DROP SCHEMA ' + schema + ' CASCADE');
    await client.end();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
