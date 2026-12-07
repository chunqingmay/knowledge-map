const { randomUUID, timingSafeEqual } = require('node:crypto');

/** 先校验字符串与长度，再以恒定时间比较本机令牌，返回是否匹配。 */
function matchesSecret(actual, expected) {
  if (typeof actual !== 'string' || !expected) return false;
  const left = Buffer.from(actual);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** 由 Windows 助手主动领取任务，宿主机不额外开放 HTTP 监听端口。 */
class NativeJobs {
  /** 保存认证令牌和超时时间，初始化待领取与待完成任务集合。 */
  constructor(secret, timeout = 180000) {
    this.secret = secret;
    this.timeout = timeout;
    this.lastPoll = 0;
    this.waiting = [];
    this.pending = new Map();
  }

  /** 根据最近一次轮询时间判断 Windows 本机助手当前是否在线。 */
  get connected() {
    return Date.now() - this.lastPoll < 10000;
  }

  /** 从请求头提取本机令牌并校验，不暴露预期令牌。 */
  authenticate(headers) {
    return matchesSecret(headers['x-native-token'], this.secret);
  }

  /** 确认助手在线后创建队列任务，返回等待结果的 Promise；超时自动清理并拒绝请求。 */
  request(operation, input) {
    if (!this.connected)
      return Promise.reject(new Error('本机助手未连接，请用「知野.exe」启动应用'));
    return new Promise(
      /* 为队列任务生成标识和超时计时器，保存 Promise 的完成回调并加入待领取队列。 */ (
        resolve,
        reject,
      ) => {
        const id = randomUUID();
        const timer = setTimeout(
          /* 任务超时后移除等待与待领取记录，并拒绝原请求。 */ () => {
            this.pending.delete(id);
            this.waiting = this.waiting.filter(
              /* 判断当前项的标识是否不同于指定值。 */ (job) => job.id !== id,
            );
            reject(new Error('本机操作超时，请重试'));
          },
          this.timeout,
        );
        timer.unref();
        this.pending.set(id, { resolve, reject, timer });
        this.waiting.push({ id, operation, input });
      },
    );
  }

  /** 更新时间并领取最早待执行任务；队列为空时返回 null。 */
  poll() {
    this.lastPoll = Date.now();
    return this.waiting.shift() || null;
  }

  /** 按结果标识完成等待中的任务，清除超时计时并返回值或错误；已失效任务忽略。 */
  finish(result) {
    const job = this.pending.get(result.id);
    if (!job) return;
    clearTimeout(job.timer);
    this.pending.delete(result.id);
    if (result.error) job.reject(new Error(String(result.error)));
    else job.resolve(result.value);
  }

  /** 应用停止时清除全部任务计时器，拒绝未完成请求并清空队列。 */
  close() {
    for (const job of this.pending.values()) {
      clearTimeout(job.timer);
      job.reject(new Error('应用正在停止'));
    }
    this.pending.clear();
    this.waiting = [];
  }
}

module.exports = { NativeJobs, matchesSecret };
