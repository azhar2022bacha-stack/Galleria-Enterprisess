// Run with SUPPORT_TEST_DATABASE_URL pointing at a local PostgreSQL test database.
// Each run has a private schema and an empty working directory for the JSON backup.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const ts = require('typescript');
const { Client } = require('pg');
const root = process.cwd();
const url = new URL(process.env.SUPPORT_TEST_DATABASE_URL);
assert.ok(['localhost', '127.0.0.1'].includes(url.hostname));
const schema = 'inbox_' + randomUUID().replaceAll('-', '');
const client = new Client({ connectionString: url.toString() });
url.searchParams.set('options', '-c search_path=' + schema);
process.env.DATABASE_URL = url.toString();
process.env.ADMIN_SESSION_SECRET = randomUUID();
process.env.SELLER_SESSION_SECRET = randomUUID();
delete process.env.ADMIN_ROOT_PASSWORD;
delete process.env.DATABASE_SSL;

// Compile only the route and its imports, including the project's @/ alias.
require.extensions['.ts'] = (mod, file) => {
  const source = fs.readFileSync(file, 'utf8').replaceAll("from '@/", "from '" + path.join(root, 'src').replaceAll('\\', '/') + '/');
  mod._compile(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }
  }).outputText, file);
};

async function run() {
  await client.connect();
  await client.query('CREATE SCHEMA ' + schema);
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'support-test-'));
  process.chdir(temp);
  const db = require(path.join(root, 'src/lib/db.ts'));
  try {
    assert.ok(await db.initDb());
    const pool = db.getPool();
    assert.equal((await pool.query('SELECT current_schema() AS name')).rows[0].name, schema);
    await pool.query("INSERT INTO admin_accounts (id,email,role,is_root,status,password_hash,password_salt) VALUES ('admin','admin@example.test','Admin',true,'Active','x','x')");
    const { GET, POST } = require(path.join(root, 'src/app/api/support/route.ts'));
    const { createAdminSessionToken } = require(path.join(root, 'src/lib/adminSession.ts'));
    const { createSellerSessionToken } = require(path.join(root, 'src/lib/sellerSession.ts'));
    const admin = 'admin_session=' + createAdminSessionToken({ id: 'admin' });
    const email = 'one@example.test';
    const seller = 'seller_session_email=' + createSellerSessionToken(email);
    const get = (query, cookie = admin) => GET(new Request('http://localhost/api/support?' + query, { headers: { cookie } }));
    const post = async (cookie, data) => {
      const response = await POST(new Request('http://localhost/api/support', {
        method: 'POST', headers: { cookie }, body: JSON.stringify(data)
      }));
      assert.equal(response.status, 200);
      return response.json();
    };
    await post(seller, { role: 'seller', action: 'send', text: 'Seller message' });
    fs.renameSync('src/data/support_chats.json', 'saved.json');
    const thread = 'role=admin&email=' + encodeURIComponent(email);
    const first = await (await get(thread)).json();
    assert.equal(first.chats[0]?.messages[0]?.text, 'Seller message', 'A database-only message must reach Admin Support');
    console.log('Database-only seller message received.');
    const inbox = 'role=admin&view=inbox';
    assert.equal((await get(inbox, '')).status, 401);
    assert.equal((await get(inbox, seller)).status, 401);
    assert.equal((await get('role=seller&email=other@example.test', seller)).status, 403);
    const second = 'two@example.test';
    const other = 'seller_session_email=' + createSellerSessionToken(second);
    await post(other, { role: 'seller', action: 'send', text: 'Second seller' });
    const photo = 'data:image/png;base64,' + 'A'.repeat(100000);
    await post(other, { role: 'seller', action: 'profile', photo });
    await pool.query("INSERT INTO support_messages (id,conversation_id,role,text,attachment,created_at) SELECT 'old-'||i,c.id,'seller','older',jsonb_build_object('url',$1::text,'type','image/png'),now()-i*interval '1 minute' FROM support_conversations c CROSS JOIN generate_series(1,100) i WHERE c.seller_email=$2", [photo, second]);
    await pool.query(`INSERT INTO support_messages(id,conversation_id,role,text,hidden_for)
      SELECT 'hidden',id,'seller','private','["admin"]'::jsonb FROM support_conversations WHERE seller_email=$1`, [second]);
    const started = performance.now();
    const raw = await (await get(inbox)).text();
    const list = JSON.parse(raw);
    assert.equal(list.chats.length, 2);
    assert.equal(list.chats[0].email, second);
    assert.equal(list.chats[0].unreadCount, 101);
    assert.equal(list.chats[0].messages.length, 1);
    assert.equal(list.chats[0].messages[0].text, 'Second seller');
    assert.equal(list.chats[1].messages[0].text, 'Seller message');
    assert.ok(raw.length < 2048 && !raw.includes('data:image'));
    console.log('100 large attachments, inbox bytes:', Buffer.byteLength(raw), 'elapsed ms:', Math.round(performance.now() - started));
    const photoQuery = list.profiles[second].split('?')[1];
    assert.equal((await get(photoQuery, seller)).status, 401);
    assert.equal((await get(photoQuery)).headers.get('content-type'), 'image/png');
    assert.equal((await (await get(thread)).json()).profiles[second], undefined);
    const summary = await (await get('summary=1')).json();
    assert.equal(summary.unreadCount, 102);
    assert.equal(summary.incomingIds.length, 102);
    assert.ok(!summary.incomingIds.includes('hidden'));
    await post(admin, { role: 'admin', action: 'heartbeat', email });
    assert.equal((await (await get('summary=1')).json()).unreadCount, 101);
    await post(admin, { role: 'admin', action: 'send', email, text: 'Admin response' });
    const reply = await (await get('role=seller', seller)).json();
    assert.deepEqual(reply.chats[0].messages.map(m => m.text), ['Seller message', 'Admin response']);
    assert.equal(reply.chats[0].messages[0].read, true);
    assert.equal(reply.chats.length, 1);
    assert.equal((await (await get('role=seller&summary=1', seller)).json()).unreadCount, 1);
    assert.equal((await (await get(inbox)).json()).chats[0].email, email);
    console.log('Access control, hidden messages, counts, ordering, read receipts and replies passed.');
    // Simulate a file-only send during an outage, then verify reconnection
    // restores the new message without duplicating previously saved ones.

    const connected = db.isDbConnected;
    db.isDbConnected = async () => false;
    await post(seller, { role: 'seller', action: 'send', text: 'Offline send' });
    const fallback = await (await get(inbox)).json();
    assert.equal(fallback.chats[0].messages[0].text, 'Offline send');
    assert.equal(fallback.chats[0].unreadCount, 1);
    db.isDbConnected = connected;
    assert.equal((await (await get(inbox)).json()).chats[0].messages[0].text, 'Offline send');
    fs.renameSync('src/data/support_chats.json', 'outage.json');
    const recovered = await (await get(thread)).json();
    assert.deepEqual(recovered.chats[0].messages.map(m => m.text), ['Seller message', 'Admin response', 'Offline send']);
    console.log('File fallback and database recovery passed.');

    const firstId = recovered.chats[0].messages[0].id;
    const adminId = recovered.chats[0].messages.find(m => m.text === 'Admin response').id;
    const postStatus = async (cookie, data) => (await POST(new Request('http://localhost/api/support', {
      method: 'POST', headers: { cookie }, body: JSON.stringify(data),
    }))).status;
    for (const messageId of [firstId, adminId]) {
      for (const action of ['delete', 'deleteForMe']) {
        assert.equal(await postStatus(seller, { email, role: 'seller', action, messageId }), 403);
      }
    }
    assert.equal(await postStatus(seller, { email, role: 'admin', action: 'delete', messageId: firstId }), 401);
    const quote = await post(seller, { role: 'seller', action: 'send', text: 'Reply survives', replyTo: adminId });
    assert.equal(quote.chat.messages.at(-1).reply, 'Admin response');
    const noteStore = require(path.join(root, 'src/lib/sellerNotificationsServer.ts'));
    const hasNotice = () => noteStore.getSellerNotificationsServer(email).some(n => n.dedupeKey === 'support-message:' + adminId);
    assert.ok(hasNotice());
    await post(admin, { email: second, role: 'admin', action: 'delete', messageId: adminId });
    assert.ok((await (await get(thread)).json()).chats[0].messages.some(m => m.id === adminId));
    await post(admin, { email, role: 'admin', action: 'delete', messageId: adminId });
    await post(admin, { email, role: 'admin', action: 'delete', messageId: adminId });
    assert.equal(hasNotice(), false);
    const attachment = { url: 'data:image/png;base64,AAAA', type: 'image/png', name: 'removal-test.png' };
    const withFile = await post(seller, { role: 'seller', action: 'send', text: 'File caption', attachment });
    const imageId = withFile.chat.messages.at(-1).id;
    db.isDbConnected = async () => false;
    await post(admin, { email, role: 'admin', action: 'delete', messageId: imageId });
    await post(seller, { role: 'seller', action: 'send', text: 'After offline deletion' });
    assert.ok(!fs.readFileSync('src/data/support_chats.json', 'utf8').includes('removal-test.png'));
    db.isDbConnected = connected;
    await post(admin, { email, role: 'admin', action: 'delete', messageId: firstId });
    for (const [query, cookie] of [[thread, admin], ['role=seller', seller]]) {
      const messages = (await (await get(query, cookie)).json()).chats[0].messages;
      assert.ok(messages.every(m => ![adminId, firstId, imageId].includes(m.id)));
      assert.equal(messages.find(m => m.text === 'Reply survives').reply, undefined);
      assert.ok(messages.some(m => m.text === 'After offline deletion'));
    }
    assert.equal((await pool.query('SELECT id FROM support_messages WHERE id = ANY($1::varchar[])', [[firstId, adminId, imageId]])).rowCount, 0);
    assert.equal((await (await get('role=seller', other)).json()).chats[0].messages.length, 102);
    console.log('Admin removal, seller permissions, replies, notifications, attachments and outage recovery passed.');
    const target = (await (await get('role=admin&email=' + second)).json()).chats[0];
    const management = {role:'admin',email:second,conversationId:target.id};
    await post(admin,{...management,action:'archiveChat'});
    assert.ok((await (await get(inbox)).json()).chats.find(c=>c.email===second).presence.adminArchived);
    await post(other,{role:'seller',action:'send',text:'Archived incoming'});
    assert.ok((await (await get(inbox)).json()).chats.find(c=>c.email===second).presence.adminArchived);
    await post(admin,{...management,action:'restoreChat'});
    assert.equal((await (await get(inbox)).json()).chats.find(c=>c.email===second).presence.adminArchived,0);
    const denied=await POST(new Request('http://localhost/api/support',{method:'POST',headers:{cookie:other},body:JSON.stringify({...management,role:'seller',action:'deleteChat'})}));
    assert.equal(denied.status,400);
    await post(admin,{...management,action:'deleteChat'});
    await post(admin,{...management,action:'deleteChat'});
    assert.ok(!(await (await get(inbox)).json()).chats.some(c=>c.email===second));
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM support_messages WHERE conversation_id=$1',[target.id])).rows[0].n,0);
    assert.ok(!fs.readFileSync('src/data/support_chats.json','utf8').includes(second));
    await post(other,{role:'seller',action:'heartbeat'});
    assert.ok(!(await (await get(inbox)).json()).chats.some(c=>c.email===second));
    await post(other,{role:'seller',action:'send',text:'Fresh chat'});
    const stale=await POST(new Request('http://localhost/api/support',{method:'POST',headers:{cookie:admin},body:JSON.stringify({...management,action:'deleteChat'})}));
    assert.equal(stale.status,400);
    assert.deepEqual((await (await get('role=admin&email='+second)).json()).chats[0].messages.map(m=>m.text),['Fresh chat']);
    console.log('Archive, restore, archived incoming messages, permission checks, whole-chat deletion, retry and stale deletion passed.');
  } finally {
    await db.getPool().end();
    process.chdir(root);
    fs.rmSync(temp, { recursive: true, force: true });
    await client.query('DROP SCHEMA ' + schema + ' CASCADE');
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => client.end());
