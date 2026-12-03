<template>
  <view class="knowledge-page">
    <app-header title="知识点与错题" subtitle="录进来就会自动排进艾宾浩斯复习日历" />

    <view class="tab-row">
      <view
        v-for="tab in tabs"
        :key="tab.value"
        class="tab-row__item"
        :class="{ 'tab-row__item--active': tab.value === activeTab }"
        @tap="switchTab(tab.value)"
      >
        {{ tab.label }}
      </view>
    </view>

    <status-banner v-if="errorMessage" tone="error" :text="errorMessage" />

    <view v-if="loading" class="knowledge-page__loading">正在读取…</view>

    <template v-else>
      <section-card v-if="activeTab === 'points'" title="新增知识点" icon="📚" hint="首次学习日决定第一次复习时间">
        <picker mode="selector" :range="subjectLabels" :value="pointForm.subjectIndex" @change="onPointSubjectChange">
          <view class="field-row">
            <text class="field-row__label">学科</text>
            <text class="field-row__value">{{ subjectLabels[pointForm.subjectIndex] }}</text>
          </view>
        </picker>
        <input
          class="field-input"
          :value="pointForm.unit"
          placeholder="单元，例如 第五单元"
          @input="pointForm.unit = $event.detail.value"
        />
        <input
          class="field-input"
          :value="pointForm.title"
          placeholder="知识点，例如 总分总结构"
          @input="pointForm.title = $event.detail.value"
        />
        <textarea
          class="field-textarea"
          :value="pointForm.content"
          placeholder="内容 / 例题 / 易错点"
          maxlength="2000"
          @input="pointForm.content = $event.detail.value"
        />
        <view class="field-row">
          <text class="field-row__label">首次学习日</text>
          <picker mode="date" :value="pointForm.firstLearnedOn" @change="pointForm.firstLearnedOn = $event.detail.value">
            <text class="field-row__value">{{ pointForm.firstLearnedOn }}</text>
          </picker>
        </view>
        <view class="field-row">
          <text class="field-row__label">掌握度</text>
          <view class="star-row">
            <text
              v-for="level in 5"
              :key="level"
              class="star-row__item"
              :class="{ 'star-row__item--active': level <= pointForm.mastery }"
              @tap="pointForm.mastery = level"
            >
              ★
            </text>
          </view>
        </view>
        <button class="primary-button" size="mini" :disabled="savingPoint" @tap="submitPoint">
          {{ savingPoint ? '保存中…' : '保存并排入复习' }}
        </button>
      </section-card>

      <section-card v-if="activeTab === 'points'" title="已有知识点" icon="🗓️" :hint="`${points.length} 条`">
        <empty-state v-if="!points.length" icon="🌱" text="还没有知识点，先在上面录一条" />
        <view v-for="point in points" :key="point.id" class="list-item">
          <view class="list-item__head">
            <text class="list-item__subject">{{ subjectLabel(point.subject) }}</text>
            <text class="list-item__title">{{ point.title }}</text>
            <text class="list-item__mastery">掌握 {{ point.mastery }}/5</text>
          </view>
          <text v-if="point.unit || point.content" class="list-item__detail">
            {{ [point.unit, point.content].filter(Boolean).join(' · ') }}
          </text>
          <view class="list-item__foot">
            <text class="list-item__meta">
              {{ point.nextReviewOn ? `下次复习 ${point.nextReviewOn}` : '暂无复习安排' }}
            </text>
            <text class="list-item__link" @tap="removePoint(point)">删除</text>
          </view>
        </view>
      </section-card>

      <section-card v-if="activeTab === 'wrong'" title="新增错题" icon="❌" hint="错题走独立曲线，掌握后自动退出复习">
        <picker mode="selector" :range="subjectLabels" :value="wrongForm.subjectIndex" @change="onWrongSubjectChange">
          <view class="field-row">
            <text class="field-row__label">学科</text>
            <text class="field-row__value">{{ subjectLabels[wrongForm.subjectIndex] }}</text>
          </view>
        </picker>
        <textarea
          class="field-textarea"
          :value="wrongForm.question"
          placeholder="题目"
          maxlength="2000"
          @input="wrongForm.question = $event.detail.value"
        />
        <input
          class="field-input"
          :value="wrongForm.answer"
          placeholder="正确答案"
          @input="wrongForm.answer = $event.detail.value"
        />
        <textarea
          class="field-textarea"
          :value="wrongForm.analysis"
          placeholder="解析 / 正确思路"
          maxlength="2000"
          @input="wrongForm.analysis = $event.detail.value"
        />
        <input
          class="field-input"
          :value="wrongForm.reason"
          placeholder="错误原因，例如 进位忘记"
          @input="wrongForm.reason = $event.detail.value"
        />
        <button class="primary-button" size="mini" :disabled="savingWrong" @tap="submitWrong">
          {{ savingWrong ? '保存中…' : '保存并排入复习' }}
        </button>
      </section-card>

      <section-card v-if="activeTab === 'wrong'" title="错题本" icon="📕" :hint="`${wrongQuestions.length} 条`">
        <empty-state v-if="!wrongQuestions.length" icon="✅" text="错题本是空的，保持住" />
        <view v-for="item in wrongQuestions" :key="item.id" class="list-item">
          <view class="list-item__head">
            <text class="list-item__subject">{{ subjectLabel(item.subject) }}</text>
            <text class="list-item__title">{{ item.question }}</text>
          </view>
          <text v-if="item.answer" class="list-item__detail">答案：{{ item.answer }}</text>
          <text v-if="item.reason" class="list-item__detail">错因：{{ item.reason }}</text>
          <view class="list-item__foot">
            <text class="list-item__meta">
              错 {{ item.wrongCount }} 次 · {{ statusLabel(item.status) }} ·
              {{ item.nextReviewOn ? `下次复习 ${item.nextReviewOn}` : '已退出复习' }}
            </text>
          </view>
          <view class="list-item__actions">
            <button class="ghost-button" size="mini" @tap="setWrongStatus(item, 'redoing')">重做中</button>
            <button class="ghost-button" size="mini" @tap="setWrongStatus(item, 'mastered')">已掌握</button>
            <button class="ghost-button ghost-button--danger" size="mini" @tap="removeWrong(item)">删除</button>
          </view>
        </view>
      </section-card>

      <section-card v-if="activeTab === 'bank'" title="新增抽检题" icon="🎲" hint="选择题填选项，每行一个；答案写选项内容">
        <picker mode="selector" :range="subjectLabels" :value="bankForm.subjectIndex" @change="onBankSubjectChange">
          <view class="field-row">
            <text class="field-row__label">学科</text>
            <text class="field-row__value">{{ subjectLabels[bankForm.subjectIndex] }}</text>
          </view>
        </picker>
        <picker mode="selector" :range="typeLabels" :value="bankForm.typeIndex" @change="bankForm.typeIndex = Number($event.detail.value)">
          <view class="field-row">
            <text class="field-row__label">题型</text>
            <text class="field-row__value">{{ typeLabels[bankForm.typeIndex] }}</text>
          </view>
        </picker>
        <textarea
          class="field-textarea"
          :value="bankForm.stem"
          placeholder="题干"
          maxlength="2000"
          @input="bankForm.stem = $event.detail.value"
        />
        <textarea
          v-if="bankForm.typeIndex === 0"
          class="field-textarea"
          :value="bankForm.optionsText"
          placeholder="选项，每行一个，例如：&#10;比喻&#10;排比&#10;反问"
          maxlength="1200"
          @input="bankForm.optionsText = $event.detail.value"
        />
        <input
          class="field-input"
          :value="bankForm.answer"
          placeholder="正确答案"
          @input="bankForm.answer = $event.detail.value"
        />
        <input
          class="field-input"
          :value="bankForm.explanation"
          placeholder="解析（可选）"
          @input="bankForm.explanation = $event.detail.value"
        />
        <button class="primary-button" size="mini" :disabled="savingBank" @tap="submitQuestion">
          {{ savingBank ? '保存中…' : '加入题库' }}
        </button>
      </section-card>

      <section-card v-if="activeTab === 'bank'" title="题库" icon="🗃️" :hint="`${questions.length} 道`">
        <empty-state v-if="!questions.length" icon="🎲" text="题库是空的，先录一道选择题" />
        <view v-for="item in questions" :key="item.id" class="list-item">
          <view class="list-item__head">
            <text class="list-item__subject">{{ item.type === 'choice' ? '选择' : '填空' }}</text>
            <text class="list-item__title">{{ item.stem }}</text>
            <text v-if="item.source === 'word'" class="list-item__mastery">单词题</text>
          </view>
          <text v-if="item.options.length" class="list-item__detail">{{ item.options.join(' / ') }}</text>
          <text class="list-item__detail">答案：{{ item.answer }}</text>
          <view class="list-item__foot">
            <text class="list-item__meta">答过 {{ item.answeredCount }} 次 · 错 {{ item.wrongCount }} 次</text>
            <text class="list-item__link" @tap="disableQuestion(item)">停用</text>
          </view>
        </view>
      </section-card>
    </template>
  </view>
</template>

<script>
import AppHeader from '../../components/app-header/app-header.vue';
import EmptyState from '../../components/empty-state/empty-state.vue';
import SectionCard from '../../components/section-card/section-card.vue';
import StatusBanner from '../../components/status-banner/status-banner.vue';
import { getCurrentUser } from '../../api/auth-api.js';
import {
  createKnowledgePoint,
  createQuizQuestion,
  createWrongQuestion,
  deleteKnowledgePoint,
  deleteWrongQuestion,
  listKnowledgePoints,
  listQuizQuestions,
  listWrongQuestions,
  updateQuizQuestion,
  updateWrongQuestion
} from '../../api/review-api.js';
import { SUBJECT_OPTIONS, WRONG_QUESTION_STATUSES } from '../../utils/constants.js';
import { createClientUuid, todayString } from '../../utils/format.js';
import { getActiveChildId, setActiveChildId } from '../../utils/request.js';

const TABS = [
  { value: 'points', label: '知识点' },
  { value: 'wrong', label: '错题' },
  { value: 'bank', label: '题库' }
];

export default {
  components: { AppHeader, EmptyState, SectionCard, StatusBanner },
  data() {
    return {
      tabs: TABS,
      typeLabels: ['选择题', '填空题'],
      activeTab: 'points',
      activeChildId: 0,
      loading: true,
      errorMessage: '',
      points: [],
      wrongQuestions: [],
      questions: [],
      pointForm: {
        subjectIndex: 0,
        unit: '',
        title: '',
        content: '',
        mastery: 3,
        firstLearnedOn: todayString()
      },
      wrongForm: { subjectIndex: 0, question: '', answer: '', analysis: '', reason: '' },
      bankForm: { subjectIndex: 0, typeIndex: 0, stem: '', optionsText: '', answer: '', explanation: '' },
      savingPoint: false,
      savingWrong: false,
      savingBank: false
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
        await this.reloadLists();
      } catch (error) {
        this.errorMessage = error.message || '加载失败';
      } finally {
        this.loading = false;
      }
    },
    async reloadLists() {
      const [points, wrongQuestions, questions] = await Promise.all([
        listKnowledgePoints(this.activeChildId, {}),
        listWrongQuestions(this.activeChildId, {}),
        listQuizQuestions(this.activeChildId, {})
      ]);
      this.points = points;
      this.wrongQuestions = wrongQuestions;
      this.questions = questions;
    },
    switchTab(value) {
      this.activeTab = value;
    },
    subjectValue(index) {
      return SUBJECT_OPTIONS[index]?.value ?? 'custom';
    },
    subjectLabel(subject) {
      return SUBJECT_OPTIONS.find((option) => option.value === subject)?.label ?? subject;
    },
    statusLabel(status) {
      return WRONG_QUESTION_STATUSES.find((option) => option.value === status)?.label ?? status;
    },
    onPointSubjectChange(event) {
      this.pointForm.subjectIndex = Number(event.detail.value);
    },
    onWrongSubjectChange(event) {
      this.wrongForm.subjectIndex = Number(event.detail.value);
    },
    onBankSubjectChange(event) {
      this.bankForm.subjectIndex = Number(event.detail.value);
    },
    async submitPoint() {
      if (!this.pointForm.title.trim()) {
        uni.showToast({ title: '先填知识点标题', icon: 'none' });
        return;
      }
      this.savingPoint = true;
      try {
        await createKnowledgePoint(this.activeChildId, {
          subject: this.subjectValue(this.pointForm.subjectIndex),
          unit: this.pointForm.unit,
          title: this.pointForm.title,
          content: this.pointForm.content,
          mastery: this.pointForm.mastery,
          firstLearnedOn: this.pointForm.firstLearnedOn,
          clientUuid: createClientUuid('kp')
        });
        uni.showToast({ title: '已加入复习计划', icon: 'none' });
        this.pointForm = {
          subjectIndex: this.pointForm.subjectIndex,
          unit: '',
          title: '',
          content: '',
          mastery: 3,
          firstLearnedOn: todayString()
        };
        await this.reloadLists();
      } catch (error) {
        uni.showToast({ title: error.message || '保存失败', icon: 'none' });
      } finally {
        this.savingPoint = false;
      }
    },
    async submitWrong() {
      if (!this.wrongForm.question.trim()) {
        uni.showToast({ title: '先填题目', icon: 'none' });
        return;
      }
      this.savingWrong = true;
      try {
        await createWrongQuestion(this.activeChildId, {
          subject: this.subjectValue(this.wrongForm.subjectIndex),
          question: this.wrongForm.question,
          answer: this.wrongForm.answer,
          analysis: this.wrongForm.analysis,
          reason: this.wrongForm.reason,
          wrongOn: todayString(),
          clientUuid: createClientUuid('wq')
        });
        uni.showToast({ title: '错题已记录', icon: 'none' });
        this.wrongForm = { subjectIndex: this.wrongForm.subjectIndex, question: '', answer: '', analysis: '', reason: '' };
        await this.reloadLists();
      } catch (error) {
        uni.showToast({ title: error.message || '保存失败', icon: 'none' });
      } finally {
        this.savingWrong = false;
      }
    },
    async submitQuestion() {
      if (!this.bankForm.stem.trim() || !this.bankForm.answer.trim()) {
        uni.showToast({ title: '题干和答案都要填', icon: 'none' });
        return;
      }
      const isChoice = this.bankForm.typeIndex === 0;
      const options = this.bankForm.optionsText
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
      if (isChoice && options.length < 2) {
        uni.showToast({ title: '选择题至少两个选项', icon: 'none' });
        return;
      }
      this.savingBank = true;
      try {
        await createQuizQuestion(this.activeChildId, {
          subject: this.subjectValue(this.bankForm.subjectIndex),
          type: isChoice ? 'choice' : 'fill',
          stem: this.bankForm.stem,
          options: isChoice ? options : [],
          answer: this.bankForm.answer,
          explanation: this.bankForm.explanation,
          clientUuid: createClientUuid('qq')
        });
        uni.showToast({ title: '题目已加入题库', icon: 'none' });
        this.bankForm = {
          subjectIndex: this.bankForm.subjectIndex,
          typeIndex: this.bankForm.typeIndex,
          stem: '',
          optionsText: '',
          answer: '',
          explanation: ''
        };
        await this.reloadLists();
      } catch (error) {
        uni.showToast({ title: error.message || '保存失败', icon: 'none' });
      } finally {
        this.savingBank = false;
      }
    },
    async setWrongStatus(item, status) {
      try {
        const patch = { status, version: item.version };
        if (status === 'mastered') {
          patch.mastery = 5;
        }
        await updateWrongQuestion(this.activeChildId, item.id, patch);
        await this.reloadLists();
      } catch (error) {
        uni.showToast({ title: error.message || '更新失败', icon: 'none' });
      }
    },
    async disableQuestion(item) {
      try {
        await updateQuizQuestion(this.activeChildId, item.id, { active: false });
        await this.reloadLists();
        uni.showToast({ title: '已停用', icon: 'none' });
      } catch (error) {
        uni.showToast({ title: error.message || '操作失败', icon: 'none' });
      }
    },
    removePoint(point) {
      uni.showModal({
        title: '删除知识点',
        content: `删除「${point.title}」会同时移除它的复习安排，继续吗？`,
        confirmText: '删除',
        confirmColor: '#c64d43',
        success: async (result) => {
          if (!result.confirm) {
            return;
          }
          try {
            await deleteKnowledgePoint(this.activeChildId, point.id);
            await this.reloadLists();
          } catch (error) {
            uni.showToast({ title: error.message || '删除失败', icon: 'none' });
          }
        }
      });
    },
    removeWrong(item) {
      uni.showModal({
        title: '删除错题',
        content: '删除后不会再出现在复习清单里，继续吗？',
        confirmText: '删除',
        confirmColor: '#c64d43',
        success: async (result) => {
          if (!result.confirm) {
            return;
          }
          try {
            await deleteWrongQuestion(this.activeChildId, item.id);
            await this.reloadLists();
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
.knowledge-page {
  min-height: 100vh;
  padding: 0 var(--space-page) 160rpx;
  background: var(--color-background);
  box-sizing: border-box;

  &__loading {
    padding: 40rpx 0;
    color: var(--color-muted);
    font-size: var(--font-hint);
    text-align: center;
  }
}

.tab-row {
  display: flex;
  margin-top: 20rpx;
  padding: 8rpx;
  gap: 8rpx;
  border-radius: var(--radius-pill);
  background: var(--color-primary-soft);

  &__item {
    flex: 1;
    padding: 14rpx 0;
    border-radius: var(--radius-pill);
    color: var(--color-text-secondary);
    font-size: var(--font-hint);
    text-align: center;

    &--active {
      background: var(--color-surface);
      color: var(--color-primary-dark);
      font-weight: 600;
    }
  }
}

.field-row {
  display: flex;
  padding: 16rpx 0;
  align-items: center;
  justify-content: space-between;
  border-bottom: 1rpx solid var(--color-border-soft);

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
  margin-top: 16rpx;
  padding: 16rpx;
  border: 1rpx solid var(--color-border-input);
  border-radius: 14rpx;
  color: var(--color-text);
  font-size: var(--font-hint);
}

.field-textarea {
  width: 100%;
  min-height: 140rpx;
  box-sizing: border-box;
}

.star-row {
  display: flex;
  gap: 8rpx;

  &__item {
    color: var(--color-border);
    font-size: 32rpx;

    &--active {
      color: var(--color-accent);
    }
  }
}

.primary-button {
  height: 76rpx;
  margin-top: 20rpx;
  border-radius: 16rpx;
  background: var(--color-primary);
  color: var(--color-on-primary);
  font-size: var(--font-body);
  line-height: 76rpx;
}

.ghost-button {
  height: 56rpx;
  padding: 0 18rpx;
  border-radius: var(--radius-pill);
  background: var(--color-primary-soft);
  color: var(--color-primary-dark);
  font-size: var(--font-hint);
  line-height: 56rpx;

  &--danger {
    background: var(--color-danger-soft);
    color: var(--color-danger);
  }
}

.list-item {
  padding: 18rpx 0;
  border-bottom: 1rpx solid var(--color-border-soft);

  &:last-child {
    border-bottom: none;
  }

  &__head {
    display: flex;
    align-items: baseline;
    gap: 10rpx;
  }

  &__subject {
    padding: 2rpx 12rpx;
    border-radius: var(--radius-pill);
    background: var(--color-primary-soft);
    color: var(--color-primary-dark);
    font-size: 18rpx;
  }

  &__title {
    flex: 1;
    color: var(--color-text);
    font-size: var(--font-body);
    font-weight: 600;
  }

  &__mastery {
    color: var(--color-accent);
    font-size: 18rpx;
  }

  &__detail {
    display: block;
    margin-top: 6rpx;
    color: var(--color-muted);
    font-size: var(--font-hint);
  }

  &__foot {
    display: flex;
    margin-top: 8rpx;
    align-items: center;
    justify-content: space-between;
  }

  &__meta {
    color: var(--color-muted-subtle);
    font-size: 18rpx;
  }

  &__link {
    color: var(--color-danger);
    font-size: 18rpx;
  }

  &__actions {
    display: flex;
    margin-top: 10rpx;
    gap: 10rpx;
  }
}
</style>
