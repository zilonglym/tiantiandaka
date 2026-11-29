<template>
  <view class="login-page">
    <view class="login-card">
      <view class="login-card__illustration" aria-hidden="true">🌱</view>
      <text class="login-card__eyebrow">FAMILY GOAL WORKSPACE</text>
      <text class="login-card__title">天天的小目标工作台</text>
      <text class="login-card__subtitle">每天一点点，积累大大的成长</text>

      <view class="login-form">
        <label class="login-form__label" for="username">账号</label>
        <input
          id="username"
          v-model.trim="username"
          class="login-form__input"
          name="username"
          placeholder="请输入账号"
          autocomplete="username"
          maxlength="32"
        />
        <label class="login-form__label" for="password">密码</label>
        <input
          id="password"
          v-model="password"
          class="login-form__input"
          name="password"
          placeholder="请输入密码"
          password
          autocomplete="current-password"
          maxlength="128"
        />
        <text v-if="errorMessage" class="login-form__error" role="alert">{{ errorMessage }}</text>
        <button class="login-form__submit" :disabled="loading" @tap="submitLogin">
          {{ loading ? '正在登录…' : '进入工作台' }}
        </button>
      </view>

      <text class="login-card__footnote">仅限家庭局域网使用 · 数据保存在家庭服务器</text>
    </view>
  </view>
</template>

<script>
import { login } from '../../api/auth-api.js';
import { getToken, setToken } from '../../utils/request.js';

export default {
  data() {
    return {
      username: '',
      password: '',
      loading: false,
      errorMessage: ''
    };
  },
  onLoad() {
    if (getToken()) {
      uni.reLaunch({ url: '/pages/home/index' });
    }
  },
  methods: {
    /**
     * Authenticate the entered account and save the returned session.
     * @returns {Promise<void>} Resolves after navigation or a visible error.
     */
    async submitLogin() {
      if (this.loading) {
        return;
      }
      if (!this.username || !this.password) {
        this.errorMessage = '请填写账号和密码';
        return;
      }

      this.loading = true;
      this.errorMessage = '';
      try {
        const session = await login({ username: this.username, password: this.password });
        setToken(session.token);
        uni.reLaunch({ url: '/pages/home/index' });
      } catch (error) {
        this.errorMessage = error.message || '登录失败，请稍后重试';
      } finally {
        this.loading = false;
      }
    }
  }
};
</script>

<style lang="scss" scoped>
.login-page {
  display: flex;
  min-height: 100vh;
  align-items: center;
  justify-content: center;
  padding: 48rpx;
  box-sizing: border-box;
}

.login-card {
  display: flex;
  width: 100%;
  max-width: 720rpx;
  flex-direction: column;
  align-items: center;
  padding: 64rpx 48rpx 44rpx;
  border: 1rpx solid var(--color-border-primary-soft);
  border-radius: 36rpx;
  background: var(--color-surface);
  box-shadow: var(--shadow-card-large);

  &__illustration {
    display: flex;
    width: 112rpx;
    height: 112rpx;
    align-items: center;
    justify-content: center;
    border-radius: 36rpx;
    background: var(--color-surface-green-strong);
    font-size: 58rpx;
  }

  &__eyebrow {
    margin-top: 32rpx;
    color: var(--color-muted);
    font-size: 20rpx;
    letter-spacing: 3rpx;
  }

  &__title {
    margin-top: 14rpx;
    color: var(--color-text);
    font-size: 42rpx;
    font-weight: 700;
  }

  &__subtitle {
    margin-top: 14rpx;
    color: var(--color-muted);
    font-size: 26rpx;
  }

  &__footnote {
    margin-top: 36rpx;
    color: var(--color-muted-subtle);
    font-size: 21rpx;
    text-align: center;
  }
}

.login-form {
  display: flex;
  width: 100%;
  flex-direction: column;
  margin-top: 48rpx;

  &__label {
    margin: 20rpx 0 12rpx;
    color: var(--color-text-secondary);
    font-size: 24rpx;
    font-weight: 600;
  }

  &__input {
    height: 88rpx;
    padding: 0 24rpx;
    border: 1rpx solid var(--color-border-input);
    border-radius: 16rpx;
    background: var(--color-surface-soft);
    font-size: 26rpx;
  }

  &__error {
    margin-top: 18rpx;
    color: var(--color-danger);
    font-size: 23rpx;
  }

  &__submit {
    height: 92rpx;
    margin-top: 36rpx;
    border-radius: 18rpx;
    background: var(--color-primary);
    color: var(--color-on-primary);
    font-size: 28rpx;
    font-weight: 600;
    line-height: 92rpx;
  }

  &__submit[disabled] {
    opacity: 0.6;
  }
}
</style>
