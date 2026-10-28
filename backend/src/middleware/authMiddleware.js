import jwt from 'jsonwebtoken';
import { User } from '../models/schema.js';

const JWT_SECRET = process.env.JWT_SECRET || 'fallback_development_jwt_secret_123!';

export const authMiddleware = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      // If we want to strictly require auth, we return 401. 
      // But maybe some endpoints are public? Let's just set req.user if present.
      // Wait, if it's a data breach issue, we should require authentication.
      return res.status(401).json({ error: 'Unauthorized', message: 'Missing or invalid token' });
    }

    const token = authHeader.split(' ')[1];
    const decoded = jwt.verify(token, JWT_SECRET);
    
    // We can fetch the user to be sure they exist and get their organizationId
    const user = await User.findById(decoded.userId).lean();
    if (!user) {
      return res.status(401).json({ error: 'Unauthorized', message: 'User not found' });
    }

    req.user = {
      userId: user._id.toString(),
      role: user.role,
      organizationId: user.organizationId ? user.organizationId.toString() : null,
    };
    
    next();
  } catch (err) {
    console.error('[AuthMiddleware] Error:', err.message);
    return res.status(401).json({ error: 'Unauthorized', message: 'Invalid token' });
  }
};
