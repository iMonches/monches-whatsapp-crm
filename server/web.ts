/* Acesso à internet sem chave de API.
 * - Perguntas jurídicas: busca no JusBrasil (via leitor r.jina.ai), que traz textos de leis e artigos.
 * - Perguntas gerais: busca na Wikipédia em português e lê o resumo do verbete.
 * - Se TAVILY_API_KEY estiver configurada, usa a API Tavily (busca web completa com respostas).
 */

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const cache = new Map<string, { at: number; value: string }>();

function decodeEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ').trim();
}

function stripTags(html: string): string {
  return decodeEntities(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

async function fetchText(url: string, timeoutMs: number, headers: Record<string, string> = {}): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'pt-BR,pt;q=0.9', ...headers }, signal: controller.signal });
    if (!res.ok) return '';
    return await res.text();
  } catch { return ''; } finally { clearTimeout(timer); }
}

function cleanJina(markdown: string): string {
  let text = markdown;
  const marker = text.indexOf('Markdown Content:');
  if (marker >= 0) text = text.slice(marker + 'Markdown Content:'.length);
  text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
  text = text.replace(/\*\*/g, '').replace(/^\s*(?:#+|[-*]|\d+\.)\s*/gm, '');
  const lines = text.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter((l) => l.length > 2 && !/^(Menu|Pular para|Ir para|Voltar|Compartilhar|Imprimir|Publicado em|Atualizado em|Fonte:|Ver mais|Anúncio)/i.test(l));
  return lines.join('\n').replace(/\n{3,}/g, '\n\n');
}

const LEGAL_RE = /\b(lei|leis|legal|jur[ií]dic|direito|direitos|c[oó]digo|artigo|art\.?|cpc|clt|cdc|cc|cf|constitui[cç][aã]o|processo|processual|tribunal|juiz|ju[ií]za|advogad[oa]|oab|stf|stj|tst|trt|tjrs|recurso|prazo|indeniza[cç][aã]o|dano|trabalhista|consumidor|inquilinato|loca[cç][aã]o|aluguel|fam[ií]lia|invent[aá]rio|pens[aã]o|aposentadoria|crime|penal|c[ií]vel|contrato|execu[cç][aã]o|penhora|usucapi[aã]o|heran[cç]a|testamento|div[oó]rcio|guarda|alimentos|rescis[aã]o|verbas|fgts|inss|previdenci[aá]rio)\b/i;

export function isLegalQuery(query: string): boolean { return LEGAL_RE.test(query); }

async function tavilySearch(query: string): Promise<string> {
  const key = process.env.TAVILY_API_KEY;
  if (!key) return '';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch('https://api.tavily.com/search', {
      method: 'POST', signal: controller.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({ query, max_results: 4, include_answer: true, search_depth: 'basic', topic: 'general' }),
    });
    if (!res.ok) return '';
    const data: any = await res.json();
    const parts: string[] = [];
    if (data?.answer) parts.push(`Resposta: ${data.answer}`);
    for (const r of data?.results || []) parts.push(`- ${r.title || ''}: ${String(r.content || '').slice(0, 900)}`);
    return parts.join('\n').slice(0, 6000);
  } catch { return ''; } finally { clearTimeout(timer); }
}

async function legalSearch(query: string): Promise<string> {
  const url = `https://r.jina.ai/https://www.jusbrasil.com.br/busca?q=${encodeURIComponent(query)}`;
  const raw = await fetchText(url, 12000);
  if (!raw) return '';
  const title = (raw.match(/^Title:\s*(.+)$/m) || [])[1] || '';
  const body = cleanJina(raw).slice(0, 3200);
  if (body.length < 60) return '';
  return `JusBrasil — ${title}\n${body}`;
}

async function wikipediaSearch(query: string): Promise<string> {
  const api = `https://pt.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&format=json&srlimit=3&utf8=1`;
  const raw = await fetchText(api, 7000, { 'User-Agent': 'MonchesCRM/1.0 (contato@monches.local)' });
  if (!raw) return '';
  let data: any = null;
  try { data = JSON.parse(raw); } catch { return ''; }
  const hits = (data?.query?.search || []).slice(0, 2);
  const parts: string[] = [];
  for (const hit of hits) {
    const title = String(hit.title || '');
    if (!title) continue;
    const summary = await fetchText(`https://pt.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`, 6000, { 'User-Agent': 'MonchesCRM/1.0 (contato@monches.local)' });
    let extract = stripTags(String(hit.snippet || ''));
    try { const j = JSON.parse(summary); if (j?.extract) extract = String(j.extract); } catch { /* usa snippet */ }
    parts.push(`- ${title}: ${extract.slice(0, 1200)}`);
  }
  return parts.join('\n').slice(0, 3000);
}

export async function searchContext(query: string): Promise<string> {
  const key = query.trim().slice(0, 300);
  if (!key) return '';
  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < 10 * 60000) return cached.value;

  let value = await tavilySearch(key);
  if (!value) {
    if (isLegalQuery(key)) {
      value = await legalSearch(key);
      if (value.length < 120) {
        const wiki = await wikipediaSearch(key);
        if (wiki) value = wiki;
      }
    } else {
      value = await wikipediaSearch(key);
      if (!value) value = await legalSearch(key);
    }
  }
  value = value.slice(0, 6000);
  cache.set(key, { at: Date.now(), value });
  if (cache.size > 80) { const first = cache.keys().next().value; if (first) cache.delete(first); }
  return value;
}

export function clearWebCache() { cache.clear(); }
