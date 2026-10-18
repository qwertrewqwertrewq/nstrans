<script setup lang="ts">
import { onMounted, onUnmounted, watch } from 'vue'
import { Bell } from '@element-plus/icons-vue'
import { auth } from '../services/auth'
import { inbox, refreshInboxCount, resetInbox } from '../services/inbox'
let timer: ReturnType<typeof setInterval> | undefined
function refresh() {
  if (document.visibilityState === 'visible') void refreshInboxCount()
}
watch(
  () => auth.user?.id,
  () => {
    resetInbox()
    refresh()
  },
  { immediate: true },
)
onMounted(() => {
  timer = setInterval(refresh, 30000)
  window.addEventListener('focus', refresh)
  document.addEventListener('visibilitychange', refresh)
})
onUnmounted(() => {
  clearInterval(timer)
  window.removeEventListener('focus', refresh)
  document.removeEventListener('visibilitychange', refresh)
})
</script>
<template>
  <RouterLink
    to="/dashboard/notifications"
    class="inbox-bell"
    :aria-label="`通知中心，${inbox.unreadCount} 条未读`"
  >
    <el-badge :value="inbox.unreadCount" :hidden="!inbox.unreadCount" :max="99">
      <el-icon :size="21"><Bell /></el-icon>
    </el-badge>
  </RouterLink>
</template>
<style scoped>
.inbox-bell {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  min-width: 40px;
  height: 40px;
  border-radius: 10px;
  color: var(--el-text-color-regular);
}
.inbox-bell:hover,
.inbox-bell:focus-visible {
  background: var(--el-fill-color-light);
  color: var(--el-color-primary);
}
</style>
