import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { OAuth2Client } from 'google-auth-library';
import { User, Organization } from '../models/schema.js';
import { GitHubService } from '../services/githubService.js';

// Get secrets from environment or use defaults for development
const JWT_SECRET = process.env.JWT_SECRET || 'fallback_development_jwt_secret_123!';
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || process.env.VITE_GOOGLE_CLIENT_ID || 'your-google-client-id.apps.googleusercontent.com';

const googleClient = new OAuth2Client(GOOGLE_CLIENT_ID);

export class AuthController {
  
  /**
   * Initialize a default admin user if the database is empty
   * This matches the default credentials from the prompt
   */
  static async seedDefaultUser() {
    try {
      const adminExists = await User.findOne({ email: 'admin@sssagent.com' });
      if (!adminExists) {
        const org = await Organization.findOneAndUpdate(
          { slug: 'sss-default' },
          { name: 'SSS Reliability Engine', slug: 'sss-default' },
          { upsert: true, new: true }
        );

        // create admin@sssagent.com with password 'admin'
        const salt = await bcrypt.genSalt(10);
        const passwordHash = await bcrypt.hash('admin', salt);
        
        await User.create({
          name: 'System Admin',
          email: 'admin@sssagent.com',
          passwordHash,
          role: 'admin',
          organizationId: org._id
        });
        console.log('[Auth] Default admin user created (admin@sssagent.com / admin)');
      }
    } catch (err) {
      console.error('[Auth] Error seeding default user:', err);
    }
  }

  /**
   * POST /api/auth/register
   * Standard Email / Password registration
   */
  static async register(req, res) {
    try {
      const { name, email, password } = req.body;
      if (!name || !email || !password) {
        return res.status(400).json({ error: 'Name, email, and password are required' });
      }

      const existingUser = await User.findOne({ email: email.toLowerCase().trim() });
      if (existingUser) {
        return res.status(400).json({ error: 'User with this email already exists' });
      }

      // Ensure a default organization exists
      const org = await Organization.findOne({ slug: 'sss-default' }) || 
                  await Organization.create({ name: 'SSS Reliability Engine', slug: 'sss-default' });

      const salt = await bcrypt.genSalt(10);
      const passwordHash = await bcrypt.hash(password, salt);

      const user = await User.create({
        name: name.trim(),
        email: email.toLowerCase().trim(),
        passwordHash,
        role: 'member', // default role
        organizationId: org._id
      });

      const token = jwt.sign({ userId: user._id, role: user.role }, JWT_SECRET, { expiresIn: '30d' });

      res.status(201).json({
        token,
        user: {
          id: user._id.toString(),
          name: user.name,
          email: user.email,
          role: user.role
        }
      });
    } catch (error) {
      console.error('[Auth] Registration error:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  }

  /**
   * POST /api/auth/login
   * Standard Email / Password login
   */
  static async login(req, res) {
    try {
      const { email, password } = req.body;
      if (!email || !password) {
        return res.status(400).json({ error: 'Email and password are required' });
      }

      const user = await User.findOne({ email: email.toLowerCase().trim() });
      if (!user) {
        return res.status(401).json({ error: 'Invalid credentials' });
      }

      const isMatch = await bcrypt.compare(password, user.passwordHash);
      if (!isMatch) {
        return res.status(401).json({ error: 'Invalid credentials' });
      }

      const token = jwt.sign({ userId: user._id, role: user.role }, JWT_SECRET, { expiresIn: '30d' });

      res.json({
        token,
        user: {
          id: user._id.toString(),
          name: user.name,
          email: user.email,
          role: user.role
        }
      });
    } catch (error) {
      console.error('[Auth] Login error:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  }

  /**
   * POST /api/auth/google
   * Authenticate via Google OAuth credential token
   */
  static async googleLogin(req, res) {
    try {
      const { credential } = req.body;
      if (!credential) {
        return res.status(400).json({ error: 'Google credential token is required' });
      }

      let email, name, googleSub, emailVerified = false;
      
      try {
        // Try to verify as ID token first
        const ticket = await googleClient.verifyIdToken({
          idToken: credential,
          audience: GOOGLE_CLIENT_ID
        });
        const payload = ticket.getPayload();
        email = payload.email;
        name = payload.name;
        googleSub = payload.sub ? String(payload.sub) : null;
        emailVerified = payload.email_verified === true;
      } catch (err) {
        // Fallback: it might be an access token from useGoogleLogin implicit flow
        const response = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
          headers: { Authorization: `Bearer ${credential}` }
        });
        if (!response.ok) throw new Error('Invalid Google credential');
        const payload = await response.json();
        email = payload.email;
        name = payload.name;
        googleSub = payload.sub ? String(payload.sub) : null;
        emailVerified = payload.email_verified === true;
      }
      
      if (!email) {
        return res.status(401).json({ error: 'Invalid Google token' });
      }
      
      const normEmail = email.toLowerCase().trim();
      // 1. Primary lookup by immutable Google subject ID (`sub`)
      let user = googleSub
        ? await User.findOne({ googleSubjectId: googleSub, isArchived: { $ne: true } })
        : null;

      // 2. Secondary lookup only if email is cryptographically verified by Google
      if (!user && emailVerified) {
        user = await User.findOne({ email: normEmail, isArchived: { $ne: true } });
        if (user && googleSub && !user.googleSubjectId) {
          user.googleSubjectId = googleSub;
          await user.save();
        }
      }
      
      if (!user) {
        // Create an organization if needed, or get default
        const org = await Organization.findOne({ slug: 'sss-default' }) || 
                    await Organization.create({ name: 'SSS Default', slug: 'sss-default' });
                    
        // We create a random password for OAuth-only users so they can't login via normal password unless they reset it
        const salt = await bcrypt.genSalt(10);
        const randomPassword = Math.random().toString(36).slice(-10) + Math.random().toString(36).slice(-10);
        const passwordHash = await bcrypt.hash(randomPassword, salt);
        
        user = await User.create({
          name: name || normEmail.split('@')[0],
          email: normEmail,
          googleSubjectId: googleSub || null,
          passwordHash,
          role: 'member',
          organizationId: org._id,
          isArchived: false,
        });
      }

      // Generate app JWT
      const token = jwt.sign({ userId: user._id, role: user.role }, JWT_SECRET, { expiresIn: '30d' });

      res.json({
        token,
        user: {
          id: user._id.toString(),
          name: user.name,
          email: user.email,
          role: user.role
        }
      });
    } catch (error) {
      console.error('[Auth] Google login error:', error);
      res.status(401).json({ error: 'Google authentication failed' });
    }
  }

  /**
   * Handle Login / Registration via GitHub OAuth Code
   */
  static async githubLogin(req, res) {
    try {
      const { code } = req.body || {};
      if (!code) {
        return res.status(400).json({ error: 'GitHub authorization code is required' });
      }

      const token = await GitHubService.exchangeOAuthCode(code);
      const validation = await GitHubService.validateToken(token);

      if (!validation.valid || !validation.user) {
        return res.status(401).json({ error: validation.error || 'Failed to authenticate with GitHub' });
      }

      const ghUser = validation.user;
      const ghUserId = ghUser.id !== undefined && ghUser.id !== null ? String(ghUser.id) : null;
      const email = (ghUser.email || `${ghUser.username}@users.noreply.github.com`).toLowerCase().trim();
      const isNoreplyEmail = email.endsWith('@users.noreply.github.com');
      const name = ghUser.name || ghUser.username;

      // 1. Primary lookup by immutable GitHub numeric user ID (never merge solely by mutable username)
      let user = ghUserId
        ? await User.findOne({ githubUserId: ghUserId, isArchived: { $ne: true } })
        : null;

      // 2. Secondary lookup only by verified real email (not noreply)
      if (!user && !isNoreplyEmail) {
        user = await User.findOne({ email, isArchived: { $ne: true } });
        if (user && ghUserId && !user.githubUserId) {
          user.githubUserId = ghUserId;
        }
      }

      if (!user) {
        const org = (await Organization.findOne({ slug: 'sss-default' })) ||
                    (await Organization.create({ name: 'SSS Default', slug: 'sss-default' }));

        const salt = await bcrypt.genSalt(10);
        const randomPassword = Math.random().toString(36).slice(-10) + Math.random().toString(36).slice(-10);
        const passwordHash = await bcrypt.hash(randomPassword, salt);

        user = await User.create({
          name,
          email,
          passwordHash,
          role: 'member',
          organizationId: org._id,
          githubToken: token,
          githubUserId: ghUserId,
          githubUsername: ghUser.username,
          githubAvatar: ghUser.avatarUrl,
          githubConnectedAt: new Date(),
          isArchived: false,
        });
      } else {
        user.githubToken = token;
        if (ghUserId && !user.githubUserId) user.githubUserId = ghUserId;
        user.githubUsername = ghUser.username;
        user.githubAvatar = ghUser.avatarUrl;
        user.githubConnectedAt = new Date();
        await user.save();
      }

      // Generate app session JWT (aligned to 30d matching email/Google auth)
      const appToken = jwt.sign({ userId: user._id, role: user.role }, JWT_SECRET, { expiresIn: '30d' });

      return res.json({
        token: appToken,
        user: {
          id: user._id.toString(),
          name: user.name,
          email: user.email,
          role: user.role,
          githubUsername: user.githubUsername,
          githubAvatar: user.githubAvatar,
        },
      });
    } catch (err) {
      console.error('[AuthController.githubLogin]', err);
      return res.status(500).json({ error: err.message || 'GitHub login failed' });
    }
  }
}
