import jwt from 'jsonwebtoken';
import { User } from '../models/schema.js';

const JWT_SECRET = process.env.JWT_SECRET || 'fallback_development_jwt_secret_123!';
let lastExpiredWarnAt = 0;

export const authMiddleware = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    let token = null;

    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.split(' ')[1];
    } else if (req.query && req.query.token) {
      token = req.query.token;
    }

    if (!token) {
      return res.status(401).json({ error: 'UNAUTHORIZED_SESSION', message: 'Missing authentication session. Please sign in.', isSessionError: true });
    }

    const decoded = jwt.verify(token, JWT_SECRET);
    
    // We can fetch the user to be sure they exist and get their organizationId
    const user = await User.findById(decoded.userId).lean();
    if (!user) {
      return res.status(401).json({ error: 'USER_NOT_FOUND', message: 'Session user no longer exists. Please sign in again.', isSessionError: true });
    }
    if (user.isArchived) {
      return res.status(401).json({ error: 'USER_ARCHIVED', message: 'This account has been archived or merged. Please sign in again.', isSessionError: true });
    }

    req.user = {
      userId: user._id.toString(),
      role: user.role,
      organizationId: user.organizationId ? user.organizationId.toString() : null,
    };
    
    next();
  } catch (err) {
    const isExpired = err.name === 'TokenExpiredError';
    const now = Date.now();
    if (!isExpired || now - lastExpiredWarnAt > 15000) {
      if (isExpired) lastExpiredWarnAt = now;
      console.warn(`[AuthMiddleware] Session rejected (${isExpired ? 'expired' : err.message})`);
    }
    return res.status(401).json({
      error: isExpired ? 'SESSION_EXPIRED' : 'INVALID_SESSION',
      message: isExpired ? 'Your login session has expired. Please sign in again.' : 'Invalid session credentials. Please sign in again.',
      isSessionError: true,
    });
  }
};
