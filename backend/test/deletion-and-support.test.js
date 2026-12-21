import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { app } from '../src/app.js';
import { User, Order, OtpChallenge, AppSetting, ScratchCoupon } from '../src/models.js';
import { token } from '../src/auth.js';

const adminId = new mongoose.Types.ObjectId();
const adminToken = token({ _id: adminId, role: 'admin', sessionVersion: 0 });
const retailerId = new mongoose.Types.ObjectId();
const retailerToken = token({ _id: retailerId, role: 'retailer', sessionVersion: 0 });

const withServer = async (run) => {
  const server = app.listen(0);
  try {
    await new Promise((resolve) => server.once('listening', resolve));
    await run(`http://127.0.0.1:${server.address().port}`);
  } finally {
    server.close();
  }
};

test('public support contact falls back to the default number and rejects bad input', async () => {
  const original = { findOne: AppSetting.findOne, findOneAndUpdate: AppSetting.findOneAndUpdate, findById: User.findById };
  AppSetting.findOne = () => ({ lean: async () => null });
  User.findById = async () => ({ _id: adminId, role: 'admin', sessionVersion: 0, accountStatus: 'active' });
  await withServer(async (base) => {
    const response = await fetch(`${base}/api/support-contact`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { phone: '9835638346', email: '' });
    const saved = await fetch(`${base}/api/admin/support-contact`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '98765', email: 'not-an-email' }),
    });
    assert.equal(saved.status, 400);
  });
  AppSetting.findOne = original.findOne;
  User.findById = original.findById;
});

test('admin can save the support contact and non-admins cannot', async () => {
  const original = { findOne: AppSetting.findOne, findOneAndUpdate: AppSetting.findOneAndUpdate, findById: User.findById };
  let savedFilter, savedUpdate;
  AppSetting.findOneAndUpdate = (filter, update) => {
    savedFilter = filter;
    savedUpdate = update;
    return { lean: async () => ({ supportPhone: update.$set.supportPhone, supportEmail: update.$set.supportEmail }) };
  };
  AppSetting.findOne = () => ({ lean: async () => ({ supportPhone: '9876543210', supportEmail: 'help@example.com' }) });
  User.findById = async () => ({ _id: adminId, role: 'admin', sessionVersion: 0, accountStatus: 'active' });
  await withServer(async (base) => {
    const response = await fetch(`${base}/api/admin/support-contact`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '+919876543210', email: 'help@example.com' }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { phone: '+919876543210', email: 'help@example.com' });
    assert.equal(savedFilter.key, 'support_contact');
    assert.equal(savedUpdate.$set.supportPhone, '+919876543210');

    User.findById = async () => ({ _id: retailerId, role: 'retailer', sessionVersion: 0, accountStatus: 'active', approvalStatus: 'approved' });
    const forbidden = await fetch(`${base}/api/admin/support-contact`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${retailerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '9876543210', email: '' }),
    });
    assert.equal(forbidden.status, 403);
  });
  AppSetting.findOne = original.findOne;
  AppSetting.findOneAndUpdate = original.findOneAndUpdate;
  User.findById = original.findById;
});

test('admin deletion request accept scrubs personal data and rejects non-admin callers', async () => {
  const original = {
    findById: User.findById,
    findOne: User.findOne,
    deleteOne: User.deleteOne,
    orderUpdateMany: Order.updateMany,
    otpDeleteMany: OtpChallenge.deleteMany,
    scratchDeleteMany: ScratchCoupon.deleteMany,
  };
  const orderUpdates = [];
  const otpDeletes = [];
  const scratchDeletes = [];
  let userDeletion;
  const phone = '+919835638346';
  User.findById = async () => ({ _id: adminId, role: 'admin', sessionVersion: 0, accountStatus: 'active' });
  User.findOne = async (filter) => {
    assert.equal(String(filter._id), String(retailerId));
    assert.deepEqual(filter['deletionRequest.status'].$in, ['pending', 'processing']);
    return { _id: retailerId, role: 'retailer', phone, avatarUrl: '', deletionRequest: { status: 'pending', requestedAt: new Date() } };
  };
  User.deleteOne = async (filter) => { userDeletion = filter; return { deletedCount: 1 }; };
  Order.updateMany = async (...args) => { orderUpdates.push(args); return { modifiedCount: 1 }; };
  OtpChallenge.deleteMany = async (filter) => { otpDeletes.push(filter); return { deletedCount: 1 }; };
  ScratchCoupon.deleteMany = async (filter) => { scratchDeletes.push(filter); return { deletedCount: 1 }; };

  await withServer(async (base) => {
    const forbidden = await fetch(`${base}/api/admin/deletion-requests/${retailerId}/accept`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token({ _id: retailerId, role: 'retailer', sessionVersion: 0 })}` },
    });
    assert.equal(forbidden.status, 401);

    const response = await fetch(`${base}/api/admin/deletion-requests/${retailerId}/accept`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.ok, true);
    assert.match(body.message, /permanently deleted/i);
    assert.equal(String(userDeletion._id), String(retailerId));
    assert.deepEqual(otpDeletes, [{ destination: phone }]);
    assert.deepEqual(scratchDeletes, [{ retailer: retailerId }]);
    assert.equal(String(orderUpdates[0][0].retailer), String(retailerId));
    assert.equal(orderUpdates[0][1].$set.retailer, null);
    assert.equal(orderUpdates[0][1].$set['returnRequest.upiId'], '');
    assert.equal(String(orderUpdates[1][0].deliveryAgent), String(retailerId));
    assert.equal(orderUpdates[1][1].$set.deliveryAgent, null);
  });

  User.findById = original.findById;
  User.findOne = original.findOne;
  User.deleteOne = original.deleteOne;
  Order.updateMany = original.orderUpdateMany;
  OtpChallenge.deleteMany = original.otpDeleteMany;
  ScratchCoupon.deleteMany = original.scratchDeleteMany;
});

test('admin deletion request reject clears the stored request', async () => {
  const original = { findById: User.findById, findOneAndUpdate: User.findOneAndUpdate };
  let updateFilter, updateBody;
  User.findById = async () => ({ _id: adminId, role: 'admin', sessionVersion: 0, accountStatus: 'active' });
  User.findOneAndUpdate = async (filter, body) => {
    updateFilter = filter;
    updateBody = body;
    return { _id: retailerId, role: 'retailer', deletionRequest: null, name: 'R', phone: 'p', sessionVersion: 0 };
  };
  await withServer(async (base) => {
    const response = await fetch(`${base}/api/admin/deletion-requests/${retailerId}/reject`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(response.status, 200);
    assert.equal(String(updateFilter._id), String(retailerId));
    assert.deepEqual(updateBody, { $set: { deletionRequest: null } });
    const body = await response.json();
    assert.equal(body.deletionRequest, null);
  });
  User.findById = original.findById;
  User.findOneAndUpdate = original.findOneAndUpdate;
});

test('return requests are refused for non-refundable order items', async () => {
  const original = { findById: User.findById, findOne: Order.findOne };
  User.findById = async () => ({ _id: retailerId, role: 'retailer', sessionVersion: 0, accountStatus: 'active', approvalStatus: 'approved' });
  Order.findOne = async () => ({
    _id: new mongoose.Types.ObjectId(),
    retailer: retailerId,
    status: 'delivered',
    deliveredAt: new Date(),
    returnRequest: { status: 'none' },
    items: [{ product: null, name: 'Special Mixture', quantity: 1, nonRefundable: true }],
    async save() {},
  });
  await withServer(async (base) => {
    const response = await fetch(`${base}/api/orders/order-id/return`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${retailerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'damaged pack', refundMethod: 'cash' }),
    });
    assert.equal(response.status, 403);
    assert.match((await response.json()).error, /non-refundable/i);
  });
  User.findById = original.findById;
  Order.findOne = original.findOne;
});
