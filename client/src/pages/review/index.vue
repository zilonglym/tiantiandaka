<template>
  <view class="review-page">
    <app-header
      :title="childName ? `${childName}的复习` : '复习闭环'"
      subtitle="到期复习、每日抽检和早读资料都在这儿"
    />

    <view class="tab-row">
      <view
        v-for="tab in tabs"
        :key="tab.value"
        class="tab-row__item"
        :class="{ 'tab-row__item--active': tab.value === activeTab }"
        @tap="activeTab = tab.value"
      >
        {{ tab.label }}
      </view>
    </view>

    <status-banner v-if="errorMessage" tone="error" :text="errorMessage">
      <template #action>
        <button class="review-page__retry" size="mini" @tap="reload">重试</button>
      </template>
    </status-banner>

    <view v-if="loading" class="review-page__loading">正在同步复习计划…</view>

    <template v-else>
      <template v-if="activeTab === 'due'">
        <view class="metric-grid">
          <view class="metric-card">
            <text class="metric-card__label">今日到期</text>
            <text class="metric-card__value">{{ reviewSummary.due }}</text>
            <text class="metric-card__unit">项</text>
          </view>
          <view class="metric-card">
            <text class="metric-card__label">已逾期</text>
            <text class="metric-card__value">{{ reviewSummary.overdue }}</text>
            <text class="metric-card__unit">项</text>
          </view>
          <view class="metric-card metric-card--wide">
            <text class="metric-card__label">今天已完成复习</text>
            <text class="metric-card__value">{{ reviewSummary.completedToday }}</text>
            <text class="metric-card__unit">项（后续还有 {{ reviewSummary.upcoming }} 项排期中）</text>
          </view>
        </view>

        <empty-state
          v-if="!dueItems.length"
          icon="🎉"
          text="今天没有到期复习，去录入新的知识点或错题吧"
        />

        <section-card v-else title="到期复习清单" icon="🔁" :hint="`${dueItems.length} 项待复习`">
          <view v-for="item in dueItems" :key="item.id" class="due-item">
            <view class="due-item__head">
              <text class="due-item__badge">{{ item.targetType === 'wrong_question' ? '错题' : '知识点' }}</text>
              <text class="due-item__title">{{ itemTitle(item) }}</text>
              <text v-if="item.overdueDays" class="due-item__overdue">逾期 {{ item.overdueDays }} 天</text>
            </view>
            <text v-if="itemDetail(item)" class="due-item__detail">{{ itemDetail(item) }}</text>
            <text v-if="itemAnswer(item)" class="due-item__answer">答案：{{ itemAnswer(item) }}</text>
            <view class="due-item__actions">
              <button
                v-for="option in reviewResults"
                :key="option.value"
                class="due-item__button"
                :class="`due-item__button--${option.tone}`"
                size="mini"
                :disabled="busyPlanId === item.id"
                @tap="submitReview(item, option.value)"
              >
                {{ option.label }}
              </button>
              <text class="due-item__skip" @tap="skipOne(item)">跳过</text>
            </view>
          </view>
        </section-card>
      </template>

      <template v-else-if="activeTab === 'quiz'">
        <section-card
          title="每日抽检"
          icon="🎲"
          :hint="`第 ${quiz.round?.number || 1} 轮 · 已完成 ${quiz.summary.answered}/${quiz.summary.target}，答对 ${quiz.summary.correct} 题`"
        >
          <view v-if="!quiz.questions.length && !quiz.answered.length" class="review-page__empty">
            题库还是空的：到「英语单词与周计划」导入单词会自动出题，或在「知识点与错题 → 题库」手动录题
          </view>

          <view v-for="question in quiz.questions" :key="question.id" class="quiz-item">
            <view class="quiz-item__head">
              <text v-if="question.source === 'word'" class="quiz-item__badge">单词</text>
              <text class="quiz-item__stem">{{ question.stem }}</text>
            </view>
            <view v-if="question.type === 'choice'" class="quiz-item__options">
              <view
                v-for="(option, index) in question.options"
                :key="option"
                class="quiz-item__option"
                :class="{ 'quiz-item__option--active': quizAnswers[question.id] === option }"
                @tap="selectOption(question, option)"
              >
                <text class="quiz-item__option-label">{{ optionLabel(index) }}</text>
                <text>{{ option }}</text>
              </view>
            </view>
            <input
              v-else
              class="quiz-item__input"
              :value="quizAnswers[question.id] || ''"
              :placeholder="question.source === 'word' ? '填写首字母之外的字母' : '写下你的答案'"
              @input="onQuizInput(question.id, $event)"
            />
            <button
              class="quiz-item__submit"
              size="mini"
              :disabled="submittingQuestionId === question.id"
              @tap="submitAnswer(question)"
            >
              提交答案
            </button>
          </view>

          <button
            v-if="!quiz.questions.length && quiz.answered.length"
            class="quiz-item__retake"
            size="mini"
            :disabled="startingQuizRound"
            @tap="startAnotherQuizRound"
          >
            {{ startingQuizRound ? '准备中…' : '再抽检一次' }}
          </button>

          <view v-if="quiz.answered.length" class="quiz-answered">
            <text class="quiz-answered__title">今天已作答</text>
            <view v-for="attempt in quiz.answered" :key="attempt.attemptId" class="quiz-answered__row">
              <text>{{ attempt.isCorrect ? '✅' : '❌' }}</text>
              <view class="quiz-answered__text">
                <text class="quiz-answered__stem">{{ attempt.stem }}</text>
                <text class="quiz-answered__meta">
                  你答：{{ attempt.answer }} · 正确答案：{{ attempt.correctAnswer }}
                </text>
              </view>
            </view>
          </view>
        </section-card>
      </template>

      <template v-else-if="activeTab === 'reading'">
        <section-card
          title="10 分钟早读"
          icon="🌅"
          :hint="`${reading.weekdayLabel || ''} · 合计约 ${reading.totalMinutes} 分钟`"
        >
          <view v-if="!reading.items.length" class="review-page__empty">今天还没有可用的早读内容</view>
          <view v-for="(item, index) in reading.items" :key="`${item.kind}-${index}`" class="reading-item">
            <text class="reading-item__index">{{ index + 1 }}</text>
            <view class="reading-item__body">
              <text class="reading-item__title">{{ item.title }} · {{ item.minutes }} 分钟</text>
              <text v-if="item.detail" class="reading-item__detail">{{ item.detail }}</text>
              <text v-if="item.method" class="reading-item__method">{{ item.method }}</text>
            </view>
          </view>
        </section-card>
      </template>

      <template v-else>
        <section-card title="录入与管理" icon="🗂️" hint="点开任意一项，录入资料或调整模板">
          <view
            v-for="entry in entries"
            :key="entry.path"
            class="entry-row"
            @tap="openPage(entry.path)"
          >
            <text class="entry-row__icon">{{ entry.icon }}</text>
            <view class="entry-row__text">
              <text class="entry-row__title">{{ entry.title }}</text>
              <text class="entry-row__hint">{{ entry.hint }}</text>
            </view>
            <text class="entry-row__arrow">›</text>
          </view>
        </section-card>

        <section-card title="复习节奏" icon="⚙️" hint="间隔用逗号分隔，单位：天">
          <view class="settings-row">
            <text class="settings-row__label">知识点间隔</text>
            <input
              class="settings-row__input"
              :value="settingsText.knowledgeIntervals"
              placeholder="1,2,4,7,15"
              @input="settingsText.knowledgeIntervals = $event.detail.value"
            />
          </view>
          <view class="settings-row">
            <text class="settings-row__label">错题间隔</text>
            <input
              class="settings-row__input"
              :value="settingsText.wrongQuestionIntervals"
              placeholder="1,2,4,7,15,30"
              @input="settingsText.wrongQuestionIntervals = $event.detail.value"
            />
          </view>
          <view class="settings-row">
            <text class="settings-row__label">每日抽检题数</text>
            <input
              class="settings-row__input"
              type="number"
              :value="String(settingsText.dailyQuizSize)"
              @input="settingsText.dailyQuizSize = $event.detail.value"
            />
            <text class="settings-row__unit">1-{{ maxDailyQuizSize }}</text>
          </view>
          <view class="settings-row">
            <text class="settings-row__label">英语新词 / 复习词</text>
            <view class="settings-row__pair">
              <input
                class="settings-row__input settings-row__input--half"
                type="number"
                :value="String(settingsText.englishNewPerDay)"
                @input="settingsText.englishNewPerDay = $event.detail.value"
              />
              <input
                class="settings-row__input settings-row__input--half"
                type="number"
                :value="String(settingsText.englishReviewPerDay)"
                @input="settingsText.englishReviewPerDay = $event.detail.value"
              />
            </view>
          </view>
          <button class="review-page__save" size="mini" :disabled="savingSettings" @tap="saveSettings">
            {{ savingSettings ? '保存中…' : '保存复习设置' }}
          </button>
        </section-card>
      </template>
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
  completeReview,
  getDailyQuiz,
  getDueReviews,
  getReviewSettings,
  skipReview,
  submitQuizAnswer,
  startDailyQuizRound,
  updateReviewSettings
} from '../../api/review-api.js';
import { getMorningReading } from '../../api/english-api.js';
import { REVIEW_RESULTS } from '../../utils/constants.js';
import { createClientUuid, todayString } from '../../utils/format.js';
import { getActiveChildId, setActiveChildId } from '../../utils/request.js';

const TABS = [
  { value: 'due', label: '今日复习' },
  { value: 'quiz', label: '抽检' },
  { value: 'reading', label: '早读' },
  { value: 'manage', label: '管理' }
];

const MAX_DAILY_QUIZ_SIZE = 30;

/**
 * Keep the quiz size inside the range the server accepts.
 * @param {unknown} value Raw input value.
 * @returns {number} Integer between 1 and the maximum.
 */
function clampQuizSize(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return 3;
  }
  return Math.min(MAX_DAILY_QUIZ_SIZE, Math.max(1, Math.round(parsed)));
}

const ENTRIES = [
  { path: '/pages/knowledge/index', icon: '📚', title: '知识点与错题', hint: '录入知识点、错题和抽检题库' },
  { path: '/pages/english/index', icon: '🔤', title: '英语单词与周计划', hint: '单词新 3 旧 2、周模板与早读表' },
  { path: '/pages/words/index', icon: '🛠️', title: '单词维护', hint: '改释义、补例句、删除录错的单词' },
  { path: '/pages/training/index', icon: '✍️', title: '语文课外培训打卡', hint: '老师内容录入、拍照打卡与图表' },
  { path: '/pages/preview/index', icon: '📖', title: '预习计划', hint: '按课本目录录入后生成当日任务' }
];

export default {
  components: { AppHeader, EmptyState, SectionCard, StatusBanner },
  data() {
    return {
      tabs: TABS,
      entries: ENTRIES,
      reviewResults: REVIEW_RESULTS,
      maxDailyQuizSize: MAX_DAILY_QUIZ_SIZE,
      activeTab: 'due',
      date: todayString(),
      childName: '',
      activeChildId: 0,
      loading: true,
      errorMessage: '',
      dueItems: [],
      reviewSummary: { due: 0, overdue: 0, completedToday: 0, upcoming: 0 },
      busyPlanId: 0,
      quiz: { round: { number: 1 }, questions: [], answered: [], summary: { target: 3, answered: 0, correct: 0, remaining: 0 } },
      quizAnswers: {},
      submittingQuestionId: 0,
      startingQuizRound: false,
      reading: { items: [], totalMinutes: 0, weekdayLabel: '' },
      settingsText: {
        knowledgeIntervals: '1,2,4,7,15',
        wrongQuestionIntervals: '1,2,4,7,15,30',
        dailyQuizSize: 3,
        englishNewPerDay: 3,
        englishReviewPerDay: 2
      },
      savingSettings: false
    };
  },
  onShow() {
    this.reload();
  },
  onPullDownRefresh() {
    this.reload().finally(() => uni.stopPullDownRefresh());
  },
  methods: {
    async reload() {
      this.loading = true;
      this.errorMessage = '';
      try {
        await this.loadSession();
        await Promise.all([this.loadDue(), this.loadQuiz(), this.loadReading(), this.loadSettings()]);
      } catch (error) {
        this.errorMessage = error.message || '复习数据加载失败';
      } finally {
        this.loading = false;
      }
    },
    async loadSession() {
      const session = await getCurrentUser();
      const children = session.children ?? [];
      if (!children.length) {
        this.errorMessage = '账号还没有关联孩子';
        return;
      }
      const stored = getActiveChildId();
      const active = children.find((child) => child.id === stored) ?? children[0];
      this.activeChildId = active.id;
      this.childName = active.name;
      setActiveChildId(active.id);
    },
    async loadDue() {
      const data = await getDueReviews(this.activeChildId, { date: this.date });
      this.dueItems = data.items;
      this.reviewSummary = data.summary;
    },
    async loadQuiz() {
      this.quiz = await getDailyQuiz(this.activeChildId, { date: this.date });
      const answers = {};
      for (const question of this.quiz.questions) {
        answers[question.id] = this.quizAnswers[question.id] || '';
      }
      this.quizAnswers = answers;
    },
    async loadReading() {
      this.reading = await getMorningReading(this.activeChildId, { date: this.date });
    },
    async loadSettings() {
      const settings = await getReviewSettings(this.activeChildId);
      this.settingsText = {
        knowledgeIntervals: settings.knowledgeIntervals.join(','),
        wrongQuestionIntervals: settings.wrongQuestionIntervals.join(','),
        dailyQuizSize: settings.dailyQuizSize,
        englishNewPerDay: settings.englishNewPerDay,
        englishReviewPerDay: settings.englishReviewPerDay
      };
    },
    itemTitle(item) {
      return item.targetType === 'wrong_question' ? item.target.question : item.target.title;
    },
    itemDetail(item) {
      if (item.targetType === 'wrong_question') {
        return item.target.wrongCount ? `累计错 ${item.target.wrongCount} 次` : '';
      }
      return [item.target.unit, item.target.content].filter(Boolean).join(' · ');
    },
    itemAnswer(item) {
      return item.targetType === 'wrong_question' ? item.target.answer || '' : '';
    },
    async submitReview(item, result) {
      this.busyPlanId = item.id;
      try {
        const response = await completeReview(this.activeChildId, item.id, {
          result,
          date: this.date,
          clientUuid: createClientUuid('rv'),
          version: item.version
        });
        uni.showToast({
          title: response.nextPlan ? `下次复习：${response.nextPlan.dueOn}` : '复习已记录',
          icon: 'none'
        });
        await this.loadDue();
      } catch (error) {
        uni.showToast({ title: error.message || '记录失败', icon: 'none' });
      } finally {
        this.busyPlanId = 0;
      }
    },
    async skipOne(item) {
      try {
        await skipReview(this.activeChildId, item.id);
        await this.loadDue();
      } catch (error) {
        uni.showToast({ title: error.message || '跳过失败', icon: 'none' });
      }
    },
    optionLabel(index) {
      return String.fromCharCode(65 + index);
    },
    selectOption(question, option) {
      this.quizAnswers = { ...this.quizAnswers, [question.id]: option };
    },
    onQuizInput(questionId, event) {
      this.quizAnswers = { ...this.quizAnswers, [questionId]: event.detail.value };
    },
    async submitAnswer(question) {
      const answer = (this.quizAnswers[question.id] || '').trim();
      if (!answer) {
        uni.showToast({ title: '先写下答案再提交', icon: 'none' });
        return;
      }
      this.submittingQuestionId = question.id;
      try {
        const result = await submitQuizAnswer(this.activeChildId, {
          questionId: question.id,
          roundId: this.quiz.round.id,
          date: this.date,
          answer,
          clientUuid: createClientUuid('qz')
        });
        uni.showToast({
          title: result.isCorrect ? '答对了！' : `答错了，正确答案：${result.correctAnswer}`,
          icon: 'none'
        });
        await this.loadQuiz();
      } catch (error) {
        uni.showToast({ title: error.message || '提交失败', icon: 'none' });
      } finally {
        this.submittingQuestionId = 0;
      }
    },
    async startAnotherQuizRound() {
      this.startingQuizRound = true;
      try {
        await startDailyQuizRound(this.activeChildId, { date: this.date });
        this.quizAnswers = {};
        await this.loadQuiz();
      } catch (error) {
        uni.showToast({ title: error.message || '重新抽检失败', icon: 'none' });
      } finally {
        this.startingQuizRound = false;
      }
    },
    async saveSettings() {
      this.savingSettings = true;
      try {
        await updateReviewSettings(this.activeChildId, {
          knowledgeIntervals: this.settingsText.knowledgeIntervals,
          wrongQuestionIntervals: this.settingsText.wrongQuestionIntervals,
          dailyQuizSize: clampQuizSize(this.settingsText.dailyQuizSize),
          englishNewPerDay: Number(this.settingsText.englishNewPerDay) || 0,
          englishReviewPerDay: Number(this.settingsText.englishReviewPerDay) || 0
        });
        uni.showToast({ title: '复习设置已保存', icon: 'none' });
        await this.loadSettings();
      } catch (error) {
        uni.showToast({ title: error.message || '保存失败', icon: 'none' });
      } finally {
        this.savingSettings = false;
      }
    },
    openPage(path) {
      uni.navigateTo({ url: path });
    }
  }
};
</script>

<style lang="scss" scoped>
.review-page {
  min-height: 100vh;
  padding: 0 var(--space-page) 160rpx;
  background: var(--color-background);
  box-sizing: border-box;

  &__loading,
  &__empty {
    padding: 40rpx 0;
    color: var(--color-muted);
    font-size: var(--font-hint);
    text-align: center;
  }

  &__retry {
    height: 52rpx;
    padding: 0 20rpx;
    border-radius: var(--radius-pill);
    background: var(--color-primary);
    color: var(--color-on-primary);
    font-size: var(--font-hint);
    line-height: 52rpx;
  }

  &__save {
    height: 76rpx;
    margin-top: 20rpx;
    border-radius: 16rpx;
    background: var(--color-primary);
    color: var(--color-on-primary);
    font-size: var(--font-body);
    line-height: 76rpx;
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

.metric-grid {
  display: flex;
  margin-top: 24rpx;
  flex-wrap: wrap;
  gap: 16rpx;
}

.metric-card {
  display: flex;
  width: 46%;
  flex-direction: column;
  padding: 22rpx;
  border-radius: var(--radius-card);
  background: var(--color-surface);
  box-shadow: var(--shadow-card-small);
  box-sizing: border-box;

  &--wide {
    width: 100%;
    flex-direction: row;
    align-items: baseline;
    gap: 12rpx;
  }

  &__label {
    color: var(--color-muted);
    font-size: var(--font-hint);
  }

  &__value {
    margin-top: 6rpx;
    color: var(--color-text);
    font-size: 44rpx;
    font-weight: 700;
  }

  &__unit {
    margin-top: 4rpx;
    color: var(--color-muted-subtle);
    font-size: var(--font-hint);
  }
}

.due-item {
  padding: 20rpx 0;
  border-bottom: 1rpx solid var(--color-border-soft);

  &:last-child {
    border-bottom: none;
  }

  &__head {
    display: flex;
    align-items: center;
    gap: 10rpx;
  }

  &__badge {
    padding: 2rpx 12rpx;
    border-radius: var(--radius-pill);
    background: var(--color-info-soft);
    color: var(--color-info);
    font-size: 18rpx;
  }

  &__title {
    flex: 1;
    color: var(--color-text);
    font-size: var(--font-body);
    font-weight: 600;
  }

  &__overdue {
    color: var(--color-danger);
    font-size: 18rpx;
  }

  &__detail,
  &__answer {
    display: block;
    margin-top: 6rpx;
    color: var(--color-muted);
    font-size: var(--font-hint);
  }

  &__actions {
    display: flex;
    margin-top: 14rpx;
    align-items: center;
    gap: 12rpx;
  }

  &__button {
    height: 56rpx;
    padding: 0 18rpx;
    border-radius: var(--radius-pill);
    font-size: var(--font-hint);
    line-height: 56rpx;

    &--success {
      background: var(--color-success-soft);
      color: var(--color-success);
    }

    &--warning {
      background: var(--color-warning-soft);
      color: var(--color-warning);
    }

    &--danger {
      background: var(--color-danger-soft);
      color: var(--color-danger);
    }
  }

  &__skip {
    margin-left: auto;
    color: var(--color-muted-subtle);
    font-size: var(--font-hint);
  }
}

.quiz-item {
  padding: 18rpx 0;
  border-bottom: 1rpx dashed var(--color-border-soft);

  &:last-child {
    border-bottom: none;
  }

  &__head {
    display: flex;
    align-items: center;
    gap: 10rpx;
  }

  &__badge {
    padding: 2rpx 12rpx;
    border-radius: var(--radius-pill);
    background: var(--color-warning-soft);
    color: var(--color-warning);
    font-size: 18rpx;
  }

  &__stem {
    flex: 1;
    color: var(--color-text);
    font-size: var(--font-body);
    font-weight: 600;
  }

  &__options {
    margin-top: 12rpx;
  }

  &__option {
    display: flex;
    margin-top: 10rpx;
    padding: 14rpx 16rpx;
    align-items: center;
    gap: 12rpx;
    border: 1rpx solid var(--color-border);
    border-radius: 14rpx;
    color: var(--color-text-secondary);
    font-size: var(--font-hint);

    &--active {
      border-color: var(--color-primary);
      background: var(--color-primary-soft);
      color: var(--color-primary-dark);
    }
  }

  &__option-label {
    color: var(--color-muted);
    font-weight: 600;
  }

  &__input {
    margin-top: 12rpx;
    padding: 14rpx 16rpx;
    border: 1rpx solid var(--color-border-input);
    border-radius: 14rpx;
    font-size: var(--font-hint);
  }

  &__submit {
    height: 60rpx;
    margin-top: 14rpx;
    border-radius: 14rpx;
    background: var(--color-primary-soft);
    color: var(--color-primary-dark);
    font-size: var(--font-hint);
    line-height: 60rpx;
  }

  &__retake {
    height: 68rpx;
    margin-top: 18rpx;
    border-radius: 14rpx;
    background: var(--color-primary);
    color: #ffffff;
    font-size: var(--font-hint);
    line-height: 68rpx;
  }
}

.quiz-answered {
  margin-top: 20rpx;

  &__title {
    color: var(--color-muted);
    font-size: var(--font-hint);
  }

  &__row {
    display: flex;
    margin-top: 12rpx;
    align-items: flex-start;
    gap: 10rpx;
  }

  &__text {
    flex: 1;
  }

  &__stem {
    display: block;
    color: var(--color-text-secondary);
    font-size: var(--font-hint);
  }

  &__meta {
    display: block;
    margin-top: 4rpx;
    color: var(--color-muted-subtle);
    font-size: 18rpx;
  }
}

.reading-item {
  display: flex;
  padding: 16rpx 0;
  gap: 14rpx;
  border-bottom: 1rpx solid var(--color-border-soft);

  &:last-child {
    border-bottom: none;
  }

  &__index {
    width: 40rpx;
    height: 40rpx;
    border-radius: 50%;
    background: var(--color-primary-soft);
    color: var(--color-primary-dark);
    font-size: 20rpx;
    line-height: 40rpx;
    text-align: center;
  }

  &__body {
    flex: 1;
  }

  &__title {
    display: block;
    color: var(--color-text);
    font-size: var(--font-body);
    font-weight: 600;
  }

  &__detail,
  &__method {
    display: block;
    margin-top: 4rpx;
    color: var(--color-muted);
    font-size: var(--font-hint);
  }
}

.entry-row {
  display: flex;
  padding: 20rpx 0;
  align-items: center;
  gap: 16rpx;
  border-bottom: 1rpx solid var(--color-border-soft);

  &:last-child {
    border-bottom: none;
  }

  &__icon {
    font-size: 34rpx;
  }

  &__text {
    flex: 1;
  }

  &__title {
    display: block;
    color: var(--color-text);
    font-size: var(--font-body);
    font-weight: 600;
  }

  &__hint {
    display: block;
    margin-top: 4rpx;
    color: var(--color-muted);
    font-size: var(--font-hint);
  }

  &__arrow {
    color: var(--color-muted-subtle);
    font-size: 32rpx;
  }
}

.settings-row {
  display: flex;
  padding: 14rpx 0;
  align-items: center;
  gap: 16rpx;

  &__label {
    width: 220rpx;
    color: var(--color-text-secondary);
    font-size: var(--font-hint);
  }

  &__input {
    flex: 1;
    padding: 12rpx 16rpx;
    border: 1rpx solid var(--color-border-input);
    border-radius: 14rpx;
    font-size: var(--font-hint);

    &--half {
      flex: none;
      width: 120rpx;
      text-align: center;
    }
  }

  &__pair {
    display: flex;
    flex: 1;
    gap: 12rpx;
  }

  &__unit {
    color: var(--color-muted-subtle);
    font-size: 18rpx;
  }
}
</style>
