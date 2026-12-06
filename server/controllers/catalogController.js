import { getModel } from '../models/index.js';

const packageTables = ['health_packages', 'wellness_packages'];

export const listPackages = async (req, res) => {
  const groups = await Promise.all(packageTables.map(async (table) => {
    const rows = await getModel(table).findAll(req.user, {
      filters: req.query.category ? [{ column: 'category', operator: 'eq', value: req.query.category }] : [],
      orders: [{ column: 'created_at', ascending: false }],
      limit: Math.min(500, Math.max(1, Number(req.query.limit) || 250)),
    });
    return rows.map((row) => ({ ...row, package_source: table }));
  }));
  const data = groups.flat();
  res.json({ success: true, count: data.length, data });
};
