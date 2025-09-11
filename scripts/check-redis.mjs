import dotenv from 'dotenv';
dotenv.config();
import Redis from 'ioredis';

const url = process.env.REDIS_URL;
const opts = {
  maxRetriesPerRequest: 1,
  enableReadyCheck: false,
  connectTimeout: 15000,
};
if (url && url.startsWith('rediss://')) {
  opts.tls = {};
}

function maskRedisUrl(url) {
  // Mask token in URL for logging
  return url.replace(/(rediss:\/\/default:)[^@]+(@)/, '$1***$2');
}

console.log('Connecting to', maskRedisUrl(url));

let redis;
try {
  redis = new Redis(url, opts);
  await redis.set('healthcheck', 'ok', 'EX', 60);
  const val = await redis.get('healthcheck');
  console.log('GET healthcheck =', val);
  await redis.quit();
} catch (err) {
  console.error('TEST FAILED:', err.message);
  if (redis) redis.disconnect();
}
