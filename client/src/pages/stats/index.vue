<template>
  <view class="stats-page">
    <app-header
      :title="childName ? `${childName}的成长曲线` : '统计'"
      subtitle="看看这几天有没有一点点进步"
    />

    <view class="range-row">
      <view
        v-for="range in ranges"
        :key="range.days"
        class="range-row__item"
        :class="{ 'range-row__item--active': range.days === days }"
        @tap="selectRange(range.days)"
      >
        {{ range.label }}
      </view>
    </view>

    <status-banner v-if="errorMessage" tone="error" :text="errorMessage">
      <template #action>
        <button class="stats-page__retry" size="mini" @tap="loadStats">重试</button>
      </template>
    </status-banner>

    <view v-if="loading" class="stats-page__loading">正在汇总数据…</view>

    <template v-else-if="stats">
      <view class="metric-grid">
        <view class="metric-card">
          <text class="metric-card__label">学校作业总用时</text>
          <text class="metric-card__value">{{ schoolMinutes }}</text>
          <text class="metric-card__unit">分钟</text>
        </view>
        <view class="metric-card">
          <text class="metric-card__label">家庭作业完成率</text>
          <text class="metric-card__value">{{ stats.totals.familyRate }}</text>
          <text class="metric-card__unit">%</text>
        </view>
        <view class="metric-card metric-card--wide">
          <text class="metric-card__label">星星余额</text>
          <text class="metric-card__value">{{ stats.totals.starBalance }}</text>
          <text class="metric-card__unit">颗（本期 {{ stats.totals.starDelta >= 0 ? '+' : '' }}{{ stats.totals.starDelta }}）</text>
        </view>
      </view>

      <section-card title="学校作业用时趋势" icon="📚" hint="按天汇总，单位：分钟">
        <mini-bar-chart
          :items="schoolChart"
          color="var(--color-chart-school)"
          empty-text="这段时间还没有学校作业记录"
        />
      </section-card>

      <section-card title="分科用时" icon="🧩" :hint="`共 ${schoolMinutes} 分钟`">
        <view v-if="!subjectRows.length" class="stats-page__empty">暂无分科数据</view>
        <view v-else class="subject-list">
          <view v-for="row in subjectRows" :key="row.subject" class="subject-list__row">
            <view class="subject-list__name">
              <text class="subject-list__dot" :style="{ background: row.color }"></text>
              <text>{{ row.label }}</text>
            </view>
            <view class="subject-list__bar">
              <view
                class="subject-list__fill"
                :style="{ width: `${row.percent}%`, background: row.color }"
              ></view>
            </view>
            <text class="subject-list__value">{{ row.minutes }} 分</text>
          </view>
        </view>
      </section-card>

      <section-card title="家庭作业完成率" icon="🏠" hint="完成项 / 当日安排项">
        <mini-bar-chart
          :items="familyChart"
          color="var(--color-chart-family)"
          :show-values="false"
          empty-text="这段时间还没有家庭作业记录"
        />
      </section-card>

      <section-card title="星账本累计" icon="⭐" hint="只增不改，撤销会追加冲回记录">
        <mini-bar-chart
          :items="starChart"
          color="var(--color-chart-star)"
          :show-values="false"
          empty-text="还没有星星记录"
        />
      </section-card>
    </template>

    <empty-state v-else icon="📈" text="还没有统计数据，先去今日工作台打卡吧" />
  </view>
</template>

<script>
import AppHeader from '../../components/app-header/app-header.vue';
import EmptyState from '../../components/empty-state/empty-state.vue';
import MiniBarChart from '../../components/mini-bar-chart/mini-bar-chart.vue';
import SectionCard from '../../components/section-card/section-card.vue';
import StatusBanner from '../../components/status-banner/status-banner.vue';
import { getCurrentUser } from '../../api/auth-api.js';
import { getStats } from '../../api/stats-api.js';
import { STATS_RANGES, SUBJECT_META } from '../../utils/constants.js';
import { shiftDate, todayString } from '../../utils/format.js';
import { getActiveChildId, setActiveChildId } from '../../utils/request.js';

export default {
  components: { AppHeader, EmptyState, MiniBarChart, SectionCard, StatusBanner },
  data() {
    return {
      ranges: STATS_RANGES,
      days: 14,
      childName: '',
      childId: 0,
      stats: null,
      loading: true,
      errorMessage: ''
    };
  },
  computed: {
    schoolMinutes() {
      return Math.round((this.stats?.totals.schoolSeconds ?? 0) / 60);
    },
    schoolChart() {
      return (this.stats?.schoolDaily ?? []).map((item) => ({
        key: item.date,
        label: item.date.slice(5).replace('-', '/'),
        value: Math.round(item.totalSeconds / 60)
      }));
    },
    familyChart() {
      return (this.stats?.familyDaily ?? []).map((item) => ({
        key: item.date,
        label: item.date.slice(5).replace('-', '/'),
        value: item.rate
      }));
    },
    starChart() {
      return (this.stats?.starDaily ?? []).map((item) => ({
        key: item.date,
        label: item.date.slice(5).replace('-', '/'),
        value: item.balance
      }));
    },
    subjectRows() {
      const daily = this.stats?.schoolDaily ?? [];
      const totals = {};
      for (const day of daily) {
        for (const [subject, seconds] of Object.entries(day.subjects ?? {})) {
          totals[subject] = (totals[subject] ?? 0) + seconds;
        }
      }
      const maxSeconds = Math.max(...Object.values(totals), 1);
      return Object.entries(totals)
        .filter(([, seconds]) => seconds > 0)
        .sort((a, b) => b[1] - a[1])
        .map(([subject, seconds]) => {
          const meta = SUBJECT_META[subject] ?? SUBJECT_META.custom;
          return {
            subject,
            label: meta.label,
            color: meta.color,
            minutes: Math.round(seconds / 60),
            percent: Math.round((seconds / maxSeconds) * 100)
          };
        });
    }
  },
  onLoad() {
    this.bootstrap();
  },
  onShow() {
    if (this.childId) {
      this.loadStats();
    }
  },
  methods: {
    async bootstrap() {
      try {
        const session = await getCurrentUser();
        const stored = getActiveChildId();
        const active = session.children.find((child) => child.id === stored) ?? session.children[0];
        if (!active) {
          this.loading = false;
          this.errorMessage = '账号还没有关联孩子';
          return;
        }
        this.childId = active.id;
        this.childName = active.name;
        setActiveChildId(active.id);
        await this.loadStats();
      } catch (error) {
        this.loading = false;
        this.errorMessage = error.message || '加载失败';
      }
    },
    selectRange(days) {
      this.days = days;
      this.loadStats();
    },
    async loadStats() {
      if (!this.childId) {
        return;
      }
      this.loading = true;
      this.errorMessage = '';
      try {
        const to = todayString();
        this.stats = await getStats(this.childId, {
          from: shiftDate(to, -(this.days - 1)),
          to
        });
      } catch (error) {
        this.errorMessage = error.message || '统计数据加载失败';
        this.stats = null;
      } finally {
        this.loading = false;
      }
    }
  }
};
</script>

<style lang="scss" scoped>
.stats-page {
  min-height: 100vh;
  padding: 44rpx var(--space-page) 60rpx;
  box-sizing: border-box;

  &__loading {
    padding: 70rpx 0;
    color: var(--color-muted);
    font-size: var(--font-hint);
    text-align: center;
  }

  &__retry {
    margin: 0;
    padding: 0 18rpx;
    background: var(--color-danger-soft);
    color: var(--color-danger-dark);
    font-size: 20rpx;
    line-height: 50rpx;
  }

  &__empty {
    padding: 24rpx 4rpx;
    color: var(--color-muted-subtle);
    font-size: var(--font-hint);
  }
}

.range-row {
  display: flex;
  gap: 16rpx;
  margin-top: 26rpx;

  &__item {
    padding: 12rpx 28rpx;
    border: 1rpx solid var(--color-border);
    border-radius: var(--radius-pill);
    background: var(--color-surface);
    color: var(--color-muted);
    font-size: var(--font-hint);

    &--active {
      border-color: var(--color-primary);
      background: var(--color-primary-soft);
      color: var(--color-primary-dark);
      font-weight: 600;
    }
  }
}

.metric-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 18rpx;
  margin-top: 26rpx;
}

.metric-card {
  display: flex;
  flex: 1 1 45%;
  flex-direction: column;
  padding: 24rpx;
  border: 1rpx solid var(--color-border-primary-soft);
  border-radius: var(--radius-card);
  background: var(--color-surface);
  box-shadow: var(--shadow-card-small);

  &--wide {
    flex-basis: 100%;
    background: linear-gradient(135deg, #fff8e8 0%, #ffffff 70%);
  }

  &__label {
    color: var(--color-muted);
    font-size: 20rpx;
  }

  &__value {
    margin-top: 10rpx;
    color: var(--color-text);
    font-size: 48rpx;
    font-weight: 700;
    line-height: 1.1;
  }

  &__unit {
    margin-top: 6rpx;
    color: var(--color-muted-subtle);
    font-size: 19rpx;
  }
}

.subject-list {
  padding: 10rpx 4rpx 20rpx;

  &__row {
    display: flex;
    align-items: center;
    gap: 14rpx;
    padding: 12rpx 0;
  }

  &__name {
    display: flex;
    width: 130rpx;
    align-items: center;
    gap: 8rpx;
    color: var(--color-text-secondary);
    font-size: var(--font-hint);
  }

  &__dot {
    width: 14rpx;
    height: 14rpx;
    border-radius: 50%;
  }

  &__bar {
    flex: 1;
    height: 16rpx;
    overflow: hidden;
    border-radius: var(--radius-pill);
    background: var(--color-border-soft);
  }

  &__fill {
    height: 100%;
    border-radius: var(--radius-pill);
  }

  &__value {
    width: 96rpx;
    color: var(--color-muted);
    font-size: 20rpx;
    text-align: right;
  }
}
</style>
