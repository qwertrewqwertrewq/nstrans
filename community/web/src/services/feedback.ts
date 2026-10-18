export interface FeedbackThread {
  id: string
  title: string
  author: string
  created_at: string
  updated_at: string
  replies: number
}
export interface FeedbackComment {
  id: string
  body: string
  author: string
  role: string
  parent_author: string | null
  created_at: string
}
export interface NotificationSettings {
  barkEnabled: boolean
  barkConfigured: boolean
  history?: { channel: string; status: string; last_error: string | null; created_at: string }[]
}
export interface InboxItem {
  id: string
  kind: 'feedback' | 'reply'
  read_at: string | null
  created_at: string
  comment_id: string
  thread_id: string
  title: string
  author: string
}
