<template>
  <view class="training-page">
    <app-header title="语文课外培训打卡" subtitle="老师布置的内容录进来，孩子拍照就算完成" />

    <status-banner v-if="errorMessage" tone="error" :text="errorMessage" />

    <view v-if="loading" class="training-page__loading">正在读取打卡记录…</view>

    <template v-else>
      <section-card title="今天的打卡内容" icon="✍️" :hint="`日期：${date}`">
        <view class="field-row">
          <text class="field-row__label">打卡日期</text>
          <picker mode="date" :value="date" @change="onDateChange">
            <text class="field-row__value">{{ date }}</text>
          </picker>
        </view>
        <textarea
          class="field-textarea"
          :value="form.teacherContent"
          placeholder="老师发的打卡内容，例如：背诵《望庐山瀑布》并录音"
          maxlength="2000"
          @input="form.teacherContent = $event.detail.value"
        />
        <input
          class="field-input"
          :value="form.note"
          placeholder="备注（可选），例如 录音已发群里"
          @input="form.note = $event.detail.value"
        />
        <button class="primary-button" size="mini" :disabled="saving" @tap="saveCheckin">
          {{ saving ? '保存中…' : currentCheckin ? '更新打卡内容' : '保存打卡内容' }}
        </button>
      </section-card>

      <section-card
        title="拍照打卡"
        icon="📷"
        :hint="currentCheckin ? `已上传 ${attachments.length} 张照片` : '先保存打卡内容再上传照片'"
      >
        <view v-if="attachments.length" class="photo-grid">
          <view v-for="item in attachments" :key="item.id" class="photo-grid__item">
            <image
              v-if="isImage(item)"
              class="photo-grid__image"
              :src="previewUrls[item.id]"
              mode="aspectFill"
              @tap="preview(item)"
            />
            <text v-else class="photo-grid__file">📄</text>
            <text class="photo-grid__delete" @tap="removeAttachment(item)">删除</text>
          </view>
        </view>
        <text v-else class="training-page__empty">还没有照片</text>
        <button
          class="ghost-button"
          size="mini"
          :disabled="!currentCheckin || uploading"
          @tap="uploadPhoto"
        >
          {{ uploading ? '上传中…' : '拍照或选择照片' }}
        </button>
      </section-card>

      <section-card title="打卡统计" icon="📊" :hint="`近 ${stats.buckets.length} 个${granularity === 'week' ? '周' : '月'}共 ${stats.total} 次`">
        <view class="training-page__row">
          <text
            class="training-page__filter"
            :class="{ 'training-page__filter--active': granularity === 'week' }"
            @tap="changeGranularity('week')"
          >
            按周
          </text>
          <text
            class="training-page__filter"
            :class="{ 'training-page__filter--active': granularity === 'month' }"
            @tap="changeGranularity('month')"
          >
            按月
          </text>
        </view>
        <mini-bar-chart
          :items="chartItems"
          color="var(--color-chart-school)"
          empty-text="这段时间还没有打卡"
        />
      </section-card>

      <section-card title="历史打卡" icon="🗂️" :hint="`${checkins.length} 条记录`">
        <view v-if="!checkins.length" class="training-page__empty">这段时间还没有打卡记录</view>
        <view v-for="item in checkins" :key="item.id" class="history-row">
          <view class="history-row__head">
            <text class="history-row__date">{{ item.date }}</text>
            <text class="history-row__link" @tap="editCheckin(item)">编辑</text>
            <text class="history-row__link history-row__link--danger" @tap="removeCheckin(item)">删除</text>
          </view>
          <text class="history-row__content">{{ item.teacherContent || item.note }}</text>
        </view>
      </section-card>
    </template>
  </view>
</template>

<script>
import AppHeader from '../../components/app-header/app-header.vue';
import MiniBarChart from '../../components/mini-bar-chart/mini-bar-chart.vue';
import SectionCard from '../../components/section-card/section-card.vue';
import StatusBanner from '../../components/status-banner/status-banner.vue';
import { getCurrentUser } from '../../api/auth-api.js';
import {
  deleteTrainingCheckin,
  getTrainingStats,
  listTrainingCheckins,
  saveTrainingCheckin
} from '../../api/training-api.js';
import {
  deleteAttachment,
  fetchAttachmentBuffer,
  listAttachments,
  uploadAttachment
} from '../../api/attachment-api.js';
import { createClientUuid, shiftDate, todayString } from '../../utils/format.js';
import { getActiveChildId, setActiveChildId } from '../../utils/request.js';

export default {
  components: { AppHeader, MiniBarChart, SectionCard, StatusBanner },
  data() {
    return {
      activeChildId: 0,
      loading: true,
      errorMessage: '',
      date: todayString(),
      form: { teacherContent: '', note: '' },
      currentCheckin: null,
      checkins: [],
      attachments: [],
      previewUrls: {},
      granularity: 'week',
      stats: { buckets: [], total: 0 },
      saving: false,
      uploading: false
    };
  },
  computed: {
    chartItems() {
      return this.stats.buckets.map((bucket) => ({ label: bucket.label, value: bucket.count, key: bucket.key }));
    }
  },
  onLoad() {
    this.load();
  },
  onUnload() {
    this.releasePreviews();
  },
  methods: {
    async load() {
      this.loading = true;
      this.errorMessage = '';
      try {
        const session = await getCurrentUser();
        const children = session.children ?? [];
        if (!children.length) {
          this.errorMessage = '账号还没有关联孩子';
          return;
        }
        const stored = getActiveChildId();
        const active = children.find((child) => child.id === stored) ?? children[0];
        this.activeChildId = active.id;
        setActiveChildId(active.id);
        await this.reload();
      } catch (error) {
        this.errorMessage = error.message || '加载失败';
      } finally {
        this.loading = false;
      }
    },
    async reload() {
      const from = shiftDate(todayString(), -27);
      const [checkins, stats] = await Promise.all([
        listTrainingCheckins(this.activeChildId, { from, to: todayString() }),
        getTrainingStats(this.activeChildId, { granularity: this.granularity, date: todayString() })
      ]);
      this.checkins = checkins;
      this.stats = stats;
      this.currentCheckin = checkins.find((item) => item.date === this.date) ?? null;
      this.form = {
        teacherContent: this.currentCheckin?.teacherContent ?? '',
        note: this.currentCheckin?.note ?? ''
      };
      await this.loadAttachments();
    },
    async loadAttachments() {
      this.releasePreviews();
      if (!this.currentCheckin) {
        this.attachments = [];
        return;
      }
      const rows = await listAttachments(this.activeChildId, {
        ownerType: 'training_checkin',
        ownerId: this.currentCheckin.id
      });
      this.attachments = rows;
      for (const row of rows) {
        if (!this.isImage(row)) {
          continue;
        }
        try {
          const buffer = await fetchAttachmentBuffer(this.activeChildId, row.id);
          this.previewUrls = {
            ...this.previewUrls,
            [row.id]: `data:${row.mimeType};base64,${uni.arrayBufferToBase64(buffer)}`
          };
        } catch {
          // 预览失败不影响打卡本身
        }
      }
    },
    releasePreviews() {
      this.previewUrls = {};
    },
    isImage(item) {
      return typeof item.mimeType === 'string' && item.mimeType.startsWith('image/');
    },
    onDateChange(event) {
      this.date = event.detail.value;
      this.currentCheckin = this.checkins.find((item) => item.date === this.date) ?? null;
      this.form = {
        teacherContent: this.currentCheckin?.teacherContent ?? '',
        note: this.currentCheckin?.note ?? ''
      };
      this.loadAttachments().catch(() => {});
    },
    async saveCheckin() {
      if (!this.form.teacherContent.trim() && !this.form.note.trim()) {
        uni.showToast({ title: '先填写打卡内容', icon: 'none' });
        return;
      }
      this.saving = true;
      try {
        const saved = await saveTrainingCheckin(this.activeChildId, {
          date: this.date,
          teacherContent: this.form.teacherContent,
          note: this.form.note,
          clientUuid: createClientUuid('train'),
          version: this.currentCheckin?.version
        });
        this.currentCheckin = saved;
        uni.showToast({ title: '打卡已保存', icon: 'none' });
        const from = shiftDate(todayString(), -27);
        this.checkins = await listTrainingCheckins(this.activeChildId, { from, to: todayString() });
        this.stats = await getTrainingStats(this.activeChildId, {
          granularity: this.granularity,
          date: todayString()
        });
        await this.loadAttachments();
      } catch (error) {
        uni.showToast({ title: error.message || '保存失败', icon: 'none' });
      } finally {
        this.saving = false;
      }
    },
    uploadPhoto() {
      if (!this.currentCheckin) {
        uni.showToast({ title: '先保存打卡内容', icon: 'none' });
        return;
      }
      uni.chooseImage({
        count: 1,
        sizeType: ['compressed'],
        success: async (result) => {
          const filePath = result.tempFilePaths?.[0];
          if (!filePath) {
            return;
          }
          this.uploading = true;
          try {
            await uploadAttachment(this.activeChildId, {
              filePath,
              ownerType: 'training_checkin',
              ownerId: this.currentCheckin.id,
              entryDate: this.date,
              clientUuid: createClientUuid('tphoto')
            });
            await this.loadAttachments();
          } catch (error) {
            uni.showToast({ title: error.message || '上传失败', icon: 'none' });
          } finally {
            this.uploading = false;
          }
        }
      });
    },
    preview(item) {
      const url = this.previewUrls[item.id];
      if (!url) {
        return;
      }
      uni.previewImage({ urls: [url] });
    },
    removeAttachment(item) {
      uni.showModal({
        title: '删除照片',
        content: '确定删除这张照片吗？',
        confirmText: '删除',
        confirmColor: '#c64d43',
        success: async (result) => {
          if (!result.confirm) {
            return;
          }
          try {
            await deleteAttachment(this.activeChildId, item.id);
            await this.loadAttachments();
          } catch (error) {
            uni.showToast({ title: error.message || '删除失败', icon: 'none' });
          }
        }
      });
    },
    editCheckin(item) {
      this.date = item.date;
      this.currentCheckin = item;
      this.form = { teacherContent: item.teacherContent, note: item.note };
      this.loadAttachments().catch(() => {});
    },
    removeCheckin(item) {
      uni.showModal({
        title: '删除打卡',
        content: `删除 ${item.date} 的打卡记录和照片？`,
        confirmText: '删除',
        confirmColor: '#c64d43',
        success: async (result) => {
          if (!result.confirm) {
            return;
          }
          try {
            await deleteTrainingCheckin(this.activeChildId, item.id);
            if (this.date === item.date) {
              this.date = todayString();
              this.currentCheckin = null;
              this.form = { teacherContent: '', note: '' };
            }
            await this.reload();
          } catch (error) {
            uni.showToast({ title: error.message || '删除失败', icon: 'none' });
          }
        }
      });
    },
    async changeGranularity(value) {
      this.granularity = value;
      this.stats = await getTrainingStats(this.activeChildId, {
        granularity: value,
        date: todayString()
      });
    }
  }
};
</script>

<style lang="scss" scoped>
.training-page {
  min-height: 100vh;
  padding: 0 var(--space-page) 160rpx;
  background: var(--color-background);
  box-sizing: border-box;

  &__loading,
  &__empty {
    padding: 20rpx 0;
    color: var(--color-muted);
    font-size: var(--font-hint);
    text-align: center;
  }

  &__row {
    display: flex;
    margin-bottom: 12rpx;
    gap: 10rpx;
  }

  &__filter {
    padding: 8rpx 20rpx;
    border-radius: var(--radius-pill);
    background: var(--color-surface-soft);
    color: var(--color-muted);
    font-size: 18rpx;

    &--active {
      background: var(--color-primary-soft);
      color: var(--color-primary-dark);
      font-weight: 600;
    }
  }
}

.field-row {
  display: flex;
  padding: 14rpx 0;
  align-items: center;
  justify-content: space-between;

  &__label {
    color: var(--color-muted);
    font-size: var(--font-hint);
  }

  &__value {
    color: var(--color-text);
    font-size: var(--font-hint);
    font-weight: 600;
  }
}

.field-input,
.field-textarea {
  margin-top: 12rpx;
  padding: 16rpx;
  border: 1rpx solid var(--color-border-input);
  border-radius: 14rpx;
  color: var(--color-text);
  font-size: var(--font-hint);
}

.field-textarea {
  width: 100%;
  min-height: 150rpx;
  box-sizing: border-box;
}

.primary-button {
  height: 76rpx;
  margin-top: 18rpx;
  border-radius: 16rpx;
  background: var(--color-primary);
  color: var(--color-on-primary);
  font-size: var(--font-body);
  line-height: 76rpx;
}

.ghost-button {
  height: 64rpx;
  margin-top: 16rpx;
  border-radius: 14rpx;
  background: var(--color-primary-soft);
  color: var(--color-primary-dark);
  font-size: var(--font-hint);
  line-height: 64rpx;
}

.photo-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 14rpx;

  &__item {
    position: relative;
    width: 150rpx;
  }

  &__image {
    width: 150rpx;
    height: 150rpx;
    border-radius: 16rpx;
    background: var(--color-surface-soft);
  }

  &__file {
    display: block;
    width: 150rpx;
    height: 150rpx;
    border-radius: 16rpx;
    background: var(--color-surface-soft);
    font-size: 48rpx;
    line-height: 150rpx;
    text-align: center;
  }

  &__delete {
    display: block;
    margin-top: 6rpx;
    color: var(--color-danger);
    font-size: 18rpx;
    text-align: center;
  }
}

.history-row {
  padding: 16rpx 0;
  border-bottom: 1rpx solid var(--color-border-soft);

  &:last-child {
    border-bottom: none;
  }

  &__head {
    display: flex;
    align-items: center;
    gap: 16rpx;
  }

  &__date {
    flex: 1;
    color: var(--color-text);
    font-size: var(--font-hint);
    font-weight: 600;
  }

  &__link {
    color: var(--color-primary-dark);
    font-size: 18rpx;

    &--danger {
      color: var(--color-danger);
    }
  }

  &__content {
    display: block;
    margin-top: 6rpx;
    color: var(--color-muted);
    font-size: var(--font-hint);
  }
}
</style>
