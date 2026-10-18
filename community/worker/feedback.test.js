import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { webcrypto } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { barkKey, feedbackApi, deliverFeedbackNotifications } from './feedback.js'
import { dashboardReturn } from '../web/src/services/navigation'
import worker from './index.js'
let db, env
const admin = { id: 1 }, alice = { id: 2 }, bob = { id: 3 }
function d1(sqlite) {
  return { prepare(sql) { let values = []; const s = { bind(...args) { values = args; return s }, first: async () => sqlite.prepare(sql).get(...values) || null, all: async () => ({ results: sqlite.prepare(sql).all(...values) }), run: async () => ({ meta: sqlite.prepare(sql).run(...values) }) }; return s },
    batch: async statements => { sqlite.exec('BEGIN'); try { const results = []; for (const s of statements) results.push(await s.run()); sqlite.exec('COMMIT'); return results } catch(e) { sqlite.exec('ROLLBACK'); throw e } } }
}
beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto)
  db = new DatabaseSync(':memory:')
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE users(id INTEGER PRIMARY KEY,username TEXT,login TEXT,role TEXT); INSERT INTO users VALUES(1,'admin','admin','admin'),(2,'alice','alice','user'),(3,'bob','bob','user')")
  db.exec(readFileSync(new URL('../migrations/0015_feedback.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('../migrations/0016_feedback_inbox.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('../migrations/0017_bark_test.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('../migrations/0018_bark_test_lease.sql', import.meta.url), 'utf8'))
  env = { DB: d1(db), SITE_ORIGIN: 'https://nstrans.221129.xyz', CLIENT_ACCESS_SECRET: 'fixture-only' }
})
afterEach(() => { db.close(); vi.unstubAllGlobals() })
async function call(path, method = 'GET', body, user = alice) {
  return feedbackApi(new Request(`${env.SITE_ORIGIN}${path}`, { method, ...(method !== 'GET' ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}) }), env, user)
}
const prefs = (user, extra = {}) => call('/api/account/notifications','PATCH',{ barkKey: 'fixture-device-key', barkEnabled: true, ...extra },user)
const create = async (user = alice) => (await (await call('/api/feedback','POST',{title: 'fixture feedback',body: 'private test text'}, user)).json()).id
const rows = () => db.prepare('SELECT * FROM feedback_notifications ORDER BY rowid').all()
it('tests only the caller saved Bark key, rate-limits attempts, and preserves opt-out', async () => {
  await prefs(alice,{barkEnabled:false})
  const request = () => new Request(env.SITE_ORIGIN+'/api/account/notifications/test',{method:'POST'})
  const fetcher = vi.fn(async()=>Response.json({code:200}))
  expect((await feedbackApi(request(),env,bob,undefined,fetcher)).status).toBe(400)
  expect((await feedbackApi(request(),env,null,undefined,fetcher)).status).toBe(401)
  const result=await feedbackApi(request(),env,alice,undefined,fetcher)
  expect(result.status).toBe(200)
  expect(await result.json()).toEqual({ok:true,provider:'Bark',code:200})
  expect(fetcher.mock.calls[0][0]).toBe('https://api.day.app/push')
  expect(fetcher.mock.calls[0][1].redirect).toBe('manual')
  expect(JSON.parse(fetcher.mock.calls[0][1].body)).toMatchObject({device_key:'fixture-device-key',title:'NSTrans 测试通知'})
  expect((await feedbackApi(request(),env,alice,undefined,fetcher)).status).toBe(429)
  expect(fetcher).toHaveBeenCalledTimes(1)
  expect(db.prepare('SELECT bark_enabled FROM feedback_notification_settings WHERE user_id=2').get().bark_enabled).toBe(0)
  expect(db.prepare('SELECT COUNT(*) total FROM feedback_threads').get().total).toBe(0)
  db.exec("UPDATE feedback_notification_settings SET last_test_at=datetime('now','-2 minutes')")
  const failure=await feedbackApi(request(),env,alice,undefined,async()=>Response.json({code:400,message:'sensitive provider error'},{status:400}))
  expect(failure.status).toBe(502)
  expect(await failure.text()).not.toContain('sensitive provider error')
  expect(db.prepare('SELECT test_lease FROM feedback_notification_settings WHERE user_id=2').get().test_lease).toBeNull()
  expect((await feedbackApi(request(),env,alice,undefined,fetcher)).status).toBe(200)
})
it('does not count failures or timeouts and blocks concurrent tests', async () => {
  await prefs(alice,{barkKey:'https://api.day.app/fixture-device-key/标题/内容?group=test'})
  const request = () => new Request(env.SITE_ORIGIN+'/api/account/notifications/test',{method:'POST'})
  let release
  const pending = feedbackApi(request(),env,alice,undefined,()=>new Promise(resolve=>{release=resolve}))
  await vi.waitFor(()=>expect(release).toBeTypeOf('function'))
  expect((await feedbackApi(request(),env,alice,undefined,vi.fn())).status).toBe(429)
  release(Response.json({code:400},{status:400}))
  expect((await pending).status).toBe(502)
  expect(db.prepare('SELECT last_test_at,test_lease FROM feedback_notification_settings WHERE user_id=2').get()).toMatchObject({last_test_at:null,test_lease:null})
  expect((await feedbackApi(request(),env,alice,undefined,async()=>{throw new Error('timeout')})).status).toBe(502)
  const send=vi.fn(async()=>Response.json({code:200}))
  expect((await feedbackApi(request(),env,alice,undefined,send)).status).toBe(200)
  expect(JSON.parse(send.mock.calls[0][1].body).device_key).toBe('fixture-device-key')
})
it('supports public reads, requires login for writes and rejects malformed input', async () => {
  expect((await call('/api/feedback','GET',undefined,null)).status).toBe(200)
  expect((await call('/api/feedback','POST',{title:'a',body:'b'},null)).status).toBe(401)
  for (const body of [null,[],{}, {title:'a',body:'x'.repeat(4001)}]) expect((await call('/api/feedback','POST',body)).status).toBe(400)
  expect((await call('/api/account/notifications','PATCH',{barkKey:123})).status).toBe(400)
  expect((await call('/api/account/notifications','PATCH',{barkEnabled:'true'})).status).toBe(400)
})
it('does not follow redirects or count a redirect response as successful', async () => {
  await prefs(alice)
  const req=()=>new Request(env.SITE_ORIGIN+'/api/account/notifications/test',{method:'POST'})
  const fetcher=vi.fn(async()=>new Response(null,{status:302,headers:{location:'https://evil.test'}}))
  expect((await feedbackApi(req(),env,alice,undefined,fetcher)).status).toBe(502)
  expect(fetcher.mock.calls[0][1].redirect).toBe('manual')
  expect(db.prepare('SELECT last_test_at FROM feedback_notification_settings WHERE user_id=2').get().last_test_at).toBeNull()
})
it('enforces session authentication and same-origin checks in the real Worker router', async () => {
  db.exec("ALTER TABLE users ADD COLUMN avatar_url TEXT; ALTER TABLE users ADD COLUMN github_id INTEGER DEFAULT 1; ALTER TABLE users ADD COLUMN password_hash TEXT; CREATE TABLE sessions(token_hash TEXT,user_id INTEGER,expires_at TEXT)")
  const hash=[...new Uint8Array(await webcrypto.subtle.digest('SHA-256',new TextEncoder().encode('fixture-session')))].map(x=>x.toString(16).padStart(2,'0')).join('')
  db.prepare("INSERT INTO sessions VALUES(?,2,datetime('now','+1 hour'))").run(hash)
  const make=(origin,cookie=true)=>new Request(env.SITE_ORIGIN+'/api/feedback',{method:'POST',headers:{origin,...(cookie?{cookie:'session=fixture-session'}:{})},body:JSON.stringify({title:'test',body:'test'})})
  expect((await worker.fetch(make(env.SITE_ORIGIN,false),env)).status).toBe(401)
  expect((await worker.fetch(make('https://evil.test'),env)).status).toBe(403)
  expect((await worker.fetch(make(env.SITE_ORIGIN),env)).status).toBe(201)
})
it('notifies admins on new feedback and only the selected comment author on replies', async () => {
  await prefs(admin); await prefs(alice); await prefs(bob)
  const id = await create()
  expect(rows()).toMatchObject([{user_id:1,kind:'feedback',channel:'bark'}])
  const root = db.prepare('SELECT id FROM feedback_comments WHERE thread_id=?').get(id).id
  const reply = await (await call(`/api/feedback/${id}/replies`,'POST',{body:'reply',parentId:root},bob)).json()
  expect(rows().at(-1)).toMatchObject({user_id:2,kind:'reply'})
  await call(`/api/feedback/${id}/replies`,'POST',{body:'nested',parentId:reply.id},alice)
  expect(rows().at(-1)).toMatchObject({user_id:3,kind:'reply'})
  const before = rows().length
  await call(`/api/feedback/${id}/replies`,'POST',{body:'self',parentId:root},alice)
  expect(rows()).toHaveLength(before)
  const other = await create(bob)
  expect((await call(`/api/feedback/${other}/replies`,'POST',{body:'wrong parent',parentId:root},alice)).status).toBe(404)
})
it('keeps Bark secrets encrypted, permits only official destinations and exposes only owner settings', async () => {
  expect(barkKey('https://api.day.app/fixture-device-key/')).toBe('fixture-device-key')
  expect(barkKey('https://api.day.app/fixture-device-key/标题/内容?url=https://evil.test')).toBe('fixture-device-key')
  for (const key of ['https://evil.test/fixture-device-key','https://api.day.app/x?y=z','http://127.0.0.1/private']) expect(() => barkKey(key)).toThrow()
  const result = await (await prefs(alice)).json()
  expect(result).toMatchObject({barkConfigured:true,barkEnabled:true})
  expect(JSON.stringify(result)).not.toContain('fixture-device-key')
  expect(db.prepare('SELECT bark_secret FROM feedback_notification_settings WHERE user_id=2').get().bark_secret).not.toContain('fixture-device-key')
  expect((await (await call('/api/account/notifications','GET',undefined,bob)).json()).barkConfigured).toBe(false)
})
it('removes email settings and endpoints', async () => {
  expect((await call('/api/account/notifications/verify-email','POST',{})).status).toBe(404)
  expect((await call('/api/account/notifications/confirm-email','POST',{})).status).toBe(404)
  expect(db.prepare('PRAGMA table_info(feedback_notification_settings)').all().map(x=>x.name)).toEqual(['user_id','bark_enabled','bark_secret','updated_at','last_test_at','test_lease','test_lease_until'])
  expect(db.prepare("SELECT name FROM sqlite_master WHERE name='feedback_email_verifications'").get()).toBeUndefined()
})
it('delivers without exposing comment text, avoids duplicate claims and retries failures only three times', async () => {
  await prefs(admin); await create()
  const fetcher = vi.fn(async () => Response.json({code:200}))
  await deliverFeedbackNotifications(env,fetcher)
  expect(rows()[0]).toMatchObject({status:'sent',attempts:1})
  expect(fetcher.mock.calls[0][1].redirect).toBe('manual')
  expect(fetcher.mock.calls[0][0]).toBe('https://api.day.app/push')
  expect(fetcher.mock.calls[0][1].body).not.toContain('private test text')
  await deliverFeedbackNotifications(env,fetcher)
  expect(fetcher).toHaveBeenCalledTimes(1)
  await create()
  const failed = vi.fn(async () => new Response('sensitive failure', {status:500}))
  for (let i=0;i<3;i++) { db.exec("UPDATE feedback_notifications SET retry_at=datetime('now','-1 minute')"); await deliverFeedbackNotifications(env,failed) }
  expect(rows()[1]).toMatchObject({status:'failed',attempts:3,last_error:'Bark 推送失败'})
  expect(JSON.stringify(rows())).not.toContain('sensitive failure')
})
it('creates unread inbox notifications without any preferences and isolates read operations by owner', async () => {
  const id = await create()
  expect(rows()).toHaveLength(0)
  const list = await (await call('/api/account/inbox','GET',undefined,admin)).json()
  expect(list).toMatchObject({unreadCount:1,total:1,items:[{kind:'feedback',title:'fixture feedback',author:'alice',read_at:null}]})
  expect((await (await call('/api/account/inbox/count','GET',undefined,alice)).json()).unreadCount).toBe(0)
  await call('/api/account/inbox/read','POST',{ids:[list.items[0].id]},alice)
  expect((await (await call('/api/account/inbox/count','GET',undefined,admin)).json()).unreadCount).toBe(1)
  await call('/api/account/inbox/read','POST',{ids:[list.items[0].id]},admin)
  expect((await (await call('/api/account/inbox/count','GET',undefined,admin)).json()).unreadCount).toBe(0)
  await call(`/api/feedback/${id}/replies`,'POST',{body:'reply'},bob)
  const aliceInbox = await (await call('/api/account/inbox','GET',undefined,alice)).json()
  expect(aliceInbox).toMatchObject({unreadCount:1,items:[{kind:'reply',author:'bob'}]})
  await call('/api/account/inbox/read','POST',{all:true},alice)
  expect((await (await call('/api/account/inbox/count','GET',undefined,alice)).json()).unreadCount).toBe(0)
  expect((await call('/api/account/inbox/read','POST',{ids:[]})).status).toBe(400)
  expect((await call('/api/account/inbox/read','POST',{all:'true'})).status).toBe(400)
  expect((await call('/api/account/inbox','GET',undefined,null)).status).toBe(401)
  const root=db.prepare('SELECT id FROM feedback_comments WHERE thread_id=? AND parent_id IS NULL').get(id).id
  await call(`/api/feedback/${id}/replies`,'POST',{body:'self',parentId:root},alice)
  expect((await (await call('/api/account/inbox/count','GET',undefined,alice)).json()).unreadCount).toBe(0)
})
it('cancels queued notifications after opt-out, paginates to the target reply and allows safe login return paths', async () => {
  await prefs(admin); const id = await create()
  await call('/api/account/notifications','PATCH',{barkEnabled:false},admin)
  const fetcher = vi.fn()
  await deliverFeedbackNotifications(env,fetcher)
  expect(fetcher).not.toHaveBeenCalled(); expect(rows()[0].status).toBe('cancelled')
  const insert=db.prepare('INSERT INTO feedback_comments(id,thread_id,user_id,body) VALUES(?,?,?,?)')
  for(let i=0;i<55;i++) insert.run(`fixture-${i}`,id,2,'text')
  const result=await (await call(`/api/feedback/${id}?comment=fixture-54`)).json()
  expect(result.page).toBe(2);expect(result.comments.at(-1).id).toBe('fixture-54')
  expect(dashboardReturn(`/feedback/${id}#comment-fixture-54`)).toContain('/feedback/')
  for(const path of ['https://evil.test','//evil.test','/dashboardevil','/feedback/../auth/logout']) expect(dashboardReturn(path)).toBe(null)
})
