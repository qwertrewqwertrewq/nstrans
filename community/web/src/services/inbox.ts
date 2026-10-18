import { reactive } from 'vue'
import { api } from './api'
import { auth } from './auth'
export const inbox = reactive({ unreadCount: 0 })
let revision = 0
export function resetInbox() {
  revision++
  inbox.unreadCount = 0
}
export function setInboxCount(count: number) {
  revision++
  inbox.unreadCount = count
}
export async function refreshInboxCount() {
  const userId = auth.user?.id,
    current = ++revision
  if (!userId) {
    inbox.unreadCount = 0
    return
  }
  try {
    const result = await api<{ unreadCount: number }>('/api/account/inbox/count')
    if (current === revision && auth.user?.id === userId) inbox.unreadCount = result.unreadCount
  } catch {
    /* Keep the last known count on transient network failures. */
  }
}
