export const API_BASE_URL = 'http://127.0.0.1:8000';

export const API_ENDPOINTS = {
  upload: `${API_BASE_URL}/upload`,
  ask: `${API_BASE_URL}/ask`,
  documents: `${API_BASE_URL}/documents`,
  health: `${API_BASE_URL}/health`,
  auth: {
    register: `${API_BASE_URL}/auth/register`,
    login: `${API_BASE_URL}/auth/login`,
    me: `${API_BASE_URL}/auth/me`,
    logout: `${API_BASE_URL}/auth/logout`,
  },
} as const;
