import React, { useState, useMemo } from 'react';
import yaml from 'js-yaml';
import { ChevronDown, ChevronRight, Plus, Trash2, X, SlidersHorizontal } from 'lucide-react';

interface PropertiesEditorProps {
  content: string;
  onChange: (newContent: string) => void;
}

const FM_REGEX = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;

function extractFrontmatter(content: string): {
  hasFm: boolean;
  data: Record<string, unknown>;
  body: string;
} {
  const m = content.match(FM_REGEX);
  if (!m) return { hasFm: false, data: {}, body: content };
  try {
    const parsed = yaml.load(m[1]);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return {
        hasFm: true,
        data: parsed as Record<string, unknown>,
        body: content.slice(m[0].length),
      };
    }
  } catch {
    // malformed yaml
  }
  return { hasFm: true, data: {}, body: content.slice(m[0].length) };
}

function serializeWithFrontmatter(data: Record<string, unknown>, body: string): string {
  const keys = Object.keys(data);
  if (keys.length === 0) return body;
  const dumped = yaml.dump(data, { lineWidth: -1, noRefs: true }).trimEnd();
  return `---\n${dumped}\n---\n${body}`;
}

export const PropertiesEditor: React.FC<PropertiesEditorProps> = ({ content, onChange }) => {
  const [collapsed, setCollapsed] = useState(false);
  const [addingKey, setAddingKey] = useState('');
  const [listDrafts, setListDrafts] = useState<Record<string, string>>({});

  const { hasFm, data, body } = useMemo(() => extractFrontmatter(content), [content]);
  const entries = Object.entries(data);

  if (!hasFm && entries.length === 0) return null;

  const commit = (nextData: Record<string, unknown>) => {
    onChange(serializeWithFrontmatter(nextData, body));
  };

  const updateKey = (key: string, value: unknown) => {
    commit({ ...data, [key]: value });
  };

  const removeKey = (key: string) => {
    const next = { ...data };
    delete next[key];
    commit(next);
  };

  const addProperty = () => {
    const k = addingKey.trim();
    if (!k || k in data) return;
    const initial = k === 'tags' || k === 'aliases' || k === 'cssclasses' ? [] : '';
    commit({ ...data, [k]: initial });
    setAddingKey('');
  };

  return (
    <div className="properties-panel">
      <div className="properties-header" onClick={() => setCollapsed((c) => !c)}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          {collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
          <SlidersHorizontal size={13} />
          Właściwości ({entries.length})
        </span>
      </div>

      {!collapsed && (
        <div className="properties-list">
          {entries.map(([key, value]) => {
            const isArray = Array.isArray(value);
            const isBool = typeof value === 'boolean';
            return (
              <div className="property-row" key={key}>
                <span className="property-key" title={key}>
                  {key}
                </span>

                {isArray ? (
                  <div className="property-pills">
                    {(value as unknown[]).map((item, idx) => (
                      <span className="property-pill" key={idx}>
                        {String(item)}
                        <X
                          size={11}
                          style={{ cursor: 'pointer' }}
                          onClick={() => {
                            const next = (value as unknown[]).filter((_, i) => i !== idx);
                            updateKey(key, next);
                          }}
                        />
                      </span>
                    ))}
                    <input
                      className="property-input"
                      style={{ width: 110 }}
                      placeholder="+ dodaj..."
                      value={listDrafts[key] || ''}
                      onChange={(e) =>
                        setListDrafts((d) => ({ ...d, [key]: e.target.value }))
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && (listDrafts[key] || '').trim()) {
                          e.preventDefault();
                          updateKey(key, [...(value as unknown[]), listDrafts[key].trim()]);
                          setListDrafts((d) => ({ ...d, [key]: '' }));
                        }
                      }}
                    />
                  </div>
                ) : isBool ? (
                  <input
                    type="checkbox"
                    className="task-checkbox"
                    style={{ marginTop: 0 }}
                    checked={value}
                    onChange={(e) => updateKey(key, e.target.checked)}
                  />
                ) : (
                  <input
                    className="property-input"
                    value={value == null ? '' : String(value)}
                    onChange={(e) => updateKey(key, e.target.value)}
                  />
                )}

                <button
                  className="icon-btn"
                  title="Usuń właściwość"
                  onClick={() => removeKey(key)}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            );
          })}

          <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
            <input
              className="property-input"
              style={{ maxWidth: 200 }}
              placeholder="Nowa właściwość..."
              value={addingKey}
              onChange={(e) => setAddingKey(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addProperty();
                }
              }}
            />
            <button className="btn" style={{ padding: '3px 8px', fontSize: 12 }} onClick={addProperty}>
              <Plus size={12} /> Dodaj
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
