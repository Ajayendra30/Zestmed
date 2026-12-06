import { getModel } from '../models/index.js';
import { ApiError } from '../utils/apiError.js';

export const createResourceController = ({ table, idFields = ['id'], allowedFilters = [], defaultOrder = 'created_at', archiveOnDelete = false, validate = null }) => {
  const model = getModel(table);
  const filtersFromQuery = (query) => allowedFilters
    .filter((field) => query[field] !== undefined && query[field] !== '')
    .map((field) => ({ column: field, operator: 'eq', value: query[field] }));

  return {
    async list(req, res) {
      const includeArchived = req.query?.includeArchived === 'true' || req.query?.include_archived === 'true';
      const rawData = await model.findAll(req.user, {
        filters: filtersFromQuery(req.query),
        orders: defaultOrder ? [{ column: defaultOrder, ascending: false }] : [],
        limit: req.query.limit ? Math.min(500, Math.max(1, Number(req.query.limit) || 100)) : 100,
      });
      const data = archiveOnDelete && !includeArchived && req.query?.is_active === undefined
        ? rawData.filter((row) => row?.is_active !== false && row?.is_active !== 0 && !row?.archived_at)
        : rawData;
      res.set('Cache-Control', 'no-store');
      res.json({ success: true, count: data.length, data });
    },
    async get(req, res) {
      let record = null;
      for (const field of idFields) {
        record = await model.findBy(field, req.params.id, req.user);
        if (record) break;
      }
      if (!record) throw new ApiError(404, `${table} record was not found.`, 'NOT_FOUND');
      res.json({ success: true, data: record });
    },
    async create(req, res) {
      const body = validate ? validate(req.body || {}, { creating: true }) : (req.body || {});
      const record = await model.create(body, req.user);
      res.status(201).json({ success: true, data: record });
    },
    async update(req, res) {
      let existing = null;
      for (const field of idFields) {
        existing = await model.findBy(field, req.params.id, req.user);
        if (existing) break;
      }
      const body = validate ? validate(req.body || {}, { creating: false, existing }) : (req.body || {});
      for (const field of idFields) {
        const rows = await model.update([{ column: field, operator: 'eq', value: req.params.id }], body, req.user);
        if (rows.length) return res.json({ success: true, data: rows[0] });
      }
      throw new ApiError(404, `${table} record was not found.`, 'NOT_FOUND');
    },
    async remove(req, res) {
      const isPermanentDelete = req.query?.permanent === 'true' || req.query?.permanent === '1';
      for (const field of idFields) {
        const filters = [{ column: field, operator: 'eq', value: req.params.id }];
        const rows = archiveOnDelete && !isPermanentDelete
          ? await model.update(filters, { is_active: false, is_available: false, archived_at: new Date().toISOString() }, req.user)
          : await model.delete(filters, req.user);
        if (rows.length) {
          return res.json({ success: true, deleted: true, permanent: isPermanentDelete || !archiveOnDelete, data: rows[0] });
        }
      }
      throw new ApiError(404, `${table} record was not found.`, 'NOT_FOUND');
    },
  };
};
