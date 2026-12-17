/* Aplica o preset do escritório Dra. Paula Squinal / Yamonchi na empresa ativa, sem excluir nada.
 * Uso: node --import tsx scripts/apply-office-preset.mjs [URL] [USUARIO] [SENHA]
 * Ex.: node --import tsx scripts/apply-office-preset.mjs https://monches-whatsapp-crm.onrender.com monches 7102
 * É idempotente: só inclui instruções e conhecimentos que faltam, atualiza o prompt do agente e preserva o nome atual do agente.
 * Opcional: OFFICE_AGENT_NAME=Ian para definir o nome do atendimento. */

import { AGENT_PROMPT, buildInstructions, buildKnowledge } from '../server/office-content.ts';

const BASE = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, '');
const LOGIN = process.argv[3] || 'monches';
const PASSWORD = process.argv[4] || '7102';

let cookie = '';
async function api(path, options = {}) {
  const res = await fetch(`${BASE}/api${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', Origin: BASE, ...(cookie ? { Cookie: cookie } : {}), ...(options.headers || {}) },
  });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  if (!res.ok) throw new Error(`${options.method || 'GET'} ${path} → ${res.status}: ${json?.error || text.slice(0, 200)}`);
  return json;
}

async function main() {
  console.log(`Aplicando preset em ${BASE} ...`);
  await api('/auth/login', { method: 'POST', body: JSON.stringify({ login: LOGIN, password: PASSWORD }) });
  const me = await api('/auth/me');
  console.log(`Empresa ativa: ${me.active_org?.name}`);

  const { agent } = await api('/ai/agent');
  const currentName = (agent?.name || '').trim();
  const agentName = (process.env.OFFICE_AGENT_NAME || '').trim() || (currentName && currentName !== 'Atendente' ? currentName : 'Yamonchi');
  console.log(`Nome do atendimento: ${agentName}`);

  await api('/settings/company', { method: 'PATCH', body: JSON.stringify({ name: 'Dra. Paula Squinal' }) });

  const hours = [0, 1, 2, 3, 4, 5, 6].map((d) => ({
    day_of_week: d, is_open: d >= 1 && d <= 5,
    open_time: '07:00', close_time: '18:00', break_start: null, break_end: null,
  }));
  await api('/business-hours', { method: 'PUT', body: JSON.stringify({ hours }) });

  await api('/settings/general', {
    method: 'PUT',
    body: JSON.stringify({ timezone: 'America/Sao_Paulo', out_of_hours_message: 'Oi! Agora o escritório está fechado, mas pode deixar sua mensagem por aqui que assim que abrir eu te respondo. Atendemos de segunda a sexta, das 7h às 18h.' }),
  });

  const keywords = [...new Set(['falar com uma pessoa', 'falar com alguém', 'falar com atendente', 'falar com a doutora', 'falar com o advogado', `falar com o ${agentName.toLowerCase()}`, 'falar com o yamonchi'])];
  await api('/ai/agent', {
    method: 'PUT',
    body: JSON.stringify({ name: agentName, temperature: 0.5, max_tokens: 1600, system_prompt: AGENT_PROMPT(agentName), handoff_keywords: keywords }),
  });
  console.log('Agente atualizado.');

  const fixName = (text) => (agentName !== 'Yamonchi' ? text.replaceAll('Yamonchi', agentName) : text);

  const existingInstr = new Map((await api('/ai/instructions')).items.map((i) => [i.title, i]));
  for (const it of buildInstructions(agentName)) {
    const old = existingInstr.get(it.title);
    if (old) {
      const fixed = fixName(old.content || '');
      if (fixed !== old.content) {
        await api(`/ai/instructions/${old.id}`, { method: 'PATCH', body: JSON.stringify({ title: old.title, content: fixed, active: old.active }) });
        console.log(`Instrução ajustada (nome do atendimento): ${it.title}`);
      }
      continue;
    }
    await api('/ai/instructions', { method: 'POST', body: JSON.stringify({ ...it, active: true }) });
    console.log(`Instrução criada: ${it.title}`);
  }

  const existingK = new Map((await api('/ai/knowledge')).items.map((k) => [k.title, k]));
  for (const k of buildKnowledge(agentName)) {
    const old = existingK.get(k.title);
    if (old) {
      if (old.title === 'Escritório Dra. Paula Squinal — dados e horários') {
        const fixed = fixName(old.content || '');
        if (fixed !== old.content) {
          await api(`/ai/knowledge/${old.id}`, { method: 'PATCH', body: JSON.stringify({ title: old.title, content: fixed, category: old.category, tags: [...new Set([...(old.tags || []), ...k.tags])].slice(0, 20) }) });
          console.log('Conhecimento ajustado (nome do atendimento): Escritório Dra. Paula Squinal — dados e horários');
        }
      }
      continue;
    }
    await api('/ai/knowledge', { method: 'POST', body: JSON.stringify({ ...k, approve: true }) });
    console.log(`Conhecimento criado e aprovado: ${k.title}`);
  }
  console.log('Preset aplicado com sucesso.');
}

main().catch((e) => { console.error('Falha:', e.message); process.exit(1); });
