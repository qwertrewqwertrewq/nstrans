<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { api, write, errorText, formatDate } from '../services/api'
import { auth } from '../services/auth'
import type { FeedbackThread } from '../services/feedback'
import PageHeader from '../components/PageHeader.vue'
import LoadError from '../components/LoadError.vue'
const router = useRouter(),
  items = ref<FeedbackThread[]>([]),
  total = ref(0),
  page = ref(1),
  search = ref(''),
  loading = ref(false),
  error = ref(''),
  open = ref(false),
  busy = ref(false),
  title = ref(''),
  body = ref('')
let revision = 0
async function load() {
  const current = ++revision
  loading.value = true
  error.value = ''
  try {
    const result = await api<{ items: FeedbackThread[]; total: number }>(
      `/api/feedback?page=${page.value}&q=${encodeURIComponent(search.value)}`,
    )
    if (current === revision) {
      items.value = result.items
      total.value = result.total
    }
  } catch (e) {
    if (current === revision) error.value = errorText(e)
  } finally {
    if (current === revision) loading.value = false
  }
}
async function submit() {
  if (!title.value.trim() || !body.value.trim() || busy.value) return
  busy.value = true
  try {
    const result = await write<{ id: string }>('/api/feedback', 'POST', {
      title: title.value,
      body: body.value,
    })
    open.value = false
    await router.push(`/feedback/${result.id}`)
  } catch (e) {
    ElMessage.error(errorText(e))
  } finally {
    busy.value = false
  }
}
function searchFeedback() {
  page.value = 1
  void load()
}
onMounted(load)
</script>
<template>
  <section class="page-stack feedback-page">
    <PageHeader
      eyebrow="FEEDBACK"
      title="反馈与建议"
      description="报告问题、分享建议，与管理员和社区一起完善 NSTrans。所有反馈公开可见，登录后即可参与。"
    />
    <el-card shadow="never">
      <div class="feedback-toolbar">
        <el-input
          v-model="search"
          placeholder="搜索反馈标题"
          clearable
          maxlength="100"
          aria-label="搜索反馈标题"
          @keyup.enter="searchFeedback"
          @clear="searchFeedback"
        />
        <el-button @click="searchFeedback">搜索</el-button>
        <el-button v-if="auth.user" type="primary" @click="open = true">新增反馈</el-button>
        <RouterLink v-else to="/login?redirect=/feedback">
          <el-button type="primary">登录后反馈</el-button>
        </RouterLink>
      </div>
      <LoadError :error="error" @retry="load" />
      <el-skeleton v-if="loading" :rows="5" animated />
      <template v-else-if="!error">
        <el-empty v-if="!items.length" description="暂无反馈，欢迎提出第一个建议" />
        <article v-for="item in items" :key="item.id" class="feedback-list-item">
          <RouterLink :to="`/feedback/${item.id}`">
            <h2>{{ item.title }}</h2>
          </RouterLink>
          <p class="muted">
            {{ item.author }} · {{ item.replies }} 条回复 · 最近活动
            {{ formatDate(item.updated_at) }}
          </p>
        </article>
        <el-pagination
          v-if="total > 20"
          v-model:current-page="page"
          :total="total"
          :page-size="20"
          layout="prev, pager, next"
          @current-change="load"
        />
      </template>
    </el-card>
    <p class="muted">
      新反馈会发送到管理员的站内通知。你也可以在
      <RouterLink to="/dashboard/notifications">控制台设置通知</RouterLink>
      。
    </p>
    <el-dialog
      v-model="open"
      title="向管理员反馈"
      width="min(600px, 94vw)"
      :close-on-click-modal="!busy"
      :close-on-press-escape="!busy"
      :show-close="!busy"
    >
      <el-alert
        title="反馈公开可见，请勿提交 API 密钥、密码或其他隐私信息。"
        type="warning"
        :closable="false"
      />
      <el-form label-position="top" @submit.prevent="submit">
        <el-form-item label="标题">
          <el-input v-model="title" maxlength="120" show-word-limit />
        </el-form-item>
        <el-form-item label="反馈内容">
          <el-input
            v-model="body"
            type="textarea"
            :rows="7"
            maxlength="4000"
            show-word-limit
            placeholder="问题现象、设备平台、复现步骤或你的建议"
          />
        </el-form-item>
        <el-button
          native-type="submit"
          type="primary"
          :disabled="!title.trim() || !body.trim()"
          :loading="busy"
        >
          提交反馈
        </el-button>
      </el-form>
    </el-dialog>
  </section>
</template>
<style scoped>
.feedback-page {
  max-width: 1080px;
  margin: 0 auto;
  padding: 32px 0;
}
.feedback-toolbar {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}
.feedback-toolbar .el-input {
  flex: 1;
  min-width: 160px;
}
.feedback-list-item {
  padding: 20px 0;
  border-bottom: 1px solid var(--el-border-color-lighter);
  overflow-wrap: anywhere;
}
.feedback-list-item h2 {
  font-size: 18px;
  margin: 0 0 10px;
}
.el-pagination {
  margin-top: 20px;
}
.el-form {
  margin-top: 20px;
}
</style>
