import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCloudinaryUrl, resolveCloudinaryCredentials } from '../src/cloudinary-config.js';

test('parses standard Cloudinary URL credentials', () => {
  assert.deepEqual(parseCloudinaryUrl('cloudinary://key123:secret456@my-cloud'), {
    cloudName: 'my-cloud',
    apiKey: 'key123',
    apiSecret: 'secret456',
  });
});

test('decodes URL-escaped Cloudinary credentials', () => {
  assert.deepEqual(parseCloudinaryUrl('cloudinary://key%3A123:secret%2F456@my-cloud'), {
    cloudName: 'my-cloud',
    apiKey: 'key:123',
    apiSecret: 'secret/456',
  });
});

test('prefers complete split values over a stale CLOUDINARY_URL', () => {
  assert.deepEqual(resolveCloudinaryCredentials({
    CLOUDINARY_URL: 'cloudinary://old-key:old-secret@old-cloud',
    CLOUDINARY_CLOUD_NAME: 'new-cloud',
    CLOUDINARY_API_KEY: 'new-key',
    CLOUDINARY_API_SECRET: 'new-secret',
  }), {
    cloudName: 'new-cloud',
    apiKey: 'new-key',
    apiSecret: 'new-secret',
  });
});

test('uses CLOUDINARY_URL when split values are incomplete', () => {
  assert.deepEqual(resolveCloudinaryCredentials({
    CLOUDINARY_URL: 'cloudinary://url-key:url-secret@url-cloud',
  }), {
    cloudName: 'url-cloud',
    apiKey: 'url-key',
    apiSecret: 'url-secret',
  });
});

test('supports existing split Cloudinary environment values', () => {
  assert.deepEqual(resolveCloudinaryCredentials({
    CLOUDINARY_CLOUD_NAME: '  split-cloud  ',
    CLOUDINARY_API_KEY: ' split-key ',
    CLOUDINARY_API_SECRET: ' split-secret ',
  }), {
    cloudName: 'split-cloud',
    apiKey: 'split-key',
    apiSecret: 'split-secret',
  });
});

test('invalid Cloudinary URL falls back to split environment values', () => {
  assert.deepEqual(resolveCloudinaryCredentials({
    CLOUDINARY_URL: 'https://not-a-cloudinary-url',
    CLOUDINARY_CLOUD_NAME: 'split-cloud',
    CLOUDINARY_API_KEY: 'split-key',
    CLOUDINARY_API_SECRET: 'split-secret',
  }), {
    cloudName: 'split-cloud',
    apiKey: 'split-key',
    apiSecret: 'split-secret',
  });
});

test('missing credentials resolve to empty values without throwing', () => {
  assert.deepEqual(resolveCloudinaryCredentials({}), {
    cloudName: '',
    apiKey: '',
    apiSecret: '',
  });
});
