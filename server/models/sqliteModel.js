import { executeDatabaseQuery } from '../dataStore.js';
import { ApiError } from '../utils/apiError.js';

const resultOrThrow = (result) => {
  if (!result || result.error) {
    const error = result?.error || {};
    const status = error.code === 'AUTHENTICATION_REQUIRED' ? 401
      : error.code === 'FORBIDDEN' ? 403
        : error.code === '23505' || error.code === 'CATALOG_ITEM_UNAVAILABLE' ? 409 : 400;
    throw new ApiError(status, error.message || 'Database request failed.', error.code || 'DATABASE_ERROR');
  }
  return result;
};

export class SQLiteModel {
  constructor(table) {
    this.table = table;
  }

  async query(spec, user = null, trusted = false) {
    return resultOrThrow(await executeDatabaseQuery({ table: this.table, ...spec }, user, { trusted }));
  }

  async findAll(user = null, options = {}) {
    const result = await this.query({
      operation: 'select',
      filters: options.filters || [],
      notFilters: options.notFilters || [],
      orFilters: options.orFilters || [],
      orders: options.orders || [],
      limit: options.limit ?? null,
      range: options.range ?? null,
    }, user);
    return result.data;
  }

  async findBy(field, value, user = null) {
    const rows = await this.findAll(user, { filters: [{ column: field, operator: 'eq', value }], limit: 1 });
    return rows[0] || null;
  }

  async create(row, user = null, trusted = false) {
    const result = await this.query({ operation: 'insert', rows: [row] }, user, trusted);
    return (result.data || [])[0] || null;
  }

  async upsert(row, user = null, onConflict = 'id', trusted = false) {
    const result = await this.query({ operation: 'upsert', rows: [row], upsertOptions: { onConflict } }, user, trusted);
    return (result.data || [])[0] || null;
  }

  async update(filters, values, user = null, trusted = false) {
    const result = await this.query({ operation: 'update', filters, values }, user, trusted);
    return result.data || [];
  }

  async delete(filters, user = null, trusted = false) {
    const result = await this.query({ operation: 'delete', filters }, user, trusted);
    return result.data || [];
  }
}
