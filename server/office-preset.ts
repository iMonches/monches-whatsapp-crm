import { get, run } from './db.js';
import { encryptSecret, nowIso } from './lib.js';
import { setSetting } from './hours.js';
import { AGENT_PROMPT, buildInstructions, buildKnowledge, PRESET_MARKER as MARKER } from './office-content.js';

/* Preset do escritório Dra. Paula Squinal / Yamonchi.
 * Aplicado no boot de uma empresa marcada por OFFICE_PRESET=paula quando o marcador desta versão ainda não existe.
 * Serve para o Render (plano gratuito) recriar a configuração da IA quando o disco efêmero é limpo.
 * Nunca apaga instruções nem conhecimentos existentes: só inclui os que faltam e atualiza o agente. */

export function applyOfficePresetOnBoot() {
  if ((process.env.OFFICE_PRESET || '').toLowerCase() !== 'paula') return;
  try {
    const slug = (process.env.PRESET_ORG_SLUG || 'monches').toLowerCase();
    const org = get<any>('SELECT id, name FROM organizations WHERE slug = ?', slug) || get<any>('SELECT id, name FROM organizations ORDER BY created_at LIMIT 1');
    if (!org) return;
    const already = get<any>('SELECT value FROM settings WHERE org_id = ? AND key = ?', org.id, MARKER);
    if (already) return;
    const admin = get<any>('SELECT id FROM users ORDER BY created_at LIMIT 1');
    const now = nowIso();

    run('UPDATE organizations SET name = ?, updated_at = ? WHERE id = ?', 'Dra. Paula Squinal', now, org.id);
    for (let d = 0; d < 7; d++) {
      const open = d >= 1 && d <= 5 ? 1 : 0;
      const existing = get<any>('SELECT id FROM business_hours WHERE org_id = ? AND day_of_week = ?', org.id, d);
      if (existing) run('UPDATE business_hours SET is_open = ?, open_time = ?, close_time = ?, break_start = NULL, break_end = NULL WHERE id = ?', open, open ? '07:00' : '08:00', '18:00', existing.id);
      else run('INSERT INTO business_hours (id, org_id, day_of_week, is_open, open_time, close_time, break_start, break_end) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL)', `preset-hour-${org.id}-${d}`, org.id, d, open, open ? '07:00' : '08:00', '18:00');
    }
    setSetting(org.id, 'timezone', 'America/Sao_Paulo');
    setSetting(org.id, 'out_of_hours_message', 'Oi! Agora o escritório está fechado, mas pode deixar sua mensagem por aqui que assim que abrir eu te respondo. Atendemos de segunda a sexta, das 7h às 18h.');

    const agent = get<any>('SELECT id, name, api_key_enc FROM ai_agents WHERE org_id = ?', org.id);
    const envName = (process.env.OFFICE_AGENT_NAME || '').trim();
    const currentName = (agent?.name || '').trim();
    // Preserva o nome que o escritório já usa (ex.: "Ian"); só usa "Yamonchi" quando o agente ainda está com o nome padrão.
    const agentName = envName || (currentName && currentName !== 'Atendente' ? currentName : 'Yamonchi');
    const envKey = process.env.NVIDIA_API_KEY || '';
    const keywords = JSON.stringify([...new Set(['falar com uma pessoa', 'falar com alguém', 'falar com atendente', 'falar com a doutora', 'falar com o advogado', `falar com o ${agentName.toLowerCase()}`, 'falar com o yamonchi'])]);
    if (agent) {
      run('UPDATE ai_agents SET name = ?, temperature = 0.5, max_tokens = 1600, system_prompt = ?, handoff_keywords = ?, api_key_enc = ?, updated_at = ? WHERE id = ?',
        agentName, AGENT_PROMPT(agentName), keywords, agent.api_key_enc || (envKey ? encryptSecret(envKey) : null), now, agent.id);
    }

    const instructions = buildInstructions(agentName);
    for (const it of instructions) {
      if (get('SELECT id FROM ai_instructions WHERE org_id = ? AND title = ?', org.id, it.title)) continue;
      const idx = String(instructions.indexOf(it) + 1).padStart(2, '0');
      run('INSERT INTO ai_instructions (id, org_id, title, content, active, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?, ?)',
        `preset-instr-${org.id}-v2-${idx}`, org.id, it.title, it.content, admin?.id || null, now, now);
    }
    const knowledge = buildKnowledge(agentName);
    for (const k of knowledge) {
      if (get('SELECT id FROM ai_knowledge WHERE org_id = ? AND title = ?', org.id, k.title)) continue;
      const kid = `preset-know-${org.id}-v2-${String(knowledge.indexOf(k) + 1).padStart(2, '0')}`;
      run(`INSERT INTO ai_knowledge (id, org_id, title, category, content, source, tags, status, created_by, approved_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'preset', ?, 'approved', ?, ?, ?, ?)`,
      kid, org.id, k.title, k.category, k.content, JSON.stringify(k.tags), admin?.id || null, admin?.id || null, now, now);
      run(`INSERT INTO ai_approvals (id, org_id, knowledge_id, requested_by, reviewed_by, status, created_at, reviewed_at) VALUES (?, ?, ?, ?, ?, 'approved', ?, ?)`,
        `preset-approval-${kid}`, org.id, kid, admin?.id || null, admin?.id || null, now, now);
    }
    setSetting(org.id, MARKER, now);
    console.log(`[preset] configuração do escritório Dra. Paula Squinal / ${agentName} aplicada (v2).`);
  } catch (e: any) {
    console.error('[preset] falha ao aplicar configuração:', e?.message || e);
  }
}
