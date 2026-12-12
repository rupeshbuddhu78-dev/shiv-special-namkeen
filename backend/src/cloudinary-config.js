const clean = (value) => {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  // Hosting dashboards sometimes preserve quotes copied from an .env file.
  if (trimmed.length >= 2 && ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'")))) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
};

export function parseCloudinaryUrl(value) {
  const input = clean(value);
  if (!input) return null;

  try {
    const parsed = new URL(input);
    if (parsed.protocol !== 'cloudinary:' || !parsed.hostname || !parsed.username || !parsed.password) return null;

    const apiKey = decodeURIComponent(parsed.username);
    const apiSecret = decodeURIComponent(parsed.password);
    if (!apiKey || !apiSecret) return null;

    return {
      cloudName: parsed.hostname,
      apiKey,
      apiSecret,
    };
  } catch {
    return null;
  }
}

export function resolveCloudinaryCredentials(env = process.env) {
  const split = {
    cloudName: clean(env.CLOUDINARY_CLOUD_NAME),
    apiKey: clean(env.CLOUDINARY_API_KEY),
    apiSecret: clean(env.CLOUDINARY_API_SECRET),
  };
  // Prefer explicit variables when all three are present, so an old
  // CLOUDINARY_URL cannot silently override rotated Render credentials.
  if (split.cloudName && split.apiKey && split.apiSecret) return split;
  return parseCloudinaryUrl(env.CLOUDINARY_URL) ?? split;
}
