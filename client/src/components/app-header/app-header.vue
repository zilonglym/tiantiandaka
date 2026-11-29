<template>
  <view class="app-header">
    <view class="app-header__top">
      <view class="app-header__titles">
        <text class="app-header__eyebrow">{{ eyebrow }}</text>
        <text class="app-header__title">{{ title }}</text>
        <text v-if="subtitle" class="app-header__subtitle">{{ subtitle }}</text>
      </view>
      <slot name="actions" />
    </view>

    <view v-if="children.length > 1" class="app-header__children">
      <view
        v-for="child in children"
        :key="child.id"
        class="app-header__child"
        :class="{ 'app-header__child--active': child.id === activeChildId }"
        @tap="$emit('child-change', child.id)"
      >
        <text>🧒 {{ child.name }}</text>
      </view>
    </view>
  </view>
</template>

<script>
export default {
  name: 'AppHeader',
  props: {
    eyebrow: {
      type: String,
      default: '天天的小目标工作台'
    },
    title: {
      type: String,
      required: true
    },
    subtitle: {
      type: String,
      default: ''
    },
    children: {
      type: Array,
      default: () => []
    },
    activeChildId: {
      type: Number,
      default: 0
    }
  },
  emits: ['child-change']
};
</script>

<style lang="scss" scoped>
.app-header {
  &__top {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
  }

  &__eyebrow {
    display: block;
    color: var(--color-muted);
    font-size: 20rpx;
    letter-spacing: 2rpx;
  }

  &__title {
    display: block;
    margin-top: 10rpx;
    color: var(--color-text);
    font-size: var(--font-title);
    font-weight: 700;
  }

  &__subtitle {
    display: block;
    margin-top: 10rpx;
    color: var(--color-muted);
    font-size: var(--font-hint);
  }

  &__children {
    display: flex;
    gap: 16rpx;
    margin-top: 24rpx;
    flex-wrap: wrap;
  }

  &__child {
    padding: 10rpx 24rpx;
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
</style>
