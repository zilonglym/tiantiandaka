<template>
  <view class="words-page">
    <app-header title="单词维护" subtitle="改释义、补例句、删掉录错的词" />

    <status-banner v-if="errorMessage" tone="error" :text="errorMessage">
      <template #action>
        <button class="words-page__retry" size="mini" @tap="reload">重试</button>
      </template>
    </status-banner>

    <view class="stat-row">
      <view class="stat-row__item">
        <text class="stat-row__value">{{ stats.total }}</text>
        <text class="stat-row__label">全部</text>
      </view>
      <view class="stat-row__item">
        <text class="stat-row__value">{{ stats.new }}</text>
        <text class="stat-row__label">未学</text>
      </view>
      <view class="stat-row__item">
        <text class="stat-row__value">{{ stats.learning }}</text>
        <text class="stat-row__label">学习中</text>
      </view>
      <view class="stat-row__item">
        <text class="stat-row__value">{{ stats.mastered }}</text>
        <text class="stat-row__label">已掌握</text>
      </view>
      <view class="stat-row__item">
        <text class="stat-row__value">{{ stats.broken }}</text>
        <text class="stat-row__label">释义待修</text>
      </view>
    </view>

    <view class="toolbar">
      <input
        class="toolbar__search"
        :value="query"
        placeholder="搜索单词或释义"
        confirm-type="search"
        @input="onSearchInput"
      />
      <view class="toolbar__filters">
        <text
          v-for="filter in statusFilters"
          :key="filter.value"
          class="toolbar__filter"
          :class="{ 'toolbar__filter--active': filter.value === statusFilter }"
          @tap="changeStatus(filter.value)"
        >
          {{ filter.label }}
        </text>
        <text
          class="toolbar__filter toolbar__filter--warn"
          :class="{ 'toolbar__filter--active': onlyBroken }"
          @tap="toggleBroken"
        >
          只看待修
        </text>
      </view>
    </view>

    <view v-if="loading" class="words-page__loading">正在读取单词…</view>

    <template v-else>
      <empty-state
        v-if="!visibleWords.length"
        icon="📚"
        :text="query || onlyBroken ? '没有符合条件的单词' : '还没有单词，先去英语页面导入'"
      />

      <view
        v-for="word in visibleWords"
        :key="word.id"
        class="word-card"
        :class="{ 'word-card--broken': isBroken(word) }"
      >
        <view class="word-card__head">
          <input
            v-if="editingId === word.id"
            class="word-card__input word-card__input--word"
            :value="draft.word"
            placeholder="单词"
            @input="draft.word = $event.detail.value"
          />
          <text v-else class="word-card__word">{{ word.word }}</text>
          <text v-if="word.pos" class="word-card__pos">{{ word.pos }}</text>
          <text v-if="word.categoryName" class="word-card__pos">{{ word.categoryName }}</text>
          <text class="word-card__status">{{ statusLabel(word.status) }}</text>
          <text v-if="isBroken(word)" class="word-card__flag">待修</text>
        </view>

        <template v-if="editingId === word.id">
          <textarea
            class="word-card__input word-card__input--pos"
            :value="draft.pos"
            placeholder="词性（可选，如名词、动词；词组填词组）"
            :maxlength="20"
            auto-height
            @input="draft.pos = $event.detail.value"
          />
          <textarea
            class="word-card__input word-card__input--meaning"
            :value="draft.meaning"
            placeholder="中文释义"
            :maxlength="200"
            auto-height
            @input="draft.meaning = $event.detail.value"
          />
          <picker
            mode="selector"
            :range="categoryLabels"
            :value="draft.categoryIndex"
            @change="draft.categoryIndex = Number($event.detail.value)"
          >
            <view class="word-card__picker">
              分类：{{ categoryLabels[draft.categoryIndex] }}
            </view>
          </picker>
          <textarea
            class="word-card__input word-card__input--example"
            :value="draft.example"
            placeholder="例句（可选）"
            :maxlength="300"
            auto-height
            @input="draft.example = $event.detail.value"
          />
          <textarea
            class="word-card__input word-card__input--translation"
            :value="draft.exampleTranslation"
            placeholder="例句翻译（可选）"
            :maxlength="300"
            auto-height
            @input="draft.exampleTranslation = $event.detail.value"
          />
          <view class="word-card__row">
            <picker
              mode="selector"
              :range="scopeLabels"
              :value="draft.scopeIndex"
              @change="draft.scopeIndex = Number($event.detail.value)"
            >
              <view class="word-card__picker">来源：{{ scopeLabels[draft.scopeIndex] }}</view>
            </picker>
            <picker
              mode="selector"
              :range="statusLabels"
              :value="draft.statusIndex"
              @change="draft.statusIndex = Number($event.detail.value)"
            >
              <view class="word-card__picker">状态：{{ statusLabels[draft.statusIndex] }}</view>
            </picker>
          </view>
          <view class="word-card__actions">
            <button class="words-page__save" size="mini" :disabled="saving" @tap="saveWord(word)">
              {{ saving ? '保存中…' : '保存' }}
            </button>
            <button class="words-page__ghost" size="mini" @tap="cancelEdit">取消</button>
          </view>
        </template>

        <template v-else>
          <text v-if="word.meaning" class="word-card__meaning">{{ word.meaning }}</text>
          <text v-else class="word-card__meaning word-card__meaning--empty">还没有释义</text>
          <text v-if="word.example" class="word-card__example">{{ word.example }}</text>
          <text v-if="word.exampleTranslation" class="word-card__translation">{{ word.exampleTranslation }}</text>
          <view class="word-card__actions">
            <button class="words-page__ghost" size="mini" @tap="startEdit(word)">编辑</button>
            <button class="words-page__ghost" size="mini" @tap="cycleStatus(word)">{{ nextStatusLabel(word) }}</button>
            <button class="words-page__danger" size="mini" @tap="removeWord(word)">删除</button>
          </view>
        </template>
      </view>
    </template>
  </view>
</template>

<script>
import AppHeader from '../../components/app-header/app-header.vue';
import EmptyState from '../../components/empty-state/empty-state.vue';
import StatusBanner from '../../components/status-banner/status-banner.vue';
import { getCurrentUser } from '../../api/auth-api.js';
import {
  deleteWord,
  listWordCategories,
  listWords,
  updateWord
} from '../../api/english-api.js';
import { getActiveChildId, setActiveChildId } from '../../utils/request.js';

const STATUS_OPTIONS = [
  { value: 'new', label: '未学' },
  { value: 'learning', label: '学习中' },
  { value: 'mastered', label: '已掌握' }
];
const SCOPE_OPTIONS = [
  { value: 'extra', label: '课外' },
  { value: 'school', label: '学校' }
];
const WORD_PATTERN = /^[A-Za-z][A-Za-z'’ .-]{0,59}$/;
const CJK_PATTERN = /[\u4e00-\u9fa5]/;
const LATIN_WORD_PATTERN = /[A-Za-z]{3,}/;

export default {
  components: { AppHeader, EmptyState, StatusBanner },
  data() {
    return {
      activeChildId: 0,
      loading: true,
      errorMessage: '',
      words: [],
      wordCategories: [],
      query: '',
      searchTimer: null,
      statusFilter: '',
      onlyBroken: false,
      statusFilters: [
        { value: '', label: '全部' },
        { value: 'new', label: '未学' },
        { value: 'learning', label: '学习中' },
        { value: 'mastered', label: '已掌握' }
      ],
      statusLabels: STATUS_OPTIONS.map((option) => option.label),
      scopeLabels: SCOPE_OPTIONS.map((option) => option.label),
      editingId: 0,
      draft: {
        word: '',
        pos: '',
        meaning: '',
        categoryCode: '',
        categoryIndex: 0,
        example: '',
        exampleTranslation: '',
        scopeIndex: 0,
        statusIndex: 0
      },
      saving: false
    };
  },
  computed: {
    categoryOptions() {
      return this.wordCategories.filter((category) => category.level === 2);
    },
    categoryLabels() {
      return [
        '未分类',
        ...this.categoryOptions.map((category) => `${category.parentName} / ${category.name}`)
      ];
    },
    stats() {
      return {
        total: this.words.length,
        new: this.words.filter((word) => word.status === 'new').length,
        learning: this.words.filter((word) => word.status === 'learning').length,
        mastered: this.words.filter((word) => word.status === 'mastered').length,
        broken: this.words.filter((word) => this.isBroken(word)).length
      };
    },
    visibleWords() {
      return this.onlyBroken ? this.words.filter((word) => this.isBroken(word)) : this.words;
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
      this.errorMessage = '';
      const query = { ...(this.statusFilter ? { status: this.statusFilter } : {}) };
      if (this.query.trim()) {
        query.query = this.query.trim();
      }
      this.words = await listWords(this.activeChildId, query);
    },
    onSearchInput(event) {
      this.query = event.detail.value;
      if (this.searchTimer) {
        clearTimeout(this.searchTimer);
      }
      this.searchTimer = setTimeout(() => {
        this.reload().catch((error) => {
          this.errorMessage = error.message || '搜索失败';
        });
      }, 350);
    },
    changeStatus(value) {
      this.statusFilter = value;
      this.editingId = 0;
      this.reload().catch((error) => {
        this.errorMessage = error.message || '筛选失败';
      });
    },
    toggleBroken() {
      this.onlyBroken = !this.onlyBroken;
      this.editingId = 0;
    },
    statusLabel(status) {
      return STATUS_OPTIONS.find((option) => option.value === status)?.label ?? status;
    },
    nextStatusLabel(word) {
      const index = STATUS_OPTIONS.findIndex((option) => option.value === word.status);
      return `改为${STATUS_OPTIONS[(index + 1) % STATUS_OPTIONS.length].label}`;
    },
    /**
     * 判断这条记录是不是「录错了」：单词不是英文，或释义里只有英文长句（典型情况是把例句填进了释义）。
     * @param {object} word Word row.
     * @returns {boolean} True when the row needs manual fixing.
     */
    isBroken(word) {
      if (!WORD_PATTERN.test((word.word ?? '').trim())) {
        return true;
      }
      const meaning = (word.meaning ?? '').trim();
      if (!meaning) {
        return false;
      }
      return LATIN_WORD_PATTERN.test(meaning) && !CJK_PATTERN.test(meaning);
    },
    startEdit(word) {
      this.editingId = word.id;
      this.draft = {
        word: word.word,
        pos: word.pos || '',
        categoryCode: word.categoryCode || '',
        categoryIndex: Math.max(
          0,
          this.categoryOptions.findIndex((category) => category.code === word.categoryCode) + 1
        ),
        meaning: word.meaning,
        example: word.example,
        exampleTranslation: word.exampleTranslation,
        scopeIndex: Math.max(0, SCOPE_OPTIONS.findIndex((option) => option.value === word.scope)),
        statusIndex: Math.max(0, STATUS_OPTIONS.findIndex((option) => option.value === word.status))
      };
    },
    cancelEdit() {
      this.editingId = 0;
    },
    async saveWord(word) {
      if (!this.draft.word.trim()) {
        uni.showToast({ title: '单词不能为空', icon: 'none' });
        return;
      }
      this.saving = true;
      try {
        await updateWord(this.activeChildId, word.id, {
          word: this.draft.word.trim(),
          pos: this.draft.pos.trim(),
          categoryCode: this.categoryOptions[this.draft.categoryIndex - 1]?.code ?? '',
          meaning: this.draft.meaning,
          example: this.draft.example,
          exampleTranslation: this.draft.exampleTranslation,
          scope: SCOPE_OPTIONS[this.draft.scopeIndex].value,
          status: STATUS_OPTIONS[this.draft.statusIndex].value,
          version: word.version
        });
        this.editingId = 0;
        uni.showToast({ title: '已保存，抽检题同步更新', icon: 'none' });
        await this.reload();
      } catch (error) {
        uni.showToast({ title: error.message || '保存失败', icon: 'none' });
      } finally {
        this.saving = false;
      }
    },
    async cycleStatus(word) {
      const index = STATUS_OPTIONS.findIndex((option) => option.value === word.status);
      const next = STATUS_OPTIONS[(index + 1) % STATUS_OPTIONS.length];
      try {
        await updateWord(this.activeChildId, word.id, { status: next.value, version: word.version });
        await this.reload();
      } catch (error) {
        uni.showToast({ title: error.message || '更新失败', icon: 'none' });
      }
    },
    removeWord(word) {
      uni.showModal({
        title: '删除单词',
        content: `删除「${word.word}」？它的抽检题也会一起删掉。`,
        confirmText: '删除',
        confirmColor: '#c64d43',
        success: async (result) => {
          if (!result.confirm) {
            return;
          }
          try {
            await deleteWord(this.activeChildId, word.id);
            uni.showToast({ title: '已删除', icon: 'none' });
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
.words-page {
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
    height: 60rpx;
    padding: 0 24rpx;
    border-radius: 14rpx;
    background: var(--color-primary);
    color: var(--color-on-primary);
    font-size: var(--font-hint);
    line-height: 60rpx;
  }

  &__ghost {
    height: 60rpx;
    padding: 0 22rpx;
    border-radius: 14rpx;
    background: var(--color-primary-soft);
    color: var(--color-primary-dark);
    font-size: var(--font-hint);
    line-height: 60rpx;
  }

  &__danger {
    height: 60rpx;
    padding: 0 22rpx;
    border-radius: 14rpx;
    background: var(--color-danger-soft);
    color: var(--color-danger);
    font-size: var(--font-hint);
    line-height: 60rpx;
  }
}

.stat-row {
  display: flex;
  margin-top: 16rpx;
  padding: 18rpx 8rpx;
  border-radius: var(--radius-card);
  background: var(--color-surface);
  box-shadow: var(--shadow-card-small);

  &__item {
    display: flex;
    flex: 1;
    flex-direction: column;
    align-items: center;
  }

  &__value {
    color: var(--color-text);
    font-size: 34rpx;
    font-weight: 700;
  }

  &__label {
    margin-top: 2rpx;
    color: var(--color-muted);
    font-size: 18rpx;
  }
}

.toolbar {
  margin-top: 16rpx;

  &__search {
    padding: 16rpx 20rpx;
    border: 1rpx solid var(--color-border-input);
    border-radius: 14rpx;
    background: var(--color-surface);
    font-size: var(--font-hint);
  }

  &__filters {
    display: flex;
    margin-top: 12rpx;
    flex-wrap: wrap;
    gap: 10rpx;
  }

  &__filter {
    padding: 8rpx 20rpx;
    border-radius: var(--radius-pill);
    background: var(--color-surface);
    color: var(--color-muted);
    font-size: 18rpx;

    &--active {
      background: var(--color-primary-soft);
      color: var(--color-primary-dark);
      font-weight: 600;
    }

    &--warn {
      color: var(--color-warning);
    }
  }
}

.word-card {
  margin-top: 14rpx;
  padding: 18rpx 20rpx;
  border: 1rpx solid var(--color-border-soft);
  border-radius: var(--radius-card);
  background: var(--color-surface);
  box-shadow: var(--shadow-card-small);

  &--broken {
    border-color: var(--color-warning);
  }

  &__head {
    display: flex;
    align-items: center;
    gap: 10rpx;
  }

  &__word {
    flex: 1;
    color: var(--color-text);
    font-size: var(--font-body);
    font-weight: 700;
  }

  &__pos {
    color: var(--color-primary);
    font-size: 20rpx;
  }

  &__status {
    padding: 2rpx 12rpx;
    border-radius: var(--radius-pill);
    background: var(--color-surface-soft);
    color: var(--color-muted);
    font-size: 18rpx;
  }

  &__flag {
    padding: 2rpx 12rpx;
    border-radius: var(--radius-pill);
    background: var(--color-warning-soft);
    color: var(--color-warning);
    font-size: 18rpx;
  }

  &__meaning {
    display: block;
    margin-top: 8rpx;
    color: var(--color-text-secondary);
    font-size: var(--font-hint);

    &--empty {
      color: var(--color-muted-subtle);
    }
  }

  &__example {
    display: block;
    margin-top: 4rpx;
    color: var(--color-muted);
    font-size: 18rpx;
  }

  &__translation {
    display: block;
    margin-top: 2rpx;
    color: var(--color-muted-subtle);
    font-size: 18rpx;
  }

  &__input {
    width: 100%;
    margin-top: 10rpx;
    padding: 12rpx 16rpx;
    border: 1rpx solid var(--color-border-input);
    border-radius: 12rpx;
    font-size: var(--font-hint);
    line-height: 1.5;
    box-sizing: border-box;

    &--word {
      flex: 1;
      margin-top: 0;
      min-height: 72rpx;
    }

    &--pos {
      min-height: 72rpx;
    }

    &--meaning {
      min-height: 112rpx;
    }

    &--example {
      min-height: 144rpx;
    }

    &--translation {
      min-height: 144rpx;
    }
  }

  &__row {
    display: flex;
    margin-top: 10rpx;
    gap: 12rpx;
  }

  &__picker {
    padding: 10rpx 18rpx;
    border-radius: var(--radius-pill);
    background: var(--color-primary-soft);
    color: var(--color-primary-dark);
    font-size: 18rpx;
  }

  &__actions {
    display: flex;
    margin-top: 14rpx;
    gap: 12rpx;
  }
}
</style>
