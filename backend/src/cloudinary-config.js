const clean = (value) => (typeof value === 'string' ? value.trim() : '');

export function parseCloudinaryUrl(value) {
  const input = clean(value);
  if (!input) return null;

  try {
    const parsed = new URL(input);
    if (parsed.protocol !== 'cloudinary:' || !parsed.hostname || !parsed.username || !parsed.password) return null;

    return {
      cloudName: parsed.hostname,
      apiKey: decodeURIComponent(parsed.username),
      apiSecret: decodeURIComponent(parsed.password),
    };
  } catch {
    return null;
  }
}

export function resolveCloudinaryCredentials(env = process.env) {
  return parseCloudinaryUrl(env.CLOUDINARY_URL) ?? {
    cloudName: clean(env.CLOUDINARY_CLOUD_NAME),
    apiKey: clean(env.CLOUDINARY_API_KEY),
    apiSecret: clean(env.CLOUDINARY_API_SECRET),
  };
}
