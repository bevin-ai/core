import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Check, Cpu, KeyRound, Trash2 } from 'lucide-react';
import { API_BASE_URL } from '../config/api';
import { useAuth } from '../context/useAuth';
import './ModelsSettings.css';

interface ModelOption {
  id: string;
  name: string;
}

interface Provider {
  id: string;
  name: string;
  authLabel: string;
  description: string;
  fields: ('endpoint' | 'region')[];
}

interface ProviderCatalog {
  id: string;
  models: ModelOption[];
}

interface Connection {
  id: string;
  provider: string;
  defaultModel: string;
  monthlyBudgetUsd: number;
  monthUsageUsd: number;
  monthlyTokenLimit: number;
  monthUsageTokens: number;
}

const fieldName: Record<string, string> = {
  endpoint: 'Azure endpoint',
  region: 'AWS region',
};

export const ModelsSettings: React.FC = () => {
  const { user } = useAuth();
  const [providers, setProviders] = useState<Provider[]>([]);
  const [catalog, setCatalog] = useState<ProviderCatalog[]>([]);
  const [connections, setConnections] = useState<Connection[]>([]);
  const [providerId, setProviderId] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [endpoint, setEndpoint] = useState('');
  const [region, setRegion] = useState('us-east-1');
  const [model, setModel] = useState('');
  const [modelSearch, setModelSearch] = useState('');
  const [budget, setBudget] = useState('0');
  const [tokenLimit, setTokenLimit] = useState('0');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const selectedProvider = useMemo(
    () => providers.find((provider) => provider.id === providerId),
    [providers, providerId],
  );
  const availableModels = useMemo(
    () => catalog.find((provider) => provider.id === providerId)?.models ?? [],
    [catalog, providerId],
  );
  const visibleModels = useMemo(() => {
    const query = modelSearch.trim().toLowerCase();
    return query
      ? availableModels.filter((option) => `${option.name} ${option.id}`.toLowerCase().includes(query))
      : availableModels;
  }, [availableModels, modelSearch]);
  const selectedModelId = selectedProvider?.id === 'azure'
    ? model.trim()
    : model || availableModels[0]?.id || '';
  const connectedProviderIds = useMemo(
    () => new Set(connections.map((connection) => connection.provider)),
    [connections],
  );

  const loadConnections = async () => {
    setLoading(true);
    setError('');
    try {
      const [connectionsResponse, catalogResponse] = await Promise.all([
        fetch(`${API_BASE_URL}/api/model-connections`, { credentials: 'include' }),
        fetch(`${API_BASE_URL}/api/model-connections/catalog`, { credentials: 'include' }),
      ]);
      const [connectionsData, catalogData] = await Promise.all([
        connectionsResponse.json(),
        catalogResponse.json(),
      ]);
      if (!connectionsResponse.ok) {
        throw new Error(connectionsData.error || 'Could not load model connections.');
      }
      setProviders(connectionsData.providers);
      setConnections(connectionsData.connections);
      setProviderId((current) => current || connectionsData.providers[0]?.id || '');
      if (!catalogResponse.ok) {
        throw new Error(catalogData.error || 'Could not load Pi’s model catalog.');
      }
      setCatalog(catalogData.providers);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load model connections.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadConnections();
  }, []);

  useEffect(() => {
    setModel('');
    setModelSearch('');
    setApiKey('');
    setEndpoint('');
  }, [providerId]);

  const saveConnection = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedProvider) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const config = {
        provider: providerId,
        apiKey,
        endpoint: endpoint.trim(),
        region: region.trim(),
        model: selectedModelId,
        monthlyBudgetUsd: Number(budget) || 0,
        monthlyTokenLimit: Number(tokenLimit) || 0,
      };
      const test = await fetch(`${API_BASE_URL}/api/model-connections/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(config),
      });
      const testResult = await test.json();
      if (!test.ok) throw new Error(testResult.message || testResult.error || 'Provider check failed.');

      const response = await fetch(`${API_BASE_URL}/api/model-connections`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(config),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not save this provider.');
      setApiKey('');
      setNotice(`${selectedProvider.name} connected. ${testResult.message}`);
      await loadConnections();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Could not save this provider.');
    } finally {
      setSaving(false);
    }
  };

  const removeConnection = async (connection: Connection) => {
    setRemovingId(connection.id);
    setError('');
    setNotice('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/model-connections/${connection.id}`, {
        method: 'DELETE',
        credentials: 'include',
      });
      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error || 'Could not remove provider.');
      }
      setConnections((current) => current.filter((item) => item.id !== connection.id));
      setNotice(`${providers.find((provider) => provider.id === connection.provider)?.name || 'Provider'} removed.`);
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : 'Could not remove provider.');
    } finally {
      setRemovingId(null);
    }
  };

  return (
    <div className="st-shell">
      <aside className="st-rail">
        <div className="st-brand"><span className="st-brand-mark">B</span><span>bevin</span></div>
        <nav className="st-nav" aria-label="Settings">
          <Link to="/dashboard" className="st-nav-item"><Cpu size={16} /> Dashboard</Link>
          <div className="st-nav-label">Settings</div>
          <Link to="/settings" className="st-nav-item">Repositories</Link>
          <span className="st-nav-item active" aria-current="page"><KeyRound size={16} /> AI models</span>
        </nav>
        <div className="st-rail-user">
          {user?.avatarUrl ? <img src={user.avatarUrl} alt="" /> : <span>{(user?.username || 'B').charAt(0).toUpperCase()}</span>}
          <div><strong>{user?.displayName || user?.username || 'Bevin user'}</strong><small>{user?.username ? `@${user.username}` : 'Workspace member'}</small></div>
        </div>
      </aside>

      <main className="st-main">
        <div className="st-wrap models-settings">
          <Link to="/dashboard" className="st-back"><ArrowLeft size={14} /> Back to chat</Link>
          <header className="st-head">
            <div>
              <h1>AI models</h1>
              <p>Connect your own provider keys. Pi supplies the supported model catalog; Bevin encrypts keys for your requests.</p>
            </div>
          </header>

          {error && <div className="st-error" role="alert">{error}</div>}
          {notice && <div className="models-notice" role="status"><Check size={15} />{notice}</div>}

          <section className="models-section" aria-labelledby="connected-heading">
            <div className="models-section-heading">
              <div><h2 id="connected-heading">Connected providers</h2><p>Monthly spend and tokens are tracked against the limits you set for each connection.</p></div>
            </div>
            {loading ? <p className="models-muted">Loading providers…</p> : connections.length === 0 ? (
              <div className="models-empty">No model providers connected. Add one below to start chatting.</div>
            ) : (
              <div className="models-connection-list">
                {connections.map((connection) => {
                  const provider = providers.find((item) => item.id === connection.provider);
                  const percent = connection.monthlyBudgetUsd > 0
                    ? Math.min(100, connection.monthUsageUsd / connection.monthlyBudgetUsd * 100)
                    : 0;
                  return (
                    <article className="models-connection" key={connection.id}>
                      <div className="models-connection-main">
                        <div className="models-provider-mark"><Cpu size={16} /></div>
                        <div className="models-connection-copy">
                          <strong>{provider?.name || connection.provider}</strong>
                          <span>{connection.defaultModel}</span>
                        </div>
                      </div>
                      <div className="models-budget">
                        <span>
                          {connection.monthlyBudgetUsd > 0
                            ? `$${connection.monthUsageUsd.toFixed(2)} / $${connection.monthlyBudgetUsd.toFixed(2)}`
                            : `$${connection.monthUsageUsd.toFixed(2)} spent`}
                          {' · '}
                          {connection.monthlyTokenLimit > 0
                            ? `${connection.monthUsageTokens.toLocaleString()} / ${connection.monthlyTokenLimit.toLocaleString()} tokens`
                            : `${connection.monthUsageTokens.toLocaleString()} tokens`}
                        </span>
                        {connection.monthlyBudgetUsd > 0 && <div className="models-budget-track"><i style={{ width: `${percent}%` }} /></div>}
                      </div>
                      <button type="button" className="models-remove" onClick={() => removeConnection(connection)} disabled={removingId === connection.id} aria-label={`Remove ${provider?.name || connection.provider}`}>
                        <Trash2 size={15} />{removingId === connection.id ? 'Removing' : 'Remove'}
                      </button>
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          <section className="models-section" aria-labelledby="add-provider-heading">
            <div className="models-section-heading">
              <div><h2 id="add-provider-heading">Add a provider</h2><p>Your key is sent to the provider only when you use its model.</p></div>
            </div>
            <form className="models-form" onSubmit={saveConnection}>
              <label>
                Provider
                <select value={providerId} onChange={(event) => setProviderId(event.target.value)} required>
                  {providers.map((provider) => (
                    <option key={provider.id} value={provider.id}>
                      {provider.name}{connectedProviderIds.has(provider.id) ? ' · replace existing' : ''}
                    </option>
                  ))}
                </select>
                {selectedProvider && <small>{selectedProvider.description}</small>}
              </label>

              {selectedProvider && (
                <>
                  <label>
                    {selectedProvider.authLabel}
                    <input type="password" autoComplete="new-password" value={apiKey} onChange={(event) => setApiKey(event.target.value)} placeholder="Paste your secret key" minLength={8} required />
                    <small>Encrypted before storage. It is never shown again after saving.</small>
                  </label>
                  {selectedProvider.fields.includes('endpoint') && (
                    <label>
                      Azure endpoint
                      <input type="url" value={endpoint} onChange={(event) => setEndpoint(event.target.value)} placeholder="https://your-resource.openai.azure.com" required />
                    </label>
                  )}
                  {selectedProvider.fields.includes('region') && (
                    <label>
                      {fieldName.region}
                      <input type="text" value={region} onChange={(event) => setRegion(event.target.value)} placeholder="us-east-1" required />
                    </label>
                  )}
                  <div className="models-form-row models-limit-row">
                    <label>
                      {selectedProvider.id === 'azure' ? 'Deployment name' : 'Default model'}
                      {selectedProvider.id === 'azure' ? (
                        <>
                          <input type="text" value={model} onChange={(event) => setModel(event.target.value)} placeholder="Your Azure deployment name" required />
                          <small>Azure deployment names are specific to your resource.</small>
                        </>
                      ) : (
                        availableModels.length ? (
                          <>
                            {availableModels.length > 25 && (
                              <input
                                type="search"
                                value={modelSearch}
                                onChange={(event) => setModelSearch(event.target.value)}
                                placeholder="Filter models"
                                aria-label="Filter models"
                              />
                            )}
                            <select
                              value={model || availableModels[0].id}
                              onChange={(event) => setModel(event.target.value)}
                              required
                            >
                              {visibleModels.map((option) => (
                                <option value={option.id} key={option.id}>{option.name} · {option.id}</option>
                              ))}
                            </select>
                            <small>{availableModels.length} models from Pi’s catalog.</small>
                          </>
                        ) : (
                          <small className="models-muted">Pi has no models listed for this provider right now.</small>
                        )
                      )}
                    </label>
                    <label>
                      Monthly spend limit (USD)
                      <input type="number" min="0" max="100000" step="1" value={budget} onChange={(event) => setBudget(event.target.value)} />
                      <small>Set 0 for no limit.</small>
                    </label>
                  </div>
                  <label>
                    Monthly token limit
                    <input type="number" min="0" max="2000000000" step="1000" value={tokenLimit} onChange={(event) => setTokenLimit(event.target.value)} />
                    <small>Counts tokens reported by the provider. Set 0 for no limit.</small>
                  </label>
                  <div className="models-form-actions">
                    <span>Supported provider keys are verified before saving; Bedrock and Copilot are checked on first use.</span>
                    <button className="st-btn models-save" type="submit" disabled={saving || loading || !selectedModelId}>
                      {saving ? 'Checking and saving…' : connectedProviderIds.has(providerId) ? 'Replace connection' : 'Test & connect'}
                    </button>
                  </div>
                </>
              )}
            </form>
          </section>
          <p className="models-security-note">Keys stay in Bevin’s encrypted provider store. They are never forwarded to your repository sandbox.</p>
        </div>
      </main>
    </div>
  );
};
