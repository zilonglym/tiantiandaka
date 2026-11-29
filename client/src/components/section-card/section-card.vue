<template>
  <view class="section-card">
    <view class="section-card__head">
      <view class="section-card__title-row">
        <text class="section-card__icon">{{ icon }}</text>
        <text class="section-card__title">{{ title }}</text>
        <text v-if="total" class="section-card__progress">{{ done }}/{{ total }}</text>
      </view>
      <text v-if="hint" class="section-card__hint">{{ hint }}</text>
    </view>
    <view class="section-card__body">
      <slot />
    </view>
  </view>
</template>

<script>
export default {
  name: 'SectionCard',
  props: {
    title: {
      type: String,
      required: true
    },
    icon: {
      type: String,
      default: ''
    },
    hint: {
      type: String,
      default: ''
    },
    done: {
      type: Number,
      default: 0
    },
    total: {
      type: Number,
      default: 0
    }
  }
};
</script>

<style lang="scss" scoped>
.section-card {
  margin-top: 28rpx;
  padding: 26rpx 24rpx 8rpx;
  border: 1rpx solid var(--color-border-primary-soft);
  border-radius: var(--radius-card);
  background: var(--color-surface);
  box-shadow: var(--shadow-card-small);

  &__head {
    margin-bottom: 8rpx;
  }

  &__title-row {
    display: flex;
    align-items: center;
    gap: 12rpx;
  }

  &__icon {
    font-size: 30rpx;
  }

  &__title {
    color: var(--color-text);
    font-size: var(--font-section);
    font-weight: 700;
  }

  &__progress {
    margin-left: auto;
    padding: 2rpx 16rpx;
    border-radius: var(--radius-pill);
    background: var(--color-primary-soft);
    color: var(--color-primary-dark);
    font-size: 20rpx;
    font-weight: 600;
  }

  &__hint {
    display: block;
    margin-top: 8rpx;
    color: var(--color-muted-subtle);
    font-size: 20rpx;
  }

  &__body {
    padding-bottom: 8rpx;
  }
}
</style>
