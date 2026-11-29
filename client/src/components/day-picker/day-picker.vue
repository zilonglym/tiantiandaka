<template>
  <view class="day-picker">
    <view class="day-picker__arrow" @tap="$emit('change', -1)">‹</view>
    <picker mode="date" :value="date" @change="onPick">
      <view class="day-picker__center">
        <text class="day-picker__label">{{ label }}</text>
        <text v-if="isToday" class="day-picker__today">今天</text>
      </view>
    </picker>
    <view class="day-picker__arrow" @tap="$emit('change', 1)">›</view>
  </view>
</template>

<script>
import { formatDateLabel, todayString } from '../../utils/format.js';

export default {
  name: 'DayPicker',
  props: {
    date: {
      type: String,
      required: true
    }
  },
  emits: ['change', 'pick'],
  computed: {
    label() {
      return formatDateLabel(this.date);
    },
    isToday() {
      return this.date === todayString();
    }
  },
  methods: {
    onPick(event) {
      this.$emit('pick', event.detail.value);
    }
  }
};
</script>

<style lang="scss" scoped>
.day-picker {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12rpx 16rpx;
  border: 1rpx solid var(--color-border);
  border-radius: var(--radius-pill);
  background: var(--color-surface);

  &__arrow {
    display: flex;
    width: 64rpx;
    height: 56rpx;
    align-items: center;
    justify-content: center;
    color: var(--color-primary);
    font-size: 40rpx;
    line-height: 1;
  }

  &__center {
    display: flex;
    align-items: center;
    gap: 12rpx;
  }

  &__label {
    color: var(--color-text);
    font-size: var(--font-body);
    font-weight: 600;
  }

  &__today {
    padding: 4rpx 14rpx;
    border-radius: var(--radius-pill);
    background: var(--color-primary-soft);
    color: var(--color-primary-dark);
    font-size: 20rpx;
  }
}
</style>
