// Loads .env (if there is one) before anything else reads the environment.
try {
  process.loadEnvFile();
} catch {
  // no .env file: plain environment variables are used
}

export const env = (key, fallback = '') => {
  const v = process.env[key];
  return v == null || v === '' ? fallback : v;
};
export const isProd = process.env.NODE_ENV === 'production';
