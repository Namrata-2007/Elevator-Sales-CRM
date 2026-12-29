import React, { useState, useRef, useEffect } from 'react';
import { Bot, X, Send, Trash2, AlertCircle } from 'lucide-react';
import { getRoleDisplayLabel } from '../../types/crm.ts';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  isError?: boolean;
  timestamp: Date;
}

interface CrmChatbotWidgetProps {
  currentPage?: string;
  userRole?: string | null;
}

const SUGGESTED_QUESTIONS = [
  'What features does Elevator Sales CRM have?',
  'How do I create a lead & quotation?',
  'What are the different user roles?',
  'How do I schedule a site visit?',
];

const WELCOME_MESSAGE: ChatMessage = {
  id: 'welcome',
  role: 'assistant',
  content:
    "Hi! I'm your **Elevator CRM Assistant**. Ask me anything about features, user roles, or step-by-step workflows — from capturing leads to generating quotations and exports.",
  timestamp: new Date(),
};

function renderInlineFormatting(text: string): React.ReactNode[] {
  const tokens = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return tokens.map((token, idx) => {
    if (token.startsWith('**') && token.endsWith('**') && token.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-slate-900">
          {token.slice(2, -2)}
        </strong>
      );
    }
    if (token.startsWith('`') && token.endsWith('`') && token.length > 2) {
      return (
        <code
          key={idx}
          className="px-1 py-0.5 rounded bg-slate-100 text-slate-800 text-[11px] font-mono"
        >
          {token.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={idx}>{token}</React.Fragment>;
  });
}

function FormattedMessage({ content }: { content: string }) {
  const lines = content.split('\n');
  const blocks: React.ReactNode[] = [];
  let listItems: string[] = [];
  let orderedItems: string[] = [];

  const flushBulletList = (keyPrefix: string) => {
    if (listItems.length === 0) return;
    blocks.push(
      <ul key={`${keyPrefix}-ul`} className="list-disc pl-4 space-y-1 my-1">
        {listItems.map((item, idx) => (
          <li key={idx}>{renderInlineFormatting(item)}</li>
        ))}
      </ul>
    );
    listItems = [];
  };

  const flushOrderedList = (keyPrefix: string) => {
    if (orderedItems.length === 0) return;
    blocks.push(
      <ol key={`${keyPrefix}-ol`} className="list-decimal pl-4 space-y-1 my-1">
        {orderedItems.map((item, idx) => (
          <li key={idx}>{renderInlineFormatting(item)}</li>
        ))}
      </ol>
    );
    orderedItems = [];
  };

  lines.forEach((rawLine, index) => {
    const line = rawLine.trim();
    if (!line) {
      flushBulletList(`b-${index}`);
      flushOrderedList(`o-${index}`);
      return;
    }

    const bulletMatch = line.match(/^[-*•]\s+(.*)$/);
    if (bulletMatch) {
      flushOrderedList(`o-${index}`);
      listItems.push(bulletMatch[1]);
      return;
    }

    const orderedMatch = line.match(/^\d+[.)]\s+(.*)$/);
    if (orderedMatch) {
      flushBulletList(`b-${index}`);
      orderedItems.push(orderedMatch[1]);
      return;
    }

    flushBulletList(`b-${index}`);
    flushOrderedList(`o-${index}`);
    blocks.push(
      <p key={`p-${index}`} className="my-1 leading-relaxed">
        {renderInlineFormatting(line)}
      </p>
    );
  });

  flushBulletList('end-b');
  flushOrderedList('end-o');

  return <div className="space-y-0.5 text-[13px] leading-relaxed">{blocks}</div>;
}

export const CrmChatbotWidget: React.FC<CrmChatbotWidgetProps> = ({
  currentPage,
  userRole,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([WELCOME_MESSAGE]);
  const [inputValue, setInputValue] = useState('');
  const [isSending, setIsSending] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const hasUserMessages = messages.some((m) => m.role === 'user');

  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
      const timer = setTimeout(() => inputRef.current?.focus(), 180);
      return () => clearTimeout(timer);
    }
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, isSending, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  const sendMessage = async (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed || isSending) return;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: trimmed,
      timestamp: new Date(),
    };

    const historyForApi = messages
      .filter((m) => m.id !== 'welcome' && !m.isError)
      .slice(-10)
      .map((m) => ({ role: m.role, content: m.content }));

    setMessages((prev) => [...prev, userMsg]);
    setInputValue('');
    setIsSending(true);

    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: trimmed,
          history: historyForApi,
          context: {
            currentPage: currentPage || undefined,
            userRole: userRole ? getRoleDisplayLabel(userRole) : 'Guest (Not signed in)',
          },
        }),
      });

      const data = (await response.json().catch(() => ({}))) as {
        reply?: string;
        error?: string;
      };

      if (!response.ok || !data.reply) {
        setMessages((prev) => [
          ...prev,
          {
            id: `e-${Date.now()}`,
            role: 'assistant',
            content:
              data.error ||
              'Sorry, I could not respond right now. Please try again in a moment.',
            isError: true,
            timestamp: new Date(),
          },
        ]);
      } else {
        setMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: 'assistant',
            content: data.reply!,
            timestamp: new Date(),
          },
        ]);
      }
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          content:
            'Network error while reaching the assistant. Please check your connection and try again.',
          isError: true,
          timestamp: new Date(),
        },
      ]);
    } finally {
      setIsSending(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendMessage(inputValue);
  };

  const handleClearChat = () => {
    setMessages([{ ...WELCOME_MESSAGE, timestamp: new Date() }]);
    setInputValue('');
  };

  return (
    <div
      className={`fixed bottom-6 right-6 flex flex-col items-end pointer-events-none print:hidden ${
        isOpen ? 'z-[70]' : 'z-40'
      }`}
    >
      {/* Chat Popup Panel — only mounted when open so it never intercepts page clicks */}
      {isOpen && (
        <div
          role="dialog"
          aria-label="Elevator CRM Assistant"
          className="mb-3 w-80 sm:w-96 h-[500px] max-h-[calc(100vh-7rem)] rounded-2xl bg-white border border-slate-200 shadow-2xl shadow-slate-900/20 flex flex-col overflow-hidden origin-bottom-right transition-all duration-200 ease-out pointer-events-auto"
        >
        {/* Header */}
        <div className="bg-slate-900 text-white px-4 py-3 flex items-center justify-between border-b border-slate-800 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-blue-600 flex items-center justify-center shrink-0">
              <Bot className="w-4 h-4 text-white" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold tracking-tight truncate">
                Elevator CRM Assistant
              </div>
              <div className="flex items-center gap-1.5 text-[11px] text-slate-300">
                <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
                <span>Online</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={handleClearChat}
              title="Clear chat"
              aria-label="Clear chat"
              className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              title="Close assistant"
              aria-label="Close assistant"
              className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Messages Area */}
        <div className="flex-1 overflow-y-auto px-3.5 py-3 space-y-3 bg-slate-50">
          {messages.map((msg) => {
            const isUser = msg.role === 'user';
            return (
              <div
                key={msg.id}
                className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[85%] px-3.5 py-2.5 shadow-sm ${
                    isUser
                      ? 'bg-blue-600 text-white rounded-2xl rounded-br-sm text-[13px] leading-relaxed whitespace-pre-wrap'
                      : msg.isError
                      ? 'bg-amber-50 border border-amber-200 text-amber-900 rounded-2xl rounded-bl-sm'
                      : 'bg-white border border-slate-200 text-slate-700 rounded-2xl rounded-bl-sm'
                  }`}
                >
                  {isUser ? (
                    msg.content
                  ) : msg.isError ? (
                    <div className="flex items-start gap-2 text-[13px] leading-relaxed">
                      <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      <span>{msg.content}</span>
                    </div>
                  ) : (
                    <FormattedMessage content={msg.content} />
                  )}
                </div>
              </div>
            );
          })}

          {/* Quick-start suggestion chips on initial load */}
          {!hasUserMessages && !isSending && (
            <div className="pt-1 space-y-1.5">
              <div className="text-[11px] font-medium text-slate-500 px-0.5">
                Quick questions
              </div>
              <div className="flex flex-wrap gap-1.5">
                {SUGGESTED_QUESTIONS.map((question) => (
                  <button
                    key={question}
                    type="button"
                    onClick={() => void sendMessage(question)}
                    className="text-left text-xs px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-700 hover:border-blue-400 hover:text-blue-700 hover:bg-blue-50/60 transition-colors cursor-pointer"
                  >
                    {question}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Typing / loading indicator */}
          {isSending && (
            <div className="flex justify-start">
              <div className="bg-white border border-slate-200 rounded-2xl rounded-bl-sm px-3.5 py-2.5 shadow-sm">
                <div className="flex items-center gap-1.5" aria-label="Assistant is typing">
                  <span className="w-2 h-2 rounded-full bg-slate-400 animate-bounce [animation-delay:-0.3s]" />
                  <span className="w-2 h-2 rounded-full bg-slate-400 animate-bounce [animation-delay:-0.15s]" />
                  <span className="w-2 h-2 rounded-full bg-slate-400 animate-bounce" />
                </div>
              </div>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        {/* Input Bar */}
        <form
          onSubmit={handleSubmit}
          className="px-3 py-2.5 bg-white border-t border-slate-200 flex items-center gap-2 shrink-0"
        >
          <input
            ref={inputRef}
            type="text"
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            placeholder="Ask about CRM features or workflows..."
            maxLength={2000}
            disabled={isSending}
            aria-label="Message Elevator CRM Assistant"
            className="flex-1 text-sm bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={!inputValue.trim() || isSending}
            aria-label="Send message"
            className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0 hover:bg-blue-700 transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
        </div>
      )}

      {/* Floating Launcher Button */}
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-label={isOpen ? 'Close CRM assistant' : 'Open CRM assistant'}
        aria-expanded={isOpen}
        className="pointer-events-auto w-14 h-14 rounded-full bg-gradient-to-br from-blue-600 to-slate-900 text-white shadow-lg shadow-slate-900/30 hover:shadow-xl hover:scale-105 active:scale-95 transition-all duration-200 flex items-center justify-center ring-2 ring-white cursor-pointer"
      >
        {isOpen ? <X className="w-6 h-6" /> : <Bot className="w-6 h-6" />}
      </button>
    </div>
  );
};
