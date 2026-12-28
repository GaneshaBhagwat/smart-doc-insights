import { TestBed } from '@angular/core/testing';
import {
  CHAT_HISTORY_STORAGE_KEY,
  ChatHistoryService,
} from './chat-history.service';

describe('ChatHistoryService', () => {
  let service: ChatHistoryService;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    TestBed.configureTestingModule({});
    service = TestBed.inject(ChatHistoryService);
  });

  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it('should create a conversation, save exchanges, and persist to localStorage', () => {
    const conv = service.createConversation('resume.pdf', 'What are my skills?');
    expect(conv.documentSource).toBe('resume.pdf');
    expect(service.activeConversationId()).toBe(conv.id);

    service.saveExchange(
      conv.id,
      { id: 1, role: 'user', content: 'What are my skills?', timestamp: '2026-12-25T10:00:00.000Z' },
      {
        id: 2,
        role: 'assistant',
        content: 'Java, Python, Angular',
        timestamp: '2026-12-25T10:00:02.000Z',
        sourcePages: [1],
        sourceFiles: ['resume.pdf'],
        sources: [{ page: 1, source: 'resume.pdf', text: 'Skills: Java, Python' }],
      }
    );

    const savedRaw = localStorage.getItem(CHAT_HISTORY_STORAGE_KEY);
    expect(savedRaw).toBeTruthy();
    const loaded = service.getConversationById(conv.id);
    expect(loaded?.messages.length).toBe(2);
    expect(loaded?.messages[1].sourcePages).toEqual([1]);
  });

  it('should not save error messages or duplicate message IDs', () => {
    const conv = service.createConversation(null, 'Test question');
    service.saveMessage(conv.id, {
      id: 1,
      role: 'user',
      content: 'Test question',
      timestamp: '2026-12-25T10:00:00.000Z',
    });
    service.saveMessage(conv.id, {
      id: 1,
      role: 'user',
      content: 'Duplicate',
      timestamp: '2026-12-25T10:00:00.000Z',
    });
    service.saveMessage(conv.id, {
      id: 2,
      role: 'assistant',
      content: 'Ollama error',
      timestamp: '2026-12-25T10:00:01.000Z',
      isError: true,
    });

    const loaded = service.getConversationById(conv.id);
    expect(loaded?.messages.length).toBe(1);
    expect(loaded?.messages[0].content).toBe('Test question');
  });

  it('should safely recover from corrupted localStorage data', () => {
    localStorage.setItem(CHAT_HISTORY_STORAGE_KEY, '{not-valid-json');
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({});
    const fresh = TestBed.inject(ChatHistoryService);
    expect(fresh.conversations()).toEqual([]);
  });

  it('should delete an individual conversation and clear all history', () => {
    const c1 = service.createConversation('a.pdf', 'First question');
    const c2 = service.createConversation('b.pdf', 'Second question');
    expect(service.totalConversations()).toBe(2);

    service.deleteConversation(c2.id);
    expect(service.totalConversations()).toBe(1);
    expect(service.getConversationById(c2.id)).toBeNull();
    expect(service.activeConversationId()).toBeNull();

    service.clearAllHistory();
    expect(service.totalConversations()).toBe(0);
    expect(localStorage.getItem(CHAT_HISTORY_STORAGE_KEY)).toBe('[]');
    expect(service.getConversationById(c1.id)).toBeNull();
  });
});
