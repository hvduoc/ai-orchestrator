import Redis from 'ioredis';

let redisInstance;

export function getRedis() {
  if (!redisInstance) {
    const url = process.env.REDIS_URL;
    redisInstance = new Redis(url, {
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
      connectTimeout: 15000,
    });
    redisInstance.on('connect', () => {
      console.log('[Redis] Connected');
    });
    redisInstance.on('error', (err) => {
      console.error('[Redis] Error:', err.message);
    });
  }
  return redisInstance;
}
