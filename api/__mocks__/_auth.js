let mockUser = null;

function __setMockUser(user) {
  mockUser = user;
}

function getUser() {
  return mockUser;
}

function requireAuth(req, res) {
  if (!mockUser) {
    res.status(401).json({ error: 'No autorizado' });
    return null;
  }
  return { ...mockUser, exp: Math.floor(Date.now() / 1000) + 86400 * 90 };
}

function signToken(payload) {
  return 'mock-token-' + payload.id;
}

function setCookie(res, token) {
  res.setHeader('Set-Cookie', 'auth=' + token + '; HttpOnly; Path=/; SameSite=Lax; Max-Age=259200');
}

function clearCookie(res) {
  res.setHeader('Set-Cookie', 'auth=; HttpOnly; Path=/; Max-Age=0');
}

function getUserFromBearer(_req) {
  return mockUser ? { ...mockUser, exp: Math.floor(Date.now() / 1000) + 86400 * 90 } : null;
}

function openSession(res, user) {
  const token = signToken(user);
  setCookie(res, token);
  return { token, expiresAt: new Date(Date.now() + 90 * 86400000).toISOString() };
}

const telegramToken = signToken;

module.exports = { getUser, requireAuth, signToken, setCookie, clearCookie, getUserFromBearer, openSession, telegramToken, __setMockUser };
