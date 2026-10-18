<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { api, write, errorText, formatDate } from '../services/api'
import { auth } from '../services/auth'
import type { FeedbackThread, FeedbackComment } from '../services/feedback'
import LoadError from '../components/LoadError.vue'
const route = useRoute(),
  router = useRouter(),
  thread = ref<FeedbackThread>(),
  comments = ref<FeedbackComment[]>([]),
  page = ref(1),
  total = ref(0),
  loading = ref(false),
  error = ref(''),
  busy = ref(false),
  body = ref(''),
  target = ref<FeedbackComment>(),
  form = ref<HTMLElement>()
let revision = 0
async function load(anchor = '') {
  const current = ++revision
  loading.value = true
  error.value = ''
  try {
    const result = await api<{
      thread: FeedbackThread
      comments: FeedbackComment[]
      total: number
      page: number
    }>(
      `/api/feedback/${encodeURIComponent(String(route.params.id))}?page=${page.value}${anchor ? `&comment=${encodeURIComponent(anchor)}` : ''}`,
    )
    if (current !== revision) return
    thread.value = result.thread
    comments.value = result.comments
    total.value = result.total
    page.value = result.page
    loading.value = false
    if (anchor) {
      await nextTick()
      document
        .getElementById(`comment-${anchor}`)
        ?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    }
  } catch (e) {
    if (current === revision) error.value = errorText(e)
  } finally {
    if (current === revision) loading.value = false
  }
}
function reply(comment: FeedbackComment) {
  target.value = comment
  form.value?.scrollIntoView({ behavior: 'smooth', block: 'center' })
}
async function submit() {
  if (!body.value.trim() || busy.value) return
  busy.value = true
  try {
    const result = await write<{ id: string }>(`/api/feedback/${route.params.id}/replies`, 'POST', {
      body: body.value,
      parentId: target.value?.id,
    })
    body.value = ''
    target.value = undefined
    await router.replace({ hash: `#comment-${result.id}` })
    await load(result.id)
    ElMessage.success('回复已发布')
  } catch (e) {
    ElMessage.error(errorText(e))
  } finally {
    busy.value = false
  }
}
watch(
  () => route.params.id,
  () => {
    page.value = 1
    target.value = undefined
    body.value = ''
    void load(route.hash.replace(/^#comment-/u, ''))
  },
  { immediate: true },
)
</script>
<template>
  <section class="page-stack feedback-detail">
    <RouterLink to="/feedback">← 全部反馈</RouterLink>
    <LoadError :error="error" @retry="load()" />
    <el-skeleton v-if="loading" :rows="6" animated />
    <template v-else-if="thread && !error">
      <header>
        <h1>{{ thread.title }}</h1>
        <p class="muted">由 {{ thread.author }} 发起 · {{ formatDate(thread.created_at) }}</p>
      </header>
      <el-card
        v-for="comment in comments"
        :id="`comment-${comment.id}`"
        :key="comment.id"
        shadow="never"
        class="comment-card"
      >
        <div class="comment-heading">
          <strong>{{ comment.author }}</strong>
          <el-tag v-if="comment.role === 'admin'" size="small" type="success">管理员</el-tag>
          <span class="muted">{{ formatDate(comment.created_at) }}</span>
        </div>
        <p v-if="comment.parent_author" class="muted">回复 {{ comment.parent_author }}</p>
        <div class="comment-body">{{ comment.body }}</div>
        <el-button v-if="auth.user" text type="primary" @click="reply(comment)">
          回复此评论
        </el-button>
      </el-card>
      <el-pagination
        v-if="total > 50"
        v-model:current-page="page"
        :total="total"
        :page-size="50"
        layout="prev, pager, next"
        @current-change="load()"
      />
      <div ref="form">
        <el-card v-if="auth.user" shadow="never">
          <template #header>
            <h2>
              回复 {{ target?.author || thread.author }}
              <el-button v-if="target" text @click="target = undefined">取消指定回复</el-button>
            </h2>
          </template>
          <el-input
            v-model="body"
            type="textarea"
            :rows="5"
            maxlength="4000"
            show-word-limit
            aria-label="回复内容"
            placeholder="请勿发布密钥或隐私信息"
          />
          <div class="reply-actions">
            <el-button type="primary" :loading="busy" :disabled="!body.trim()" @click="submit">
              发布回复
            </el-button>
            <RouterLink to="/dashboard/notifications">设置回复通知</RouterLink>
          </div>
        </el-card>
        <el-card v-else shadow="never">
          <RouterLink :to="{ path: '/login', query: { redirect: route.fullPath } }">
            登录后参与回复 →
          </RouterLink>
        </el-card>
      </div>
    </template>
  </section>
</template>
<style scoped>
.feedback-detail {
  max-width: 960px;
  margin: 0 auto;
  padding: 32px 0;
  overflow-wrap: anywhere;
}
h1 {
  font-size: clamp(24px, 4vw, 36px);
}
h2 {
  font-size: 18px;
  margin: 0;
}
.comment-heading,
.reply-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}
.comment-body {
  white-space: pre-wrap;
  line-height: 1.8;
  margin: 18px 0;
}
.comment-card {
  scroll-margin-top: 100px;
}
.comment-card:target {
  border-color: var(--el-color-primary);
}
.reply-actions {
  margin-top: 22px;
}
</style>
