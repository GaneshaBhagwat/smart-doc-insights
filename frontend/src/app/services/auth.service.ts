import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Observable, tap } from 'rxjs';
import { API_BASE_URL, API_ENDPOINTS } from '../core/config/api.config';

const TOKEN_STORAGE_KEY = 'smart_doc_insights_auth_token';
const USER_STORAGE_KEY = 'smart_doc_insights_auth_user';

export interface AuthUser {
  id: number;
  name: string;
  email: string;
  created_at: string;
}

export interface AuthResponse {
  access_token: string;
  token_type: string;
  user: AuthUser;
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);

  readonly token = signal<string | null>(this.readStorage(TOKEN_STORAGE_KEY));
  readonly currentUser = signal<AuthUser | null>(this.readStoredUser());
  readonly isAuthenticated = computed(() => Boolean(this.token() && this.currentUser()));

  register(name: string, email: string, password: string): Observable<AuthResponse> {
    return this.http
      .post<AuthResponse>(API_ENDPOINTS.auth.register, { name, email, password })
      .pipe(tap((res) => this.saveSession(res)));
  }

  login(email: string, password: string): Observable<AuthResponse> {
    return this.http
      .post<AuthResponse>(API_ENDPOINTS.auth.login, { email, password })
      .pipe(tap((res) => this.saveSession(res)));
  }

  logout(): void {
    this.token.set(null);
    this.currentUser.set(null);
    this.removeStorage(TOKEN_STORAGE_KEY);
    this.removeStorage(USER_STORAGE_KEY);
  }

  getErrorMessage(error: unknown): string {
    if (error instanceof HttpErrorResponse) {
      if (error.status === 0) {
        return `Unable to reach the backend at ${API_BASE_URL}.`;
      }
      const body = error.error;
      if (body && typeof body === 'object' && 'detail' in body) {
        const detail = (body as { detail?: unknown }).detail;
        if (typeof detail === 'string' && detail.trim()) {
          return detail;
        }
      }
      return `Authentication failed (HTTP ${error.status}).`;
    }
    if (error instanceof Error && error.message.trim()) {
      return error.message;
    }
    return 'An unexpected authentication error occurred.';
  }

  private saveSession(res: AuthResponse): void {
    this.token.set(res.access_token);
    this.currentUser.set(res.user);
    this.writeStorage(TOKEN_STORAGE_KEY, res.access_token);
    this.writeStorage(USER_STORAGE_KEY, JSON.stringify(res.user));
  }

  private readStoredUser(): AuthUser | null {
    const raw = this.readStorage(USER_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    try {
      const parsed = JSON.parse(raw) as Partial<AuthUser>;
      if (typeof parsed.id === 'number' && typeof parsed.email === 'string' && typeof parsed.name === 'string') {
        return parsed as AuthUser;
      }
      return null;
    } catch {
      return null;
    }
  }

  private readStorage(key: string): string | null {
    try {
      return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
    } catch {
      return null;
    }
  }

  private writeStorage(key: string, value: string): void {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(key, value);
      }
    } catch {
      // Ignore storage errors
    }
  }

  private removeStorage(key: string): void {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(key);
      }
    } catch {
      // Ignore storage errors
    }
  }
}
