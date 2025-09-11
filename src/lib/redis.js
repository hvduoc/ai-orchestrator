import Redis from 'ioredis';

let redisInstance;

/**
 * Hàm khởi tạo và trả về singleton Redis client.
 * Đọc REDIS_URL từ biến môi trường, tự động bật TLS nếu là rediss://
 * Log trạng thái kết nối và lỗi ngắn gọn.
 */
export function getRedis() {
  if (!redisInstance) {
    const url = process.env.REDIS_URL;
    const opts = {
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
      connectTimeout: 15000,
    };
    if (url && url.startsWith('rediss://')) {
      opts.tls = {};
    }
    try {
      redisInstance = new Redis(url, opts);
      redisInstance.on('connect', () => {
        console.log('[Redis] Đã kết nối');
      });
      redisInstance.on('error', (err) => {
        console.error('[Redis] Lỗi:', err.message);
      });
    } catch (err) {
      console.error('[Redis] Lỗi khởi tạo:', err.message);
      // Không throw, chỉ log lỗi
    }
  }
  return redisInstance;
}
