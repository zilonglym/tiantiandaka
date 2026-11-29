/**
 * Debounced, retrying save queue used by fields that persist automatically.
 * The server stays authoritative: every flush sends the newest payload.
 */
export class AutosaveQueue {
  /**
   * @param {{save: (payload: object) => Promise<void>, onStateChange?: (state: string, error?: Error) => void, delay?: number, retries?: number, retryDelay?: number}} options Queue configuration.
   */
  constructor({ save, onStateChange = () => {}, delay = 800, retries = 2, retryDelay = 1500 }) {
    this.save = save;
    this.onStateChange = onStateChange;
    this.delay = delay;
    this.retries = retries;
    this.retryDelay = retryDelay;
    this.pendingPayload = null;
    this.timer = null;
    this.state = 'idle';
    this.saving = false;
  }

  /**
   * Merge a payload and schedule a save after the debounce delay.
   * @param {object} payload Partial payload.
   * @returns {void}
   */
  schedule(payload) {
    this.pendingPayload = { ...(this.pendingPayload ?? {}), ...payload };
    this.setState('pending');
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.timer = setTimeout(() => {
      this.timer = null;
      this.flush();
    }, this.delay);
  }

  /**
   * Save immediately, retrying transient failures.
   * @returns {Promise<boolean>} Whether the payload was persisted.
   */
  async flush() {
    if (this.saving || !this.pendingPayload) {
      return !this.pendingPayload;
    }

    this.saving = true;
    this.setState('saving');
    const payload = this.pendingPayload;
    this.pendingPayload = null;

    for (let attempt = 0; attempt <= this.retries; attempt += 1) {
      try {
        await this.save(payload);
        this.saving = false;
        this.setState(this.pendingPayload ? 'pending' : 'saved');
        if (this.pendingPayload) {
          this.schedule({});
        }
        return true;
      } catch (error) {
        const transient = error?.code === 'NETWORK_ERROR' || (error?.status ?? 0) >= 500;
        const canRetry = transient && attempt < this.retries;
        if (!canRetry) {
          this.saving = false;
          this.pendingPayload = { ...payload, ...(this.pendingPayload ?? {}) };
          this.setState(transient ? 'offline' : 'error', error);
          return false;
        }
        await sleep(this.retryDelay * (attempt + 1));
      }
    }

    this.saving = false;
    return false;
  }

  /**
   * Discard the scheduled save, for example when the page is destroyed.
   * @returns {void}
   */
  cancel() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.pendingPayload = null;
    this.setState('idle');
  }

  /**
   * Current queue state.
   * @returns {string} One of idle, pending, saving, saved, offline, error.
   */
  getState() {
    return this.state;
  }

  setState(next, error) {
    this.state = next;
    this.onStateChange(next, error);
  }
}

/**
 * Determine the user-facing label for a set of save states.
 * @param {string[]} states Queue states.
 * @returns {{tone: string, text: string}} Banner content.
 */
export function describeSaveStates(states) {
  if (states.includes('offline')) {
    return { tone: 'warning', text: '网络不可用，修改已暂存，联网后自动保存' };
  }
  if (states.includes('error')) {
    return { tone: 'error', text: '有修改保存失败，请检查后重试' };
  }
  if (states.includes('saving') || states.includes('pending')) {
    return { tone: 'info', text: '正在自动保存…' };
  }
  if (states.includes('saved')) {
    return { tone: 'success', text: '已自动保存' };
  }
  return { tone: 'idle', text: '' };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
