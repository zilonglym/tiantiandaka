<template>
  <view class="home-page">
    <app-header
      :title="childName ? `${childName}的今日目标` : '今日工作台'"
      :subtitle="dateLabel"
      :children="children"
      :active-child-id="activeChildId"
      @child-change="onChildChange"
    >
      <template #actions>
        <view class="home-page__stars">
          <text class="home-page__stars-icon">⭐</text>
          <text class="home-page__stars-value">{{ starBalance }}</text>
        </view>
      </template>
    </app-header>

    <day-picker :date="date" @change="onShiftDate" @pick="onPickDate" />

    <status-banner v-if="saveBanner.text" :text="saveBanner.text" :tone="saveBanner.tone" />
    <status-banner v-if="offline" tone="warning" text="当前网络不可用：修改会先暂存，联网后自动保存" />
    <status-banner v-if="errorMessage" tone="error" :text="errorMessage">
      <template #action>
        <button class="home-page__banner-button" size="mini" @tap="loadWorkspace()">重试</button>
      </template>
    </status-banner>

    <view v-if="loading" class="home-page__loading">
      <text>正在同步今天的任务…</text>
    </view>

    <template v-else-if="workspace">
      <view class="summary-card">
        <view class="summary-card__row">
          <text class="summary-card__label">今日完成</text>
          <text class="summary-card__value">{{ summary.done }} / {{ summary.total }}</text>
        </view>
        <view class="summary-card__track">
          <view class="summary-card__fill" :style="{ width: `${summaryPercent}%` }"></view>
        </view>
        <view class="summary-card__meta">
          <text>学校作业用时 {{ totalDurationText }}</text>
          <text>今日得星 {{ summary.starEarnedToday }}</text>
        </view>
      </view>

      <section-card
        v-for="group in groups"
        :key="group.category"
        :title="group.label"
        :icon="group.icon"
        :hint="group.hint"
        :done="group.done"
        :total="group.total"
      >
        <task-item
          v-for="task in group.tasks"
          :key="task.id"
          :task="task"
          :attachment-count="attachmentCounts[task.id] || 0"
          :now="now"
          :busy="busyTaskId === task.id"
          :is-admin="isAdmin"
          @toggle="onToggleTask"
          @start="onStartTask"
          @check="onCheckTask"
          @undo="onUndoTask"
          @remove="onRemoveTask"
          @note-change="onNoteChange"
          @open-attachments="onOpenAttachments"
          @backfill-duration="onBackfillDuration"
        />
        <text v-if="!group.tasks.length" class="home-page__group-empty">{{ group.emptyText }}</text>

        <view v-if="group.category === 'extra'" class="extra-form">
          <view v-if="extraFormVisible" class="extra-form__body">
            <input
              v-model="extraTitle"
              class="extra-form__input"
              placeholder="附加项名称，如：钢琴练习"
              maxlength="60"
            />
            <view class="extra-form__stars">
              <text class="extra-form__stars-label">奖励星数</text>
              <view class="extra-form__stars-options">
                <view
                  v-for="option in starOptions"
                  :key="option"
                  class="extra-form__star"
                  :class="{ 'extra-form__star--active': extraStars === option }"
                  @tap="extraStars = option"
                >
                  {{ option }}
                </view>
              </view>
            </view>
            <text v-if="extraError" class="extra-form__error">{{ extraError }}</text>
            <view class="extra-form__actions">
              <button class="extra-form__button" size="mini" @tap="closeExtraForm">取消</button>
              <button
                class="extra-form__button extra-form__button--primary"
                size="mini"
                :disabled="extraSaving"
                @tap="submitExtra"
              >
                {{ extraSaving ? '保存中…' : '添加' }}
              </button>
            </view>
          </view>
          <button v-else class="extra-form__toggle" size="mini" @tap="extraFormVisible = true">＋ 添加附加项</button>
        </view>
      </section-card>
    </template>

    <empty-state v-else icon="🌤️" text="还没有可显示的任务，稍后下拉刷新试试" />

    <view v-if="attachmentPanel.visible" class="sheet-mask" @tap="closeAttachmentPanel">
      <view class="sheet" @tap.stop>
        <view class="sheet__head">
          <text class="sheet__title">{{ attachmentPanel.title }} · 附件</text>
          <text class="sheet__close" @tap="closeAttachmentPanel">✕</text>
        </view>
        <text class="sheet__hint">支持 JPG、PNG、WebP、GIF、HEIC、PDF、TXT，单个不超过 15MB</text>
        <view class="sheet__body">
          <view v-if="attachmentPanel.loading" class="sheet__loading">读取中…</view>
          <view v-else-if="!attachmentPanel.items.length" class="sheet__loading">还没有附件</view>
          <view v-else class="sheet__list">
            <view v-for="item in attachmentPanel.items" :key="item.id" class="sheet__item">
              <view class="sheet__item-main" @tap="previewAttachment(item)">
                <text class="sheet__item-icon">{{ isImage(item) ? '🖼️' : '📄' }}</text>
                <view class="sheet__item-text">
                  <text class="sheet__item-name">{{ item.originalName }}</text>
                  <text class="sheet__item-meta">{{ fileSizeText(item.sizeBytes) }}</text>
                </view>
              </view>
              <text class="sheet__item-delete" @tap="removeAttachment(item)">删除</text>
            </view>
          </view>
        </view>
        <button class="sheet__upload" :disabled="attachmentPanel.uploading" @tap="pickAndUploadAttachment">
          {{ attachmentPanel.uploading ? '上传中…' : '上传照片或文件' }}
        </button>
      </view>
    </view>

    <view v-if="preview.visible" class="preview-mask" @tap="closePreview">
      <view class="preview" @tap.stop>
        <image v-if="preview.url" class="preview__image" :src="preview.url" mode="widthFix" />
        <text class="preview__close" @tap="closePreview">关闭</text>
      </view>
    </view>
  </view>
</template>

<script>
import AppHeader from '../../components/app-header/app-header.vue';
import DayPicker from '../../components/day-picker/day-picker.vue';
import EmptyState from '../../components/empty-state/empty-state.vue';
import SectionCard from '../../components/section-card/section-card.vue';
import StatusBanner from '../../components/status-banner/status-banner.vue';
import TaskItem from '../../components/task-item/task-item.vue';
import { getCurrentUser } from '../../api/auth-api.js';
import {
  deleteAttachment,
  fetchAttachmentBuffer,
  listAttachments,
  uploadAttachment
} from '../../api/attachment-api.js';
import {
  backfillTaskDuration,
  checkTask,
  createExtraTask,
  deleteTask,
  getWorkspace,
  uncheckTask,
  updateTask
} from '../../api/workspace-api.js';
import { AutosaveQueue, describeSaveStates } from '../../utils/autosave.js';
import { CATEGORY_META, CATEGORY_ORDER } from '../../utils/constants.js';
import {
  createClientUuid,
  elapsedSeconds,
  formatDateLabel,
  formatMinutes,
  shiftDate,
  todayString
} from '../../utils/format.js';
import {
  createObjectUrl,
  getActiveChildId,
  revokeObjectUrl,
  setActiveChildId
} from '../../utils/request.js';

export default {
  components: { AppHeader, DayPicker, EmptyState, SectionCard, StatusBanner, TaskItem },
  data() {
    return {
      children: [],
      isAdmin: false,
      activeChildId: 0,
      childName: '',
      date: todayString(),
      workspace: null,
      starBalance: 0,
      loading: true,
      errorMessage: '',
      offline: false,
      saveStates: {},
      now: Date.now(),
      busyTaskId: 0,
      attachmentCounts: {},
      starOptions: [0, 1, 2, 3, 5],
      extraFormVisible: false,
      extraTitle: '',
      extraStars: 1,
      extraSaving: false,
      extraError: '',
      attachmentPanel: {
        visible: false,
        taskId: 0,
        title: '',
        items: [],
        loading: false,
        uploading: false
      },
      preview: {
        visible: false,
        url: ''
      }
    };
  },
  computed: {
    dateLabel() {
      return formatDateLabel(this.date);
    },
    summary() {
      const tasks = this.workspace?.tasks ?? [];
      const summary = { total: tasks.length, done: 0, starEarnedToday: 0, schoolSeconds: 0 };
      for (const task of tasks) {
        if (task.status === 'done') {
          summary.done += 1;
          summary.starEarnedToday += task.starsAwarded;
          if (task.category === 'school') {
            summary.schoolSeconds += task.durationSeconds ?? 0;
          }
        }
      }
      return summary;
    },
    summaryPercent() {
      if (!this.summary.total) {
        return 0;
      }
      return Math.round((this.summary.done / this.summary.total) * 100);
    },
    totalDurationText() {
      return formatMinutes(this.summary.schoolSeconds);
    },
    groups() {
      const tasks = this.workspace?.tasks ?? [];
      return CATEGORY_ORDER.map((category) => {
        const meta = CATEGORY_META[category];
        const groupTasks = tasks.filter((task) => task.category === category);
        return {
          category,
          label: meta.label,
          icon: meta.icon,
          hint: meta.hint,
          tasks: groupTasks,
          total: groupTasks.length,
          done: groupTasks.filter((task) => task.status === 'done').length,
          emptyText: category === 'extra' ? '还没有附加项' : '今天这一组没有安排任务'
        };
      });
    },
    saveBanner() {
      return describeSaveStates(Object.values(this.saveStates));
    }
  },
  created() {
    this.noteQueues = new Map();
    this.tickTimer = null;
    this.loaded = false;
    this.pageVisible = false;
  },
  onLoad() {
    this.loadSession();
  },
  onShow() {
    this.pageVisible = true;
    this.syncTicker();
    if (this.loaded) {
      this.loadWorkspace({ silent: true });
    }
    uni.onNetworkStatusChange(this.onNetworkChange);
  },
  onHide() {
    this.pageVisible = false;
    this.stopTicker();
    uni.offNetworkStatusChange(this.onNetworkChange);
  },
  onUnload() {
    this.pageVisible = false;
    this.stopTicker();
    uni.offNetworkStatusChange(this.onNetworkChange);
    this.noteQueues.forEach((queue) => queue.cancel());
    this.closePreview();
  },
  onPullDownRefresh() {
    this.loadWorkspace({ silent: true }).finally(() => uni.stopPullDownRefresh());
  },
  methods: {
    async loadSession() {
      try {
        const session = await getCurrentUser();
        this.children = session.children;
        this.isAdmin = Boolean(session.user.isAdmin);
        if (!this.children.length) {
          this.loading = false;
          this.errorMessage = '账号还没有关联孩子，请联系管理员初始化';
          return;
        }
        const stored = getActiveChildId();
        const active = this.children.find((child) => child.id === stored) ?? this.children[0];
        this.applyActiveChild(active);
        await this.loadWorkspace();
        this.loaded = true;
      } catch (error) {
        this.loading = false;
        this.errorMessage = error.message || '账号信息加载失败';
      }
    },
    applyActiveChild(child) {
      this.activeChildId = child.id;
      this.childName = child.name;
      setActiveChildId(child.id);
    },
    onChildChange(childId) {
      const child = this.children.find((item) => item.id === childId);
      if (!child || child.id === this.activeChildId) {
        return;
      }
      this.noteQueues.forEach((queue) => queue.cancel());
      this.noteQueues.clear();
      this.saveStates = {};
      this.applyActiveChild(child);
      this.loadWorkspace();
    },
    async loadWorkspace({ silent = false } = {}) {
      if (!this.activeChildId) {
        return;
      }
      if (!silent) {
        this.loading = true;
      }
      this.errorMessage = '';
      try {
        const workspace = await getWorkspace(this.activeChildId, this.date);
        this.workspace = workspace;
        this.starBalance = workspace.starBalance;
        this.syncTicker();
        await this.refreshAttachmentCounts();
      } catch (error) {
        this.errorMessage = error.message || '同步失败，请检查网络';
      } finally {
        this.loading = false;
      }
    },
    async refreshAttachmentCounts() {
      try {
        const attachments = await listAttachments(this.activeChildId, { date: this.date });
        const counts = {};
        for (const item of attachments) {
          if (item.ownerType === 'daily_task' && item.ownerId) {
            counts[item.ownerId] = (counts[item.ownerId] ?? 0) + 1;
          }
        }
        this.attachmentCounts = counts;
      } catch {
        this.attachmentCounts = this.attachmentCounts || {};
      }
    },
    onShiftDate(delta) {
      this.date = shiftDate(this.date, delta);
      this.loadWorkspace();
    },
    onPickDate(value) {
      this.date = value;
      this.loadWorkspace();
    },
    onNetworkChange(status) {
      this.offline = !status.isConnected;
      if (status.isConnected) {
        this.noteQueues.forEach((queue) => queue.flush());
      }
    },
    startTicker() {
      this.stopTicker();
      this.tickTimer = setInterval(() => {
        this.now = Date.now();
      }, 1000);
    },
    stopTicker() {
      if (this.tickTimer) {
        clearInterval(this.tickTimer);
        this.tickTimer = null;
      }
    },
    // Re-rendering every visible task once per second is wasteful on phones, so only tick
    // while at least one task is actually being timed.
    syncTicker() {
      const running = (this.workspace?.tasks ?? [])
        .some((task) => Boolean(task.startedAt) && task.status !== 'done');
      if (this.pageVisible && running) {
        this.startTicker();
      } else {
        this.stopTicker();
      }
    },
    findTask(taskId) {
      return (this.workspace?.tasks ?? []).find((task) => task.id === taskId);
    },
    applyTask(updated) {
      if (!this.workspace) {
        return;
      }
      const tasks = this.workspace.tasks.map((task) => (task.id === updated.id ? updated : task));
      this.workspace = { ...this.workspace, tasks };
      this.syncTicker();
    },
    async runTaskMutation(task, action) {
      if (this.busyTaskId) {
        return;
      }
      this.busyTaskId = task.id;
      try {
        await action();
      } catch (error) {
        if (error.status === 409 && error.data?.task) {
          this.applyTask(error.data.task);
          uni.showToast({ title: '已载入其他设备的最新内容', icon: 'none' });
        } else {
          uni.showToast({ title: error.message || '操作失败', icon: 'none' });
        }
      } finally {
        this.busyTaskId = 0;
      }
    },
    onStartTask(task) {
      this.runTaskMutation(task, async () => {
        const updated = await updateTask(this.activeChildId, task.id, {
          startedAt: new Date().toISOString(),
          version: task.version
        });
        this.applyTask(updated);
        uni.showToast({ title: '开始计时', icon: 'none' });
      });
    },
    onCheckTask(task) {
      this.runTaskMutation(task, async () => {
        const updated = await checkTask(this.activeChildId, task.id, {
          clientUuid: createClientUuid('check'),
          durationSeconds: task.startedAt ? elapsedSeconds(task.startedAt, Date.now()) : null
        });
        this.applyTask(updated);
        this.starBalance += updated.starsAwarded;
        if (updated.starsAwarded) {
          uni.showToast({ title: `获得 ${updated.starsAwarded} 颗星`, icon: 'none' });
        }
        this.loadWorkspace({ silent: true });
      });
    },
    onBackfillDuration(task) {
      if (!this.isAdmin || !['school', 'family'].includes(task.category)) {
        return;
      }
      const currentMinutes = task.durationSeconds === null || task.durationSeconds === undefined
        ? ''
        : String(Number((task.durationSeconds / 60).toFixed(2)));
      uni.showModal({
        title: '补记实际用时',
        content: currentMinutes,
        editable: true,
        placeholderText: '输入分钟数，例如 25 或 12.5',
        confirmText: '保存',
        success: (result) => {
          if (!result.confirm) {
            return;
          }
          const minutes = Number(result.content);
          if (!result.content?.trim() || !Number.isFinite(minutes) || minutes < 0 || minutes > 1440) {
            uni.showToast({ title: '请输入 0 到 1440 之间的分钟数', icon: 'none' });
            return;
          }
          this.runTaskMutation(task, async () => {
            const updated = await backfillTaskDuration(
              this.activeChildId,
              task.id,
              Math.round(minutes * 60)
            );
            this.applyTask(updated);
            uni.showToast({ title: '实际用时已保存', icon: 'none' });
          });
        }
      });
    },
    onUndoTask(task) {
      uni.showModal({
        title: '撤销打卡',
        content: `确定撤销「${task.title}」吗？奖励的星星会一并冲回。`,
        confirmText: '撤销',
        confirmColor: '#c64d43',
        success: (result) => {
          if (!result.confirm) {
            return;
          }
          this.runTaskMutation(task, async () => {
            const updated = await uncheckTask(this.activeChildId, task.id, {
              clientUuid: createClientUuid('undo')
            });
            this.applyTask(updated);
            this.loadWorkspace({ silent: true });
          });
        }
      });
    },
    onToggleTask(task) {
      if (task.status === 'done') {
        this.onUndoTask(task);
      } else {
        this.onCheckTask(task);
      }
    },
    onRemoveTask(task) {
      uni.showModal({
        title: '删除附加项',
        content: `确定删除「${task.title}」吗？`,
        confirmText: '删除',
        confirmColor: '#c64d43',
        success: (result) => {
          if (!result.confirm) {
            return;
          }
          this.runTaskMutation(task, async () => {
            await deleteTask(this.activeChildId, task.id);
            await this.loadWorkspace({ silent: true });
          });
        }
      });
    },
    onNoteChange({ task, note }) {
      this.queueForTask(task.id).schedule({ note });
    },
    queueForTask(taskId) {
      if (!this.noteQueues.has(taskId)) {
        const queue = new AutosaveQueue({
          save: async (payload) => {
            const current = this.findTask(taskId);
            if (!current) {
              return;
            }
            try {
              const updated = await updateTask(this.activeChildId, taskId, {
                note: payload.note,
                version: current.version
              });
              this.applyTask(updated);
            } catch (error) {
              if (error.status === 409 && error.data?.task) {
                this.applyTask(error.data.task);
                uni.showToast({ title: '备注已在其他设备更新，已载入最新内容', icon: 'none' });
                return;
              }
              throw error;
            }
          },
          onStateChange: (state) => {
            this.saveStates = { ...this.saveStates, [taskId]: state };
          }
        });
        this.noteQueues.set(taskId, queue);
      }
      return this.noteQueues.get(taskId);
    },
    closeExtraForm() {
      this.extraFormVisible = false;
      this.extraTitle = '';
      this.extraStars = 1;
      this.extraError = '';
    },
    async submitExtra() {
      const title = this.extraTitle.trim();
      if (!title) {
        this.extraError = '请填写附加项名称';
        return;
      }
      this.extraSaving = true;
      this.extraError = '';
      try {
        await createExtraTask(this.activeChildId, {
          date: this.date,
          title,
          stars: this.extraStars,
          clientUuid: createClientUuid('extra')
        });
        this.closeExtraForm();
        await this.loadWorkspace({ silent: true });
      } catch (error) {
        this.extraError = error.message || '添加失败';
      } finally {
        this.extraSaving = false;
      }
    },
    async onOpenAttachments(task) {
      this.attachmentPanel = {
        visible: true,
        taskId: task.id,
        title: task.title,
        items: [],
        loading: true,
        uploading: false
      };
      await this.loadAttachmentList();
    },
    async loadAttachmentList() {
      const { taskId } = this.attachmentPanel;
      try {
        const items = await listAttachments(this.activeChildId, {
          ownerType: 'daily_task',
          ownerId: taskId
        });
        this.attachmentPanel = { ...this.attachmentPanel, items, loading: false };
      } catch (error) {
        this.attachmentPanel = { ...this.attachmentPanel, loading: false };
        uni.showToast({ title: error.message || '附件加载失败', icon: 'none' });
      }
    },
    closeAttachmentPanel() {
      this.attachmentPanel = {
        visible: false,
        taskId: 0,
        title: '',
        items: [],
        loading: false,
        uploading: false
      };
    },
    pickAndUploadAttachment() {
      if (this.attachmentPanel.uploading) {
        return;
      }
      const onPicked = async (filePath) => {
        if (!filePath) {
          return;
        }
        this.attachmentPanel = { ...this.attachmentPanel, uploading: true };
        try {
          await uploadAttachment(this.activeChildId, {
            filePath,
            ownerType: 'daily_task',
            ownerId: this.attachmentPanel.taskId,
            entryDate: this.date,
            clientUuid: createClientUuid('att')
          });
          await this.loadAttachmentList();
          await this.refreshAttachmentCounts();
        } catch (error) {
          uni.showToast({ title: error.message || '上传失败', icon: 'none' });
        } finally {
          this.attachmentPanel = { ...this.attachmentPanel, uploading: false };
        }
      };

      // H5 上 chooseImage 只弹图片选择器，报告和作文之类的 PDF/TXT 就传不上去。
      if (typeof uni.chooseFile === 'function') {
        uni.chooseFile({
          count: 1,
          extension: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'heic', 'pdf', 'txt'].map((ext) => `.${ext}`),
          success: (result) => onPicked(result.tempFiles?.[0]?.path ?? result.tempFilePaths?.[0]),
          fail: (error) => {
            if (!String(error?.errMsg ?? '').includes('cancel')) {
              uni.showToast({ title: '选择文件失败，请重试', icon: 'none' });
            }
          }
        });
        return;
      }

      uni.chooseImage({
        count: 1,
        sizeType: ['compressed'],
        success: (result) => onPicked(result.tempFilePaths?.[0])
      });
    },
    isImage(item) {
      return typeof item.mimeType === 'string' && item.mimeType.startsWith('image/');
    },
    fileSizeText(bytes) {
      if (bytes < 1024) {
        return `${bytes} B`;
      }
      if (bytes < 1024 * 1024) {
        return `${Math.round(bytes / 1024)} KB`;
      }
      return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
    },
    async previewAttachment(item) {
      if (!this.isImage(item)) {
        uni.showToast({ title: '暂只支持图片预览', icon: 'none' });
        return;
      }
      uni.showLoading({ title: '加载中' });
      try {
        const buffer = await fetchAttachmentBuffer(this.activeChildId, item.id);
        this.closePreview();
        this.preview = { visible: true, url: createObjectUrl(buffer, item.mimeType) };
      } catch (error) {
        uni.showToast({ title: error.message || '预览失败', icon: 'none' });
      } finally {
        uni.hideLoading();
      }
    },
    closePreview() {
      if (this.preview.url) {
        revokeObjectUrl(this.preview.url);
      }
      this.preview = { visible: false, url: '' };
    },
    removeAttachment(item) {
      uni.showModal({
        title: '删除附件',
        content: `确定删除「${item.originalName}」吗？`,
        confirmText: '删除',
        confirmColor: '#c64d43',
        success: async (result) => {
          if (!result.confirm) {
            return;
          }
          try {
            await deleteAttachment(this.activeChildId, item.id);
            await this.loadAttachmentList();
            await this.refreshAttachmentCounts();
          } catch (error) {
            uni.showToast({ title: error.message || '删除失败', icon: 'none' });
          }
        }
      });
    }
  }
};
</script>

<style lang="scss" scoped>
.home-page {
  min-height: 100vh;
  padding: 44rpx var(--space-page) 60rpx;
  box-sizing: border-box;

  &__stars {
    display: flex;
    align-items: center;
    gap: 8rpx;
    padding: 10rpx 22rpx;
    border-radius: var(--radius-pill);
    background: var(--color-accent-soft);
  }

  &__stars-icon {
    font-size: 26rpx;
  }

  &__stars-value {
    color: var(--color-warning);
    font-size: 28rpx;
    font-weight: 700;
  }

  &__banner-button {
    margin: 0;
    padding: 0 18rpx;
    background: var(--color-danger-soft);
    color: var(--color-danger-dark);
    font-size: 20rpx;
    line-height: 50rpx;
  }

  &__loading {
    padding: 60rpx 0;
    color: var(--color-muted);
    font-size: var(--font-hint);
    text-align: center;
  }

  &__group-empty {
    display: block;
    padding: 22rpx 4rpx;
    color: var(--color-muted-subtle);
    font-size: var(--font-hint);
  }
}

.summary-card {
  margin-top: 24rpx;
  padding: 26rpx;
  border: 1rpx solid var(--color-border-primary-soft);
  border-radius: var(--radius-card);
  background: linear-gradient(135deg, #eef7ee 0%, #ffffff 65%);
  box-shadow: var(--shadow-card-small);

  &__row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
  }

  &__label {
    color: var(--color-text-secondary);
    font-size: var(--font-hint);
  }

  &__value {
    color: var(--color-primary-dark);
    font-size: 34rpx;
    font-weight: 700;
  }

  &__track {
    height: 16rpx;
    margin: 16rpx 0 14rpx;
    overflow: hidden;
    border-radius: var(--radius-pill);
    background: #e3ece2;
  }

  &__fill {
    height: 100%;
    border-radius: var(--radius-pill);
    background: linear-gradient(90deg, #6dbd9a, #31826b);
    transition: width 0.3s ease;
  }

  &__meta {
    display: flex;
    justify-content: space-between;
    color: var(--color-muted);
    font-size: 20rpx;
  }
}

.extra-form {
  padding: 16rpx 4rpx 20rpx;

  &__toggle {
    margin: 0;
    padding: 0 24rpx;
    border: 1rpx dashed var(--color-border);
    border-radius: var(--radius-pill);
    background: transparent;
    color: var(--color-primary-dark);
    font-size: 22rpx;
    line-height: 60rpx;
  }

  &__body {
    padding: 20rpx;
    border-radius: 18rpx;
    background: var(--color-surface-soft);
  }

  &__input {
    height: 72rpx;
    padding: 0 20rpx;
    border: 1rpx solid var(--color-border-input);
    border-radius: 14rpx;
    background: var(--color-surface);
    font-size: var(--font-body);
  }

  &__stars {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-top: 18rpx;
  }

  &__stars-label {
    color: var(--color-muted);
    font-size: var(--font-hint);
  }

  &__stars-options {
    display: flex;
    gap: 12rpx;
  }

  &__star {
    display: flex;
    width: 56rpx;
    height: 56rpx;
    align-items: center;
    justify-content: center;
    border: 1rpx solid var(--color-border);
    border-radius: 50%;
    background: var(--color-surface);
    color: var(--color-muted);
    font-size: 22rpx;

    &--active {
      border-color: var(--color-accent);
      background: var(--color-accent-soft);
      color: var(--color-warning);
      font-weight: 700;
    }
  }

  &__error {
    display: block;
    margin-top: 14rpx;
    color: var(--color-danger);
    font-size: 21rpx;
  }

  &__actions {
    display: flex;
    justify-content: flex-end;
    gap: 16rpx;
    margin-top: 20rpx;
  }

  &__button {
    margin: 0;
    padding: 0 26rpx;
    border: 1rpx solid var(--color-border);
    border-radius: var(--radius-pill);
    background: var(--color-surface);
    color: var(--color-text-secondary);
    font-size: 22rpx;
    line-height: 62rpx;

    &--primary {
      border-color: var(--color-primary);
      background: var(--color-primary);
      color: var(--color-on-primary);
      font-weight: 600;
    }
  }
}

.sheet-mask,
.preview-mask {
  position: fixed;
  inset: 0;
  /* uni-app H5 的层级：tabBar 998、modal/toast 999。遮罩必须高于 tabBar（否则底部按钮被挡住点不到），
     又必须等于或低于 modal（否则确认弹窗点不到），因此取 999：同值时 DOM 靠后的 modal 仍在最上面。 */
  z-index: 999;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  background: rgba(20, 32, 27, 0.45);
}

.preview-mask {
  align-items: center;
  padding: 40rpx;
}

.sheet {
  display: flex;
  width: 100%;
  max-height: 78vh;
  flex-direction: column;
  /* 底部预留 tabBar 高度（uni-app H5 用 --window-bottom 暴露），否则上传按钮会被菜单栏压住。 */
  padding: 30rpx 28rpx calc(40rpx + var(--window-bottom, 0px));
  border-radius: 30rpx 30rpx 0 0;
  background: var(--color-surface);
  box-sizing: border-box;

  &__body {
    /* 只有列表滚动，底部的上传按钮固定可见。 */
    min-height: 0;
    flex: 1 1 auto;
    overflow-y: auto;
  }

  &__head {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  &__title {
    color: var(--color-text);
    font-size: var(--font-section);
    font-weight: 700;
  }

  &__close {
    padding: 8rpx 12rpx;
    color: var(--color-muted);
    font-size: 30rpx;
  }

  &__hint {
    display: block;
    margin-top: 8rpx;
    color: var(--color-muted-subtle);
    font-size: 19rpx;
  }

  &__loading {
    padding: 36rpx 0;
    color: var(--color-muted);
    font-size: var(--font-hint);
    text-align: center;
  }

  &__list {
    margin-top: 16rpx;
  }

  &__item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 18rpx 0;
    border-top: 1rpx solid var(--color-border-soft);
  }

  &__item-main {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 14rpx;
    min-width: 0;
  }

  &__item-icon {
    font-size: 30rpx;
  }

  &__item-text {
    flex: 1;
    min-width: 0;
  }

  &__item-name {
    display: block;
    color: var(--color-text);
    font-size: 23rpx;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  &__item-meta {
    display: block;
    margin-top: 4rpx;
    color: var(--color-muted-subtle);
    font-size: 19rpx;
  }

  &__item-delete {
    padding: 8rpx 12rpx;
    color: var(--color-danger);
    font-size: 21rpx;
  }

  &__upload {
    flex: none;
    height: 84rpx;
    margin-top: 24rpx;
    border-radius: 16rpx;
    background: var(--color-primary);
    color: var(--color-on-primary);
    font-size: var(--font-body);
    line-height: 84rpx;
  }
}

.preview {
  display: flex;
  width: 100%;
  max-width: 640rpx;
  flex-direction: column;
  align-items: center;
  padding: 20rpx;
  border-radius: 24rpx;
  background: var(--color-surface);

  &__image {
    width: 100%;
    border-radius: 16rpx;
  }

  &__close {
    margin-top: 18rpx;
    color: var(--color-primary-dark);
    font-size: var(--font-hint);
  }
}
</style>
