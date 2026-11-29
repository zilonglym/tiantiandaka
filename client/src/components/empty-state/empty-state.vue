<template>
  <view class="empty-state">
    <text class="empty-state__icon">{{ icon }}</text>
    <text class="empty-state__text">{{ text }}</text>
    <slot name="action" />
  </view>
</template>

<script>
export default {
  name: 'EmptyState',
  props: {
    icon: {
      type: String,
      default: '🌱'
    },
    text: {
      type: String,
      required: true
    }
  }
};
</script>

<style lang="scss" scoped>
.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 48rpx 24rpx;
  border: 1rpx dashed var(--color-border);
  border-radius: var(--radius-card);
  background: var(--color-surface-soft);

  &__icon {
    font-size: 52rpx;
  }

  &__text {
    margin-top: 14rpx;
    color: var(--color-muted);
    font-size: var(--font-hint);
    text-align: center;
    line-height: 1.6;
  }
}
</style>
