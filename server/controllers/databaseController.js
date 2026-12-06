import {
  authoriseStoragePath,
  createSignedStorageToken,
  deleteFilesFromStorage,
  executeDatabaseQuery,
  readFileFromStorage,
  saveFileToStorage,
} from '../dataStore.js';
import { ApiError } from '../utils/apiError.js';

export const queryDatabase = async (req, res, next) => {
  try {
    const result = await executeDatabaseQuery(req.body || {}, req.user);
    if (result.error) {
      const statusCode = result.error.code === 'AUTHENTICATION_REQUIRED' ? 401
        : result.error.code === 'FORBIDDEN' ? 403
          : result.error.code === '23505' || result.error.code === 'CATALOG_ITEM_UNAVAILABLE' ? 409 : 400;
      throw new ApiError(statusCode, result.error.message, result.error.code);
    }
    res.json({ success: true, data: result.data, count: result.count });
  } catch (error) {
    next(error);
  }
};

export const uploadStorageFile = async (req, res) => {
  const data = await saveFileToStorage(req.body || {}, req.user);
  res.status(201).json({ success: true, data });
};

export const signStorageFile = async (req, res) => {
  if (!req.user) throw new ApiError(401, 'Sign in before requesting a file link.', 'AUTHENTICATION_REQUIRED');
  const { bucket, path, expiresIn = 3600 } = req.body || {};
  const scopedPath = authoriseStoragePath(bucket, path, req.user);
  const token = await createSignedStorageToken(bucket, scopedPath);
  const params = new URLSearchParams({ bucket, path: scopedPath, token, expires: String(Math.floor(Date.now() / 1000) + Number(expiresIn || 3600)) });
  res.json({ success: true, data: { signedUrl: `/api/storage/file?${params.toString()}`, path: scopedPath, expiresIn } });
};

export const removeStorageFiles = async (req, res) => {
  const data = await deleteFilesFromStorage(req.body || {}, req.user);
  res.json({ success: true, data });
};

export const getStorageFile = async (req, res) => {
  const file = await readFileFromStorage({ bucket: req.query.bucket, path: req.query.path, token: req.query.token });
  res.type(file.contentType);
  const privateReport = (req.query.bucket === 'lab-tests' && String(req.query.path || '').startsWith('reports/')) ||
    (req.query.bucket === 'medicines' && String(req.query.path || '').startsWith('lab-tests/reports/'));
  res.set('Cache-Control', req.query.bucket === 'prescriptions' || privateReport ? 'private, no-store' : 'public, max-age=31536000, immutable');
  res.send(file.buffer);
};
