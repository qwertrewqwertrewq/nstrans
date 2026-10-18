const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } })
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }) }
const text = (value, max) => {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max || value.includes(String.fromCharCode(0))) fail(`内容不能为空且不能超过 ${max} 个字符`)
  return value.trim()
}
const statement = (env, sql, ...values) => env.DB.prepare(sql).bind(...values)
const author = 'COALESCE(u.username,u.login)'
const pageNumber = value => Math.min(10000, Math.max(1, Number.parseInt(value || '1', 10) || 1))
async function bodyOf(request) {
  if (Number(request.headers.get('content-length')) > 16000) fail('请求内容过大',413)
  const reader = request.body?.getReader(), decoder = new TextDecoder()
  let raw = '', size = 0
  if (reader) {
    try {
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > 16000) { await reader.cancel(); fail('请求内容过大',413) }
        raw += decoder.decode(value,{stream:true})
      }
      raw += decoder.decode()
    } finally { reader.releaseLock() }
  }
  let body
  try { body = JSON.parse(raw) } catch { fail('请求必须为 JSON') }
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail('请求必须为 JSON 对象')
  return body
}
const encode = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)))
const decode = value => Uint8Array.from(atob(value), char => char.charCodeAt(0))
async function secretKey(env) {
  if (!env.CLIENT_ACCESS_SECRET) fail('通知密钥存储未配置', 503)
  return crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${env.CLIENT_ACCESS_SECRET}:feedback-bark-v1`)), 'AES-GCM', false, ['encrypt','decrypt'])
}
async function protect(value, env) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  return JSON.stringify({ iv: encode(iv), data: encode(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await secretKey(env), new TextEncoder().encode(value))) })
}
async function unprotect(value, env) {
  const encrypted = JSON.parse(value)
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: decode(encrypted.iv) }, await secretKey(env), decode(encrypted.data)))
}
export function barkKey(value) {
  if (typeof value !== 'string') fail('Bark 密钥格式无效')
  let key = value.trim()
  if (key.startsWith('https://')) {
    let url
    try { url = new URL(key) } catch { fail('Bark 地址无效') }
    if (url.origin !== 'https://api.day.app' || url.username || url.password) fail('目前仅支持 https://api.day.app 的 Bark 地址')
    // Bark's copied example may include /title/body and query options.
    // Only extract the device key; never forward the supplied URL or its options.
    try { key = decodeURIComponent(url.pathname.split('/')[1] || '') } catch { fail('Bark 地址无效') }
  }
  if (!/^[A-Za-z0-9_-]{8,128}$/u.test(key)) fail('请填写 Bark 设备密钥或官方推送地址')
  return key
}
async function settingsFor(env, userId) {
  return await statement(env, 'SELECT * FROM feedback_notification_settings WHERE user_id=?', userId).first() || {}
}
function safeSettings(settings) {
  return { barkEnabled: Boolean(settings.bark_enabled), barkConfigured: Boolean(settings.bark_secret) }
}
export async function feedbackApi(request, env, user, context, fetcher = (...args) => fetch(...args)) {
  try {
    const url = new URL(request.url), path = url.pathname, method = request.method
    if (path === '/api/feedback' && method === 'GET') {
      const page = pageNumber(url.searchParams.get('page')), search = (url.searchParams.get('q') || '').trim().slice(0,100)
      const where = search ? 'WHERE instr(t.title,?)>0' : '', values = search ? [search] : []
      const count = await statement(env, `SELECT COUNT(*) total FROM feedback_threads t ${where}`, ...values).first()
      const rows = await statement(env, `SELECT t.*,${author} author,(SELECT COUNT(*)-1 FROM feedback_comments c WHERE c.thread_id=t.id) replies FROM feedback_threads t JOIN users u ON u.id=t.user_id ${where} ORDER BY t.updated_at DESC,t.id DESC LIMIT 20 OFFSET ?`, ...values,(page-1)*20).all()
      return json({ items: rows.results, total: count.total, page })
    }
    const detail = path.match(/^\/api\/feedback\/([\w-]+)$/u)
    if (detail && method === 'GET') {
      const thread = await statement(env, `SELECT t.*,${author} author FROM feedback_threads t JOIN users u ON u.id=t.user_id WHERE t.id=?`, detail[1]).first()
      if (!thread) fail('反馈不存在',404)
      let page = pageNumber(url.searchParams.get('page'))
      const target = url.searchParams.get('comment')
      if (target) {
        const rank = await statement(env,'SELECT COUNT(*) total FROM feedback_comments WHERE thread_id=? AND rowid<=(SELECT rowid FROM feedback_comments WHERE id=? AND thread_id=?)',thread.id,target,thread.id).first()
        if (rank.total) page = Math.ceil(rank.total / 50)
      }
      const rows = await statement(env, `SELECT c.*,${author} author,u.role,p.user_id parent_user_id,COALESCE(pu.username,pu.login) parent_author FROM feedback_comments c JOIN users u ON u.id=c.user_id LEFT JOIN feedback_comments p ON p.id=c.parent_id LEFT JOIN users pu ON pu.id=p.user_id WHERE c.thread_id=? ORDER BY c.created_at,c.rowid LIMIT 50 OFFSET ?`,thread.id,(page-1)*50).all()
      const count = await statement(env,'SELECT COUNT(*) total FROM feedback_comments WHERE thread_id=?',thread.id).first()
      return json({ thread, comments: rows.results, total: count.total, page })
    }
    if (!user) fail('请先登录 NSTrans 账号',401)
    if (path === '/api/account/notifications/test' && method === 'POST') {
      const settings = await settingsFor(env,user.id)
      if (!settings.bark_secret) fail('请先保存 Bark 设备密钥')
      const lease = crypto.randomUUID()
      const claim = await statement(env,"UPDATE feedback_notification_settings SET test_lease=?,test_lease_until=datetime('now','+30 seconds') WHERE user_id=? AND (last_test_at IS NULL OR last_test_at<=datetime('now','-1 minute')) AND (test_lease_until IS NULL OR test_lease_until<=CURRENT_TIMESTAMP)",lease,user.id).run()
      if (!claim.meta?.changes) fail('测试通知正在发送，或上次成功发送未满一分钟，请稍后重试',429)
      try {
        let key
        try { key = barkKey(await unprotect(settings.bark_secret,env)) } catch { fail('已保存的 Bark 密钥无法读取，请重新保存密钥',503) }
        const response = await fetcher('https://api.day.app/push',{method:'POST',headers:{'content-type':'application/json'},redirect:'manual',signal:AbortSignal.timeout(10000),body:JSON.stringify({device_key:key,title:'NSTrans 测试通知',body:'这是一条 Bark 推送测试。收到此消息表示设备通知链路正常。',url:`${env.SITE_ORIGIN}/dashboard/notifications`,group:'NSTrans'})})
        const result = await response.json().catch(()=>null)
        if (!response.ok || result?.code !== 200) {
          console.warn('Bark test rejected', {httpStatus:response.status,providerCode:Number.isInteger(result?.code)?result.code:null})
          fail(`Bark 未接受测试推送（HTTP ${response.status}${Number.isInteger(result?.code)?`，错误码 ${result.code}`:''}）`,502)
        }
        console.info('Bark test accepted', {httpStatus:response.status,providerCode:result.code})
        await statement(env,'UPDATE feedback_notification_settings SET last_test_at=CURRENT_TIMESTAMP WHERE user_id=? AND test_lease=?',user.id,lease).run()
        return json({ok:true,provider:'Bark',code:200})
      } catch(error) {
        if (error.status) throw error
        console.warn('Bark test transport failed', {reason:['TimeoutError','AbortError','TypeError'].includes(error.name)?error.name:'transport'})
        fail('连接 Bark 服务失败或超时，请稍后重试',502)
      } finally {
        await statement(env,'UPDATE feedback_notification_settings SET test_lease=NULL,test_lease_until=NULL WHERE user_id=? AND test_lease=?',user.id,lease).run()
      }
    }
    if (path === '/api/account/inbox/count' && method === 'GET') return json(await inboxCount(env,user.id))
    if (path === '/api/account/inbox' && method === 'GET') {
      const page = pageNumber(url.searchParams.get('page'))
      const count = await statement(env,'SELECT COUNT(*) total FROM feedback_inbox WHERE user_id=?',user.id).first()
      const rows = await statement(env,`SELECT n.id,n.kind,n.read_at,n.created_at,c.id comment_id,c.thread_id,t.title,${author} author FROM feedback_inbox n JOIN feedback_comments c ON c.id=n.comment_id JOIN feedback_threads t ON t.id=c.thread_id JOIN users u ON u.id=c.user_id WHERE n.user_id=? ORDER BY n.created_at DESC,n.rowid DESC LIMIT 20 OFFSET ?`,user.id,(page-1)*20).all()
      return json({items:rows.results,total:count.total,page,...await inboxCount(env,user.id)})
    }
    if (path === '/api/account/inbox/read' && method === 'POST') {
      const body = await bodyOf(request)
      if (body.all === true) await statement(env,'UPDATE feedback_inbox SET read_at=CURRENT_TIMESTAMP WHERE user_id=? AND read_at IS NULL',user.id).run()
      else {
        if (!Array.isArray(body.ids) || !body.ids.length || body.ids.length > 100 || body.ids.some(id=>typeof id!=='string' || !/^[\w-]{1,80}$/u.test(id))) fail('请提供 1–100 条通知 ID')
        await statement(env,`UPDATE feedback_inbox SET read_at=CURRENT_TIMESTAMP WHERE user_id=? AND read_at IS NULL AND id IN (${body.ids.map(()=>'?').join(',')})`,user.id,...body.ids).run()
      }
      return json(await inboxCount(env,user.id))
    }
    if (path === '/api/account/notifications' && method === 'GET') {
      const history = await statement(env,"SELECT channel,status,last_error,created_at,updated_at FROM feedback_notifications WHERE user_id=? AND channel='bark' ORDER BY created_at DESC LIMIT 20",user.id).all()
      return json({ ...safeSettings(await settingsFor(env,user.id)), history: history.results })
    }
    if (path === '/api/account/notifications' && method === 'PATCH') {
      const body = await bodyOf(request), previous = await settingsFor(env,user.id)
      for (const key of ['barkEnabled','clearBark']) if (body[key] !== undefined && typeof body[key] !== 'boolean') fail('通知开关必须为布尔值')
      if (body.barkKey !== undefined && typeof body.barkKey !== 'string') fail('通知地址必须为字符串')
      const secret = body.clearBark ? null : body.barkKey?.trim() ? await protect(barkKey(body.barkKey),env) : previous.bark_secret || null
      if (body.barkEnabled && !secret) fail('请先填写 Bark 设备密钥')
      await statement(env, `INSERT INTO feedback_notification_settings(user_id,bark_enabled,bark_secret) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET bark_enabled=excluded.bark_enabled,bark_secret=excluded.bark_secret,updated_at=CURRENT_TIMESTAMP`,user.id,body.barkEnabled && secret ? 1:0,secret).run()
      return json(safeSettings(await settingsFor(env,user.id)))
    }
    if (path === '/api/feedback' && method === 'POST') {
      const body = await bodyOf(request), title = text(body.title,120), content = text(body.body,4000)
      const count = await statement(env,"SELECT COUNT(*) total FROM feedback_threads WHERE user_id=? AND created_at>datetime('now','-1 hour')",user.id).first()
      if (count.total >= 5) fail('每小时最多发起五条反馈',429)
      const id = crypto.randomUUID(), commentId = crypto.randomUUID()
      const admins = await statement(env,"SELECT id FROM users WHERE role='admin' AND id<>?",user.id).all()
      await env.DB.batch([
        statement(env,'INSERT INTO feedback_threads(id,title,user_id) VALUES(?,?,?)',id,title,user.id),
        statement(env,'INSERT INTO feedback_comments(id,thread_id,user_id,body) VALUES(?,?,?,?)',commentId,id,user.id,content),
        ...notificationStatements(env,commentId,admins.results.map(x=>x.id),'feedback'),
      ])
      scheduleNotifications(env,context)
      return json({ id },201)
    }
    const reply = path.match(/^\/api\/feedback\/([\w-]+)\/replies$/u)
    if (reply && method === 'POST') {
      const body = await bodyOf(request), content = text(body.body,4000)
      const parent = body.parentId
        ? await statement(env,'SELECT id,user_id FROM feedback_comments WHERE id=? AND thread_id=?',text(body.parentId,80),reply[1]).first()
        : await statement(env,'SELECT id,user_id FROM feedback_comments WHERE thread_id=? AND parent_id IS NULL ORDER BY rowid LIMIT 1',reply[1]).first()
      if (!parent) fail('回复目标不存在',404)
      const count = await statement(env,"SELECT COUNT(*) total FROM feedback_comments WHERE user_id=? AND created_at>datetime('now','-1 hour')",user.id).first()
      if (count.total >= 60) fail('回复过于频繁，请稍后再试',429)
      const id = crypto.randomUUID()
      await env.DB.batch([
        statement(env,'INSERT INTO feedback_comments(id,thread_id,user_id,parent_id,body) VALUES(?,?,?,?,?)',id,reply[1],user.id,parent.id,content),
        statement(env,'UPDATE feedback_threads SET updated_at=CURRENT_TIMESTAMP WHERE id=?',reply[1]),
        ...notificationStatements(env,id,parent.user_id===user.id?[]:[parent.user_id],'reply'),
      ])
      scheduleNotifications(env,context)
      return json({ id },201)
    }
    return json({ error:'接口不存在' },404)
  } catch (error) {
    if (error.status) return json({ error: error.message },error.status)
    throw error
  }
}
function notificationStatements(env, commentId, recipients, kind) {
  return recipients.flatMap(userId => [
    statement(env,'INSERT OR IGNORE INTO feedback_inbox(id,comment_id,user_id,kind) VALUES(?,?,?,?)',crypto.randomUUID(),commentId,userId,kind),
    statement(env,"INSERT OR IGNORE INTO feedback_notifications(id,comment_id,user_id,channel,kind) SELECT ?,?,?,'bark',? FROM feedback_notification_settings WHERE user_id=? AND bark_enabled=1 AND bark_secret IS NOT NULL",crypto.randomUUID(),commentId,userId,kind,userId),
  ])
}
async function inboxCount(env,userId) {
  const row = await statement(env,'SELECT COUNT(*) unreadCount FROM feedback_inbox WHERE user_id=? AND read_at IS NULL',userId).first()
  return { unreadCount: row.unreadCount }
}
function scheduleNotifications(env,context) {
  if (context?.waitUntil) context.waitUntil(deliverFeedbackNotifications(env))
}
export async function deliverFeedbackNotifications(env, fetcher = (...args) => fetch(...args)) {
  // Recover interrupted deliveries. A crash after a provider accepted a message may cause one duplicate.
  await statement(env,"UPDATE feedback_notifications SET status='pending' WHERE status='sending' AND updated_at<datetime('now','-10 minutes')").run()
  const rows = await statement(env,"SELECT n.*,c.thread_id FROM feedback_notifications n JOIN feedback_comments c ON c.id=n.comment_id WHERE n.channel='bark' AND n.status='pending' AND n.retry_at<=CURRENT_TIMESTAMP ORDER BY n.created_at LIMIT 10").all()
  await Promise.all(rows.results.map(async row => {
    const claim = await statement(env,"UPDATE feedback_notifications SET status='sending',attempts=attempts+1,updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='pending'",row.id).run()
    if (!claim.meta?.changes) return
    try {
      const settings = await settingsFor(env,row.user_id)
      if (!(settings.bark_enabled && settings.bark_secret)) {
        await statement(env,"UPDATE feedback_notifications SET status='cancelled',updated_at=CURRENT_TIMESTAMP WHERE id=?",row.id).run(); return
      }
      const title = row.kind==='feedback'?'NSTrans 收到新的社区反馈':'NSTrans：你的评论收到回复'
      const link = `${env.SITE_ORIGIN}/feedback/${row.thread_id}#comment-${row.comment_id}`
        const response = await fetcher('https://api.day.app/push',{ method:'POST',headers:{'content-type':'application/json'},redirect:'manual',signal:AbortSignal.timeout(10000),body:JSON.stringify({device_key:barkKey(await unprotect(settings.bark_secret,env)),title,body:'点击查看社区反馈与回复。',url:link,group:'NSTrans'}) })
        if (!response.ok || (await response.json()).code!==200) throw new Error('BARK_REJECTED')
      await statement(env,"UPDATE feedback_notifications SET status='sent',last_error=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=?",row.id).run()
    } catch {
      await statement(env,"UPDATE feedback_notifications SET status=?,last_error=?,retry_at=datetime('now','+5 minutes'),updated_at=CURRENT_TIMESTAMP WHERE id=?",row.attempts+1>=3?'failed':'pending','Bark 推送失败',row.id).run()
    }
  }))
}
