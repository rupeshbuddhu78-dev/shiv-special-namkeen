import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { app } from '../src/app.js';
import { User, Order, OtpChallenge } from '../src/models.js';
import { token } from '../src/auth.js';

test('admin retailer deletion removes profile and OTP data, and anonymizes order references', async () => {
  const retailerId = new mongoose.Types.ObjectId();
  const adminId = new mongoose.Types.ObjectId();
  const phone = '+919876543210';
  const retailer = { _id: retailerId, phone, avatarUrl: '' };
  const original = {
    findById: User.findById,
    findOne: User.findOne,
    deleteOne: User.deleteOne,
    orderUpdateMany: Order.updateMany,
    otpDeleteMany: OtpChallenge.deleteMany,
  };
  const orderUpdates = [];
  const otpDeletes = [];
  let userDeletion;
  User.findById = async () => ({ _id: adminId, role: 'admin', sessionVersion: 0, accountStatus: 'active' });
  User.findOne = async (filter) => {
    assert.equal(String(filter._id), String(retailerId));
    assert.equal(filter.role, 'retailer');
    return retailer;
  };
  User.deleteOne = async (filter) => {
    userDeletion = filter;
    return { deletedCount: 1 };
  };
  Order.updateMany = async (...args) => { orderUpdates.push(args); return { modifiedCount: 1 }; };
  OtpChallenge.deleteMany = async (filter) => { otpDeletes.push(filter); return { deletedCount: 2 }; };

  const server = app.listen(0);
  try {
    await new Promise((resolve) => server.once('listening', resolve));
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/admin/retailers/${retailerId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token({ _id: adminId, role: 'admin', sessionVersion: 0 })}` },
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.ok, true);
    assert.match(body.message, /permanently deleted/i);
    assert.equal(String(userDeletion._id), String(retailerId));
    assert.equal(userDeletion.role, 'retailer');
    assert.deepEqual(otpDeletes, [{ destination: phone }]);
    assert.equal(orderUpdates.length, 2);
    assert.equal(String(orderUpdates[0][0].retailer), String(retailerId));
    assert.equal(orderUpdates[0][1].$set.retailer, null);
    assert.equal(orderUpdates[0][1].$set['returnRequest.upiId'], '');
    assert.ok(orderUpdates[0][1].$unset['returnRequest.reason']);
    assert.equal(String(orderUpdates[1][0]['statusHistory.changedBy']), String(retailerId));
    assert.equal(orderUpdates[1][1].$set['statusHistory.$[event].changedBy'], null);
  } finally {
    server.close();
    User.findById = original.findById;
    User.findOne = original.findOne;
    User.deleteOne = original.deleteOne;
    Order.updateMany = original.orderUpdateMany;
    OtpChallenge.deleteMany = original.otpDeleteMany;
  }
});
