<template>
  <view class="preview-page">
    <app-header title="预习计划" subtitle="照着课本目录人工录入，一键变成今天的任务" />

    <status-banner v-if="errorMessage" tone="error" :text="errorMessage" />

    <view v-if="loading" class="preview-page__loading">正在读取预习计划…</view>

    <template v-else>
      <section-card title="新建预习计划" icon="📖" hint="按课本目录结构化录入，不做照片自动识别">
        <picker mode="selector" :range="subjectLabels" :value="form.subjectIndex" @change="form.subjectIndex = Number($event.detail.value)">
          <view class="field-row">
            <text class="field-row__label">学科</text>
            <text class="field-row__value">{{ subjectLabels[form.subjectIndex] }}</text>
          </view>
        </picker>
        <view class="field-row">
          <text class="field-row__label">计划日期</text>
          <picker mode="date" :value="form.planDate" @change="form.planDate = $event.detail.value">
            <text class="field-row__value">{{ form.planDate }}</text>
          </picker>
        </view>
        <input class="field-input" :value="form.grade" placeholder="年级，例如 三年级" @input="form.grade = $event.detail.value" />
        <input class="field-input" :value="form.textbook" placeholder="教材版本，例如 人教版" @input="form.textbook = $event.detail.value" />
        <input class="field-input" :value="form.unit" placeholder="单元，例如 第五单元" @input="form.unit = $event.detail.value" />
        <input class="field-input" :value="form.lesson" placeholder="课文 / 课次，例如 我们眼中的缤纷世界" @input="form.lesson = $event.detail.value" />
        <textarea
          class="field-textarea"
          :value="form.objectives"
          placeholder="预习目标，例如 能按顺序说出观察到的景物"
          maxlength="1000"
          @input="form.objectives = $event.detail.value"
        />

        <view class="step-list">
          <view v-for="(step, index) in form.steps" :key="index" class="step-row">
            <text class="step-row__index">{{ index + 1 }}</text>
            <input
              class="step-row__title"
              :value="step.title"
              placeholder="这一步做什么"
              @input="updateStep(index, 'title', $event)"
            />
            <input
              class="step-row__minutes"
              type="number"
              :value="String(step.minutes)"
              @input="updateStep(index, 'minutes', $event)"
            />
            <text class="step-row__unit">分钟</text>
            <text v-if="form.steps.length > 1" class="step-row__remove" @tap="removeStep(index)">✕</text>
          </view>
        </view>
        <view class="preview-page__row">
          <text class="preview-page__link" @tap="addStep">＋ 添加步骤</text>
          <button class="primary-button" size="mini" :disabled="saving" @tap="submitPlan">
            {{ saving ? '保存中…' : '保存计划' }}
          </button>
        </view>
      </section-card>

      <section-card title="已有的预习计划" icon="🗂️" :hint="`${plans.length} 条`">
        <view v-if="!plans.length" class="preview-page__empty">还没有预习计划</view>
        <view v-for="plan in plans" :key="plan.id" class="plan-row">
          <view class="plan-row__head">
            <text class="plan-row__date">{{ plan.planDate }}</text>
            <text class="plan-row__lesson">{{ plan.lesson }}</text>
            <text class="plan-row__status">{{ plan.status === 'applied' ? '已生成任务' : '草稿' }}</text>
          </view>
          <text v-if="plan.unit || plan.objectives" class="plan-row__detail">
            {{ [plan.unit, plan.objectives].filter(Boolean).join(' · ') }}
          </text>
          <view class="plan-row__steps">
            <text v-for="(step, index) in plan.tasks" :key="index" class="plan-row__step">
              {{ step.title }}（{{ step.minutes }}′）
            </text>
          </view>
          <view class="plan-row__actions">
            <button class="ghost-button" size="mini" :disabled="applyingPlanId === plan.id" @tap="applyPlan(plan)">
              {{ applyingPlanId === plan.id ? '生成中…' : '生成今日任务' }}
            </button>
            <text class="plan-row__link" @tap="removePlan(plan)">删除</text>
          </view>
        </view>
      </section-card>
    </template>
  </view>
</template>

<script>
import AppHeader from '../../components/app-header/app-header.vue';
import SectionCard from '../../components/section-card/section-card.vue';
import StatusBanner from '../../components/status-banner/status-banner.vue';
import { getCurrentUser } from '../../api/auth-api.js';
import {
  applyPreviewPlan,
  createPreviewPlan,
  deletePreviewPlan,
  listPreviewPlans
} from '../../api/training-api.js';
import { SUBJECT_OPTIONS } from '../../utils/constants.js';
import { createClientUuid, shiftDate, todayString } from '../../utils/format.js';
import { getActiveChildId, setActiveChildId } from '../../utils/request.js';

export default {
  components: { AppHeader, SectionCard, StatusBanner },
  data() {
    return {
      activeChildId: 0,
      loading: true,
      errorMessage: '',
      plans: [],
      saving: false,
      applyingPlanId: 0,
      form: {
        subjectIndex: 0,
        planDate: todayString(),
        grade: '三年级',
        textbook: '人教版',
        unit: '',
        lesson: '',
        objectives: '',
        steps: [
          { title: '读课文 2 遍', minutes: 8 },
          { title: '圈出生字并注音', minutes: 6 }
        ]
      }
    };
  },
  computed: {
    subjectLabels() {
      return SUBJECT_OPTIONS.map((option) => option.label);
    }
  },
  onLoad() {
    this.load();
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
      this.plans = await listPreviewPlans(this.activeChildId, { from, to: shiftDate(todayString(), 7) });
    },
    addStep() {
      if (this.form.steps.length >= 12) {
        uni.showToast({ title: '最多 12 个步骤', icon: 'none' });
        return;
      }
      this.form.steps = [...this.form.steps, { title: '', minutes: 10 }];
    },
    removeStep(index) {
      this.form.steps = this.form.steps.filter((_step, position) => position !== index);
    },
    updateStep(index, field, event) {
      const steps = this.form.steps.map((step, position) => {
        if (position !== index) {
          return step;
        }
        return {
          ...step,
          [field]: field === 'minutes' ? Number(event.detail.value) || 0 : event.detail.value
        };
      });
      this.form.steps = steps;
    },
    async submitPlan() {
      if (!this.form.lesson.trim()) {
        uni.showToast({ title: '先填课文/课次', icon: 'none' });
        return;
      }
      const tasks = this.form.steps
        .filter((step) => step.title.trim())
        .map((step) => ({ title: step.title, minutes: step.minutes || 10 }));
      if (!tasks.length) {
        uni.showToast({ title: '至少填一个步骤', icon: 'none' });
        return;
      }
      this.saving = true;
      try {
        await createPreviewPlan(this.activeChildId, {
          subject: SUBJECT_OPTIONS[this.form.subjectIndex].value,
          grade: this.form.grade,
          textbook: this.form.textbook,
          unit: this.form.unit,
          lesson: this.form.lesson,
          objectives: this.form.objectives,
          tasks,
          planDate: this.form.planDate,
          clientUuid: createClientUuid('pv')
        });
        uni.showToast({ title: '预习计划已保存', icon: 'none' });
        this.form = { ...this.form, unit: '', lesson: '', objectives: '' };
        await this.reload();
      } catch (error) {
        uni.showToast({ title: error.message || '保存失败', icon: 'none' });
      } finally {
        this.saving = false;
      }
    },
    async applyPlan(plan) {
      this.applyingPlanId = plan.id;
      try {
        const result = await applyPreviewPlan(this.activeChildId, plan.id);
        uni.showToast({
          title: result.created.length ? `已生成 ${result.created.length} 条任务` : '任务已存在',
          icon: 'none'
        });
        await this.reload();
      } catch (error) {
        uni.showToast({ title: error.message || '生成失败', icon: 'none' });
      } finally {
        this.applyingPlanId = 0;
      }
    },
    removePlan(plan) {
      uni.showModal({
        title: '删除预习计划',
        content: '已生成的任务会保留，只是删除这份计划，继续吗？',
        confirmText: '删除',
        confirmColor: '#c64d43',
        success: async (result) => {
          if (!result.confirm) {
            return;
          }
          try {
            await deletePreviewPlan(this.activeChildId, plan.id);
            await this.reload();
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
.preview-page {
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
    margin-top: 16rpx;
    align-items: center;
    justify-content: space-between;
  }

  &__link {
    color: var(--color-primary-dark);
    font-size: var(--font-hint);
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
  min-height: 130rpx;
  box-sizing: border-box;
}

.step-list {
  margin-top: 16rpx;
}

.step-row {
  display: flex;
  padding: 10rpx 0;
  align-items: center;
  gap: 10rpx;

  &__index {
    width: 34rpx;
    height: 34rpx;
    border-radius: 50%;
    background: var(--color-primary-soft);
    color: var(--color-primary-dark);
    font-size: 18rpx;
    line-height: 34rpx;
    text-align: center;
  }

  &__title {
    flex: 1;
    padding: 10rpx 14rpx;
    border: 1rpx solid var(--color-border-input);
    border-radius: 12rpx;
    font-size: var(--font-hint);
  }

  &__minutes {
    width: 80rpx;
    padding: 10rpx 8rpx;
    border: 1rpx solid var(--color-border-input);
    border-radius: 12rpx;
    font-size: var(--font-hint);
    text-align: center;
  }

  &__unit {
    color: var(--color-muted-subtle);
    font-size: 18rpx;
  }

  &__remove {
    color: var(--color-danger);
    font-size: 20rpx;
  }
}

.primary-button {
  height: 68rpx;
  padding: 0 24rpx;
  border-radius: 14rpx;
  background: var(--color-primary);
  color: var(--color-on-primary);
  font-size: var(--font-hint);
  line-height: 68rpx;
}

.ghost-button {
  height: 60rpx;
  padding: 0 20rpx;
  border-radius: 14rpx;
  background: var(--color-primary-soft);
  color: var(--color-primary-dark);
  font-size: 18rpx;
  line-height: 60rpx;
}

.plan-row {
  padding: 16rpx 0;
  border-bottom: 1rpx solid var(--color-border-soft);

  &:last-child {
    border-bottom: none;
  }

  &__head {
    display: flex;
    align-items: baseline;
    gap: 10rpx;
  }

  &__date {
    color: var(--color-muted);
    font-size: 18rpx;
  }

  &__lesson {
    flex: 1;
    color: var(--color-text);
    font-size: var(--font-body);
    font-weight: 600;
  }

  &__status {
    padding: 2rpx 12rpx;
    border-radius: var(--radius-pill);
    background: var(--color-success-soft);
    color: var(--color-success);
    font-size: 18rpx;
  }

  &__detail {
    display: block;
    margin-top: 6rpx;
    color: var(--color-muted);
    font-size: var(--font-hint);
  }

  &__steps {
    margin-top: 8rpx;
  }

  &__step {
    display: block;
    color: var(--color-text-secondary);
    font-size: 18rpx;
  }

  &__actions {
    display: flex;
    margin-top: 12rpx;
    align-items: center;
    gap: 16rpx;
  }

  &__link {
    color: var(--color-danger);
    font-size: 18rpx;
  }
}
</style>
