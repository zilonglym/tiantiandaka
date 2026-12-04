<template>
  <view class="english-page">
    <app-header title="英语单词与周计划" subtitle="新词 3 个 + 旧词 2 个，每天 5 分钟" />

    <status-banner v-if="errorMessage" tone="error" :text="errorMessage" />

    <view v-if="loading" class="english-page__loading">正在读取单词…</view>

    <template v-else>
      <section-card
        title="今天的单词"
        icon="🔤"
        :hint="`新词 ${daily.newWords.length} 个 · 复习词 ${daily.reviewWords.length} 个 · 已自动加入每日抽检`"
      >
        <view v-if="!daily.newWords.length && !daily.reviewWords.length" class="english-page__empty">
          还没有单词，先在下面批量导入以前的单词
        </view>
        <view v-for="word in todayWords" :key="word.id" class="word-row">
          <view class="word-row__main">
            <text class="word-row__text">{{ word.word }}</text>
            <text v-if="word.pos" class="word-row__meaning">{{ word.pos }}</text>
            <text v-if="word.categoryName" class="word-row__meaning">{{ word.categoryName }}</text>
            <text class="word-row__meaning">{{ word.meaning || '（未填释义）' }}</text>
            <text v-if="word.example" class="word-row__example">{{ word.example }}</text>
          </view>
          <text class="word-row__tag">{{ word.status === 'new' ? '新' : '旧' }}</text>
          <button
            class="word-row__button"
            size="mini"
            :disabled="updatingWordId === word.id"
            @tap="markWord(word)"
          >
            {{ word.status === 'new' ? '学过了' : '还不熟' }}
          </button>
        </view>
      </section-card>

      <section-card title="维护单词" icon="🛠️" hint="改释义、补例句、删掉录错的词">
        <button class="english-page__button" size="mini" @tap="openWordsPage">打开单词维护</button>
      </section-card>

      <section-card title="批量导入" icon="📥" :hint="importFormatHint">
        <view class="english-page__formats">
          <text
            v-for="option in importFormats"
            :key="option.value"
            class="english-page__format"
            :class="{ 'english-page__format--active': option.value === importFormat }"
            @tap="switchImportFormat(option.value)"
          >
            {{ option.label }}
          </text>
          <text class="english-page__format-link" @tap="fillImportSample">填入示例</text>
        </view>
        <textarea
          class="english-textarea"
          :value="importText"
          :placeholder="importPlaceholder"
          maxlength="60000"
          @input="importText = $event.detail.value"
        />
        <view class="english-page__row">
          <picker mode="selector" :range="scopeLabels" :value="importScopeIndex" @change="importScopeIndex = Number($event.detail.value)">
            <view class="english-page__picker">来源：{{ scopeLabels[importScopeIndex] }}</view>
          </picker>
          <button class="english-page__button" size="mini" :disabled="importing" @tap="submitImport">
            {{ importing ? '导入中…' : '导入单词' }}
          </button>
        </view>
      </section-card>

      <section-card title="本周任务" icon="🗓️" hint="按周计划模板生成 7 天的英语任务">
        <button class="english-page__button" size="mini" :disabled="generating" @tap="submitGenerate">
          {{ generating ? '生成中…' : '生成本周英语任务' }}
        </button>
        <text class="english-page__hint">
          生成后会在「今日」里出现英语周计划任务，任务备注里写明当天的新词和复习词；已完成的天不会重复生成。
        </text>
        <view v-if="invalidLines.length" class="english-page__invalid">
          <text class="english-page__invalid-title">以下 {{ invalidLines.length }} 项没看懂，已跳过：</text>
          <text v-for="item in invalidLines" :key="item.line" class="english-page__invalid-row">
            第 {{ item.line }} 项：{{ item.text }}
          </text>
        </view>
        <view v-if="weekPlan.length" class="week-plan">
          <view v-for="day in weekPlan" :key="day.date" class="week-plan__row">
            <text class="week-plan__date">{{ day.date.slice(5) }}</text>
            <view class="week-plan__body">
              <text class="week-plan__title">{{ day.title }}</text>
              <text class="week-plan__words">
                {{ day.words.new.length ? `新：${day.words.new.map((w) => w.word).join(' / ')}` : '新：—' }}
                · {{ day.words.review.length ? `旧：${day.words.review.map((w) => w.word).join(' / ')}` : '旧：—' }}
              </text>
            </view>
          </view>
        </view>
      </section-card>

      <section-card title="周计划模板" icon="📋" hint="周六上课，周一到周五拆作业">
        <view v-for="template in studyTemplates" :key="template.id" class="template-row">
          <text class="template-row__day">{{ template.weekdayLabel }}</text>
          <view class="template-row__body">
            <text class="template-row__title">{{ template.title }}</text>
            <text class="template-row__detail">{{ template.mainTask }}</text>
            <text class="template-row__method">{{ template.method }}</text>
          </view>
          <text class="template-row__minutes">{{ template.minutes }}′</text>
        </view>
      </section-card>

      <section-card title="早读模板" icon="🌅" hint="学校课本 + 课外课本 + 单词">
        <view v-for="template in morningTemplates" :key="template.id" class="template-row">
          <text class="template-row__day">{{ template.weekdayLabel }}</text>
          <view class="template-row__body">
            <text class="template-row__title">{{ template.title }}</text>
            <text class="template-row__detail">{{ template.mainTask }}</text>
          </view>
          <text class="template-row__minutes">{{ template.minutes }}′</text>
        </view>
      </section-card>

      <section-card title="单词本" icon="📚" :hint="`共 ${words.length} 个`">
        <view class="english-page__row">
          <view class="english-page__filters">
            <text
              v-for="filter in statusFilters"
              :key="filter.value"
              class="english-page__filter"
              :class="{ 'english-page__filter--active': filter.value === statusFilter }"
              @tap="changeFilter(filter.value)"
            >
              {{ filter.label }}
            </text>
          </view>
        </view>
        <view v-for="word in words" :key="word.id" class="word-row">
          <view class="word-row__main">
            <text class="word-row__text">{{ word.word }}</text>
            <text v-if="word.pos" class="word-row__meaning">{{ word.pos }}</text>
            <text v-if="word.categoryName" class="word-row__meaning">{{ word.categoryName }}</text>
            <text class="word-row__meaning">{{ word.meaning || '（未填释义）' }}</text>
          </view>
          <text class="word-row__tag">{{ statusLabel(word.status) }}</text>
          <text class="word-row__delete" @tap="removeWord(word)">删除</text>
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
  deleteWord,
  generateWeekTasks,
  getDailyWords,
  importWords,
  listWordCategories,
  listWeekTemplates,
  listWords,
  updateWord
} from '../../api/english-api.js';
import { createClientUuid, todayString } from '../../utils/format.js';
import { getActiveChildId, setActiveChildId } from '../../utils/request.js';

const STATUS_LABELS = { new: '未学', learning: '学习中', mastered: '已掌握' };

export default {
  components: { AppHeader, SectionCard, StatusBanner },
  data() {
    return {
      activeChildId: 0,
      loading: true,
      errorMessage: '',
      daily: { newWords: [], reviewWords: [], quota: { newPerDay: 3, reviewPerDay: 2 } },
      words: [],
      wordCategories: [],
      studyTemplates: [],
      morningTemplates: [],
      importText: '',
      importFormat: 'lines',
      importFormats: [
        { value: 'lines', label: '文本行' },
        { value: 'json', label: 'JSON 数组' }
      ],
      scopeLabels: ['课外', '学校'],
      importScopeIndex: 0,
      statusFilters: [
        { value: '', label: '全部' },
        { value: 'new', label: '未学' },
        { value: 'learning', label: '学习中' },
        { value: 'mastered', label: '已掌握' }
      ],
      statusFilter: '',
      updatingWordId: 0,
      importing: false,
      generating: false,
      weekPlan: [],
      invalidLines: []
    };
  },
  computed: {
    importFormatHint() {
      return this.importFormat === 'json'
        ? 'JSON 数组，支持 word、pos/词性、categoryCode/分类代码、meaning、example、exampleTranslation'
        : '每行一个：单词,释义,词性,二级分类代码,例句,例句翻译；分类可留空';
    },
    importPlaceholder() {
      return this.importFormat === 'json'
        ? '[{"word":"apple","pos":"名词","categoryCode":"C01-01","meaning":"苹果","example":"I eat an apple, every day.","exampleTranslation":"我每天吃一个苹果。"},{"word":"good morning","pos":"词组","meaning":"早上好"}]'
        : 'apple,苹果,名词,C01-01,I eat an apple every day,我每天吃一个苹果\nbanana,香蕉,名词,C01-01\ngood morning,早上好,词组';
    },
    todayWords() {
      return [...this.daily.newWords, ...this.daily.reviewWords];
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
        this.wordCategories = await listWordCategories(this.activeChildId);
        await this.reload();
      } catch (error) {
        this.errorMessage = error.message || '加载失败';
      } finally {
        this.loading = false;
      }
    },
    async reload() {
      const [daily, words, templates] = await Promise.all([
        getDailyWords(this.activeChildId, { date: todayString() }),
        listWords(this.activeChildId, this.statusFilter ? { status: this.statusFilter } : {}),
        listWeekTemplates(this.activeChildId, {})
      ]);
      this.daily = daily;
      this.words = words;
      this.studyTemplates = templates.filter((template) => template.kind === 'study');
      this.morningTemplates = templates.filter((template) => template.kind === 'morning');
    },
    statusLabel(status) {
      return STATUS_LABELS[status] ?? status;
    },
    changeFilter(value) {
      this.statusFilter = value;
      this.reload().catch((error) => {
        this.errorMessage = error.message || '筛选失败';
      });
    },
    async markWord(word) {
      this.updatingWordId = word.id;
      try {
        if (word.status === 'new') {
          await updateWord(this.activeChildId, word.id, { status: 'learning', version: word.version });
        } else {
          await updateWord(this.activeChildId, word.id, { markWrong: true, version: word.version });
        }
        await this.reload();
      } catch (error) {
        uni.showToast({ title: error.message || '更新失败', icon: 'none' });
      } finally {
        this.updatingWordId = 0;
      }
    },
    switchImportFormat(value) {
      if (this.importFormat === value) {
        return;
      }
      this.importFormat = value;
      this.importText = '';
      this.invalidLines = [];
    },
    fillImportSample() {
      this.importText = this.importFormat === 'json'
        ? JSON.stringify([
          {
            word: 'apple',
            pos: '名词',
            categoryCode: 'C01-01',
            meaning: '苹果',
            example: 'I eat an apple, and it tastes sweet.',
            exampleTranslation: '我吃一个苹果，它很甜。'
          },
          { word: 'banana', pos: '名词', categoryCode: 'C01-01', meaning: '香蕉', example: 'Monkeys like bananas.', exampleTranslation: '猴子喜欢香蕉。' },
          { word: 'good morning', pos: '词组', meaning: '早上好' }
        ], null, 2)
        : 'apple,苹果,名词,C01-01,I eat an apple every day,我每天吃一个苹果\nbanana,香蕉,名词,C01-01\n' +
          'good morning,早上好,词组';
    },
    async submitImport() {
      if (!this.importText.trim()) {
        uni.showToast({ title: '先粘贴要导入的单词', icon: 'none' });
        return;
      }
      this.importing = true;
      try {
        const result = await importWords(this.activeChildId, {
          text: this.importText,
          format: this.importFormat,
          scope: this.importScopeIndex === 1 ? 'school' : 'extra'
        });
        uni.showToast({
          title: `导入 ${result.created} 个，跳过 ${result.skipped} 个${result.invalid ? `，${result.invalid} 项格式不对` : ''}`,
          icon: 'none'
        });
        this.invalidLines = result.invalidLines ?? [];
        this.importText = '';
        await this.reload();
      } catch (error) {
        uni.showToast({ title: error.message || '导入失败', icon: 'none' });
      } finally {
        this.importing = false;
      }
    },
    async submitGenerate() {
      this.generating = true;
      try {
        const result = await generateWeekTasks(this.activeChildId, { startDate: todayString() });
        this.weekPlan = result.created;
        uni.showToast({
          title: result.created.length ? `已生成 ${result.created.length} 天任务` : '本周任务已存在',
          icon: 'none'
        });
      } catch (error) {
        uni.showToast({ title: error.message || '生成失败', icon: 'none' });
      } finally {
        this.generating = false;
      }
    },
    openWordsPage() {
      uni.navigateTo({ url: '/pages/words/index' });
    },
    removeWord(word) {
      uni.showModal({
        title: '删除单词',
        content: `删除「${word.word}」？`,
        confirmText: '删除',
        confirmColor: '#c64d43',
        success: async (result) => {
          if (!result.confirm) {
            return;
          }
          try {
            await deleteWord(this.activeChildId, word.id);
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
.english-page {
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

  &__hint {
    display: block;
    margin-top: 10rpx;
    color: var(--color-muted-subtle);
    font-size: 18rpx;
  }

  &__invalid {
    margin-top: 12rpx;
    padding: 12rpx 16rpx;
    border-radius: 14rpx;
    background: var(--color-warning-soft);
  }

  &__invalid-title {
    display: block;
    color: var(--color-warning);
    font-size: 18rpx;
    font-weight: 600;
  }

  &__invalid-row {
    display: block;
    margin-top: 4rpx;
    color: var(--color-warning);
    font-size: 18rpx;
  }

  &__row {
    display: flex;
    margin-top: 16rpx;
    align-items: center;
    justify-content: space-between;
    gap: 12rpx;
  }

  &__picker {
    padding: 12rpx 20rpx;
    border-radius: var(--radius-pill);
    background: var(--color-primary-soft);
    color: var(--color-primary-dark);
    font-size: var(--font-hint);
  }

  &__button {
    height: 64rpx;
    padding: 0 22rpx;
    border-radius: 14rpx;
    background: var(--color-primary);
    color: var(--color-on-primary);
    font-size: var(--font-hint);
    line-height: 64rpx;
  }

  &__filters {
    display: flex;
    gap: 10rpx;
  }

  &__formats {
    display: flex;
    margin-top: 12rpx;
    align-items: center;
    gap: 10rpx;
  }

  &__format {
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

  &__format-link {
    margin-left: auto;
    color: var(--color-primary-dark);
    font-size: 18rpx;
  }

  &__filter {
    padding: 8rpx 18rpx;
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

.english-textarea {
  width: 100%;
  min-height: 180rpx;
  margin-top: 12rpx;
  padding: 16rpx;
  border: 1rpx solid var(--color-border-input);
  border-radius: 14rpx;
  color: var(--color-text);
  font-size: var(--font-hint);
  box-sizing: border-box;
}

.week-plan {
  margin-top: 16rpx;
  padding: 12rpx 16rpx;
  border-radius: 16rpx;
  background: var(--color-surface-soft);

  &__row {
    display: flex;
    padding: 10rpx 0;
    gap: 12rpx;
    border-bottom: 1rpx solid var(--color-border-soft);

    &:last-child {
      border-bottom: none;
    }
  }

  &__date {
    width: 70rpx;
    color: var(--color-primary-dark);
    font-size: 18rpx;
    font-weight: 600;
  }

  &__body {
    flex: 1;
  }

  &__title {
    display: block;
    color: var(--color-text);
    font-size: var(--font-hint);
  }

  &__words {
    display: block;
    margin-top: 2rpx;
    color: var(--color-muted);
    font-size: 18rpx;
  }
}

.word-row {
  display: flex;
  padding: 14rpx 0;
  align-items: center;
  gap: 12rpx;
  border-bottom: 1rpx solid var(--color-border-soft);

  &:last-child {
    border-bottom: none;
  }

  &__main {
    flex: 1;
  }

  &__text {
    display: block;
    color: var(--color-text);
    font-size: var(--font-body);
    font-weight: 600;
  }

  &__meaning {
    display: block;
    margin-top: 2rpx;
    color: var(--color-muted);
    font-size: var(--font-hint);
  }

  &__example {
    display: block;
    margin-top: 2rpx;
    color: var(--color-muted-subtle);
    font-size: 18rpx;
  }

  &__tag {
    padding: 2rpx 12rpx;
    border-radius: var(--radius-pill);
    background: var(--color-surface-soft);
    color: var(--color-muted);
    font-size: 18rpx;
  }

  &__button {
    height: 56rpx;
    padding: 0 16rpx;
    border-radius: var(--radius-pill);
    background: var(--color-primary-soft);
    color: var(--color-primary-dark);
    font-size: 18rpx;
    line-height: 56rpx;
  }

  &__delete {
    color: var(--color-danger);
    font-size: 18rpx;
  }
}

.template-row {
  display: flex;
  padding: 14rpx 0;
  gap: 12rpx;
  border-bottom: 1rpx solid var(--color-border-soft);

  &:last-child {
    border-bottom: none;
  }

  &__day {
    width: 70rpx;
    color: var(--color-primary-dark);
    font-size: var(--font-hint);
    font-weight: 600;
  }

  &__body {
    flex: 1;
  }

  &__title {
    display: block;
    color: var(--color-text);
    font-size: var(--font-hint);
    font-weight: 600;
  }

  &__detail,
  &__method {
    display: block;
    margin-top: 2rpx;
    color: var(--color-muted);
    font-size: 18rpx;
  }

  &__minutes {
    color: var(--color-muted-subtle);
    font-size: 18rpx;
  }
}
</style>
