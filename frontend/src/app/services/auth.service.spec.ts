import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { API_ENDPOINTS } from '../core/config/api.config';
import { authInterceptor } from '../core/interceptors/auth.interceptor';
import { AuthService } from './auth.service';
import { DocumentsService } from './documents.service';

describe('AuthService & authInterceptor', () => {
  let auth: AuthService;
  let docs: DocumentsService;
  let httpMock: HttpTestingController;
  let router: Router;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    auth = TestBed.inject(AuthService);
    docs = TestBed.inject(DocumentsService);
    httpMock = TestBed.inject(HttpTestingController);
    router = TestBed.inject(Router);
  });

  afterEach(() => {
    httpMock.verify();
    localStorage.clear();
    sessionStorage.clear();
  });

  it('should NOT redirect on wrong password (401 from /auth/login)', () => {
    const navSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    let errMsg = '';
    auth.login('user@example.com', 'wrong').subscribe({
      error: (err) => (errMsg = auth.getErrorMessage(err)),
    });

    const req = httpMock.expectOne(API_ENDPOINTS.auth.login);
    req.flush({ detail: 'Invalid email or password.' }, { status: 401, statusText: 'Unauthorized' });

    expect(errMsg).toBe('Invalid email or password.');
    expect(navSpy).not.toHaveBeenCalled();
  });

  it('should attach Bearer token and redirect to /login on 401 from protected endpoint', () => {
    const navSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    auth.login('user@example.com', 'GoodPass1!').subscribe();
    httpMock.expectOne(API_ENDPOINTS.auth.login).flush({
      access_token: 'jwt-token-123',
      token_type: 'bearer',
      user: { id: 1, name: 'Test', email: 'user@example.com', created_at: '2026-12-28T00:00:00Z' },
    });

    docs.listDocuments().subscribe({ error: () => undefined });
    const req = httpMock.expectOne(API_ENDPOINTS.documents);
    expect(req.request.headers.get('Authorization')).toBe('Bearer jwt-token-123');
    req.flush({ detail: 'Session expired' }, { status: 401, statusText: 'Unauthorized' });

    expect(auth.isAuthenticated()).toBe(false);
    expect(navSpy).toHaveBeenCalledWith(['/login']);
  });
});
