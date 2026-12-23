import React, { useEffect, useState } from "react";
import { Check, Copy, KeyRound, Loader2, Plus, Trash2 } from "lucide-react";
import api, { apiBaseUrl } from "../../../api/axios";
import { getErrorMessage } from "../../../lib/errors";
import ConfirmationModal from "../../../components/ConfirmationModal";
import { Eyebrow } from "./SettingsShared";

/**
 * Settings → Claude connector. Personal access keys for the EMS connector in Claude (backend: src/mcp/).
 * A key lets Claude read what this user can see in EMS — read-only — across all their organizations.
 */

type AccessKey = { id: number; name: string; keyPrefix: string; createdAt: string; lastUsedAt: string | null; revokedAt: string | null };

/** The address Claude connects to: the backend's own public host, not this website. */
const PUBLIC_API = "https://api.jdnenergy.com.np";
const connectorUrl = () => {
  const base = /^https:\/\//.test(apiBaseUrl) && !/localhost|127\.0\.0\.1/.test(apiBaseUrl) ? apiBaseUrl : PUBLIC_API;
  return base.replace(/\/+$/, "") + "/mcp";
};

const fmt = (v: string | null) => (v ? new Date(v).toLocaleString() : "—");

const CopyField: React.FC<{ value: string; label: string; mono?: boolean }> = ({ value, label, mono }) => {
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <div className="mb-1 text-[12px] font-medium text-slate-600">{label}</div>
      <div className="flex items-center gap-2">
        <input
          readOnly
          value={value}
          onFocus={(e) => e.target.select()}
          className={`flex-1 min-w-0 px-3 py-2 text-[12.5px] bg-slate-50 border border-slate-200 rounded-lg outline-none ${mono ? "font-mono" : ""}`}
        />
        <button
          onClick={() => {
            void navigator.clipboard.writeText(value).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            });
          }}
          className="flex items-center gap-1.5 px-3 py-2 text-[12px] font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50"
        >
          {copied ? <Check size={13} className="text-emerald-600" /> : <Copy size={13} />} {copied ? "Copied" : "Copy"}
        </button>
      </div>
    </div>
  );
};

const ClaudeConnectorTab: React.FC = () => {
  const [keys, setKeys] = useState<AccessKey[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("Claude");
  const [creating, setCreating] = useState(false);
  const [newSecret, setNewSecret] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<AccessKey | null>(null);
  const [revokeBusy, setRevokeBusy] = useState(false);

  const load = async () => {
    try {
      const res = await api.get<{ keys: AccessKey[] }>("/api/mcp-keys");
      setKeys(res.data.keys);
      setError(null);
    } catch (err) {
      setError(getErrorMessage(err, "Failed to load your keys."));
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void load();
  }, []);

  const create = async () => {
    setCreating(true);
    setError(null);
    try {
      const res = await api.post<{ key: AccessKey; secret: string }>("/api/mcp-keys", { name });
      setNewSecret(res.data.secret);
      await load();
    } catch (err) {
      setError(getErrorMessage(err, "Failed to create a key."));
    } finally {
      setCreating(false);
    }
  };

  const revoke = async () => {
    if (!revoking) return;
    setRevokeBusy(true);
    try {
      await api.delete(`/api/mcp-keys/${revoking.id}`);
      await load();
    } catch (err) {
      setError(getErrorMessage(err, "Failed to revoke the key."));
    } finally {
      setRevokeBusy(false);
      setRevoking(null);
    }
  };

  const url = connectorUrl();
  const active = keys.filter((k) => !k.revokedAt);

  return (
    <div className="max-w-3xl space-y-6">
      <section className="p-5 bg-white border rounded-xl border-slate-200">
        <Eyebrow>Claude connector</Eyebrow>
        <h3 className="mt-1 text-[16px] font-semibold text-slate-900">Connect EMS to Claude</h3>
        <p className="mt-1 text-[13px] text-slate-500">
          Lets Claude (including Claude Duet) read your EMS data: tasks, leave requests, announcements, purchase orders, Track PO,
          finance, debtors, requisitions, proforma invoices and quotations — across all your organizations, and only what you can
          already see here. It can't change anything.
        </p>
        <ol className="mt-4 space-y-1.5 text-[13px] text-slate-700 list-decimal list-inside">
          <li>Create an access key below and copy it (it's shown only once).</li>
          <li>
            In Claude, open <b>Settings → Connectors</b> and choose <b>Add custom connector</b>.
          </li>
          <li>
            Paste the connector URL. If Claude asks for an API key or bearer token, paste your key there; if it only asks for a URL,
            use the URL with your key at the end.
          </li>
        </ol>
        <div className="mt-4">
          <CopyField label="Connector URL" value={url} mono />
        </div>
      </section>

      <section className="p-5 bg-white border rounded-xl border-slate-200">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h3 className="text-[14px] font-semibold text-slate-900">Your access keys</h3>
            <p className="text-[12px] text-slate-500">Anyone with a key can read your EMS data through the connector. Revoke a key you no longer use.</p>
          </div>
          <div className="flex items-center gap-2">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Key name"
              maxLength={60}
              className="w-40 px-3 py-2 text-[12px] border rounded-lg outline-none border-slate-200 focus:ring-2 focus:ring-blue-500"
            />
            <button
              onClick={create}
              disabled={creating}
              className="flex items-center gap-1.5 px-3 py-2 text-[12px] font-medium text-white bg-blue-900 rounded-lg hover:bg-blue-800 disabled:opacity-50"
            >
              {creating ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />} Create key
            </button>
          </div>
        </div>

        {error && <div className="mt-3 px-3 py-2 text-[12px] text-red-700 border border-red-200 rounded-lg bg-red-50">{error}</div>}

        {newSecret && (
          <div className="p-4 mt-4 space-y-3 border rounded-lg border-emerald-200 bg-emerald-50/60">
            <p className="text-[12.5px] font-medium text-emerald-900">
              Your new key — copy it now. It won't be shown again.
            </p>
            <CopyField label="Access key" value={newSecret} mono />
            <CopyField label="Connector URL with key (only if Claude asks for just a URL)" value={`${url}/${newSecret}`} mono />
            <button onClick={() => setNewSecret(null)} className="text-[12px] font-medium text-emerald-800 hover:underline">
              I've copied it
            </button>
          </div>
        )}

        <div className="mt-4 overflow-hidden border rounded-lg border-slate-200">
          {loading ? (
            <div className="flex items-center gap-2 px-4 py-6 text-[12px] text-slate-400">
              <Loader2 size={14} className="animate-spin" /> Loading…
            </div>
          ) : keys.length === 0 ? (
            <div className="flex items-center gap-2 px-4 py-6 text-[12px] text-slate-500">
              <KeyRound size={14} /> No keys yet.
            </div>
          ) : (
            <table className="w-full text-[12px]">
              <thead>
                <tr className="text-left border-b border-slate-200 bg-slate-50 text-slate-500">
                  <th className="px-3 py-2 font-medium">Name</th>
                  <th className="px-3 py-2 font-medium">Key</th>
                  <th className="px-3 py-2 font-medium">Created</th>
                  <th className="px-3 py-2 font-medium">Last used</th>
                  <th className="px-3 py-2 font-medium text-right">Status</th>
                </tr>
              </thead>
              <tbody>
                {keys.map((k) => (
                  <tr key={k.id} className="border-b border-slate-100 last:border-0">
                    <td className="px-3 py-2 font-medium text-slate-800">{k.name}</td>
                    <td className="px-3 py-2 font-mono text-slate-500">{k.keyPrefix}…</td>
                    <td className="px-3 py-2 text-slate-600">{fmt(k.createdAt)}</td>
                    <td className="px-3 py-2 text-slate-600">{fmt(k.lastUsedAt)}</td>
                    <td className="px-3 py-2 text-right">
                      {k.revokedAt ? (
                        <span className="text-slate-400">Revoked {new Date(k.revokedAt).toLocaleDateString()}</span>
                      ) : (
                        <button
                          onClick={() => setRevoking(k)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-500 border rounded-lg border-slate-200 hover:bg-red-50 hover:text-red-700"
                        >
                          <Trash2 size={12} /> Revoke
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        {active.length > 0 && <p className="mt-2 text-[11.5px] text-slate-400">{active.length} active key{active.length === 1 ? "" : "s"}.</p>}
      </section>

      <ConfirmationModal
        isOpen={!!revoking}
        onClose={() => setRevoking(null)}
        onConfirm={revoke}
        title="Revoke key"
        message={revoking ? `Revoke "${revoking.name}" (${revoking.keyPrefix}…)? Claude will lose access through this key straight away.` : ""}
        confirmText="Revoke"
        isLoading={revokeBusy}
      />
    </div>
  );
};

export default ClaudeConnectorTab;
