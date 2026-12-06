import { del, list, put } from '@vercel/blob';
import { extname } from 'node:path';
import {
  authoriseStoragePath,
  createStorageToken,
  isPrivateStorageObject,
  validateStorageBuffer,
  verifyStorageToken,
} from './storeLogic.js';

const blobKey = (bucket, scopedPath) => `${bucket}/${String(scopedPath || '').replace(/^\/+/, '')}`;

export const saveBlobStorageFile = async ({ bucket, path, contentType, data, upsert }, user, signingSecret) => {
  if (!user) throw new Error('Sign in before uploading files.');
  const scopedPath = authoriseStoragePath(bucket, path, user);
  const { buffer, mimeType } = validateStorageBuffer({ bucket, scopedPath, contentType, data });
  const pathname = blobKey(bucket, scopedPath);
  const blob = await put(pathname, buffer, {
    access: 'public',
    contentType: mimeType,
    addRandomSuffix: false,
    allowOverwrite: Boolean(upsert),
  });
  const token = createStorageToken(bucket, scopedPath, signingSecret);
  return {
    path: scopedPath,
    token,
    url: blob.url,
    contentType: contentType || mimeType,
    size: buffer.length,
  };
};

export const readBlobStorageFile = async ({ bucket, path, token }, signingSecret) => {
  if (!bucket || !path) throw Object.assign(new Error('Storage bucket and file path are required.'), { statusCode: 400 });
  const cleanPath = String(path).replace(/^\/+/, '');
  if (isPrivateStorageObject(bucket, cleanPath) && !verifyStorageToken(bucket, cleanPath, token, signingSecret)) {
    throw Object.assign(new Error('A valid file access token is required.'), { statusCode: 403, code: 'FORBIDDEN' });
  }
  if (!verifyStorageToken(bucket, cleanPath, token, signingSecret) && bucket !== 'medicines' && bucket !== 'lab-tests') {
    throw Object.assign(new Error('A valid file access token is required.'), { statusCode: 403, code: 'FORBIDDEN' });
  }

  const pathname = blobKey(bucket, cleanPath);
  const { blobs } = await list({ prefix: pathname, limit: 5 });
  const match = blobs.find((item) => item.pathname === pathname) || blobs[0];
  if (!match?.url) {
    throw Object.assign(new Error('The requested file was not found.'), { statusCode: 404, code: 'NOT_FOUND' });
  }

  const response = await fetch(match.url);
  if (!response.ok) {
    throw Object.assign(new Error('The requested file could not be read from storage.'), { statusCode: response.status });
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  const ext = extname(cleanPath).toLowerCase();
  const fallbackMime = ({ '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.pdf': 'application/pdf' })[ext] || 'application/octet-stream';
  return {
    buffer,
    contentType: response.headers.get('content-type') || match.contentType || fallbackMime,
  };
};

export const deleteBlobStorageFiles = async ({ bucket, paths = [] }, user) => {
  if (!user) throw new Error('Sign in before deleting files.');
  const targets = [];
  for (const path of paths) {
    const scopedPath = authoriseStoragePath(bucket, path, user);
    const pathname = blobKey(bucket, scopedPath);
    const { blobs } = await list({ prefix: pathname, limit: 5 });
    const match = blobs.find((item) => item.pathname === pathname);
    if (match?.url) targets.push(match.url);
  }
  if (targets.length) {
    await del(targets);
  }
  return { removed: paths.length };
};
