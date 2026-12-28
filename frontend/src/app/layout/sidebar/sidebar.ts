import { Component, inject, input, output } from '@angular/core';
import { Router, RouterLink, RouterLinkActive } from '@angular/router';
import { AuthService } from '../../services/auth.service';

interface NavItem {
  label: string;
  route: string;
  icon: 'dashboard' | 'documents' | 'assistant' | 'history' | 'settings';
}

@Component({
  selector: 'app-sidebar',
  imports: [RouterLink, RouterLinkActive],
  templateUrl: './sidebar.html',
  styleUrl: './sidebar.css',
})
export class Sidebar {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  readonly isOpen = input<boolean>(false);
  readonly closeSidebar = output<void>();

  protected readonly currentUser = this.auth.currentUser;
  protected readonly isAuthenticated = this.auth.isAuthenticated;

  protected readonly navItems: NavItem[] = [
    { label: 'Dashboard', route: '/dashboard', icon: 'dashboard' },
    { label: 'My Documents', route: '/documents', icon: 'documents' },
    { label: 'AI Assistant', route: '/assistant', icon: 'assistant' },
    { label: 'Chat History', route: '/history', icon: 'history' },
    { label: 'Settings', route: '/settings', icon: 'settings' },
  ];

  protected onNavigate(): void {
    this.closeSidebar.emit();
  }

  protected logout(): void {
    this.auth.logout();
    this.closeSidebar.emit();
    void this.router.navigate(['/login']);
  }
}
