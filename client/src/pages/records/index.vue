<template>
  <view class="records-page">
    <app-header
      :title="childName ? `${childName}的成长记录` : '记录'"
      subtitle="写下心得，也记下球场上的进步"
    />

    <day-picker :date="date" @change="onShiftDate" @pick="onPickDate" />

    <status-banner v-if="saveBanner.text" :text="saveBanner.text" :tone="saveBanner.tone" />
    <status-banner v-if="errorMessage" tone="error" :text="errorMessage" />

    <section-card title="成长心得" icon="🌱" hint="边写边自动保存">
      <view v-if="journalLoading" class="records-page__loading">正在读取…</view>
      <textarea
        v-else
        class="journal-input"
        :value="journalContent"
        placeholder="今天有什么想记录的？学会的新本领、开心的小事、想改进的地方…"
        placeholder-class="journal-input__placeholder"
        maxlength="2000"
        auto-height
        @input="onJournalInput"
      />
      <text class="journal-count">{{ journalContent.length }} / 2000</text>
    </section-card>

    <section-card title="篮球训练" icon="🏀" hint="时长、进球数，以及教练和自己的想法">
      <view v-if="recordsLoading" class="records-page__loading">正在读取…</view>
      <view v-else-if="!records.length" class="records-page__empty">今天还没有篮球记录</view>
      <view v-for="record in records" :key="record.id" class="record-card">
        <view class="record-card__head">
          <text class="record-card__title">训练 {{ durationText(record.durationSeconds) }}</text>
          <view class="record-card__actions">
            <text class="record-card__edit" @tap="startEdit(record)">编辑</text>
            <text class="record-card__delete" @tap="removeRecord(record)">删除</text>
          </view>
        </view>
        <view class="record-card__stats">
          <text class="record-card__stat">进球 {{ record.goals }} 个</text>
        </view>
        <text v-if="record.coachNote" class="record-card__note">教练：{{ record.coachNote }}</text>
        <text v-if="record.selfNote" class="record-card__note">自评：{{ record.selfNote }}</text>
      </view>

      <view class="sport-form">
        <text class="sport-form__title">{{ editingId ? '编辑这条记录' : '添加今天的记录' }}</text>
        <view class="sport-form__row">
          <view class="sport-form__field">
            <text class="sport-form__label">时长（分钟）</text>
            <input v-model="sportForm.durationMinutes" class="sport-form__input" type="number" placeholder="60" />
          </view>
          <view class="sport-form__field">
            <text class="sport-form__label">进球数</text>
            <input v-model="sportForm.goals" class="sport-form__input" type="number" placeholder="0" />
          </view>
        </view>
        <text class="sport-form__label">教练点评</text>
        <textarea
          v-model="sportForm.coachNote"
          class="sport-form__textarea"
          placeholder="今天教练强调了什么？"
          maxlength="1000"
          auto-height
        />
        <text class="sport-form__label">自我总结</text>
        <textarea
          v-model="sportForm.selfNote"
          class="sport-form__textarea"
          placeholder="今天哪里做得好，哪里还要练？"
          maxlength="1000"
          auto-height
        />
        <text v-if="sportError" class="sport-form__error">{{ sportError }}</text>
        <view class="sport-form__actions">
          <button v-if="editingId" class="sport-form__button" size="mini" @tap="resetForm">取消编辑</button>
          <button
            class="sport-form__button sport-form__button--primary"
            size="mini"
            :disabled="sportSaving"
            @tap="saveSport"
          >
            {{ sportSaving ? '保存中…' : editingId ? '保存修改' : '保存记录' }}
          </button>
        </view>
      </view>
    </section-card>
  </view>
</template>

<script>
import AppHeader from '../../components/app-header/app-header.vue';
import DayPicker from '../../components/day-picker/day-picker.vue';
import SectionCard from '../../components/section-card/section-card.vue';
import StatusBanner from '../../components/status-banner/status-banner.vue';
import { getCurrentUser } from '../../api/auth-api.js';
import {
  createSport,
  deleteSport,
  listJournals,
  listSports,
  saveJournal,
  updateSport
} from '../../api/records-api.js';
import { AutosaveQueue, describeSaveStates } from '../../utils/autosave.js';
import { createClientUuid, formatDuration, shiftDate, todayString } from '../../utils/format.js';
import { getActiveChildId, setActiveChildId } from '../../utils/request.js';

export default {
  components: { AppHeader, DayPicker, SectionCard, StatusBanner },
  data() {
    return {
      childId: 0,
      childName: '',
      date: todayString(),
      journalContent: '',
      journalVersion: null,
      journalClientUuid: '',
      journalLoading: true,
      records: [],
      recordsLoading: true,
      editingId: 0,
      editingVersion: 0,
      sportForm: {
        durationMinutes: '',
        goals: '',
        coachNote: '',
        selfNote: ''
      },
      sportSaving: false,
      sportError: '',
      journalSaveState: 'idle',
      errorMessage: ''
    };
  },
  computed: {
    saveBanner() {
      return describeSaveStates([this.journalSaveState]);
    }
  },
  created() {
    this.journalQueue = null;
  },
  onLoad() {
    this.bootstrap();
  },
  onShow() {
    if (this.childId) {
      this.loadDay();
    }
  },
  methods: {
    async bootstrap() {
      try {
        const session = await getCurrentUser();
        const stored = getActiveChildId();
        const active = session.children.find((child) => child.id === stored) ?? session.children[0];
        if (!active) {
          this.errorMessage = '账号还没有关联孩子';
          return;
        }
        this.childId = active.id;
        this.childName = active.name;
        setActiveChildId(active.id);
        this.journalQueue = new AutosaveQueue({
          save: async (payload) => {
            try {
              const saved = await saveJournal(this.childId, this.date, {
                content: payload.content,
                clientUuid: this.journalClientUuid,
                version: this.journalVersion ?? undefined
              });
              this.applyJournal(saved);
            } catch (error) {
              if (error.status === 409 && error.data?.journal) {
                this.applyJournal(error.data.journal);
                uni.showToast({ title: '心得已在其他设备更新，已载入最新内容', icon: 'none' });
                return;
              }
              throw error;
            }
          },
          onStateChange: (state) => {
            this.journalSaveState = state;
          }
        });
        await this.loadDay();
      } catch (error) {
        this.errorMessage = error.message || '加载失败';
      }
    },
    async loadDay() {
      this.journalLoading = true;
      this.recordsLoading = true;
      this.errorMessage = '';
      try {
        const [journals, sports] = await Promise.all([
          listJournals(this.childId, { from: this.date, to: this.date }),
          listSports(this.childId, { from: this.date, to: this.date })
        ]);
        const entry = journals.entries[0];
        if (entry) {
          this.applyJournal(entry);
        } else {
          this.journalContent = '';
          this.journalVersion = null;
          this.journalClientUuid = createClientUuid('journal');
        }
        this.records = sports.records;
      } catch (error) {
        this.errorMessage = error.message || '记录加载失败';
      } finally {
        this.journalLoading = false;
        this.recordsLoading = false;
      }
    },
    applyJournal(journal) {
      this.journalContent = journal.content;
      this.journalVersion = journal.version;
      this.journalClientUuid = journal.clientUuid;
    },
    onJournalInput(event) {
      this.journalContent = event.detail.value;
      this.journalQueue.schedule({ content: this.journalContent });
    },
    onShiftDate(delta) {
      this.date = shiftDate(this.date, delta);
      this.resetForm();
      this.loadDay();
    },
    onPickDate(value) {
      this.date = value;
      this.resetForm();
      this.loadDay();
    },
    durationText(seconds) {
      return formatDuration(seconds);
    },
    resetForm() {
      this.editingId = 0;
      this.editingVersion = 0;
      this.sportError = '';
      this.sportForm = { durationMinutes: '', goals: '', coachNote: '', selfNote: '' };
    },
    startEdit(record) {
      this.editingId = record.id;
      this.editingVersion = record.version;
      this.sportForm = {
        durationMinutes: String(Math.round(record.durationSeconds / 60)),
        goals: String(record.goals),
        coachNote: record.coachNote,
        selfNote: record.selfNote
      };
      this.sportError = '';
    },
    async saveSport() {
      const durationMinutes = Number(this.sportForm.durationMinutes || 0);
      const goals = Number(this.sportForm.goals || 0);
      if (durationMinutes < 0 || durationMinutes > 1440) {
        this.sportError = '时长需在 0-1440 分钟之间';
        return;
      }
      if (goals < 0 || !Number.isInteger(goals)) {
        this.sportError = '进球数需为非负整数';
        return;
      }

      this.sportSaving = true;
      this.sportError = '';
      try {
        const payload = {
          durationSeconds: Math.round(durationMinutes * 60),
          goals,
          coachNote: this.sportForm.coachNote,
          selfNote: this.sportForm.selfNote
        };
        if (this.editingId) {
          await updateSport(this.childId, this.editingId, {
            ...payload,
            version: this.editingVersion
          });
        } else {
          await createSport(this.childId, {
            ...payload,
            date: this.date,
            clientUuid: createClientUuid('sport')
          });
        }
        this.resetForm();
        await this.loadDay();
      } catch (error) {
        if (error.status === 409) {
          this.sportError = '这条记录已在其他设备更新，请重新加载后再改';
        } else {
          this.sportError = error.message || '保存失败';
        }
      } finally {
        this.sportSaving = false;
      }
    },
    removeRecord(record) {
      uni.showModal({
        title: '删除运动记录',
        content: '确定删除这条记录吗？',
        confirmText: '删除',
        confirmColor: '#c64d43',
        success: async (result) => {
          if (!result.confirm) {
            return;
          }
          try {
            await deleteSport(this.childId, record.id);
            await this.loadDay();
          } catch (error) {
            uni.showToast({ title: error.message || '删除失败', icon: 'none' });
          }
        }
      });
    }
  }
};
</script>

<style lang="scss" scoped>
.records-page {
  min-height: 100vh;
  padding: 44rpx var(--space-page) 60rpx;
  box-sizing: border-box;

  &__loading {
    padding: 30rpx 0;
    color: var(--color-muted);
    font-size: var(--font-hint);
    text-align: center;
  }

  &__empty {
    padding: 26rpx 4rpx;
    color: var(--color-muted-subtle);
    font-size: var(--font-hint);
  }
}

.journal-input {
  width: 100%;
  min-height: 200rpx;
  padding: 22rpx;
  border: 1rpx solid var(--color-border-input);
  border-radius: 18rpx;
  background: var(--color-surface-soft);
  font-size: var(--font-body);
  line-height: 1.7;
  box-sizing: border-box;

  &__placeholder {
    color: var(--color-muted-subtle);
  }
}

.journal-count {
  display: block;
  margin-top: 8rpx;
  color: var(--color-muted-subtle);
  font-size: 19rpx;
  text-align: right;
}

.record-card {
  padding: 20rpx;
  margin: 8rpx 0 18rpx;
  border: 1rpx solid var(--color-border-soft);
  border-radius: 18rpx;
  background: var(--color-surface-soft);

  &__head {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  &__title {
    color: var(--color-text);
    font-size: var(--font-body);
    font-weight: 600;
  }

  &__actions {
    display: flex;
    gap: 18rpx;
  }

  &__edit {
    color: var(--color-primary-dark);
    font-size: 21rpx;
  }

  &__delete {
    color: var(--color-danger);
    font-size: 21rpx;
  }

  &__stats {
    margin-top: 10rpx;
  }

  &__stat {
    padding: 4rpx 16rpx;
    border-radius: var(--radius-pill);
    background: var(--color-accent-soft);
    color: var(--color-warning);
    font-size: 20rpx;
  }

  &__note {
    display: block;
    margin-top: 12rpx;
    color: var(--color-text-secondary);
    font-size: var(--font-hint);
    line-height: 1.6;
  }
}

.sport-form {
  padding: 8rpx 4rpx 22rpx;

  &__title {
    display: block;
    margin-bottom: 6rpx;
    color: var(--color-text);
    font-size: var(--font-hint);
    font-weight: 600;
  }

  &__row {
    display: flex;
    gap: 18rpx;
  }

  &__field {
    flex: 1;
  }

  &__label {
    display: block;
    margin: 14rpx 0 8rpx;
    color: var(--color-muted);
    font-size: 20rpx;
  }

  &__input {
    height: 72rpx;
    padding: 0 20rpx;
    border: 1rpx solid var(--color-border-input);
    border-radius: 14rpx;
    background: var(--color-surface);
    font-size: var(--font-body);
  }

  &__textarea {
    width: 100%;
    min-height: 110rpx;
    padding: 18rpx;
    border: 1rpx solid var(--color-border-input);
    border-radius: 14rpx;
    background: var(--color-surface);
    font-size: var(--font-hint);
    line-height: 1.6;
    box-sizing: border-box;
  }

  &__error {
    display: block;
    margin-top: 12rpx;
    color: var(--color-danger);
    font-size: 21rpx;
  }

  &__actions {
    display: flex;
    justify-content: flex-end;
    gap: 16rpx;
    margin-top: 20rpx;
  }

  &__button {
    margin: 0;
    padding: 0 26rpx;
    border: 1rpx solid var(--color-border);
    border-radius: var(--radius-pill);
    background: var(--color-surface);
    color: var(--color-text-secondary);
    font-size: 22rpx;
    line-height: 62rpx;

    &--primary {
      border-color: var(--color-primary);
      background: var(--color-primary);
      color: var(--color-on-primary);
      font-weight: 600;
    }
  }
}
</style>
