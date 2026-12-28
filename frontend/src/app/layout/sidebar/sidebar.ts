import { Component, input, output } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';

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
  readonly isOpen = input<boolean>(false);
  readonly closeSidebar = output<void>();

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
}
