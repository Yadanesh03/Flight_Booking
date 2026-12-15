import type { SessionAuth } from '../../platform/middleware/session.js';
import { signAccessToken, verifyAccessToken } from './accessToken.js';
import { sessionService } from './session.service.js';

/** What the platform session middleware needs from auth: JWT verify/issue and session lookup. */
export const sessionAuth: SessionAuth = {
  verifyAccessToken: (token) => verifyAccessToken(token),
  resolveSession: (sid) => sessionService.resolve(sid),
  issueAccessToken: (session) => signAccessToken(session)
};
