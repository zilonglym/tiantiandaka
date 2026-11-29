<template>
  <view v-if="text" class="status-banner" :class="`status-banner--${tone}`">
    <text class="status-banner__text">{{ text }}</text>
    <slot name="action" />
  </view>
</template>

<script>
export default {
  name: 'StatusBanner',
  props: {
    text: {
      type: String,
      default: ''
    },
    tone: {
      type: String,
      default: 'idle'
    }
  }
};
</script>

<style lang="scss" scoped>
.status-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  margin-top: 20rpx;
  padding: 16rpx 22rpx;
  border-radius: 16rpx;
  font-size: var(--font-hint);
  line-height: 1.5;

  &__text {
    flex: 1;
  }

  &--info {
    background: var(--color-info-soft);
    color: var(--color-info);
  }

  &--success {
    background: var(--color-success-soft);
    color: var(--color-success);
  }

  &--warning {
    background: var(--color-warning-soft);
    color: var(--color-warning);
  }

  &--error {
    background: var(--color-danger-soft);
    color: var(--color-danger-dark);
  }
}
</style>
