<template>
  <view class="admin-page">
    <app-header title="家庭管理" subtitle="成员注册、孩子授权与账号维护" />
    <status-banner v-if="errorMessage" tone="error" :text="errorMessage" />
    <status-banner v-if="notice" tone="success" :text="notice" />

    <view v-if="loading" class="admin-page__loading">正在读取家庭信息…</view>
    <template v-else>
      <section-card title="孩子档案" icon="👧">
        <view v-for="child in children" :key="child.id" class="admin-row">
          <text class="admin-row__name">{{ child.name }}</text>
          <text class="admin-row__detail">ID {{ child.id }}</text>
        </view>
        <input v-model.trim="newChildName" class="admin-input" placeholder="新增孩子姓名" maxlength="50" />
        <button class="admin-button" :disabled="busy" @tap="addChild">创建孩子档案</button>
      </section-card>

      <section-card title="邀请家庭成员" icon="✉️" hint="邀请码 7 天有效且只能注册一次">
        <picker
          mode="selector"
          :range="childLabels"
          :value="inviteChildIndex"
          @change="inviteChildIndex = Number($event.detail.value)"
        >
          <view class="admin-picker">授权给：{{ childLabels[inviteChildIndex] || '请选择孩子' }}</view>
        </picker>
        <button class="admin-button" :disabled="busy || !children.length" @tap="makeInvitation">
          {{ busy ? '处理中…' : '生成邀请码' }}
        </button>
        <view v-if="invitation" class="invite-result">
          <text class="invite-result__title">{{ invitation.child.name }} 邀请码</text>
          <text class="invite-result__code">{{ invitation.inviteCode }}</text>
          <text class="invite-result__hint">请通过可信方式发给家庭成员；有效期至 {{ invitation.expiresAt.slice(0, 10) }}</text>
        </view>
      </section-card>

      <section-card title="家庭成员与授权" icon="👨‍👩‍👧">
        <view v-if="!users.length" class="admin-page__empty">暂无成员</view>
        <view v-for="member in users" :key="member.id" class="member-card">
          <view class="member-card__heading">
            <text class="member-card__username">{{ member.username }}</text>
            <text v-if="member.isAdmin" class="member-card__admin">管理员</text>
          </view>
          <view v-for="child in member.children" :key="child.id" class="member-card__access">
            <text>{{ child.name }}</text>
            <text
              v-if="member.id !== currentUserId"
              class="member-card__revoke"
              @tap="removeAccess(member, child)"
            >
              移除
            </text>
          </view>
        </view>
      </section-card>

      <section-card title="授予孩子访问权限" icon="🔐">
        <picker
          mode="selector"
          :range="userLabels"
          :value="grantUserIndex"
          @change="grantUserIndex = Number($event.detail.value)"
        >
          <view class="admin-picker">家庭成员：{{ userLabels[grantUserIndex] || '请选择成员' }}</view>
        </picker>
        <picker
          mode="selector"
          :range="childLabels"
          :value="grantChildIndex"
          @change="grantChildIndex = Number($event.detail.value)"
        >
          <view class="admin-picker">孩子：{{ childLabels[grantChildIndex] || '请选择孩子' }}</view>
        </picker>
        <button class="admin-button" :disabled="busy || !users.length || !children.length" @tap="grantAccess">
          添加授权
        </button>
      </section-card>

      <section-card title="重置成员密码" icon="🔑" hint="重置后该成员所有设备都需要重新登录">
        <picker
          mode="selector"
          :range="userLabels"
          :value="passwordUserIndex"
          @change="passwordUserIndex = Number($event.detail.value)"
        >
          <view class="admin-picker">家庭成员：{{ userLabels[passwordUserIndex] || '请选择成员' }}</view>
        </picker>
        <input
          v-model="newPassword"
          class="admin-input"
          password
          placeholder="输入新密码（12-128 位）"
          maxlength="128"
        />
        <button class="admin-button" :disabled="busy || !users.length" @tap="resetPassword">
          重置密码
        </button>
      </section-card>
    </template>
  </view>
</template>

<script>
import AppHeader from '../../components/app-header/app-header.vue';
import SectionCard from '../../components/section-card/section-card.vue';
import StatusBanner from '../../components/status-banner/status-banner.vue';
import {
  createChild,
  createInvitation,
  getAdminOverview,
  grantChildAccess,
  resetMemberPassword,
  revokeChildAccess
} from '../../api/admin-api.js';
import { getCurrentUser } from '../../api/auth-api.js';

export default {
  components: { AppHeader, SectionCard, StatusBanner },
  data() {
    return {
      currentUserId: 0,
      loading: true,
      busy: false,
      errorMessage: '',
      notice: '',
      children: [],
      users: [],
      newChildName: '',
      invitation: null,
      inviteChildIndex: 0,
      grantUserIndex: 0,
      grantChildIndex: 0,
      passwordUserIndex: 0,
      newPassword: ''
    };
  },
  computed: {
    childLabels() {
      return this.children.map((child) => child.name);
    },
    userLabels() {
      return this.users.map((user) => user.username);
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
        const [session, overview] = await Promise.all([getCurrentUser(), getAdminOverview()]);
        if (!session.user.isAdmin) {
          throw new Error('仅管理员可以打开家庭管理');
        }
        this.currentUserId = session.user.id;
        this.children = overview.children;
        this.users = overview.users;
      } catch (error) {
        this.errorMessage = error.message || '家庭管理信息加载失败';
      } finally {
        this.loading = false;
      }
    },
    async run(action, successMessage) {
      this.busy = true;
      this.errorMessage = '';
      this.notice = '';
      try {
        await action();
        this.notice = successMessage;
        await this.load();
      } catch (error) {
        this.errorMessage = error.message || '操作失败';
      } finally {
        this.busy = false;
      }
    },
    addChild() {
      if (!this.newChildName) {
        this.errorMessage = '请填写孩子姓名';
        return;
      }
      this.run(async () => {
        await createChild(this.newChildName);
        this.newChildName = '';
      }, '孩子档案已创建');
    },
    makeInvitation() {
      const child = this.children[this.inviteChildIndex];
      if (!child) {
        this.errorMessage = '请先选择孩子';
        return;
      }
      this.run(async () => {
        this.invitation = await createInvitation(child.id);
      }, '邀请码已生成，请及时复制保存');
    },
    grantAccess() {
      const user = this.users[this.grantUserIndex];
      const child = this.children[this.grantChildIndex];
      if (!user || !child) {
        this.errorMessage = '请选择家庭成员和孩子';
        return;
      }
      this.run(() => grantChildAccess(user.id, child.id), '孩子访问权限已更新');
    },
    removeAccess(user, child) {
      uni.showModal({
        title: '移除访问权限',
        content: `确定移除 ${user.username} 对「${child.name}」的访问权限吗？`,
        confirmText: '移除',
        confirmColor: '#c64d43',
        success: (result) => {
          if (result.confirm) {
            this.run(() => revokeChildAccess(user.id, child.id), '访问权限已移除');
          }
        }
      });
    },
    resetPassword() {
      const user = this.users[this.passwordUserIndex];
      if (!user || this.newPassword.length < 12 || this.newPassword.length > 128) {
        this.errorMessage = '请选择成员，并输入 12-128 位新密码';
        return;
      }
      this.run(async () => {
        await resetMemberPassword(user.id, this.newPassword);
        this.newPassword = '';
      }, '密码已重置，原有会话已注销');
    }
  }
};
</script>

<style lang="scss" scoped>
.admin-page {
  min-height: 100vh;
  padding: 44rpx var(--space-page) 60rpx;
  box-sizing: border-box;

  &__loading,
  &__empty {
    padding: 24rpx 8rpx;
    color: var(--color-muted);
    font-size: var(--font-hint);
  }
}

.admin-row,
.member-card__heading,
.member-card__access {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14rpx 4rpx;
  border-bottom: 1rpx solid var(--color-border-soft);
}

.admin-row__name,
.member-card__username {
  color: var(--color-text);
  font-size: var(--font-hint);
  font-weight: 600;
}

.admin-row__detail,
.member-card__admin {
  color: var(--color-muted);
  font-size: 20rpx;
}

.admin-input,
.admin-picker {
  width: 100%;
  min-height: 76rpx;
  padding: 18rpx 20rpx;
  margin-top: 16rpx;
  border: 1rpx solid var(--color-border-input);
  border-radius: 14rpx;
  background: var(--color-surface-soft);
  color: var(--color-text);
  font-size: var(--font-hint);
  box-sizing: border-box;
}

.admin-picker {
  display: flex;
  align-items: center;
}

.admin-button {
  height: 76rpx;
  margin-top: 18rpx;
  border-radius: 14rpx;
  background: var(--color-primary);
  color: var(--color-on-primary);
  font-size: var(--font-hint);
  line-height: 76rpx;
}

.invite-result {
  padding: 20rpx;
  margin-top: 18rpx;
  border-radius: 14rpx;
  background: var(--color-primary-soft);

  &__title,
  &__code,
  &__hint {
    display: block;
    margin-top: 8rpx;
    color: var(--color-text);
    font-size: var(--font-hint);
    overflow-wrap: anywhere;
  }

  &__code {
    font-weight: 700;
    user-select: text;
  }

  &__hint {
    color: var(--color-muted);
    font-size: 20rpx;
  }
}

.member-card {
  padding: 10rpx 0 16rpx;

  &__access {
    padding-left: 18rpx;
    color: var(--color-text-secondary);
    font-size: 22rpx;
  }

  &__revoke {
    color: var(--color-danger);
    font-size: 21rpx;
  }
}
</style>
