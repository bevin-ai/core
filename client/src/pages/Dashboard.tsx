import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/useAuth';
import { ChatBot } from '../components/ChatBot';
import type { SelectedChatModel } from '../components/ChatBot';
import { API_BASE_URL } from '../config/api';
import {
  LogOut,
  User as UserIcon,
  Cpu,
  Plus,
  Clock3,
  ShieldCheck,
  GitPullRequest,
  BookOpen,
  SlidersHorizontal,
  PanelLeft,
  HelpCircle,
  Settings,
  Trash2,
} from 'lucide-react';

interface Session {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

interface ProviderCatalogItem {
  id: string;
  name: string;
  models: { id: string; name: string }[];
}

interface ModelConnection {
  id: string;
  provider: string;
  defaultModel: string;
}

interface GitHubRepository {
  fullName: string;
  installed: boolean;
}

export const Dashboard: React.FC = () => {
  const { logout, user } = useAuth();
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  // Drives the ChatBot key: changes when opening/creating a conversation,
  // but stays stable when a draft gets promoted to a real session.
  const [conversationKey, setConversationKey] = useState('new');
  const [modelOptions, setModelOptions] = useState<SelectedChatModel[]>([]);
  const [selectedModelKey, setSelectedModelKey] = useState('');
  const [repositories, setRepositories] = useState<string[]>([]);
  const [selectedRepository, setSelectedRepository] = useState('');
  const [repositoriesLoading, setRepositoriesLoading] = useState(true);
  const [repositoriesError, setRepositoriesError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const res = await fetch(`${API_BASE_URL}/api/sessions`, { credentials: 'include' });
      if (!res.ok) return;
      const data = await res.json();
      setSessions(data.sessions);
      if (data.sessions.length > 0) {
        setActiveSessionId(data.sessions[0].id);
        setConversationKey(data.sessions[0].id);
      }
    })();
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.all([
      fetch(`${API_BASE_URL}/api/model-connections`, { credentials: 'include' }),
      fetch(`${API_BASE_URL}/api/model-connections/catalog`, { credentials: 'include' }),
    ])
      .then(async ([connectionsResponse, catalogResponse]) => {
        const [connectionsData, catalogData] = await Promise.all([
          connectionsResponse.json(),
          catalogResponse.json(),
        ]);
        if (!connectionsResponse.ok) {
          throw new Error(connectionsData.error || 'Could not load connected models.');
        }
        const catalogAvailable = catalogResponse.ok && Array.isArray(catalogData.providers);
        if (!catalogAvailable) {
          console.error('Failed to load Pi model catalog:', catalogData.error || catalogResponse.statusText);
        }
        return {
          providers: connectionsData.providers as ProviderCatalogItem[],
          connections: connectionsData.connections as ModelConnection[],
          catalog: catalogAvailable ? catalogData.providers as ProviderCatalogItem[] : [],
        };
      })
      .then(({ providers, connections, catalog }) => {
        if (!active) return;
        const options = connections.flatMap((connection) => {
          const provider = providers.find((item) => item.id === connection.provider);
          const listedModels = connection.provider === 'azure'
            ? []
            : catalog.find((item) => item.id === connection.provider)?.models || [];
          const available = new Map(
            listedModels.map((item) => [item.id, item]),
          );
          if (!available.has(connection.defaultModel)) {
            available.set(connection.defaultModel, {
              id: connection.defaultModel,
              name: connection.defaultModel,
            });
          }
          return [...available.values()].map((item) => ({
            connectionId: connection.id,
            providerName: provider?.name || connection.provider,
            modelId: item.id,
            modelName: item.name,
          }));
        });
        setModelOptions(options);
        const preferred = connections[0];
        if (preferred) {
          const key = `${preferred.id}:${preferred.defaultModel}`;
          setSelectedModelKey(options.some((item) => `${item.connectionId}:${item.modelId}` === key)
            ? key
            : `${options[0]?.connectionId}:${options[0]?.modelId}`);
        }
      })
      .catch((error) => console.error('Failed to load model connections:', error));
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    void fetch(`${API_BASE_URL}/api/github/repositories`, { credentials: 'include' })
      .then(async (response) => {
        const data = await response.json() as {
          error?: string;
          repositories?: GitHubRepository[];
        };
        if (!response.ok) {
          throw new Error(data.error || 'Could not load GitHub repositories.');
        }
        if (!Array.isArray(data.repositories)) {
          throw new Error('GitHub returned an invalid repository list.');
        }
        return data.repositories.filter((repo) => repo.installed);
      })
      .then((installedRepositories) => {
        if (!active) return;
        const options = installedRepositories.map((repo) => repo.fullName);
        setRepositories(options);
        setSelectedRepository((current) => options.length === 1
          ? options[0]
          : options.includes(current) ? current : '');
      })
      .catch((error) => {
        console.error('Failed to load GitHub repositories:', error);
        if (active) {
          setRepositoriesError(error instanceof Error ? error.message : 'Could not load GitHub repositories.');
        }
      })
      .finally(() => {
        if (active) setRepositoriesLoading(false);
      });
    return () => { active = false; };
  }, []);

  // New session = local blank draft; the DB entry is created on the first message
  const handleNewSession = () => {
    setActiveSessionId(null);
    setConversationKey(`draft-${Date.now()}`);
  };

  const handleDeleteSession = async (event: React.MouseEvent, id: string) => {
    event.stopPropagation();
    const res = await fetch(`${API_BASE_URL}/api/sessions/${id}`, {
      method: 'DELETE',
      credentials: 'include',
    });
    if (!res.ok) return;
    setSessions((prev) => prev.filter((s) => s.id !== id));
    if (activeSessionId === id) {
      setActiveSessionId(null);
      setConversationKey(`draft-${Date.now()}`);
    }
  };

  const handleLogout = async () => {
    setIsLoggingOut(true);
    await logout();
  };

  const deriveTitle = (message: string): string => {
    const clean = message.trim().replace(/\s+/g, ' ');
    return clean.length > 40 ? `${clean.slice(0, 40)}…` : clean;
  };

  const createSessionFromTitle = async (title: string): Promise<string | null> => {
    try {
      const res = await fetch(`${API_BASE_URL}/api/sessions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ title }),
      });
      if (res.ok) {
        const { session } = await res.json();
        setSessions((prev) => [session, ...prev]);
        setActiveSessionId(session.id);
        return session.id as string;
      }
    } catch (error) {
      console.error('Failed to create session:', error);
    }
    return null;
  };

  const saveMessages = (sessionId: string, message: string, reply: string) => {
    fetch(`${API_BASE_URL}/api/sessions/${sessionId}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        items: [
          { role: 'user', text: message },
          { role: 'assistant', text: reply },
        ],
      }),
    }).catch((error) => console.error('Failed to save messages:', error));
  };

  const handleStreamMessage = async (
    message: string,
    history: { role: string; text: string }[],
    onChunk: (chunk: string) => void,
    model: SelectedChatModel | null,
    repoFullName: string | null,
  ): Promise<void> => {
    let sessionId = activeSessionId;
    const isFirst = sessionId === null;

    const res = await fetch(`${API_BASE_URL}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        message,
        history,
        first: isFirst,
        modelConnectionId: model?.connectionId,
        model: model?.modelId,
        repoFullName: repoFullName || undefined,
      }),
    });
    if (!res.ok || !res.body) {
      const error = await res.json().catch(() => ({})) as { error?: string };
      throw new Error(error.error || 'Chat request failed');
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();

    if (!isFirst) {
      let reply = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const piece = decoder.decode(value, { stream: true });
        reply += piece;
        onChunk(piece);
      }
      if (sessionId) saveMessages(sessionId, message, reply);
      return;
    }

    // First reply is structured JSON {title, reply}: name the session from
    // it, then reveal the reply (the smoothing buffer animates it).
    let raw = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      raw += decoder.decode(value, { stream: true });
    }
    let title = deriveTitle(message);
    let reply = raw;
    try {
      const parsed = JSON.parse(raw) as { title?: unknown; reply?: unknown };
      if (typeof parsed.title === 'string' && parsed.title.trim()) title = parsed.title.trim().slice(0, 120);
      if (typeof parsed.reply === 'string') reply = parsed.reply;
    } catch {
      // model returned prose instead of JSON: show it as-is
    }
    sessionId = await createSessionFromTitle(title);
    onChunk(reply || raw);
    if (sessionId) saveMessages(sessionId, message, reply || raw);
  };

  return (
    <div className="dashboard-container">
      <aside className="dashboard-sidebar">
        <div className="workspace-switcher">
          <div className="workspace-avatar">B</div>
          <span>bevin</span>
          <span className="workspace-chevron">⌄</span>
        </div>

        <button className="new-session-button" type="button" onClick={handleNewSession}>
          <Plus size={16} />
          <span>New session</span>
        </button>

        <nav className="dashboard-nav" aria-label="Workspace">
          <a href="#automations"><Clock3 size={16} /> Automations</a>
          <a href="#security"><ShieldCheck size={16} /> Security</a>
          <a href="#review"><GitPullRequest size={16} /> Review</a>
          <a href="#wiki"><BookOpen size={16} /> Wiki</a>
          <a href="#customize"><SlidersHorizontal size={16} /> Customize</a>
        </nav>

        <div className="sessions-heading">
          <span>Sessions</span>
          <div>
            <button type="button" aria-label="Add session" onClick={handleNewSession}><Plus size={15} /></button>
            <button type="button" aria-label="Session options"><SlidersHorizontal size={15} /></button>
          </div>
        </div>
        {sessions.length === 0 ? (
          <div className="empty-sessions">
            <small>No sessions</small>
          </div>
        ) : (
          <div className="sessions-list">
            {sessions.map((session) => (
              <div
                key={session.id}
                role="button"
                tabIndex={0}
                className={`session-item ${activeSessionId === session.id ? 'active' : ''}`}
                title={session.title}
                onClick={() => {
                  if (activeSessionId === session.id) return;
                  setActiveSessionId(session.id);
                  setConversationKey(session.id);
                }}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' || activeSessionId === session.id) return;
                  setActiveSessionId(session.id);
                  setConversationKey(session.id);
                }}
              >
                <span>{session.title}</span>
                <button
                  type="button"
                  className="session-delete"
                  aria-label="Delete session"
                  onClick={(e) => handleDeleteSession(e, session.id)}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="sidebar-footer">
          <div className="user-summary">
            {user?.avatarUrl ? <img src={user.avatarUrl} alt="" /> : <span>{(user?.displayName || user?.username || 'B').charAt(0).toUpperCase()}</span>}
            <div>
              <strong>{user?.displayName || user?.username || 'Bevin user'}</strong>
              <small>{user?.username ? `@${user.username}` : 'Workspace member'}</small>
            </div>
          </div>
          <div className="sidebar-footer-actions">
            <button type="button" aria-label="Help"><HelpCircle size={15} /></button>
            <Link to="/settings" aria-label="Settings"><Settings size={15} /></Link>
          </div>
        </div>
      </aside>

      <main className="dashboard-main">
        <div className="dashboard-topbar">
          <div className="topbar-actions">
            <button type="button" aria-label="Toggle sidebar"><PanelLeft size={17} /></button>
          </div>
          <div className="topbar-account">
            <Link to="/profile"><UserIcon size={15} /> Profile</Link>
            <button onClick={handleLogout} disabled={isLoggingOut} type="button">
              <LogOut size={15} />
              {isLoggingOut ? 'Signing out...' : 'Sign out'}
            </button>
          </div>
        </div>

        <section className="dashboard-composer-area">
          <div className="bevin-wordmark"><Cpu size={22} fill="currentColor" /> <span>Bevin</span></div>
          <ChatBot
            key={conversationKey}
            title="Bevin"
            compact
            sessionId={activeSessionId}
            onStreamMessage={handleStreamMessage}
            modelOptions={modelOptions}
            selectedModelKey={selectedModelKey}
            onSelectModel={setSelectedModelKey}
            repositoryOptions={repositories}
            selectedRepository={selectedRepository}
            repositoriesLoading={repositoriesLoading}
            repositoriesError={repositoriesError}
            onSelectRepository={setSelectedRepository}
          />
          <div className="connect-codebase">
            <span><GitPullRequest size={15} /> Connect your codebase to try Bevin for free</span>
            <a href="https://github.com/apps/bevin-ai/installations/new" target="_blank" rel="noreferrer">Connect</a>
          </div>
          
        </section>
      </main>
    </div>
  );
};
