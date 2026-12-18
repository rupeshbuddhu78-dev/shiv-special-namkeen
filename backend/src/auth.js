import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { config } from './config.js';
import { User } from './models.js';

export const hash = (password) => bcrypt.hash(password, 12);
export const compare = (password, passwordHash) => bcrypt.compare(password, passwordHash);

// Sessions intentionally have no time-based JWT expiry. The persisted sessionVersion
// is the revocation control: logout, password reset, suspension and deletion all
// invalidate the token server-side while the Flutter app keeps it locally.
export const token = (user) => jwt.sign(
  { sub: user._id.toString(), role: user.role, sessionVersion: user.sessionVersion || 0 },
  config.jwtSecret,
);

export async function auth(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    const payload = jwt.verify(header.replace(/^Bearer\s+/i, '').trim(), config.jwtSecret);
    const user = await User.findById(payload.sub);
    if (!user || user.sessionVersion !== (payload.sessionVersion || 0) || user.role !== payload.role) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    if ((user.accountStatus || 'active') !== 'active') {
      return res.status(403).json({ error: 'This account is suspended or deleted', code: 'ACCOUNT_INACTIVE' });
    }
    const allowedBeforeApproval = ['/api/users/me', '/api/auth/logout', '/api/users/deletion-request'];
    if (
      ['retailer', 'delivery'].includes(user.role)
      && (user.approvalStatus || 'approved') !== 'approved'
      && !allowedBeforeApproval.includes(req.path)
    ) {
      return res.status(403).json({
        error: 'Your account is awaiting admin approval',
        approvalStatus: user.approvalStatus || 'pending',
        code: 'ACCOUNT_PENDING',
      });
    }
    req.user = { sub: user._id.toString(), role: user.role };
    req.account = user;
    return next();
  } catch {
    return res.status(401).json({ error: 'Authentication required' });
  }
}

export const allow = (...roles) => (req, res, next) => roles.includes(req.user.role)
  ? next()
  : res.status(403).json({ error: 'Forbidden for this role' });
