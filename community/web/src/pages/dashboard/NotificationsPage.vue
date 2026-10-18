<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { api, write, errorText, formatDate } from '../../services/api'
import { inbox, refreshInboxCount, setInboxCount } from '../../services/inbox'
import type { NotificationSettings, InboxItem } from '../../services/feedback'
import PageHeader from '../../components/PageHeader.vue'
import LoadError from '../../components/LoadError.vue'
const router = useRouter(),
  settings = ref<NotificationSettings>({ barkEnabled: false, barkConfigured: false }),
  items = ref<InboxItem[]>([]),
  total = ref(0),
  page = ref(1),
  loading = ref(true),
  busy = ref(false),
  error = ref(''),
  form = reactive({ barkEnabled: false, barkKey: '', clearBark: false })
const labels: Record<string, string> = {
  pending: '等待发送 / 重试',
  sending: '发送中',
  sent: '已发送',
  failed: '发送失败',
  cancelled: '已取消',
}
let revision = 0
async function loadInbox() {
  const current = ++revision
  const result = await api<{ items: InboxItem[]; total: number; unreadCount: number }>(
    `/api/account/inbox?page=${page.value}`,
  )
  if (current !== revision) return
  items.value = result.items
  total.value = result.total
  await refreshInboxCount()
}
async function load() {
  loading.value = true
  error.value = ''
  try {
    const result = await api<NotificationSettings>('/api/account/notifications')
    settings.value = result
    Object.assign(form, { barkEnabled: result.barkEnabled, barkKey: '', clearBark: false })
    await loadInbox()
  } catch (e) {
    error.value = errorText(e)
  } finally {
    loading.value = false
  }
}
async function save() {
  if (busy.value) return
  busy.value = true
  try {
    const result = await write<NotificationSettings>('/api/account/notifications', 'PATCH', {
      ...form,
      barkEnabled: !form.clearBark && form.barkEnabled,
    })
    settings.value = { ...result, history: settings.value.history }
    Object.assign(form, { barkEnabled: result.barkEnabled, barkKey: '', clearBark: false })
    ElMessage.success('Bark 设置已保存')
  } catch (e) {
    ElMessage.error(errorText(e))
  } finally {
    busy.value = false
  }
}
async function testBark() {
  if (busy.value) return
  busy.value = true
  try {
    await write('/api/account/notifications/test', 'POST')
    ElMessage.success({message:'Bark 已接受测试推送，请查看手机是否收到「NSTrans 测试通知」',duration:10000})
  } catch(e) { ElMessage.error(errorText(e)) } finally { busy.value = false }
}
async function read(item?: InboxItem, navigate = false) {
  if (busy.value) return
  busy.value = true
  try {
    const result = await write<{unreadCount:number}>('/api/account/inbox/read', 'POST', item ? { ids: [item.id] } : { all: true })
    setInboxCount(result.unreadCount)
    await loadInbox()
    if (item && navigate)
      await router.push(`/feedback/${item.thread_id}#comment-${item.comment_id}`)
  } catch (e) {
    ElMessage.error(errorText(e))
  } finally {
    busy.value = false
  }
}
async function changePage() {
  try {
    await loadInbox()
  } catch (e) {
    ElMessage.error(errorText(e))
  }
}
onMounted(load)
</script>
<template>
  <div class="page-stack">
    <PageHeader
      eyebrow="NOTIFICATIONS"
      title="通知中心"
      description="收到评论回复时显示未读提醒；管理员还会收到新反馈通知。站内提醒默认启用，无需配置 Bark。"
    />
    <LoadError :error="error" @retry="load" />
    <el-skeleton v-if="loading" :rows="6" animated />
    <template v-else-if="!error">
      <el-card shadow="never">
        <template #header>
          <div class="notification-actions">
            <h2>
              站内通知
              <el-tag :type="inbox.unreadCount ? 'danger' : 'info'">
                {{ inbox.unreadCount }} 条未读
              </el-tag>
            </h2>
            <el-button :disabled="busy" @click="changePage">刷新</el-button>
            <el-button :loading="busy" :disabled="!inbox.unreadCount" @click="read()">
              全部标为已读
            </el-button>
          </div>
        </template>
        <el-empty v-if="!items.length" description="暂无通知。收到回复后会在此提醒。" />
        <article
          v-for="item in items"
          :key="item.id"
          class="inbox-item"
          :class="{ 'is-unread': !item.read_at }"
        >
          <div class="notification-actions">
            <el-tag v-if="!item.read_at" size="small" type="danger">未读</el-tag>
            <strong>{{ item.kind === 'feedback' ? '新的社区反馈' : '你的评论收到回复' }}</strong>
            <span class="muted">{{ formatDate(item.created_at) }}</span>
          </div>
          <p>{{ item.author }} · {{ item.title }}</p>
          <div class="notification-actions">
            <el-button type="primary" text :disabled="busy" @click="read(item, true)">
              查看{{ item.kind === 'feedback' ? '反馈' : '回复' }} →
            </el-button>
            <el-button v-if="!item.read_at" text :disabled="busy" @click="read(item)">
              标为已读
            </el-button>
          </div>
        </article>
        <el-pagination
          v-if="total > 20"
          v-model:current-page="page"
          :total="total"
          :page-size="20"
          layout="prev, pager, next"
          @current-change="changePage"
        />
      </el-card>
      <el-card shadow="never">
        <template #header><h2>Bark 推送（可选）</h2></template>
        <p class="muted">离开网页后也希望收到推送，可额外启用 Bark。关闭 Bark 不影响站内通知。</p>
        <el-form label-position="top" :disabled="busy" @submit.prevent="save">
          <el-form-item label="Bark 设备密钥 / 推送地址">
            <el-input
              v-model="form.barkKey"
              type="password"
              show-password
              autocomplete="off"
              :placeholder="
                settings.barkConfigured
                  ? '已保存（留空保留，输入可更换）'
                  : 'https://api.day.app/你的设备密钥'
              "
              maxlength="2000"
            />
          </el-form-item>
          <p class="muted">支持 Bark 官方 api.day.app 的设备密钥或完整推送 URL（包括标题、正文和参数）。密钥加密保存，不在页面回显。</p>
          <el-checkbox v-if="settings.barkConfigured" v-model="form.clearBark">
            删除已保存的 Bark 密钥
          </el-checkbox>
          <el-form-item label="收到回复时推送">
            <el-switch v-model="form.barkEnabled" :disabled="form.clearBark" />
          </el-form-item>
          <div class="notification-actions">
            <el-button type="primary" native-type="submit" :loading="busy">保存 Bark 设置</el-button>
            <el-button :disabled="!settings.barkConfigured || Boolean(form.barkKey.trim()) || form.clearBark" :loading="busy" @click="testBark">发送测试通知</el-button>
          </div>
          <p class="muted">测试使用已保存的密钥；成功后间隔一分钟，失败可立即重试，不影响推送开关。更换密钥后请先保存。</p>
        </el-form>
        <el-collapse class="delivery-history">
          <el-collapse-item title="最近 Bark 推送记录">
            <p class="muted">
              最多显示最近 20 条。失败后每 5 分钟重试，最多尝试三次。推送不包含评论正文。
            </p>
            <el-table :data="settings.history || []" empty-text="暂无推送记录">
              <el-table-column label="时间" min-width="170">
                <template #default="{ row }">{{ formatDate(row.created_at) }}</template>
              </el-table-column>
              <el-table-column label="状态" min-width="150">
                <template #default="{ row }">{{ labels[row.status] || row.status }}</template>
              </el-table-column>
              <el-table-column prop="last_error" label="说明" min-width="180" />
            </el-table>
          </el-collapse-item>
        </el-collapse>
      </el-card>
    </template>
  </div>
</template>
<style scoped>
.notification-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}
h2 {
  font-size: 18px;
  margin: 0;
}
.inbox-item {
  padding: 18px 14px;
  border-bottom: 1px solid var(--el-border-color-lighter);
  overflow-wrap: anywhere;
}
.inbox-item.is-unread {
  background: var(--el-color-primary-light-9);
  border-radius: 8px;
}
.el-pagination,
.delivery-history,
.el-form {
  margin-top: 20px;
}
.muted {
  overflow-wrap: anywhere;
}
</style>
