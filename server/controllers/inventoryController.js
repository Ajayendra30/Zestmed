import { getModel } from '../models/index.js';
import { ApiError } from '../utils/apiError.js';

const medicines = getModel('medicines');

export const listInventory = async (req, res) => {
  const data = await medicines.findAll(req.user, {
    filters: req.query.category ? [{ column: 'category', operator: 'eq', value: req.query.category }] : [],
    orders: [{ column: 'name', ascending: true }],
    limit: Math.min(1000, Math.max(1, Number(req.query.limit) || 500)),
  });
  res.json({ success: true, count: data.length, data });
};

export const adjustInventory = async (req, res) => {
  const body = req.body || {};
  const id = req.params.id;
  const item = (await medicines.findBy('id', id, req.user))
    || (await medicines.findBy('medicine_code', id, req.user))
    || (await medicines.findBy('sku', id, req.user));
  if (!item) throw new ApiError(404, 'Inventory item was not found.', 'NOT_FOUND');
  const changes = {};
  for (const field of ['stock_quantity', 'stock', 'quantity', 'availability', 'is_active']) {
    if (body[field] !== undefined) changes[field] = body[field];
  }
  if (!Object.keys(changes).length) throw new ApiError(400, 'Provide an inventory quantity or availability field.', 'INVALID_INVENTORY_UPDATE');
  changes.updated_at = new Date().toISOString();
  const [updated] = await medicines.update([{ column: 'id', operator: 'eq', value: item.id }], changes, req.user);
  res.json({ success: true, data: updated });
};
