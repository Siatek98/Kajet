import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { VaultIndexer } from './indexer.js';
import type { VaultFs } from './vaultFs.js';

const execFileAsync = promisify(execFile);

const CODEX_CANDIDATES = [
  process.env.CODEX_BIN || '',
  path.join(os.homedir(), '.local/share/mise/installs/codex/latest/bin/codex'),
  '/usr/local/bin/codex',
  '/usr/bin/codex',
].filter(Boolean);

async function findCodexBin(): Promise<string | null> {
  for (const bin of CODEX_CANDIDATES) {
    try {
      await fs.access(bin);
      return bin;
    } catch {
      // next
    }
  }
  return null;
}

export async function getAiStatus() {
  const codexBin = await findCodexBin();
  const hasCodexAuth = await fs
    .access(path.join(os.homedir(), '.codex/auth.json'))
    .then(() => true)
    .catch(() => false);
  const hasOpenAiKey = Boolean(process.env.OPENAI_API_KEY?.trim());

  return {
    available: Boolean((codexBin && hasCodexAuth) || hasOpenAiKey),
    provider: codexBin && hasCodexAuth ? 'codex' : hasOpenAiKey ? 'openai' : 'none',
    codexReady: Boolean(codexBin && hasCodexAuth),
    openaiReady: hasOpenAiKey,
  };
}

export interface AiChatRequest {
  prompt: string;
  activePath?: string;
  includeActiveNote?: boolean;
  includeVaultContext?: boolean;
  history?: { role: 'user' | 'assistant'; content: string }[];
}

export async function runAiChat(
  req: AiChatRequest,
  vaultFs: VaultFs,
  indexer: VaultIndexer,
): Promise<{ reply: string; provider: string; sources: string[] }> {
  const sources: string[] = [];
  const contextBlocks: string[] = [];

  if (req.includeActiveNote && req.activePath && req.activePath.endsWith('.md')) {
    try {
      const { content } = await vaultFs.readText(req.activePath);
      sources.push(req.activePath);
      contextBlocks.push(
        `### Aktywna notatka: [[${req.activePath.replace(/\.md$/i, '')}]]\n${content.slice(0, 7000)}`,
      );
    } catch {
      // ignore
    }
  }

  if (req.includeVaultContext && req.prompt.trim().length >= 3) {
    const keywords = req.prompt
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 4)
      .slice(0, 4);

    const seen = new Set(sources);
    for (const kw of keywords) {
      const hits = indexer.searchFullText(kw, { limit: 3 });
      for (const h of hits) {
        if (seen.has(h.path) || sources.length >= 5) continue;
        seen.add(h.path);
        sources.push(h.path);
        try {
          const { content } = await vaultFs.readText(h.path);
          contextBlocks.push(
            `### Powiązana notatka: [[${h.path.replace(/\.md$/i, '')}]]\n${content.slice(0, 2600)}`,
          );
        } catch {
          // ignore
        }
      }
    }
  }

  const historyText = (req.history || [])
    .slice(-6)
    .map((m) => `${m.role === 'user' ? 'Użytkownik' : 'Asystent'}: ${m.content}`)
    .join('\n\n');

  const systemPreamble = [
    'Jesteś wbudowanym asystentem AI w aplikacji Kajet.',
    'Odpowiadaj po polsku, zwięźle i konkretnie. Gdy odwołujesz się do notatek, używaj klikalnych wikilinków [[Nazwa notatki]].',
    'Nie wymyślaj faktów spoza podanego kontekstu; jeśli czegoś brakuje w notatkach, napisz to wprost.',
  ].join(' ');

  const fullPrompt = [
    systemPreamble,
    contextBlocks.length > 0 ? `\n## Kontekst z sejfu\n\n${contextBlocks.join('\n\n')}` : '',
    historyText ? `\n## Dotychczasowa rozmowa\n\n${historyText}` : '',
    `\n## Pytanie użytkownika\n\n${req.prompt}`,
  ]
    .filter(Boolean)
    .join('\n');

  // 1. Prefer OpenAI API if explicit OPENAI_API_KEY is set (fast HTTP)
  const openaiKey = process.env.OPENAI_API_KEY?.trim();
  if (openaiKey) {
    const model = process.env.OPENAI_MODEL || 'gpt-4.1-mini';
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${openaiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: systemPreamble },
          { role: 'user', content: fullPrompt },
        ],
      }),
    });
    if (!res.ok) {
      throw new Error(`OpenAI API HTTP ${res.status}`);
    }
    const json = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    const reply = json.choices?.[0]?.message?.content?.trim() || '(Brak odpowiedzi)';
    return { reply, provider: `openai:${model}`, sources };
  }

  // 2. Use local authenticated Codex CLI (ChatGPT/Codex account already logged in!)
  const codexBin = await findCodexBin();
  if (!codexBin) {
    throw new Error('Brak skonfigurowanego Codex CLI ani OPENAI_API_KEY w .env');
  }

  const outFile = path.join(os.tmpdir(), `kajet-codex-${Date.now()}-${Math.random().toString(36).slice(2)}.txt`);
  try {
    await execFileAsync(
      codexBin,
      [
        'exec',
        '--skip-git-repo-check',
        '--sandbox',
        'read-only',
        '-o',
        outFile,
        fullPrompt,
      ],
      {
        cwd: vaultFs.vaultRoot,
        timeout: 90_000,
        maxBuffer: 4 * 1024 * 1024,
        env: { ...process.env, HOME: os.homedir() },
      },
    );
    const reply = (await fs.readFile(outFile, 'utf8')).trim();
    return { reply: reply || '(Brak odpowiedzi)', provider: 'codex', sources };
  } finally {
    await fs.unlink(outFile).catch(() => {});
  }
}
