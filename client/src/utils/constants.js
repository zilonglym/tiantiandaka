export const CATEGORY_META = {
  school: { label: '学校作业', icon: '📚', hint: '完成拖沓会挤占家庭作业时间' },
  family: { label: '家庭作业', icon: '🏠', hint: '作文专项只在周末出现' },
  english: { label: '英语清单', icon: '🔤', hint: '完成可加星，攒星星换奖励' },
  extra: { label: '附加项', icon: '✨', hint: '家长或孩子自定义的额外任务' }
};

export const CATEGORY_ORDER = ['school', 'family', 'english', 'extra'];

export const SUBJECT_META = {
  chinese: { label: '语文', icon: '📖', color: '#e8734a' },
  math: { label: '数学', icon: '🧮', color: '#4a86e8' },
  english: { label: '英语', icon: '🔤', color: '#8f6bd6' },
  science: { label: '科学', icon: '🔬', color: '#2f9e7e' },
  handwriting: { label: '练字', icon: '✍️', color: '#c58b32' },
  essay: { label: '作文', icon: '📝', color: '#c05a86' },
  morning_reading: { label: '早读', icon: '🌅', color: '#d99a2b' },
  english_class: { label: '英语课', icon: '🏫', color: '#5b7fd1' },
  picture_book: { label: '绘本', icon: '📕', color: '#7aa54b' },
  weekly_plan: { label: '英语周计划', icon: '🗓️', color: '#5b7fd1' },
  custom: { label: '自定义', icon: '⭐', color: '#7a8b84' }
};

export const SUBJECT_OPTIONS = [
  { value: 'chinese', label: '语文' },
  { value: 'math', label: '数学' },
  { value: 'english', label: '英语' },
  { value: 'science', label: '科学' },
  { value: 'custom', label: '其他' }
];

export const REVIEW_RESULTS = [
  { value: 'recalled', label: '记住了', tone: 'success' },
  { value: 'partial', label: '有点模糊', tone: 'warning' },
  { value: 'forgot', label: '忘了', tone: 'danger' }
];

export const WRONG_QUESTION_STATUSES = [
  { value: 'open', label: '未掌握' },
  { value: 'redoing', label: '重做中' },
  { value: 'mastered', label: '已掌握' }
];

export const STATS_RANGES = [
  { days: 7, label: '近 7 天' },
  { days: 14, label: '近 14 天' },
  { days: 30, label: '近 30 天' }
];

export const MAX_ATTACHMENT_SIZE_MB = 15;
export const ACCEPTED_ATTACHMENT_TYPES = 'image/*,application/pdf,.txt';
