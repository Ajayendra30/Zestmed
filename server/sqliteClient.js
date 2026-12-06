import { DatabaseQueryBuilder } from '../src/lib/queryBuilder.js';
import { executeDatabaseQuery } from './dataStore.js';

export const sqliteServerClient = Object.freeze({
  from(table) {
    return new DatabaseQueryBuilder(table, (payload) => executeDatabaseQuery(payload, null, { trusted: true }));
  },
});
