import mongoose from 'mongoose';

const adminSignupLockSchema = new mongoose.Schema(
  {
    _id: {
      type: String,
      required: true,
    },
    usedAt: {
      type: Date,
      required: true,
    },
  },
  {
    collection: 'admin_signup_locks',
    versionKey: false,
  },
);

const AdminSignupLock = mongoose.model(
  'AdminSignupLock',
  adminSignupLockSchema,
);

export default AdminSignupLock;
