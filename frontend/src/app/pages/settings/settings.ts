import { Component, OnInit, inject, signal } from '@angular/core';
import { finalize } from 'rxjs';
import { ChatHistoryService } from '../../services/chat-history.service';
import { SettingsService, SystemHealthResponse } from '../../services/settings.service';

@Component({
  selector: 'app-settings',
  imports: [],
  templateUrl: './settings.html',
  styleUrl: './settings.css',
})
export class Settings implements OnInit {
  private readonly settingsService = inject(SettingsService);
  private readonly chatHistory = inject(ChatHistoryService);

  protected readonly apiBaseUrl = this.settingsService.apiBaseUrl;
  protected readonly health = signal<SystemHealthResponse | null>(null);
  protected readonly isChecking = signal(false);
  protected readonly connectionError = signal<string | null>(null);
  protected readonly lastCheckedAt = signal<string | null>(null);

  protected readonly totalConversations = this.chatHistory.totalConversations;
  protected readonly totalMessages = this.chatHistory.totalMessages;
  protected readonly confirmClearOpen = signal(false);
  protected readonly historyNotice = signal<string | null>(null);

  ngOnInit(): void {
    this.checkConnections();
  }

  protected checkConnections(): void {
    if (this.isChecking()) {
      return;
    }
    this.isChecking.set(true);
    this.connectionError.set(null);

    this.settingsService
      .getHealth()
      .pipe(finalize(() => this.isChecking.set(false)))
      .subscribe({
        next: (res) => {
          this.health.set(res);
          this.lastCheckedAt.set(
            new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
          );
        },
        error: (err: unknown) => {
          this.health.set(null);
          this.connectionError.set(this.settingsService.getErrorMessage(err));
          this.lastCheckedAt.set(
            new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
          );
        },
      });
  }

  protected openClearConfirm(): void {
    if (this.totalConversations() === 0) {
      return;
    }
    this.historyNotice.set(null);
    this.confirmClearOpen.set(true);
  }

  protected cancelClearConfirm(): void {
    this.confirmClearOpen.set(false);
  }

  protected executeClearHistory(): void {
    this.chatHistory.clearAllHistory();
    this.confirmClearOpen.set(false);
    this.historyNotice.set('All saved chat history has been cleared.');
  }

  protected dismissHistoryNotice(): void {
    this.historyNotice.set(null);
  }
}
