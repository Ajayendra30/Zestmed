import { SQLITE_TABLES } from '../storeLogic.js';
import { SQLiteModel } from './sqliteModel.js';

export const models = Object.freeze(Object.fromEntries(
  SQLITE_TABLES.map((table) => [table, new SQLiteModel(table)])
));

export const getModel = (table) => {
  const model = models[table];
  if (!model) throw new Error(`Unknown database model: ${table}`);
  return model;
};
