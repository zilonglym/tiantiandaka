<template>
  <view class="task-item" :class="{ 'task-item--done': isDone }">
    <view class="task-item__main" @tap="$emit('toggle', task)">
      <view class="task-item__check" :class="{ 'task-item__check--done': isDone }">
        <text v-if="isDone" class="task-item__check-mark">✓</text>
      </view>
      <view class="task-item__content">
        <view class="task-item__title-row">
          <text class="task-item__title">{{ task.title }}</text>
          <text v-if="task.stars" class="task-item__stars">⭐ {{ task.stars }}</text>
        </view>
        <text class="task-item__meta">{{ metaText }}</text>
      </view>
    </view>

    <input
      class="task-item__note"
      :value="noteDraft"
      placeholder="写点备注（自动保存）"
      placeholder-class="task-item__note-placeholder"
      maxlength="500"
      @input="onNoteInput"
      @focus="onNoteFocus"
      @blur="onNoteBlur"
    />

    <view class="task-item__actions">
      <button
        v-if="!isDone && !isRunning"
        class="task-item__button"
        size="mini"
        @tap="$emit('start', task)"
      >
        开始计时
      </button>
      <button
        v-if="!isDone && isRunning"
        class="task-item__button task-item__button--primary"
        size="mini"
        :disabled="busy"
        @tap="$emit('check', task)"
      >
        完成 · {{ elapsedText }}
      </button>
      <text v-if="isDone" class="task-item__duration">{{ durationText }}</text>
      <button
        v-if="canBackfillDuration"
        class="task-item__button task-item__button--ghost"
        size="mini"
        :disabled="busy"
        @tap="$emit('backfill-duration', task)"
      >
        补记用时
      </button>
      <button class="task-item__button task-item__button--ghost" size="mini" @tap="$emit('open-attachments', task)">
        📎 附件{{ attachmentCount ? ` ${attachmentCount}` : '' }}
      </button>
      <button
        v-if="isDone"
        class="task-item__button task-item__button--ghost"
        size="mini"
        :disabled="busy"
        @tap="$emit('undo', task)"
      >
        撤销
      </button>
      <button
        v-if="task.source === 'manual' && !isDone"
        class="task-item__button task-item__button--danger"
        size="mini"
        @tap="$emit('remove', task)"
      >
        删除
      </button>
    </view>
  </view>
</template>

<script>
import { SUBJECT_META } from '../../utils/constants.js';
import { elapsedSeconds, formatClock, formatDuration } from '../../utils/format.js';

export default {
  name: 'TaskItem',
  props: {
    task: {
      type: Object,
      required: true
    },
    attachmentCount: {
      type: Number,
      default: 0
    },
    now: {
      type: Number,
      default: 0
    },
    busy: {
      type: Boolean,
      default: false
    },
    isAdmin: {
      type: Boolean,
      default: false
    }
  },
  emits: ['toggle', 'start', 'check', 'undo', 'remove', 'note-change', 'open-attachments', 'backfill-duration'],
  data() {
    return {
      noteDraft: this.task.note,
      noteFocused: false
    };
  },
  computed: {
    isDone() {
      return this.task.status === 'done';
    },
    isRunning() {
      return Boolean(this.task.startedAt) && !this.isDone;
    },
    canBackfillDuration() {
      return this.isAdmin && this.isDone && ['school', 'family'].includes(this.task.category);
    },
    subjectMeta() {
      return SUBJECT_META[this.task.subject] ?? SUBJECT_META.custom;
    },
    metaText() {
      const parts = this.subjectMeta.label === this.task.title ? [] : [this.subjectMeta.label];
      if (this.task.plannedMinutes) {
        parts.push(`计划 ${this.task.plannedMinutes} 分钟`);
      }
      if (this.task.finishedAt) {
        parts.push(`完成于 ${formatClock(this.task.finishedAt)}`);
      } else if (this.task.startedAt) {
        parts.push(`开始于 ${formatClock(this.task.startedAt)}`);
      }
      return parts.join(' · ');
    },
    elapsedText() {
      if (this.isRunning && this.now) {
        return formatDuration(elapsedSeconds(this.task.startedAt, this.now));
      }
      return '';
    },
    durationText() {
      if (!this.task.durationSeconds) {
        return '已完成';
      }
      return `用时 ${formatDuration(this.task.durationSeconds)}`;
    }
  },
  watch: {
    'task.note'(value) {
      if (!this.noteFocused) {
        this.noteDraft = value;
      }
    }
  },
  methods: {
    onNoteInput(event) {
      this.noteDraft = event.detail.value;
      this.$emit('note-change', { task: this.task, note: this.noteDraft });
    },
    onNoteFocus() {
      this.noteFocused = true;
    },
    onNoteBlur() {
      this.noteFocused = false;
    }
  }
};
</script>

<style lang="scss" scoped>
.task-item {
  padding: 20rpx 4rpx 22rpx;
  border-top: 1rpx solid var(--color-border-soft);

  &--done {
    .task-item__title {
      color: var(--color-muted);
      text-decoration: line-through;
    }
  }

  &__main {
    display: flex;
    align-items: center;
    gap: 18rpx;
  }

  &__check {
    display: flex;
    width: 48rpx;
    height: 48rpx;
    flex: none;
    align-items: center;
    justify-content: center;
    border: 2rpx solid var(--color-border);
    border-radius: 50%;
    background: var(--color-surface);

    &--done {
      border-color: var(--color-primary);
      background: var(--color-primary);
    }
  }

  &__check-mark {
    color: var(--color-on-primary);
    font-size: 26rpx;
    font-weight: 700;
  }

  &__content {
    flex: 1;
    min-width: 0;
  }

  &__title-row {
    display: flex;
    align-items: center;
    gap: 12rpx;
  }

  &__title {
    color: var(--color-text);
    font-size: var(--font-body);
    font-weight: 600;
  }

  &__stars {
    padding: 2rpx 12rpx;
    border-radius: var(--radius-pill);
    background: var(--color-accent-soft);
    color: var(--color-warning);
    font-size: 19rpx;
  }

  &__meta {
    display: block;
    margin-top: 6rpx;
    color: var(--color-muted-subtle);
    font-size: 20rpx;
  }

  &__note {
    height: 64rpx;
    padding: 0 18rpx;
    margin-top: 14rpx;
    border: 1rpx solid transparent;
    border-radius: 14rpx;
    background: var(--color-surface-soft);
    font-size: var(--font-hint);
  }

  &__note-placeholder {
    color: var(--color-muted-subtle);
  }

  &__actions {
    display: flex;
    align-items: center;
    gap: 14rpx;
    margin-top: 14rpx;
    flex-wrap: wrap;
  }

  &__button {
    margin: 0;
    padding: 0 22rpx;
    border: 1rpx solid var(--color-border);
    border-radius: var(--radius-pill);
    background: var(--color-surface);
    color: var(--color-text-secondary);
    font-size: 21rpx;
    line-height: 56rpx;

    &--primary {
      border-color: var(--color-primary);
      background: var(--color-primary);
      color: var(--color-on-primary);
      font-weight: 600;
    }

    &--ghost {
      background: var(--color-surface-soft);
      color: var(--color-muted);
    }

    &--danger {
      border-color: var(--color-error-border);
      color: var(--color-danger);
    }

    &[disabled] {
      opacity: 0.6;
    }
  }

  &__duration {
    color: var(--color-primary-dark);
    font-size: 21rpx;
  }
}
</style>
