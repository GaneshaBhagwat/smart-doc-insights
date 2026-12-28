import { Routes } from '@angular/router';
import { authGuard } from './core/guards/auth.guard';
import { Assistant } from './pages/assistant/assistant';
import { Dashboard } from './pages/dashboard/dashboard';
import { Documents } from './pages/documents/documents';
import { History } from './pages/history/history';
import { Login } from './pages/login/login';
import { Register } from './pages/register/register';
import { Settings } from './pages/settings/settings';
import { Upload } from './pages/upload/upload';

export const routes: Routes = [
  { path: 'login', component: Login, title: 'Sign in · Smart Doc Insights' },
  { path: 'register', component: Register, title: 'Create account · Smart Doc Insights' },
  { path: '', redirectTo: 'dashboard', pathMatch: 'full' },
  { path: 'dashboard', component: Dashboard, canActivate: [authGuard], title: 'Dashboard · Smart Doc Insights' },
  { path: 'upload', component: Upload, canActivate: [authGuard], title: 'Upload PDF · Smart Doc Insights' },
  { path: 'assistant', component: Assistant, canActivate: [authGuard], title: 'AI Assistant · Smart Doc Insights' },
  { path: 'documents', component: Documents, canActivate: [authGuard], title: 'My Documents · Smart Doc Insights' },
  { path: 'history', component: History, canActivate: [authGuard], title: 'Chat History · Smart Doc Insights' },
  { path: 'settings', component: Settings, canActivate: [authGuard], title: 'Settings · Smart Doc Insights' },
  { path: '**', redirectTo: 'dashboard' },
];
