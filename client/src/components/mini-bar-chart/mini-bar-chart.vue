<template>
  <view class="mini-chart">
    <view v-if="!items.length" class="mini-chart__empty">
      <text>{{ emptyText }}</text>
    </view>
    <view v-else class="mini-chart__bars">
      <view v-for="(item, index) in items" :key="item.key ?? index" class="mini-chart__col">
        <text v-if="showValues" class="mini-chart__value">{{ item.value ? item.value : '' }}</text>
        <view class="mini-chart__track">
          <view class="mini-chart__bar" :style="barStyle(item)"></view>
        </view>
        <text class="mini-chart__label">{{ shortLabel(item.label, index) }}</text>
      </view>
    </view>
  </view>
</template>

<script>
export default {
  name: 'MiniBarChart',
  props: {
    items: {
      type: Array,
      default: () => []
    },
    color: {
      type: String,
      default: 'var(--color-chart-family)'
    },
    emptyText: {
      type: String,
      default: '这段时间还没有记录'
    },
    showValues: {
      type: Boolean,
      default: true
    }
  },
  computed: {
    maxValue() {
      return this.items.reduce((max, item) => Math.max(max, Number(item.value) || 0), 0) || 1;
    }
  },
  methods: {
    barStyle(item) {
      const value = Number(item.value) || 0;
      const ratio = Math.max(value / this.maxValue, value > 0 ? 0.06 : 0);
      return {
        height: `${Math.round(ratio * 100)}%`,
        background: item.color || this.color
      };
    },
    shortLabel(label, index) {
      if (this.items.length <= 7) {
        return label;
      }
      const step = Math.ceil(this.items.length / 6);
      return index % step === 0 || index === this.items.length - 1 ? label : '';
    }
  }
};
</script>

<style lang="scss" scoped>
.mini-chart {
  padding: 18rpx 4rpx 4rpx;

  &__empty {
    padding: 44rpx 0;
    color: var(--color-muted-subtle);
    font-size: var(--font-hint);
    text-align: center;
  }

  &__bars {
    display: flex;
    height: 240rpx;
    align-items: flex-end;
    gap: 8rpx;
  }

  &__col {
    display: flex;
    flex: 1;
    min-width: 0;
    flex-direction: column;
    align-items: center;
  }

  &__value {
    color: var(--color-muted);
    font-size: 17rpx;
    line-height: 1.2;
    min-height: 22rpx;
  }

  &__track {
    display: flex;
    width: 100%;
    height: 170rpx;
    align-items: flex-end;
    justify-content: center;
  }

  &__bar {
    width: 70%;
    max-width: 46rpx;
    min-height: 4rpx;
    border-radius: 8rpx 8rpx 3rpx 3rpx;
    transition: height 0.25s ease;
  }

  &__label {
    margin-top: 8rpx;
    color: var(--color-muted-subtle);
    font-size: 16rpx;
    white-space: nowrap;
  }
}
</style>
