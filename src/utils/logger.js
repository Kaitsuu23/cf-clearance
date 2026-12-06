const formatTimestamp = () => new Date().toISOString();

const serializeMeta = (meta) => {
  if (!meta || Object.keys(meta).length === 0) return '';
  try {
    return ` ${JSON.stringify(meta)}`;
  } catch {
    return '';
  }
};

export const logger = {
  info(message, meta) {
    console.log(`[${formatTimestamp()}] [INFO] ${message}${serializeMeta(meta)}`);
  },
  warn(message, meta) {
    console.warn(`[${formatTimestamp()}] [WARN] ${message}${serializeMeta(meta)}`);
  },
  error(message, meta) {
    console.error(`[${formatTimestamp()}] [ERROR] ${message}${serializeMeta(meta)}`);
  }
};
