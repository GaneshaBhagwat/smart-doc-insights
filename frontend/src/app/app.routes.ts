import { Routes } from '@angular/router';
import { Assistant } from './pages/assistant/assistant';
import { Dashboard } from './pages/dashboard/dashboard';
import { Documents } from './pages/documents/documents';
import { History } from './pages/history/history';
import { Settings } from './pages/settings/settings';
import { Upload } from './pages/upload/upload';

export const routes: Routes = [
  { path: '', redirectTo: 'dashboard', pathMatch: 'full' },
  { path: 'dashboard', component: Dashboard, title: 'Dashboard · Smart Doc Insights' },
  { path: 'upload', component: Upload, title: 'Upload PDF · Smart Doc Insights' },
  { path: 'assistant', component: Assistant, title: 'AI Assistant · Smart Doc Insights' },
  { path: 'documents', component: Documents, title: 'My Documents · Smart Doc Insights' },
  { path: 'history', component: History, title: 'Chat History · Smart Doc Insights' },
  { path: 'settings', component: Settings, title: 'Settings · Smart Doc Insights' },
  { path: '**', redirectTo: 'dashboard' },
];
