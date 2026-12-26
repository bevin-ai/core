import React, { useState, useRef, useEffect, useLayoutEffect } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import 'highlight.js/styles/atom-one-dark.css';
import { API_BASE_URL } from '../config/api';
import {
  Send,
  Bot,
  User,
  Sparkles,
  Plus,
  Mic,
  Trash2,
  Copy,
  Check,
  Cpu,
  Wand2,
  Maximize2,
  Minimize2,
  Code,
  Terminal,
  Zap,
  RotateCcw,
  Pencil,
  ChevronDown,
  GitBranch,
} from 'lucide-react';
import './ChatBot.css';

export interface Message {
  id: string;
  sender: 'user' | 'assistant';
  text: string;
  timestamp: string;
}

interface ChatBotProps {
  title?: string;
  placeholder?: string;
  onSendMessage?: (
    message: string,
    history: { role: 'user' | 'assistant'; text: string }[],
  ) => Promise<string> | string;
  onStreamMessage?: (
    message: string,
    history: { role: 'user' | 'assistant'; text: string }[],
    onChunk: (chunk: string) => void,
    model: SelectedChatModel | null,
    repoFullName: string | null,
  ) => Promise<void>;
  modelOptions?: SelectedChatModel[];
  selectedModelKey?: string;
  onSelectModel?: (modelKey: string) => void;
  repositoryOptions?: string[];
  selectedRepository?: string;
  repositoriesLoading?: boolean;
  repositoriesError?: string | null;
  onSelectRepository?: (repoFullName: string) => void;
  compact?: boolean;
  sessionId?: string | null;
}

export interface SelectedChatModel {
  connectionId: string;
  providerName: string;
  modelId: string;
  modelName: string;
}

const DEFAULT_SUGGESTIONS = [
  { icon: Terminal, label: 'What is this project about?' },
  { icon: Code, label: 'Show me available API routes' },
  { icon: Zap, label: 'Check autonomous agent status' },
  { icon: Wand2, label: 'How do I run the dev server?' }
];

const headingStyle = (fontSize: string, margin: string): React.CSSProperties => ({
  fontSize,
  fontWeight: 700,
  letterSpacing: 'normal',
  lineHeight: 1.3,
  margin,
});

const asHeading =
  (Tag: 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6', style: React.CSSProperties) =>
  ({ node: _node, ...props }: { node?: unknown } & React.HTMLAttributes<HTMLHeadingElement>) => (
    <Tag style={style} {...props} />
  );

const botHeadings = {
  h1: asHeading('h1', headingStyle('1.5rem', '1rem 0 0.6rem')),
  h2: asHeading('h2', headingStyle('1.25rem', '1rem 0 0.6rem')),
  h3: asHeading('h3', headingStyle('1.1rem', '0.8rem 0 0.5rem')),
  h4: asHeading('h4', headingStyle('1rem', '0.7rem 0 0.4rem')),
  h5: asHeading('h5', headingStyle('0.95rem', '0.6rem 0 0.35rem')),
  h6: asHeading('h6', headingStyle('0.9rem', '0.6rem 0 0.35rem')),
};

const CodeBlock = ({
  node: _node,
  children,
  ...props
}: { node?: unknown } & React.HTMLAttributes<HTMLPreElement>) => {
  const [copied, setCopied] = useState(false);
  const preRef = useRef<HTMLPreElement>(null);

  const copy = () => {
    navigator.clipboard.writeText(preRef.current?.textContent ?? '');
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="code-block">
      <button className="code-copy-btn" onClick={copy} type="button" title="Copy code">
        {copied ? <Check size={12} /> : <Copy size={12} />}
      </button>
      <pre ref={preRef} {...props}>
        {children}
      </pre>
    </div>
  );
};

const userHeadingsOff = (text: string): string =>
  text
    .split(/(```[\s\S]*?```|`[^`\n]*`)/g)
    .map((part, i) => (i % 2 ? part : part.replace(/^(#{1,6} )/gm, '\\$1')))
    .join('');

const userMd = (text: string): string => userHeadingsOff(text).replace(/\n/g, '  \n');

export const ChatBot: React.FC<ChatBotProps> = ({
  title = 'Bevin AI Assistant',
  placeholder = 'Ask Bevin',
  onSendMessage,
  onStreamMessage,
  compact = false,
  sessionId = null,
  modelOptions = [],
  selectedModelKey = '',
  onSelectModel,
  repositoryOptions = [],
  selectedRepository = '',
  repositoriesLoading = false,
  repositoriesError = null,
  onSelectRepository,
}) => {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [activeMode, setActiveMode] = useState<'agent' | 'ask'>('agent');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showTopShadow, setShowTopShadow] = useState(false);
  const [clampedIds, setClampedIds] = useState<string[]>([]);
  const [expandedIds, setExpandedIds] = useState<string[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [editMetaWidth, setEditMetaWidth] = useState<number | null>(null);
  const selectedModel = modelOptions.find(
    (option) => `${option.connectionId}:${option.modelId}` === selectedModelKey,
  ) ?? null;

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const messagesRef = useRef<HTMLDivElement>(null);
  const bubbleRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const metaRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const hydratedRef = useRef(false);

  const handleScroll = () => {
    const el = messagesRef.current;
    setShowTopShadow(window.scrollY > 8 || (el != null && el.scrollTop > 8));
  };

  useEffect(() => {
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Long user bubbles are height-capped by CSS; measure which ones actually
  // overflow so only those get the fade + "Show more" affordance.
  useLayoutEffect(() => {
    const overflowing: string[] = [];
    for (const m of messages) {
      if (m.sender !== 'user' || expandedIds.includes(m.id) || editingId === m.id) continue;
      const el = bubbleRefs.current[m.id];
      if (el && el.scrollHeight > el.clientHeight + 4) overflowing.push(m.id);
    }
    setClampedIds((prev) =>
      prev.length === overflowing.length && prev.every((id) => overflowing.includes(id))
        ? prev
        : overflowing,
    );
  }, [messages, expandedIds, editingId]);

  // One hydration per mounted conversation: load saved messages for an
  // opened session; drafts (no sessionId yet) never fetch, so a draft
  // promoted to a session mid-chat keeps its messages.
  useEffect(() => {
    if (hydratedRef.current) return;
    hydratedRef.current = true;
    if (!sessionId) return;
    (async () => {
      try {
        const res = await fetch(`${API_BASE_URL}/api/sessions/${sessionId}/messages`, {
          credentials: 'include',
        });
        if (!res.ok) return;
        const data = await res.json();
        setMessages(
          data.messages.map((m: { id: string; role: string; content: string; createdAt: string }) => ({
            id: m.id,
            sender: m.role === 'user' ? 'user' : 'assistant',
            text: m.content,
            timestamp: new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          })),
        );
      } catch (error) {
        console.error('Failed to load messages:', error);
      }
    })();
  }, [sessionId]);

  useEffect(() => {
    if (messages.length > 0) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'instant' });
    }
  }, [messages, isTyping]);

  // Handle textarea resize
  const handleInputChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setInput(e.target.value);
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 120)}px`;
    }
  };

  // Simple, realistic response generator for the project
  const generateBotResponse = (userText: string): string => {
    const lower = userText.toLowerCase();

    if (lower.includes('project') || lower.includes('what is')) {
      return `**Bevin** is an autonomous AI agent platform.\n\nKey capabilities included in this workspace:\n- 🤖 **Autonomous Workflows**: Execute agentic developer tasks.\n- 🔐 **Authentication System**: Secure JWT & GitHub OAuth authorization.\n- ⚡ **React & Express Backend**: Clean client-server architecture with Vite & Node.js.`;
    }

    if (lower.includes('api') || lower.includes('route')) {
      return `Here are the active API endpoints registered in \`core/server/src/routes\`:\n\n- \`POST /api/auth/register\` - Register new user\n- \`POST /api/auth/login\` - User authentication\n- \`GET /api/auth/me\` - Get current profile\n- \`POST /api/auth/github\` - OAuth authentication endpoint`;
    }

    if (lower.includes('status') || lower.includes('agent')) {
      return `⚡ **Agent Workspace Status:** Online & Ready\n- Environment: Local Development\n- Mode: ${activeMode.toUpperCase()}\n- Connected Services: Auth Server (Port 5000), Vite Client (Port 5173)`;
    }

    if (lower.includes('dev') || lower.includes('run') || lower.includes('server')) {
      return `To start the application locally:\n\n\`\`\`bash\n# In core/server\nnpm run dev\n\n# In core/client\nnpm run dev\n\`\`\``;
    }

    if (lower.includes('hello') || lower.includes('hi') || lower.includes('hey')) {
      return `Hello! How can I assist you with your project today? You can ask me to explain code, check project status, or outline architecture.`;
    }

    return `I've processed your query: "${userText}".\n\nIs there anything specific in the Bevin codebase you'd like me to analyze or update?`;
  };

  const handleSend = async (
    textToSend?: string,
    historyOverride?: { role: 'user' | 'assistant'; text: string }[],
  ) => {
    const text = (textToSend || input).trim();
    if (!text || isTyping) return;

    const userMsg: Message = {
      id: Date.now().toString(),
      sender: 'user',
      text,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    };

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }

    setIsTyping(true);

    const history = historyOverride ?? messages.map((m) => ({ role: m.sender, text: m.text }));

    try {
      if (onStreamMessage) {
        const streamId = (Date.now() + 1).toString();
        let target = '';
        let display = '';

        const updateMessage = (textNow: string) => {
          setMessages((prev) => {
            if (prev.some((m) => m.id === streamId)) {
              return prev.map((m) => (m.id === streamId ? { ...m, text: textNow } : m));
            }
            return [
              ...prev,
              {
                id: streamId,
                sender: 'assistant' as const,
                text: textNow,
                timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
              },
            ];
          });
        };

        // Reveal received text in small per-frame steps so bursty
        // upstream chunks render as one smooth stream.
        const timer = window.setInterval(() => {
          if (display.length >= target.length) return;
          const backlog = target.length - display.length;
          const step = Math.min(60, Math.max(2, Math.ceil(backlog / 10)));
          display = target.slice(0, display.length + step);
          setIsTyping(false);
          updateMessage(display);
        }, 16);

        try {
          await onStreamMessage(text, history, (chunk) => {
            target += chunk;
          }, selectedModel, selectedRepository || null);
          // Keep animating until the reveal catches up with the full reply
          while (display.length < target.length) {
            await new Promise((resolve) => setTimeout(resolve, 32));
          }
        } finally {
          window.clearInterval(timer);
        }
        if (!target) throw new Error('Empty response');
        return;
      }

      let botText = '';
      if (onSendMessage) {
        botText = await onSendMessage(text, history);
      } else {
        // Simulate network delay for natural feel
        await new Promise((resolve) => setTimeout(resolve, 700 + Math.random() * 500));
        botText = generateBotResponse(text);
      }

      const botMsg: Message = {
        id: (Date.now() + 1).toString(),
        sender: 'assistant',
        text: botText,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      };

      setMessages((prev) => [...prev, botMsg]);
    } catch (error) {
      const errorMsg: Message = {
        id: (Date.now() + 1).toString(),
        sender: 'assistant',
        text: error instanceof Error
          ? error.message
          : 'Sorry, I encountered an issue processing your message. Please try again.',
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      };
      setMessages((prev) => [...prev, errorMsg]);
    } finally {
      setIsTyping(false);
    }
  };

  const handleRetry = async (msg: Message) => {
    if (isTyping || msg.sender !== 'user') return;
    const idx = messages.findIndex((m) => m.id === msg.id);
    if (idx === -1) return;
    const history = messages.slice(0, idx).map((m) => ({ role: m.sender, text: m.text }));
    setMessages((prev) => prev.slice(0, idx));
    await handleSend(msg.text, history);
  };

  const handleEditSave = async (msg: Message) => {
    const text = editText.trim();
    if (!text || isTyping || msg.sender !== 'user') return;
    const idx = messages.findIndex((m) => m.id === msg.id);
    if (idx === -1) return;
    const history = messages.slice(0, idx).map((m) => ({ role: m.sender, text: m.text }));
    setEditingId(null);
    setMessages((prev) => prev.slice(0, idx));
    await handleSend(text, history);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleCopy = (id: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleClearChat = () => {
    setMessages([]);
  };

  const modeToggle = (
    <div className="chatbot-mode-toggle">
      <button
        className={`mode-btn ${activeMode === 'agent' ? 'active' : ''}`}
        onClick={() => setActiveMode('agent')}
        type="button"
      >
        Agent
      </button>
      <button
        className={`mode-btn ${activeMode === 'ask' ? 'active' : ''}`}
        onClick={() => setActiveMode('ask')}
        type="button"
      >
        Ask
      </button>
    </div>
  );

  return (
    <div
      className={`chatbot-wrapper ${isFullscreen ? 'fullscreen' : ''} ${compact ? 'compact' : ''} ${
        messages.length > 0 ? 'has-messages' : ''
      }`}
    >
      {/* Header */}
      <header className="chatbot-header">
        <div className="chatbot-brand">
          <div className="chatbot-avatar-icon">
            <Cpu size={20} />
          </div>
          <div className="chatbot-title-area">
            <h3 className="chatbot-name">
              {title}
              <Sparkles size={14} style={{ color: 'var(--accent, #5e6ad2)' }} />
            </h3>
            <div className="chatbot-status">
              <span className="status-dot"></span>
              <span>Online • Autonomous Ready</span>
            </div>
          </div>
        </div>

        <div className="chatbot-actions">
          {modeToggle}

          {messages.length > 0 && (
            <button
              className="icon-action-btn"
              onClick={handleClearChat}
              title="Clear Conversation"
              type="button"
            >
              <Trash2 size={16} />
            </button>
          )}

          <button
            className="icon-action-btn"
            onClick={() => setIsFullscreen(!isFullscreen)}
            title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
            type="button"
          >
            {isFullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
        </div>
      </header>

      {/* Messages Area */}
      <div
        className={`chatbot-messages ${showTopShadow ? 'scrolled' : ''}`}
        ref={messagesRef}
        onScroll={handleScroll}
      >
        {messages.length === 0 ? (
          <div className="chatbot-welcome">
            <div className="welcome-icon-glow">
              <Bot size={28} />
            </div>
            <h2 className="welcome-heading">How can I help you today?</h2>
            <p className="welcome-subtext">
              I can answer questions about your repository, run developer tasks, or explain system architecture.
            </p>

            <div className="quick-chips-container">
              {DEFAULT_SUGGESTIONS.map((s, idx) => {
                const Icon = s.icon;
                return (
                  <button
                    key={idx}
                    className="chip-btn"
                    onClick={() => handleSend(s.label)}
                    type="button"
                  >
                    <Icon size={14} />
                    <span>{s.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          messages.map((msg) => (
            <div key={msg.id} className={`chat-message-item ${msg.sender}`}>
              <div className="message-avatar">
                {msg.sender === 'user' ? <User size={16} /> : <Bot size={16} />}
              </div>

              <div className="message-content-wrapper">
                <div
                  ref={(el) => {
                    if (msg.sender === 'user') bubbleRefs.current[msg.id] = el;
                  }}
                  className={`message-bubble${clampedIds.includes(msg.id) ? ' clamped' : ''}${
                    expandedIds.includes(msg.id) ? ' expanded' : ''
                  }`}
                >
                  {editingId === msg.id ? (
                    <div className="edit-form">
                      <div className="edit-row">
                        <span className="edit-mirror" aria-hidden="true">
                          {editText || ' '}
                        </span>
                        <textarea
                          className="edit-textarea"
                          value={editText}
                          ref={(el) => {
                            if (el) {
                              el.style.height = 'auto';
                              el.style.height = `${el.scrollHeight}px`;
                            }
                          }}
                          onChange={(e) => setEditText(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.shiftKey) {
                              e.preventDefault();
                              handleEditSave(msg);
                            } else if (e.key === 'Escape') {
                              setEditingId(null);
                            }
                          }}
                          autoFocus
                        />
                      </div>
                    </div>
                  ) : (
                    <ReactMarkdown
                      remarkPlugins={[remarkGfm]}
                      rehypePlugins={[rehypeHighlight]}
                      components={{ ...botHeadings, pre: CodeBlock }}
                    >
                      {msg.sender === 'user' ? userMd(msg.text) : msg.text}
                    </ReactMarkdown>
                  )}
                  {expandedIds.includes(msg.id) && editingId !== msg.id && (
                    <button
                      type="button"
                      className="show-less-btn"
                      onClick={() => setExpandedIds((prev) => prev.filter((id) => id !== msg.id))}
                    >
                      Show less
                    </button>
                  )}
                </div>

                {clampedIds.includes(msg.id) && (
                  <button
                    type="button"
                    className="show-more-btn"
                    onClick={() => setExpandedIds((prev) => [...prev, msg.id])}
                  >
                    Show more
                  </button>
                )}

                <div
                  ref={(el) => {
                    if (msg.sender === 'user') metaRefs.current[msg.id] = el;
                  }}
                  className="message-meta"
                  style={
                    editingId === msg.id ? { minWidth: editMetaWidth ?? undefined } : undefined
                  }
                >
                  {editingId === msg.id ? (
                    <>
                      <button
                        className="copy-btn"
                        onClick={() => handleEditSave(msg)}
                        type="button"
                        disabled={isTyping}
                      >
                        <Check size={12} /> Save
                      </button>
                      <button
                        className="copy-btn"
                        onClick={() => setEditingId(null)}
                        type="button"
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <>
                      <span>{msg.timestamp}</span>
                      {msg.sender === 'user' && (
                        <>
                          <button
                            className="copy-btn"
                            onClick={() => {
                              setEditText(msg.text);
                              setEditMetaWidth(metaRefs.current[msg.id]?.offsetWidth ?? null);
                              setEditingId(msg.id);
                            }}
                            type="button"
                            disabled={isTyping}
                          >
                            <Pencil size={12} /> Edit
                          </button>
                          <button
                            className="copy-btn"
                            onClick={() => handleRetry(msg)}
                            type="button"
                            disabled={isTyping}
                          >
                            <RotateCcw size={12} /> Retry
                          </button>
                        </>
                      )}
                      <button
                        className="copy-btn"
                        onClick={() => handleCopy(msg.id, msg.text)}
                        type="button"
                      >
                        {copiedId === msg.id ? (
                          <>
                            <Check size={12} /> Copied
                          </>
                        ) : (
                          <>
                            <Copy size={12} /> Copy
                          </>
                        )}
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          ))
        )}

        {isTyping && (
          <div className="chat-message-item assistant">
            <div className="message-avatar">
              <Bot size={16} />
            </div>
            <div className="message-content-wrapper">
              <div className="message-bubble">
                <div className="typing-indicator">
                  <span className="typing-dot"></span>
                  <span className="typing-dot"></span>
                  <span className="typing-dot"></span>
                </div>
              </div>
            </div>
          </div>
        )}
        <div className="messages-end" ref={messagesEndRef} />
      </div>

      {/* Input Container */}
      <div className="chatbot-input-container">
        <div className="chatbot-input-box">
          <textarea
            ref={textareaRef}
            className="chatbot-textarea"
            value={input}
            onChange={handleInputChange}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            rows={1}
          />

          <div className="input-toolbar">
          <div className="input-toolbar-left">
            {compact && modeToggle}
            {repositoriesLoading ? (
              <span className="chat-repo-loading" role="status">Loading repositories</span>
            ) : repositoryOptions.length > 0 ? (
              <label className="chat-repo-picker" title="Choose the repository for this chat">
                <GitBranch size={14} />
                <select
                  aria-label="Select repository"
                  value={selectedRepository}
                  onChange={(event) => onSelectRepository?.(event.target.value)}
                  disabled={isTyping}
                >
                  {repositoryOptions.length > 1 && <option value="">Choose a repository</option>}
                  {repositoryOptions.map((repoFullName) => (
                    <option value={repoFullName} key={repoFullName}>{repoFullName}</option>
                  ))}
                </select>
                <ChevronDown size={13} />
              </label>
            ) : (
              <a
                className="chat-repo-setup"
                href="/settings"
                title={repositoriesError || 'Connect a repository in Settings'}
              >
                <GitBranch size={14} />
                {repositoriesError ? 'Reconnect GitHub' : 'Connect a repository'}
              </a>
            )}
            {modelOptions.length > 0 ? (
              <label className="chat-model-picker" title="Choose the model for this chat">
                <Cpu size={14} />
                <select
                  aria-label="Select model"
                  value={selectedModelKey}
                  onChange={(event) => onSelectModel?.(event.target.value)}
                  disabled={isTyping}
                >
                  {modelOptions.map((option) => {
                    const key = `${option.connectionId}:${option.modelId}`;
                    return <option value={key} key={key}>{option.providerName} · {option.modelName}</option>;
                  })}
                </select>
                <ChevronDown size={13} />
              </label>
            ) : (
              <a className="chat-model-setup" href="/settings/models" title="Connect a model provider">
                <Cpu size={14} /> Connect a model
              </a>
            )}
            <button className="toolbar-btn" title="Attach context" type="button">
              <Plus size={16} />
            </button>
          </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <button className="toolbar-btn" title="Voice input" type="button">
                <Mic size={16} />
              </button>
              <button
                className="send-btn"
                onClick={() => handleSend()}
                disabled={!input.trim() || isTyping}
                type="button"
                title="Send message"
              >
                <Send size={15} />
              </button>
            </div>
          </div>
        </div>
        <div className="chatbot-footer-note">
          Press Enter to send • Shift + Enter for new line
        </div>
      </div>
    </div>
  );
};

export default ChatBot;
