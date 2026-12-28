import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { ChatHistoryService } from '../../services/chat-history.service';
import { DocumentContextService } from '../../services/document-context.service';
import { History } from './history';

describe('History page', () => {
  let chatHistory: ChatHistoryService;
  let docContext: DocumentContextService;
  let router: Router;

  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();
    await TestBed.configureTestingModule({
      imports: [History],
      providers: [provideRouter([])],
    }).compileComponents();

    chatHistory = TestBed.inject(ChatHistoryService);
    docContext = TestBed.inject(DocumentContextService);
    router = TestBed.inject(Router);
  });

  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it('should search, reopen, delete one, and clear all conversations', () => {
    const c1 = chatHistory.createConversation('resume.pdf', 'Skills question');
    chatHistory.saveExchange(
      c1.id,
      { id: 1, role: 'user', content: 'Skills question', timestamp: '2026-12-25T10:00:00.000Z' },
      { id: 2, role: 'assistant', content: 'Java and Angular', timestamp: '2026-12-25T10:00:02.000Z' }
    );
    const c2 = chatHistory.createConversation('sample.pdf', 'Marks question');
    chatHistory.saveExchange(
      c2.id,
      { id: 1, role: 'user', content: 'Marks question', timestamp: '2026-12-25T11:00:00.000Z' },
      { id: 2, role: 'assistant', content: '100 marks', timestamp: '2026-12-25T11:00:02.000Z' }
    );

    const fixture = TestBed.createComponent(History);
    fixture.detectChanges();
    const comp = fixture.componentInstance as unknown as {
      searchQuery: { set(v: string): void };
      filteredConversations(): unknown[];
      reopenConversation(c: typeof c1): void;
      confirmDelete(c: typeof c2): void;
      executeDelete(): void;
      openClearAllConfirm(): void;
      executeClearAll(): void;
    };

    comp.searchQuery.set('Angular');
    expect(comp.filteredConversations().length).toBe(1);
    comp.searchQuery.set('');

    const navSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    comp.reopenConversation(c1);
    expect(chatHistory.activeConversationId()).toBe(c1.id);
    expect(docContext.selectedDocument()).toBe('resume.pdf');
    expect(navSpy).toHaveBeenCalledWith(['/assistant']);

    comp.confirmDelete(c2);
    comp.executeDelete();
    expect(chatHistory.totalConversations()).toBe(1);

    comp.openClearAllConfirm();
    comp.executeClearAll();
    expect(chatHistory.totalConversations()).toBe(0);
  });
});
